import { beforeEach, describe, expect, it } from 'vitest';
import type { AttemptRecord, Question } from '../types/gate';
import {
  clearActiveSession,
  createExportBundle,
  deleteAttempt,
  getPaperAttemptStats,
  importExportBundle,
  loadActiveSession,
  loadAttempts,
  loadBookmarks,
  saveActiveSession,
  saveAttempt,
  toggleBookmark,
} from './storage';

const sampleQuestion: Question = {
  id: 'DA-2026-Q12',
  number: 12,
  section: 'DA',
  type: 'MCQ',
  marks: 1,
  text: 'Eigenvalues of $A$',
  imageUrl: '/data/images/DA-2026/q12.png',
  hasVisual: false,
  options: [],
  answer: { isMTA: false, raw: 'A', mcq: ['A'] },
  subject: 'Linear Algebra',
  topic: 'Eigenvalues & Eigenvectors',
  autoTagged: true,
  parseConfidence: 0.9,
};

function makeAttempt(id: string, score: number): AttemptRecord {
  return {
    id,
    paperId: 'DA-2026',
    paper: 'DA',
    paperName: 'Data Science & AI',
    year: 2026,
    hasAnswerKey: true,
    startedAt: '2026-12-04T09:00:00.000Z',
    completedAt: '2026-12-04T10:30:00.000Z',
    timeTakenSeconds: 5400,
    autoSubmitted: false,
    responses: {},
    summary: {
      hasAnswerKey: true,
      totalScore: score,
      maxMarks: 100,
      totalQuestions: 65,
      attempted: 50,
      correct: 40,
      wrong: 10,
      skipped: 15,
      mtaCount: 0,
      mtaMarksAwarded: 0,
      negativeMarksLost: 3.33,
      accuracy: 80,
      sectionScores: [],
      subjectBreakdown: [],
      topicBreakdown: [],
    },
  };
}

describe('localStorage persistence & export/import', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('saves, reads, deletes attempts and computes best score', () => {
    saveAttempt(makeAttempt('a1', 55.5));
    saveAttempt(makeAttempt('a2', 72.33));

    const stats = getPaperAttemptStats('DA-2026');
    expect(stats.count).toBe(2);
    expect(stats.bestScore).toBeCloseTo(72.33, 4);

    deleteAttempt('a2');
    expect(loadAttempts()).toHaveLength(1);
    expect(getPaperAttemptStats('DA-2026').bestScore).toBeCloseTo(55.5, 4);
  });

  it('toggles bookmarks across attempts and preserves active session cleanly', () => {
    const added = toggleBookmark(sampleQuestion, { id: 'DA-2026', paper: 'DA', year: 2026 });
    expect(added.added).toBe(true);
    expect(loadBookmarks()).toHaveLength(1);

    const removed = toggleBookmark(sampleQuestion, { id: 'DA-2026', paper: 'DA', year: 2026 });
    expect(removed.added).toBe(false);
    expect(loadBookmarks()).toHaveLength(0);

    saveActiveSession({
      paperId: 'DA-2026',
      paper: 'DA',
      paperName: 'Data Science & AI',
      year: 2026,
      hasAnswerKey: true,
      startedAt: '2026-12-04T09:00:00.000Z',
      remainingSeconds: 10000,
      currentQuestionIndex: 3,
      responses: {},
    });
    expect(loadActiveSession()?.currentQuestionIndex).toBe(3);
    clearActiveSession();
    expect(loadActiveSession()).toBeNull();
  });

  it('exports and imports JSON bundles safely and rejects malformed JSON', () => {
    saveAttempt(makeAttempt('a1', 64));
    toggleBookmark(sampleQuestion, { id: 'DA-2026', paper: 'DA', year: 2026 });
    const raw = JSON.stringify(createExportBundle());

    window.localStorage.clear();
    expect(loadAttempts()).toHaveLength(0);

    const imported = importExportBundle(raw, 'merge');
    expect(imported.attemptsCount).toBe(1);
    expect(imported.bookmarksCount).toBe(1);
    expect(() => importExportBundle('{not json')).toThrow();
  });
});
