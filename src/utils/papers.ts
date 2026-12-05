import type { PaperData, PaperIndexEntry, PapersManifest } from '../types/gate';
import { resolveDataUrl } from './assets';

export async function fetchPapersManifest(): Promise<PaperIndexEntry[]> {
  const res = await fetch(resolveDataUrl('/data/papers.json'), {
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`Unable to load papers manifest (${res.status}). Run the ingestion script first.`);
  }
  const manifest = (await res.json()) as PapersManifest;
  return Array.isArray(manifest.papers) ? manifest.papers : [];
}

export async function fetchPaperData(paperIdOrUrl: string): Promise<PaperData> {
  const url =
    paperIdOrUrl.endsWith('.json')
      ? resolveDataUrl(paperIdOrUrl)
      : resolveDataUrl(`/data/${paperIdOrUrl}.json`);
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Failed to load paper data (${res.status}) from ${url}`);
  }
  return (await res.json()) as PaperData;
}
