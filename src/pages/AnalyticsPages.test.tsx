import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { AttemptRecord, PaperData } from '../types/gate';
import { computeAttemptResult, createEmptyResponse } from '../utils/scoring';
import { saveAttempt, toggleBookmark } from '../utils/storage';
import { ResultsPage } from './ResultsPage';
import { HistoryPage } from './HistoryPage';
import { BookmarksPage } from './BookmarksPage';

const paperData: PaperData = {
  id: 'DA-2025',
  paper: 'DA',
  paperName: 'Data Science & Artificial Intelligence',
  year: 2025,
  hasAnswerKey: true,
  totalMarks: 3,
  questionCount: 2,
  sections: ['GA', 'DA'],
  questions: [
    {
      id: 'DA-2025-Q01',
      number: 1,
      section: 'GA',
      type: 'MCQ',
      marks: 1,
      text: 'Synonym of lucid',
      imageUrl: '/data/images/DA-2025/q01.png',
      hasVisual: false,
      options: [
        { label: 'A', text: 'Clear', imageUrl: null },
        { label: 'B', text: 'Murky', imageUrl: null },
        { label: 'C', text: 'Vague', imageUrl: null },
        { label: 'D', text: 'Hidden', imageUrl: null },
      ],
      answer: { isMTA: false, raw: 'A', mcq: ['A'] },
      subject: 'General Aptitude',
      topic: 'Verbal Aptitude',
      autoTagged: true,
      parseConfidence: 0.95,
    },
    {
      id: 'DA-2025-Q02',
      number: 2,
      section: 'DA',
      type: 'MCQ',
      marks: 2,
      text: 'Convex optimization stationary condition',
      imageUrl: '/data/images/DA-2025/q02.png',
      hasVisual: false,
      options: [
        { label: 'A', text: 'Gradient zero', imageUrl: null },
        { label: 'B', text: 'Hessian zero', imageUrl: null },
        { label: 'C', text: 'None', imageUrl: null },
        { label: 'D', text: 'Infinity', imageUrl: null },
      ],
      answer: { isMTA: false, raw: 'A', mcq: ['A'] },
      subject: 'Calculus & Optimization',
      topic: 'Convexity & Optimization',
      autoTagged: true,
      parseConfidence: 0.92,
    },
  ],
};

describe('Phase 3 Results, History, and Bookmarks UI', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(paperData), { status: 200 })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders subject/topic breakdown, review subject filters, history actions, and bookmarks', async () => {
    const responses = {
      'DA-2025-Q01': {
        ...createEmptyResponse('DA-2025-Q01'),
        visited: true,
        checked: true,
        selectedOptions: ['A'],
        isCorrect: true,
        awardedMarks: 1,
      },
      'DA-2025-Q02': {
        ...createEmptyResponse('DA-2025-Q02'),
        visited: true,
        checked: true,
        selectedOptions: ['B'],
        isCorrect: false,
        awardedMarks: -2 / 3,
      },
    };
    const summary = computeAttemptResult(paperData, responses);
    const attempt: AttemptRecord = {
      id: 'att-sample-1',
      paperId: 'DA-2025',
      paper: 'DA',
      paperName: paperData.paperName,
      year: 2025,
      hasAnswerKey: true,
      startedAt: '2026-12-04T09:00:00Z',
      completedAt: '2026-12-04T10:00:00Z',
      timeTakenSeconds: 3600,
      autoSubmitted: false,
      summary,
      responses,
    };
    saveAttempt(attempt);
    toggleBookmark(paperData.questions[1], { id: 'DA-2025', paper: 'DA', year: 2025 });

    // 1. Results Page + Topic breakdown + Review mode filter
    const { unmount } = render(
      <MemoryRouter initialEntries={['/results/att-sample-1']}>
        <Routes>
          <Route path="/results/:attemptId" element={<ResultsPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() =>
      expect(screen.getByText(/GATE DA 2025 — Result Analysis/i)).toBeInTheDocument(),
    );
    expect(screen.getByText('0.33')).toBeInTheDocument(); // 1 - 2/3 = 0.33
    fireEvent.click(screen.getByRole('button', { name: /Topic-wise/i }));
    expect(
      screen.getAllByText('Calculus & Optimization :: Convexity & Optimization').length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Convex optimization stationary condition')).toBeInTheDocument();

    // Switch Review filter to All Questions & filter by General Aptitude
    fireEvent.click(screen.getByRole('button', { name: 'All Questions' }));
    fireEvent.change(screen.getByLabelText('Filter review questions by subject'), {
      target: { value: 'General Aptitude' },
    });
    expect(screen.getByText('Synonym of lucid')).toBeInTheDocument();
    expect(screen.queryByText('Convex optimization stationary condition')).not.toBeInTheDocument();
    unmount();

    // 2. Bookmarks page shows Q02 and reveals answer
    const bmRender = render(
      <MemoryRouter initialEntries={['/bookmarks']}>
        <Routes>
          <Route path="/bookmarks" element={<BookmarksPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() =>
      expect(screen.getByText('Convex optimization stationary condition')).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole('button', { name: /Reveal Answer/i }));
    expect(screen.getByText(/Answer:/i)).toBeInTheDocument();
    bmRender.unmount();

    // 3. History page renders trend chart and deletes attempt cleanly
    render(
      <MemoryRouter initialEntries={['/history']}>
        <Routes>
          <Route path="/history" element={<HistoryPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByLabelText('Attempt score trend chart')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Delete attempt att-sample-1'));
    expect(screen.getByText('No saved attempts yet')).toBeInTheDocument();
  });
});
