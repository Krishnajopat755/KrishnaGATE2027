import React from 'react';
import type { Question, QuestionResponse } from '../types/gate';

interface QuestionPaletteProps {
  questions: Question[];
  sections: string[];
  activeSection: string;
  onSelectSection: (section: string) => void;
  currentIndex: number;
  onJumpToQuestion: (globalIndex: number) => void;
  responses: Record<string, QuestionResponse>;
  hasAnswerKey?: boolean;
}

export const QuestionPalette: React.FC<QuestionPaletteProps> = ({
  questions,
  sections,
  activeSection,
  onSelectSection,
  currentIndex,
  onJumpToQuestion,
  responses,
  hasAnswerKey = true,
}) => {
  const indexedQuestions = questions
    .map((question, globalIndex) => ({ question, globalIndex }))
    .filter(({ question }) => !activeSection || question.section === activeSection);

  const getBadgeStyle = (q: Question, isCurrent: boolean) => {
    const resp = responses[q.id];
    const baseRing = isCurrent ? 'ring-2 ring-indigo-600 ring-offset-1' : '';

    if (resp?.markedForReview && !resp.checked) {
      return `bg-purple-600 text-white border-purple-700 ${baseRing}`;
    }
    if (resp?.checked) {
      if (!hasAnswerKey || resp.isCorrect === null) {
        return `bg-sky-600 text-white border-sky-700 ${baseRing}`;
      }
      if (resp.isCorrect) {
        return `bg-emerald-600 text-white border-emerald-700 ${baseRing}`;
      }
      return `bg-rose-600 text-white border-rose-700 ${baseRing}`;
    }
    if (resp?.visited) {
      return `bg-amber-50 text-amber-900 border-amber-300 ${baseRing}`;
    }
    return `bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200 ${baseRing}`;
  };

  return (
    <aside className="flex flex-col rounded-2xl border border-slate-200 bg-white shadow-sm">
      {/* Section Tabs */}
      <div className="border-b border-slate-200 p-3">
        <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
          Question Palette
        </div>
        <div className="flex flex-wrap gap-1.5">
          {sections.map((sec) => {
            const countInSec = questions.filter((q) => q.section === sec).length;
            const active = activeSection === sec;
            return (
              <button
                key={sec}
                type="button"
                onClick={() => onSelectSection(sec)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {sec} ({countInSec})
              </button>
            );
          })}
        </div>
      </div>

      {/* Question Grid */}
      <div className="grid grid-cols-5 gap-2 p-3 sm:grid-cols-6 lg:grid-cols-5">
        {indexedQuestions.map(({ question, globalIndex }) => {
          const resp = responses[question.id];
          const isCurrent = globalIndex === currentIndex;
          const isMarkedAndChecked = Boolean(resp?.markedForReview && resp?.checked);
          return (
            <button
              key={question.id}
              type="button"
              onClick={() => onJumpToQuestion(globalIndex)}
              className={`relative flex h-10 items-center justify-center rounded-lg border text-sm font-semibold transition-all ${getBadgeStyle(
                question,
                isCurrent,
              )}`}
              title={`Q.${question.number} (${question.section} · ${question.type} · ${question.marks}M)`}
            >
              {question.number}
              {isMarkedAndChecked && (
                <span
                  className="absolute -right-1 -top-1 h-3 w-3 rounded-full border-2 border-white bg-purple-600"
                  title="Marked for review"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Legend */}
      <div className="border-t border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-600">
        <div className="grid grid-cols-2 gap-2">
          <div className="flex items-center gap-2">
            <span className="h-3.5 w-3.5 rounded border border-slate-300 bg-slate-100" />
            <span>Not visited</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="h-3.5 w-3.5 rounded border border-amber-300 bg-amber-50" />
            <span>Unanswered</span>
          </div>
          {hasAnswerKey ? (
            <>
              <div className="flex items-center gap-2">
                <span className="h-3.5 w-3.5 rounded bg-emerald-600" />
                <span>Correct</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="h-3.5 w-3.5 rounded bg-rose-600" />
                <span>Wrong</span>
              </div>
            </>
          ) : (
            <div className="col-span-2 flex items-center gap-2">
              <span className="h-3.5 w-3.5 rounded bg-sky-600" />
              <span>Saved answer</span>
            </div>
          )}
          <div className="col-span-2 flex items-center gap-2">
            <span className="h-3.5 w-3.5 rounded bg-purple-600" />
            <span>Marked for review</span>
          </div>
        </div>
      </div>
    </aside>
  );
};
