/**
 * Editable GATE scoring and exam configuration constants.
 * Modify these rules here to customize evaluation across all papers.
 */

export const EXAM_DURATION_SECONDS = 3 * 60 * 60; // 3 hours (10,800 seconds)

export const LOW_CONFIDENCE_THRESHOLD = 0.75;

export const NAT_FLOAT_TOLERANCE = 1e-9;

export const SCORING_RULES = {
  /** Negative penalty fraction applied to wrong MCQs (negative value is subtracted, or stored positive magnitude here). */
  MCQ_NEGATIVE_PENALTY_BY_MARKS: {
    1: 1 / 3,
    2: 2 / 3,
  } as Record<number, number>,

  /** Fallback fraction if a paper ever introduces a non-standard MCQ mark weight. */
  DEFAULT_MCQ_NEGATIVE_FRACTION: 1 / 3,

  /** MSQ: full marks only if the selected option set matches one valid answer set exactly; 0 partial, 0 negative. */
  MSQ_NEGATIVE_PENALTY: 0,
  MSQ_PARTIAL_CREDIT: false,

  /** NAT: no negative marking for wrong numeric responses. */
  NAT_NEGATIVE_PENALTY: 0,

  /** MTA (Marks to All): everyone receives full positive marks regardless of attempt state. */
  MTA_AWARDS_FULL_MARKS_TO_ALL: true,
} as const;

export const DEFAULT_PAPER_NAME_MAP: Record<string, string> = {
  DA: 'Data Science & Artificial Intelligence',
  CS: 'Computer Science & Information Technology',
  EC: 'Electronics & Communication Engineering',
  EE: 'Electrical Engineering',
  ME: 'Mechanical Engineering',
};
