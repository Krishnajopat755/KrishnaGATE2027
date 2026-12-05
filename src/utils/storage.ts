import type {
  ActiveTestSession,
  AttemptRecord,
  BookmarkItem,
  ExportBundle,
  Question,
} from '../types/gate';

const ATTEMPTS_KEY = 'gate_portal_attempts_v1';
const BOOKMARKS_KEY = 'gate_portal_bookmarks_v1';
const ACTIVE_SESSION_KEY = 'gate_portal_active_session_v1';

function readJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonStorage(key: string, value: unknown): void {
  window.localStorage.setItem(key, JSON.stringify(value));
}

export function loadAttempts(): AttemptRecord[] {
  const parsed = readJsonStorage<AttemptRecord[]>(ATTEMPTS_KEY, []);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((a) => a && typeof a.id === 'string' && typeof a.paperId === 'string')
    .sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt));
}

export function saveAttempt(attempt: AttemptRecord): AttemptRecord[] {
  const existing = loadAttempts().filter((a) => a.id !== attempt.id);
  const next = [attempt, ...existing];
  writeJsonStorage(ATTEMPTS_KEY, next);
  return next;
}

export function deleteAttempt(attemptId: string): AttemptRecord[] {
  const next = loadAttempts().filter((a) => a.id !== attemptId);
  writeJsonStorage(ATTEMPTS_KEY, next);
  return next;
}

export function getPaperAttemptStats(
  paperId: string,
  attempts: AttemptRecord[] = loadAttempts(),
): { count: number; bestScore: number | null; lastAttemptAt: string | null } {
  const matching = attempts.filter((a) => a.paperId === paperId);
  if (matching.length === 0) {
    return { count: 0, bestScore: null, lastAttemptAt: null };
  }
  const bestScore = matching.reduce(
    (best, item) => Math.max(best, item.summary.totalScore),
    -Infinity,
  );
  return {
    count: matching.length,
    bestScore,
    lastAttemptAt: matching[0]?.completedAt ?? null,
  };
}

export function loadBookmarks(): BookmarkItem[] {
  const parsed = readJsonStorage<BookmarkItem[]>(BOOKMARKS_KEY, []);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((b) => b && typeof b.questionId === 'string' && typeof b.paperId === 'string')
    .sort((a, b) => Date.parse(b.addedAt) - Date.parse(a.addedAt));
}

export function isQuestionBookmarked(
  questionId: string,
  bookmarks: BookmarkItem[] = loadBookmarks(),
): boolean {
  return bookmarks.some((b) => b.questionId === questionId);
}

export function toggleBookmark(
  question: Question,
  paperMeta: { id: string; paper: string; year: number },
): { bookmarks: BookmarkItem[]; added: boolean } {
  const existing = loadBookmarks();
  const exists = existing.some((b) => b.questionId === question.id);
  if (exists) {
    const next = existing.filter((b) => b.questionId !== question.id);
    writeJsonStorage(BOOKMARKS_KEY, next);
    return { bookmarks: next, added: false };
  }

  const entry: BookmarkItem = {
    questionId: question.id,
    paperId: paperMeta.id,
    paper: paperMeta.paper,
    year: paperMeta.year,
    number: question.number,
    section: question.section,
    subject: question.subject,
    topic: question.topic,
    addedAt: new Date().toISOString(),
  };
  const next = [entry, ...existing];
  writeJsonStorage(BOOKMARKS_KEY, next);
  return { bookmarks: next, added: true };
}

export function removeBookmark(questionId: string): BookmarkItem[] {
  const next = loadBookmarks().filter((b) => b.questionId !== questionId);
  writeJsonStorage(BOOKMARKS_KEY, next);
  return next;
}

export function loadActiveSession(): ActiveTestSession | null {
  const session = readJsonStorage<ActiveTestSession | null>(ACTIVE_SESSION_KEY, null);
  if (!session || typeof session.paperId !== 'string') return null;
  return session;
}

export function saveActiveSession(session: ActiveTestSession): void {
  writeJsonStorage(ACTIVE_SESSION_KEY, session);
}

export function clearActiveSession(): void {
  window.localStorage.removeItem(ACTIVE_SESSION_KEY);
}

export function createExportBundle(): ExportBundle {
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    attempts: loadAttempts(),
    bookmarks: loadBookmarks(),
  };
}

export function importExportBundle(
  rawJson: string,
  mode: 'merge' | 'replace' = 'merge',
): { attemptsCount: number; bookmarksCount: number } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Selected file is not valid JSON.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid backup structure.');
  }

  const bundle = parsed as Partial<ExportBundle>;
  if (!Array.isArray(bundle.attempts) && !Array.isArray(bundle.bookmarks)) {
    throw new Error('Backup JSON must contain an attempts or bookmarks array.');
  }

  const incomingAttempts = (Array.isArray(bundle.attempts) ? bundle.attempts : []).filter(
    (a): a is AttemptRecord =>
      Boolean(a && typeof a.id === 'string' && typeof a.paperId === 'string' && a.summary),
  );
  const incomingBookmarks = (Array.isArray(bundle.bookmarks) ? bundle.bookmarks : []).filter(
    (b): b is BookmarkItem =>
      Boolean(b && typeof b.questionId === 'string' && typeof b.paperId === 'string'),
  );

  let nextAttempts: AttemptRecord[];
  let nextBookmarks: BookmarkItem[];

  if (mode === 'replace') {
    nextAttempts = incomingAttempts;
    nextBookmarks = incomingBookmarks;
  } else {
    const attemptMap = new Map<string, AttemptRecord>();
    for (const item of loadAttempts()) attemptMap.set(item.id, item);
    for (const item of incomingAttempts) attemptMap.set(item.id, item);
    nextAttempts = Array.from(attemptMap.values()).sort(
      (a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt),
    );

    const bookmarkMap = new Map<string, BookmarkItem>();
    for (const item of loadBookmarks()) bookmarkMap.set(item.questionId, item);
    for (const item of incomingBookmarks) bookmarkMap.set(item.questionId, item);
    nextBookmarks = Array.from(bookmarkMap.values()).sort(
      (a, b) => Date.parse(b.addedAt) - Date.parse(a.addedAt),
    );
  }

  writeJsonStorage(ATTEMPTS_KEY, nextAttempts);
  writeJsonStorage(BOOKMARKS_KEY, nextBookmarks);

  return {
    attemptsCount: nextAttempts.length,
    bookmarksCount: nextBookmarks.length,
  };
}
