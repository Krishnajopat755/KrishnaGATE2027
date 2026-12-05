import React from 'react';
import katex from 'katex';

interface MathTextProps {
  text: string;
  className?: string;
}

type Segment =
  | { kind: 'text'; value: string }
  | { kind: 'inline-math'; value: string }
  | { kind: 'display-math'; value: string }
  | { kind: 'inline-code'; value: string }
  | { kind: 'code-block'; lang: string; value: string };

const CODE_BLOCK_RE = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;

// Matches display math ($$...$$, \[...\]) or inline math ($...$, \(...\)) or `code`
const INLINE_TOKEN_RE =
  /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|`[^`\n]+`|\$(?:\\.|[^$\n])+?\$)/g;

function splitBlocks(input: string): Segment[] {
  const segments: Segment[] = [];
  let cursor = 0;
  for (const match of input.matchAll(CODE_BLOCK_RE)) {
    const index = match.index ?? 0;
    if (index > cursor) {
      segments.push(...splitInlineTokens(input.slice(cursor, index)));
    }
    segments.push({
      kind: 'code-block',
      lang: match[1] ?? '',
      value: match[2].replace(/\n$/, ''),
    });
    cursor = index + match[0].length;
  }
  if (cursor < input.length) {
    segments.push(...splitInlineTokens(input.slice(cursor)));
  }
  return segments;
}

function splitInlineTokens(chunk: string): Segment[] {
  const segments: Segment[] = [];
  let cursor = 0;

  for (const match of chunk.matchAll(INLINE_TOKEN_RE)) {
    const index = match.index ?? 0;
    if (index > cursor) {
      segments.push({ kind: 'text', value: chunk.slice(cursor, index) });
    }
    const token = match[0];
    if (token.startsWith('$$') && token.endsWith('$$')) {
      segments.push({ kind: 'display-math', value: token.slice(2, -2).trim() });
    } else if (token.startsWith('\\[') && token.endsWith('\\]')) {
      segments.push({ kind: 'display-math', value: token.slice(2, -2).trim() });
    } else if (token.startsWith('\\(') && token.endsWith('\\)')) {
      segments.push({ kind: 'inline-math', value: token.slice(2, -2).trim() });
    } else if (token.startsWith('`') && token.endsWith('`')) {
      segments.push({ kind: 'inline-code', value: token.slice(1, -1) });
    } else if (token.startsWith('$') && token.endsWith('$')) {
      const inner = token.slice(1, -1);
      // Avoid interpreting currency like "$100 to $200" as math if inner starts with digits+space
      if (/^\d[\d,.]*\s+/.test(inner)) {
        segments.push({ kind: 'text', value: token });
      } else {
        segments.push({ kind: 'inline-math', value: inner.trim() });
      }
    } else {
      segments.push({ kind: 'text', value: token });
    }
    cursor = index + token.length;
  }

  if (cursor < chunk.length) {
    segments.push({ kind: 'text', value: chunk.slice(cursor) });
  }
  return segments;
}

function renderKatexHtml(expr: string, displayMode: boolean): string {
  try {
    return katex.renderToString(expr, {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
    });
  } catch {
    return expr;
  }
}

export const MathText: React.FC<MathTextProps> = ({ text, className = '' }) => {
  if (!text) return null;
  const segments = splitBlocks(text);

  return (
    <div className={`leading-relaxed text-slate-800 ${className}`}>
      {segments.map((seg, idx) => {
        if (seg.kind === 'code-block') {
          return (
            <pre
              key={idx}
              className="my-3 overflow-x-auto rounded-lg border border-slate-200 bg-slate-900 p-3.5 font-mono text-[13px] leading-5 text-slate-100"
            >
              {seg.lang && (
                <div className="mb-1.5 text-[10px] uppercase tracking-wider text-slate-400">
                  {seg.lang}
                </div>
              )}
              <code>{seg.value}</code>
            </pre>
          );
        }

        if (seg.kind === 'inline-code') {
          return (
            <code
              key={idx}
              className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[0.88em] text-slate-800 border border-slate-200"
            >
              {seg.value}
            </code>
          );
        }

        if (seg.kind === 'display-math') {
          return (
            <div
              key={idx}
              className="my-2 overflow-x-auto py-1"
              dangerouslySetInnerHTML={{ __html: renderKatexHtml(seg.value, true) }}
            />
          );
        }

        if (seg.kind === 'inline-math') {
          return (
            <span
              key={idx}
              className="inline-block align-baseline"
              dangerouslySetInnerHTML={{ __html: renderKatexHtml(seg.value, false) }}
            />
          );
        }

        // Plain text preserving paragraph and line breaks
        const lines = seg.value.split('\n');
        return (
          <React.Fragment key={idx}>
            {lines.map((line, lIdx) => (
              <React.Fragment key={lIdx}>
                {line}
                {lIdx < lines.length - 1 && <br />}
              </React.Fragment>
            ))}
          </React.Fragment>
        );
      })}
    </div>
  );
};
