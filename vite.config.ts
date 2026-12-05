import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(payload));
}

/**
 * Local-only dev middleware so the /fix-data page can write corrected
 * paper JSONs directly back to public/data/<PAPER>-<YEAR>.json.
 */
function localPaperEditorPlugin(): Plugin {
  return {
    name: 'local-paper-editor',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__api/health', (_req, res) => {
        sendJson(res, 200, { ok: true, mode: 'local-dev' });
      });

      server.middlewares.use('/__api/save-paper', async (req, res, next) => {
        if (req.method !== 'POST') {
          next();
          return;
        }
        try {
          const raw = await readRequestBody(req);
          const body = JSON.parse(raw) as {
            fileName?: string;
            data?: {
              paper?: string;
              year?: number;
              questions?: Array<{
                marks?: number;
                section?: string;
                parseConfidence?: number;
              }>;
            };
          };

          const fileName = body.fileName ?? '';
          if (!/^[A-Za-z0-9_-]+\.json$/.test(fileName) || fileName === 'papers.json') {
            sendJson(res, 400, { error: 'Invalid paper filename' });
            return;
          }
          if (!body.data || !Array.isArray(body.data.questions)) {
            sendJson(res, 400, { error: 'Invalid paper payload' });
            return;
          }

          const dataDir = path.resolve(process.cwd(), 'public', 'data');
          const targetPath = path.resolve(dataDir, fileName);
          if (!targetPath.startsWith(dataDir + path.sep)) {
            sendJson(res, 403, { error: 'Forbidden path' });
            return;
          }

          fs.mkdirSync(dataDir, { recursive: true });
          fs.writeFileSync(targetPath, JSON.stringify(body.data, null, 2) + '\n', 'utf8');

          // Keep papers.json manifest metadata in sync when present
          const manifestPath = path.join(dataDir, 'papers.json');
          if (fs.existsSync(manifestPath)) {
            try {
              const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
                papers?: Array<Record<string, unknown>>;
              };
              const targetId = fileName.replace(/\.json$/i, '');
              const paperCode = body.data.paper;
              const year = body.data.year;
              if (Array.isArray(manifest.papers)) {
                manifest.papers = manifest.papers.map((entry) => {
                  const entryId = typeof entry.id === 'string' ? entry.id : '';
                  const matchesEntry = entryId
                    ? entryId === targetId
                    : entry.paper === paperCode && entry.year === year;
                  if (matchesEntry) {
                    const questions = body.data?.questions ?? [];
                    const totalMarks = questions.reduce(
                      (sum, q) => sum + (Number(q.marks) || 0),
                      0,
                    );
                    const lowConfidenceCount = questions.filter(
                      (q) => (q.parseConfidence ?? 1) < 0.75,
                    ).length;
                    return {
                      ...entry,
                      questionCount: questions.length,
                      totalMarks,
                      lowConfidenceCount,
                    };
                  }
                  return entry;
                });
                fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
              }
            } catch {
              // Non-fatal if manifest update fails
            }
          }

          sendJson(res, 200, { ok: true, saved: fileName });
        } catch (err) {
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : 'Failed to save paper JSON',
          });
        }
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), localPaperEditorPlugin()],
});
