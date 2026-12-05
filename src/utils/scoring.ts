import {
  NAT_FLOAT_TOLERANCE,
  SCORING_RULES,
} from '../config/scoring';
import type {
  AnswerKey,
  AttemptResultSummary,
  BreakdownRow,
  PaperData,
  Question,
  QuestionResponse,
  SectionScoreSummary,
} from '../types/gate';

export function createEmptyResponse(questionId: string): QuestionResponse {
  return {
    questionId,
    visited: false,
    markedForReview: false,
    checked: false,
    selectedOptions: [],
    natValue: '',
    isCorrect: null,
    awardedMarks: 0,
  };
}

export function normalizeOptionList(options: string[]): string[] {
  return Array.from(
    new Set(
      options
        .map((opt) => opt.trim().toUpperCase())
        .filter((opt) => opt.length > 0),
    ),
  ).sort();
}

export function getMcqNegativePenalty(marks: number): number {
  const configured = SCORING_RULES.MCQ_NEGATIVE_PENALTY_BY_MARKS[marks];
  if (typeof configured === 'number') {
    return configured;
  }
  return marks * SCORING_RULES.DEFAULT_MCQ_NEGATIVE_FRACTION;
}

export function isResponseCorrect(
  question: Question,
  selectedOptions: string[],
  natValue: string,
): boolean {
  const { answer, type } = question;
  if (!answer) {
    return false;
  }
  if (answer.isMTA) {
    return true;
  }

  if (type === 'MCQ') {
    const picked = normalizeOptionList(selectedOptions);
    if (picked.length !== 1) return false;
    const valid = normalizeOptionList(answer.mcq ?? []);
    return valid.includes(picked[0]);
  }

  if (type === 'MSQ') {
    const picked = normalizeOptionList(selectedOptions);
    if (picked.length === 0) return false;
    const validSets = answer.msq ?? [];
    return validSets.some((validSet) => {
      const normalizedSet = normalizeOptionList(validSet);
      return (
        normalizedSet.length === picked.length &&
        normalizedSet.every((item, idx) => item === picked[idx])
      );
    });
  }

  // NAT
  const trimmed = natValue.trim();
  if (!trimmed) return false;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return false;

  const ranges = answer.nat ?? [];
  return ranges.some(
    ({ min, max }) =>
      parsed >= min - NAT_FLOAT_TOLERANCE &&
      parsed <= max + NAT_FLOAT_TOLERANCE,
  );
}

export function evaluateQuestionResponse(
  question: Question,
  response: QuestionResponse | undefined,
  hasAnswerKey = true,
): {
  attempted: boolean;
  isCorrect: boolean | null;
  awardedMarks: number;
  negativePenalty: number;
} {
  const checked = Boolean(response?.checked);

  if (!hasAnswerKey || !question.answer) {
    return {
      attempted: checked,
      isCorrect: null,
      awardedMarks: 0,
      negativePenalty: 0,
    };
  }

  const isMta = Boolean(question.answer.isMTA);

  if (!checked) {
    const mtaMarks =
      isMta && SCORING_RULES.MTA_AWARDS_FULL_MARKS_TO_ALL ? question.marks : 0;
    return {
      attempted: false,
      isCorrect: isMta && SCORING_RULES.MTA_AWARDS_FULL_MARKS_TO_ALL ? true : false,
      awardedMarks: mtaMarks,
      negativePenalty: 0,
    };
  }

  if (isMta && SCORING_RULES.MTA_AWARDS_FULL_MARKS_TO_ALL) {
    return {
      attempted: true,
      isCorrect: true,
      awardedMarks: question.marks,
      negativePenalty: 0,
    };
  }

  const correct = isResponseCorrect(
    question,
    response?.selectedOptions ?? [],
    response?.natValue ?? '',
  );

  if (correct) {
    return {
      attempted: true,
      isCorrect: true,
      awardedMarks: question.marks,
      negativePenalty: 0,
    };
  }

  let penalty = 0;
  if (question.type === 'MCQ') {
    penalty = getMcqNegativePenalty(question.marks);
  } else if (question.type === 'MSQ') {
    penalty = SCORING_RULES.MSQ_NEGATIVE_PENALTY;
  } else {
    penalty = SCORING_RULES.NAT_NEGATIVE_PENALTY;
  }

  return {
    attempted: true,
    isCorrect: false,
    awardedMarks: penalty === 0 ? 0 : -penalty,
    negativePenalty: penalty,
  };
}

export function formatAnswerKeyDisplay(
  answer: AnswerKey | null | undefined,
  type: Question['type'],
): string {
  if (!answer) {
    return 'No official key';
  }
  if (answer.isMTA) {
    return 'MTA (Marks to All)';
  }
  if (type === 'MCQ') {
    const opts = normalizeOptionList(answer.mcq ?? []);
    return opts.length > 0 ? opts.join(' or ') : answer.raw || '—';
  }
  if (type === 'MSQ') {
    const sets = answer.msq ?? [];
    if (sets.length > 0) {
      return sets.map((s) => normalizeOptionList(s).join(', ')).join('  OR  ');
    }
    return answer.raw || '—';
  }
  const ranges = answer.nat ?? [];
  if (ranges.length > 0) {
    return ranges
      .map(({ min, max }) => (min === max ? `${min}` : `${min} to ${max}`))
      .join('  OR  ');
  }
  return answer.raw || '—';
}

export function formatMarks(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  if (Object.is(rounded, -0)) return '0';
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}

interface Accumulator {
  questions: number;
  attempted: number;
  correct: number;
  wrong: number;
  skipped: number;
  mtaCount: number;
  marksObtained: number;
  maxMarks: number;
  marksLostToNegative: number;
}

function createAccumulator(): Accumulator {
  return {
    questions: 0,
    attempted: 0,
    correct: 0,
    wrong: 0,
    skipped: 0,
    mtaCount: 0,
    marksObtained: 0,
    maxMarks: 0,
    marksLostToNegative: 0,
  };
}

function finalizeBreakdown(
  map: Map<string, Accumulator>,
  sortOrder?: string[],
): BreakdownRow[] {
  const keys = Array.from(map.keys());
  keys.sort((a, b) => {
    if (sortOrder) {
      const ia = sortOrder.indexOf(a);
      const ib = sortOrder.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
    }
    return b.localeCompare(a) === 0 ? 0 : (map.get(b)!.questions - map.get(a)!.questions) || a.localeCompare(b);
  });

  return keys.map((name) => {
    const acc = map.get(name)!;
    const accuracy =
      acc.attempted > 0 ? Math.round((acc.correct / acc.attempted) * 1000) / 10 : 0;
    return {
      name,
      questions: acc.questions,
      attempted: acc.attempted,
      correct: acc.correct,
      wrong: acc.wrong,
      skipped: acc.skipped,
      mtaCount: acc.mtaCount,
      marksObtained: Math.round(acc.marksObtained * 1e6) / 1e6,
      maxMarks: acc.maxMarks,
      marksLostToNegative: Math.round(acc.marksLostToNegative * 1e6) / 1e6,
      accuracy,
    };
  });
}

export function computeAttemptResult(
  paper: PaperData,
  responses: Record<string, QuestionResponse>,
): AttemptResultSummary {
  const hasAnswerKey = paper.hasAnswerKey !== false;
  let totalScore = 0;
  let maxMarks = 0;
  let attempted = 0;
  let correct = 0;
  let wrong = 0;
  let skipped = 0;
  let mtaCount = 0;
  let mtaMarksAwarded = 0;
  let negativeMarksLost = 0;

  const sectionMap = new Map<string, Accumulator>();
  const subjectMap = new Map<string, Accumulator>();
  const topicMap = new Map<string, Accumulator>();

  for (const question of paper.questions) {
    const resp = responses[question.id];
    const evalResult = evaluateQuestionResponse(
      question,
      resp,
      hasAnswerKey && Boolean(question.answer),
    );
    const isMta = hasAnswerKey && Boolean(question.answer?.isMTA);

    maxMarks += question.marks;
    totalScore += evalResult.awardedMarks;
    negativeMarksLost += evalResult.negativePenalty;

    if (isMta) {
      mtaCount += 1;
      if (SCORING_RULES.MTA_AWARDS_FULL_MARKS_TO_ALL) {
        mtaMarksAwarded += question.marks;
      }
    }

    if (evalResult.attempted) {
      attempted += 1;
      if (hasAnswerKey && evalResult.isCorrect !== null) {
        if (evalResult.isCorrect) {
          correct += 1;
        } else {
          wrong += 1;
        }
      }
    } else {
      skipped += 1;
    }

    const buckets: [Map<string, Accumulator>, string][] = [
      [sectionMap, question.section || 'Core'],
      [subjectMap, question.subject || 'Uncategorized'],
      [topicMap, `${question.subject || 'General'} :: ${question.topic || 'General'}`],
    ];

    for (const [map, key] of buckets) {
      let acc = map.get(key);
      if (!acc) {
        acc = createAccumulator();
        map.set(key, acc);
      }
      acc.questions += 1;
      acc.maxMarks += question.marks;
      acc.marksObtained += evalResult.awardedMarks;
      acc.marksLostToNegative += evalResult.negativePenalty;
      if (isMta) acc.mtaCount += 1;
      if (evalResult.attempted) {
        acc.attempted += 1;
        if (hasAnswerKey && evalResult.isCorrect !== null) {
          if (evalResult.isCorrect) {
            acc.correct += 1;
          } else {
            acc.wrong += 1;
          }
        }
      } else {
        acc.skipped += 1;
      }
    }
  }

  const sectionRows = finalizeBreakdown(sectionMap, paper.sections);
  const sectionScores: SectionScoreSummary[] = sectionRows.map((row) => ({
    section: row.name,
    questions: row.questions,
    attempted: row.attempted,
    correct: row.correct,
    wrong: row.wrong,
    skipped: row.skipped,
    score: row.marksObtained,
    maxMarks: row.maxMarks,
    accuracy: row.accuracy,
  }));

  return {
    hasAnswerKey,
    totalScore: Math.round(totalScore * 1e6) / 1e6,
    maxMarks,
    totalQuestions: paper.questions.length,
    attempted,
    correct,
    wrong,
    skipped,
    mtaCount,
    mtaMarksAwarded,
    negativeMarksLost: Math.round(negativeMarksLost * 1e6) / 1e6,
    accuracy:
      hasAnswerKey && attempted > 0
        ? Math.round((correct / attempted) * 1000) / 10
        : 0,
    sectionScores,
    subjectBreakdown: finalizeBreakdown(subjectMap),
    topicBreakdown: finalizeBreakdown(topicMap),
  };
}
