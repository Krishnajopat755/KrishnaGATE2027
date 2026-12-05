import { describe, expect, it } from 'vitest';
import type { PaperData, Question, QuestionResponse } from '../types/gate';
import {
  computeAttemptResult,
  createEmptyResponse,
  evaluateQuestionResponse,
  formatAnswerKeyDisplay,
  isResponseCorrect,
} from './scoring';

function makeQuestion(overrides: Partial<Question>): Question {
  return {
    id: 'DA-2026-Q01',
    number: 1,
    section: 'DA',
    type: 'MCQ',
    marks: 1,
    text: 'Sample question',
    imageUrl: '/data/images/DA-2026/q01.png',
    hasVisual: false,
    options: [
      { label: 'A', text: '1', imageUrl: null },
      { label: 'B', text: '2', imageUrl: null },
      { label: 'C', text: '3', imageUrl: null },
      { label: 'D', text: '4', imageUrl: null },
    ],
    answer: { isMTA: false, raw: 'A', mcq: ['A'] },
    subject: 'Machine Learning',
    topic: 'Linear Regression',
    autoTagged: true,
    parseConfidence: 0.95,
    ...overrides,
  };
}

describe('GATE scoring utilities', () => {
  it('evaluates 1-mark and 2-mark MCQ correct and negative marking', () => {
    const q1 = makeQuestion({ id: 'q1', marks: 1, answer: { isMTA: false, raw: 'B', mcq: ['B'] } });
    const q2 = makeQuestion({ id: 'q2', marks: 2, answer: { isMTA: false, raw: 'C OR D', mcq: ['C', 'D'] } });

    const r1Wrong: QuestionResponse = {
      ...createEmptyResponse('q1'),
      checked: true,
      selectedOptions: ['A'],
    };
    const res1 = evaluateQuestionResponse(q1, r1Wrong);
    expect(res1.isCorrect).toBe(false);
    expect(res1.awardedMarks).toBeCloseTo(-1 / 3, 6);
    expect(res1.negativePenalty).toBeCloseTo(1 / 3, 6);

    const r2Right: QuestionResponse = {
      ...createEmptyResponse('q2'),
      checked: true,
      selectedOptions: ['D'],
    };
    const res2 = evaluateQuestionResponse(q2, r2Right);
    expect(res2.isCorrect).toBe(true);
    expect(res2.awardedMarks).toBe(2);

    const r2Wrong: QuestionResponse = {
      ...createEmptyResponse('q2'),
      checked: true,
      selectedOptions: ['A'],
    };
    expect(evaluateQuestionResponse(q2, r2Wrong).awardedMarks).toBeCloseTo(-2 / 3, 6);
  });

  it('requires exact match on MSQ with no partial or negative marks, and supports OR sets', () => {
    const msq = makeQuestion({
      id: 'msq1',
      type: 'MSQ',
      marks: 2,
      answer: {
        isMTA: false,
        raw: 'A, C, D or C, D',
        msq: [
          ['A', 'C', 'D'],
          ['C', 'D'],
        ],
      },
    });

    expect(isResponseCorrect(msq, ['D', 'C'], '')).toBe(true);
    expect(isResponseCorrect(msq, ['A', 'C', 'D'], '')).toBe(true);
    expect(isResponseCorrect(msq, ['A', 'C'], '')).toBe(false);

    const wrongResp: QuestionResponse = {
      ...createEmptyResponse('msq1'),
      checked: true,
      selectedOptions: ['A', 'C'],
    };
    const evalWrong = evaluateQuestionResponse(msq, wrongResp);
    expect(evalWrong.isCorrect).toBe(false);
    expect(evalWrong.awardedMarks).toBe(0);
    expect(evalWrong.negativePenalty).toBe(0);
  });

  it('evaluates NAT ranges inclusively including negative ranges and OR ranges, with 0 negative marks', () => {
    const nat = makeQuestion({
      id: 'nat1',
      type: 'NAT',
      marks: 2,
      options: [],
      answer: {
        isMTA: false,
        raw: '-2.1 to -1.9 OR 8.90 to 9.10',
        nat: [
          { min: -2.1, max: -1.9 },
          { min: 8.9, max: 9.1 },
        ],
      },
    });

    expect(isResponseCorrect(nat, [], '-2.0')).toBe(true);
    expect(isResponseCorrect(nat, [], '8.90')).toBe(true);
    expect(isResponseCorrect(nat, [], '9.10')).toBe(true);
    expect(isResponseCorrect(nat, [], '8.89')).toBe(false);
    expect(isResponseCorrect(nat, [], 'abc')).toBe(false);

    const wrongNat: QuestionResponse = {
      ...createEmptyResponse('nat1'),
      checked: true,
      natValue: '15',
    };
    const evalNat = evaluateQuestionResponse(nat, wrongNat);
    expect(evalNat.awardedMarks).toBe(0);
    expect(evalNat.negativePenalty).toBe(0);
  });

  it('awards full marks to all candidates on MTA questions even when skipped', () => {
    const mtaQ = makeQuestion({
      id: 'mta',
      number: 59,
      section: 'DA',
      marks: 2,
      answer: { isMTA: true, raw: 'MTA' },
    });
    const gaQ = makeQuestion({
      id: 'ga1',
      number: 1,
      section: 'GA',
      marks: 1,
      subject: 'General Aptitude',
      topic: 'Verbal',
      answer: { isMTA: false, raw: 'B', mcq: ['B'] },
    });

    const paper: PaperData = {
      id: 'DA-2024',
      paper: 'DA',
      paperName: 'Data Science & AI',
      year: 2024,
      hasAnswerKey: true,
      totalMarks: 3,
      questionCount: 2,
      sections: ['GA', 'DA'],
      questions: [gaQ, mtaQ],
    };

    const responses: Record<string, QuestionResponse> = {
      ga1: { ...createEmptyResponse('ga1'), visited: true, checked: true, selectedOptions: ['A'] },
      mta: createEmptyResponse('mta'), // unattempted/skipped!
    };

    const result = computeAttemptResult(paper, responses);
    expect(result.mtaCount).toBe(1);
    expect(result.mtaMarksAwarded).toBe(2);
    expect(result.totalScore).toBeCloseTo(2 - 1 / 3, 5);
    expect(result.negativeMarksLost).toBeCloseTo(1 / 3, 5);
    expect(result.sectionScores).toHaveLength(2);
    expect(formatAnswerKeyDisplay(mtaQ.answer, 'MCQ')).toContain('MTA');
  });

  it('tracks saved vs skipped counts without right/wrong scoring when hasAnswerKey is false', () => {
    const uq1 = makeQuestion({ id: 'CS-2006-Q01', number: 1, section: 'CS', answer: null });
    const uq2 = makeQuestion({ id: 'CS-2006-Q02', number: 2, section: 'CS', answer: null });
    const unkeyedPaper: PaperData = {
      id: 'CS-2006',
      paper: 'CS',
      paperName: 'Computer Science & IT',
      year: 2006,
      hasAnswerKey: false,
      totalMarks: 2,
      questionCount: 2,
      sections: ['CS'],
      questions: [uq1, uq2],
    };

    const responses: Record<string, QuestionResponse> = {
      'CS-2006-Q01': {
        ...createEmptyResponse('CS-2006-Q01'),
        visited: true,
        checked: true,
        selectedOptions: ['A'],
      },
      'CS-2006-Q02': createEmptyResponse('CS-2006-Q02'),
    };

    const result = computeAttemptResult(unkeyedPaper, responses);
    expect(result.hasAnswerKey).toBe(false);
    expect(result.attempted).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.correct).toBe(0);
    expect(result.wrong).toBe(0);
    expect(result.totalScore).toBe(0);
    expect(formatAnswerKeyDisplay(null, 'MCQ')).toBe('No official key');
  });
});
