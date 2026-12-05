import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { PaperData, PapersManifest } from '../types/gate';
import { HomePage } from './HomePage';
import { TestPage } from './TestPage';
import { ResultsPage } from './ResultsPage';
import { BookmarksPage } from './BookmarksPage';
import { HistoryPage } from './HistoryPage';

const samplePaper: PaperData = {
  id: 'DA-2026',
  paper: 'DA',
  paperName: 'Data Science & Artificial Intelligence',
  year: 2026,
  hasAnswerKey: true,
  totalMarks: 5,
  questionCount: 3,
  sections: ['GA', 'DA'],
  questions: [
    {
      id: 'DA-2026-Q01',
      number: 1,
      section: 'GA',
      type: 'MCQ',
      marks: 1,
      text: 'Choose option B.',
      imageUrl: '/data/images/DA-2026/q01.png',
      hasVisual: false,
      options: [
        { label: 'A', text: 'Alpha', imageUrl: null },
        { label: 'B', text: 'Beta', imageUrl: null },
        { label: 'C', text: 'Gamma', imageUrl: null },
        { label: 'D', text: 'Delta', imageUrl: null },
      ],
      answer: { isMTA: false, raw: 'B', mcq: ['B'] },
      subject: 'General Aptitude',
      topic: 'Verbal Aptitude',
      autoTagged: true,
      parseConfidence: 0.95,
    },
    {
      id: 'DA-2026-Q02',
      number: 2,
      section: 'DA',
      type: 'MSQ',
      marks: 2,
      text: 'Select A and C.',
      imageUrl: '/data/images/DA-2026/q02.png',
      hasVisual: true,
      options: [
        { label: 'A', text: 'Cond 1', imageUrl: null },
        { label: 'B', text: 'Cond 2', imageUrl: null },
        { label: 'C', text: 'Cond 3', imageUrl: null },
        { label: 'D', text: 'Cond 4', imageUrl: null },
      ],
      answer: { isMTA: false, raw: 'A;C', msq: [['A', 'C']] },
      subject: 'Machine Learning',
      topic: 'Linear & Logistic Regression',
      autoTagged: true,
      parseConfidence: 0.88,
    },
    {
      id: 'DA-2026-Q03',
      number: 3,
      section: 'DA',
      type: 'NAT',
      marks: 2,
      text: 'Compute trace between 8.9 and 9.1.',
      imageUrl: '/data/images/DA-2026/q03.png',
      hasVisual: false,
      options: [],
      answer: { isMTA: false, raw: '8.90 to 9.10', nat: [{ min: 8.9, max: 9.1 }] },
      subject: 'Linear Algebra',
      topic: 'Matrices, Determinants & Linear Systems',
      autoTagged: true,
      parseConfidence: 0.9,
    },
  ],
};

const sampleManifest: PapersManifest = {
  generatedAt: '2026-12-04T00:00:00Z',
  papers: [
    {
      id: 'DA-2026',
      paper: 'DA',
      paperName: 'Data Science & Artificial Intelligence',
      year: 2026,
      dataUrl: '/data/DA-2026.json',
      hasAnswerKey: true,
      questionCount: 3,
      totalMarks: 5,
      sections: ['GA', 'DA'],
      lowConfidenceCount: 0,
    },
  ],
};

function installMockFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('papers.json')) {
        return new Response(JSON.stringify(sampleManifest), { status: 200 });
      }
      if (url.includes('DA-2026.json')) {
        return new Response(JSON.stringify(samplePaper), { status: 200 });
      }
      if (url.includes('CS-2006.json')) {
        const unkeyedPaper: PaperData = {
          id: 'CS-2006',
          paper: 'CS',
          paperName: 'Computer Science & Information Technology',
          year: 2006,
          hasAnswerKey: false,
          totalMarks: 3,
          questionCount: 2,
          sections: ['CS'],
          questions: [
            {
              ...samplePaper.questions[0],
              id: 'CS-2006-Q01',
              number: 1,
              section: 'CS',
              answer: null,
            },
            {
              ...samplePaper.questions[2],
              id: 'CS-2006-Q02',
              number: 2,
              section: 'CS',
              answer: null,
            },
          ],
        };
        return new Response(JSON.stringify(unkeyedPaper), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    }),
  );
}

describe('End-to-end test flow UI', () => {
  beforeEach(() => {
    window.localStorage.clear();
    installMockFetch();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('runs MCQ instant check, MSQ check, NAT check, bookmark, and submits attempt to Results', async () => {
    render(
      <MemoryRouter initialEntries={['/test/DA-2026?fresh=1']}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/test/:paperId" element={<TestPage />} />
          <Route path="/results/:attemptId" element={<ResultsPage />} />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/bookmarks" element={<BookmarksPage />} />
        </Routes>
      </MemoryRouter>,
    );

    // Question 1: MCQ instant grading on wrong option A -> locks and reveals B
    await waitFor(() => expect(screen.getByText('Choose option B.')).toBeInTheDocument());
    expect(screen.getByLabelText('Remaining exam time')).toHaveTextContent('03:00:00');

    fireEvent.click(screen.getByText('Alpha').closest('button')!);
    expect(screen.getByText(/Incorrect/i)).toBeInTheDocument();
    expect(screen.getByText(/Correct Answer:/i)).toBeInTheDocument();

    // Bookmark Q1
    fireEvent.click(screen.getByLabelText('Bookmark question'));
    expect(screen.getByText('Bookmarked')).toBeInTheDocument();

    // Next -> Question 2: MSQ (hasVisual=true must render image immediately)
    fireEvent.click(screen.getByRole('button', { name: /Next/i }));
    await waitFor(() => expect(screen.getByText('Select A and C.')).toBeInTheDocument());
    expect(screen.getByAltText('GATE DA 2026 Question 2')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Cond 1').closest('button')!);
    fireEvent.click(screen.getByText('Cond 3').closest('button')!);
    fireEvent.click(screen.getByRole('button', { name: 'Check Answer' }));
    expect(screen.getByText(/Correct! \(\+2 marks\)/i)).toBeInTheDocument();

    // Mark Q3 for review & enter NAT in range
    fireEvent.click(screen.getByRole('button', { name: /Next/i }));
    await waitFor(() =>
      expect(screen.getByText('Compute trace between 8.9 and 9.1.')).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole('button', { name: /Mark for Review/i }));
    fireEvent.change(screen.getByPlaceholderText(/Enter numeric value/i), {
      target: { value: '9.05' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check Answer' }));
    expect(screen.getByText(/Correct! \(\+2 marks\)/i)).toBeInTheDocument();

    // End test modal -> confirm
    fireEvent.click(screen.getByRole('button', { name: /End Test/i }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Answered3');
    expect(screen.getByRole('dialog')).toHaveTextContent('Unanswered0');
    expect(screen.getByRole('dialog')).toHaveTextContent('Marked1');

    fireEvent.click(screen.getByRole('button', { name: /Submit & View Results/i }));

    await waitFor(() =>
      expect(screen.getByText(/GATE DA 2026 — Result Analysis/i)).toBeInTheDocument(),
    );
    // Score = -1/3 + 2 + 2 = 3.67 / 5
    expect(screen.getByText('3.67')).toBeInTheDocument();
  });

  it('handles unkeyed papers by saving and continuing without showing correct or wrong verdicts', async () => {
    render(
      <MemoryRouter initialEntries={['/test/CS-2006?fresh=1']}>
        <Routes>
          <Route path="/test/:paperId" element={<TestPage />} />
          <Route path="/results/:attemptId" element={<ResultsPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByText('Choose option B.')).toBeInTheDocument());
    expect(screen.getByText(/No Key Mode/i)).toBeInTheDocument();

    // Selecting MCQ option saves without right/wrong grading or answer reveal
    fireEvent.click(screen.getByText('Alpha').closest('button')!);
    expect(screen.queryByText(/Incorrect/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Correct!/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Correct Answer:/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Save & Continue/i }));
    await waitFor(() =>
      expect(screen.getByText('Compute trace between 8.9 and 9.1.')).toBeInTheDocument(),
    );

    fireEvent.change(screen.getByPlaceholderText(/Enter numeric value/i), {
      target: { value: '12.5' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save & Continue/i }));

    fireEvent.click(screen.getByRole('button', { name: /End Test/i }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Saved2');
    fireEvent.click(screen.getByRole('button', { name: /Submit & View Results/i }));

    await waitFor(() =>
      expect(screen.getByText(/GATE CS 2006 — Practice Summary/i)).toBeInTheDocument(),
    );
    expect(screen.getByText('2 / 2')).toBeInTheDocument();
    expect(screen.queryByText(/Correct Answer:/i)).not.toBeInTheDocument();
  });
});
