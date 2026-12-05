export type QuestionType = 'MCQ' | 'MSQ' | 'NAT';

export interface OptionItem {
  label: string;
  text: string;
  imageUrl: string | null;
}

export interface NatRange {
  min: number;
  max: number;
}

export interface AnswerKey {
  isMTA: boolean;
  raw: string;
  mcq?: string[];
  msq?: string[][];
  nat?: NatRange[];
}

export interface Question {
  id: string;
  number: number;
  section: string;
  type: QuestionType;
  marks: 1 | 2;
  text: string;
  imageUrl: string;
  hasVisual: boolean;
  options: OptionItem[];
  answer: AnswerKey | null;
  subject: string;
  topic: string;
  autoTagged: boolean;
  parseConfidence: number;
  confidenceReasons?: string[];
}

export interface VerificationSummary {
  questionCount: number;
  answerKeyCount: number;
  matchedCount: number;
  ocrUsedCount: number;
  lowConfidenceIds: string[];
  notes: string[];
}

export interface PaperData {
  id: string;
  paper: string;
  paperName: string;
  year: number;
  setLabel?: string;
  hasAnswerKey: boolean;
  session?: string;
  totalMarks: number;
  questionCount: number;
  sections: string[];
  verification?: VerificationSummary;
  questions: Question[];
}

export interface PaperIndexEntry {
  id: string;
  paper: string;
  paperName: string;
  year: number;
  setLabel?: string;
  hasAnswerKey: boolean;
  dataUrl: string;
  questionCount: number;
  totalMarks: number;
  sections: string[];
  lowConfidenceCount: number;
}

export interface PapersManifest {
  generatedAt: string;
  papers: PaperIndexEntry[];
}

export type QuestionPaletteState =
  | 'not_visited'
  | 'unanswered'
  | 'correct'
  | 'wrong'
  | 'marked';

export interface QuestionResponse {
  questionId: string;
  visited: boolean;
  markedForReview: boolean;
  checked: boolean;
  selectedOptions: string[];
  natValue: string;
  isCorrect: boolean | null;
  awardedMarks: number;
}

export interface ActiveTestSession {
  paperId: string;
  paper: string;
  paperName: string;
  year: number;
  setLabel?: string;
  hasAnswerKey?: boolean;
  startedAt: string;
  remainingSeconds: number;
  currentQuestionIndex: number;
  responses: Record<string, QuestionResponse>;
}

export interface BreakdownRow {
  name: string;
  questions: number;
  attempted: number;
  correct: number;
  wrong: number;
  skipped: number;
  mtaCount: number;
  marksObtained: number;
  maxMarks: number;
  marksLostToNegative: number;
  accuracy: number; // 0-100 percentage over attempted questions
}

export interface SectionScoreSummary {
  section: string;
  questions: number;
  attempted: number;
  correct: number;
  wrong: number;
  skipped: number;
  score: number;
  maxMarks: number;
  accuracy: number;
}

export interface AttemptResultSummary {
  hasAnswerKey: boolean;
  totalScore: number;
  maxMarks: number;
  totalQuestions: number;
  attempted: number;
  correct: number;
  wrong: number;
  skipped: number;
  mtaCount: number;
  mtaMarksAwarded: number;
  negativeMarksLost: number;
  accuracy: number;
  sectionScores: SectionScoreSummary[];
  subjectBreakdown: BreakdownRow[];
  topicBreakdown: BreakdownRow[];
}

export interface AttemptRecord {
  id: string;
  paperId: string;
  paper: string;
  paperName: string;
  year: number;
  setLabel?: string;
  hasAnswerKey?: boolean;
  startedAt: string;
  completedAt: string;
  timeTakenSeconds: number;
  autoSubmitted: boolean;
  summary: AttemptResultSummary;
  responses: Record<string, QuestionResponse>;
}

export interface BookmarkItem {
  questionId: string;
  paperId: string;
  paper: string;
  year: number;
  number: number;
  section: string;
  subject: string;
  topic: string;
  addedAt: string;
}

export interface ExportBundle {
  version: number;
  exportedAt: string;
  attempts: AttemptRecord[];
  bookmarks: BookmarkItem[];
}
