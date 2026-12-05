import React from 'react';
import { AlertTriangle, CheckCircle2, HelpCircle, Flag, X } from 'lucide-react';

interface ConfirmEndModalProps {
  open: boolean;
  answeredCount: number;
  unansweredCount: number;
  markedCount: number;
  totalQuestions: number;
  hasAnswerKey?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export const ConfirmEndModal: React.FC<ConfirmEndModalProps> = ({
  open,
  answeredCount,
  unansweredCount,
  markedCount,
  totalQuestions,
  hasAnswerKey = true,
  onCancel,
  onConfirm,
}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="end-test-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-50 text-amber-600">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <h2 id="end-test-title" className="text-lg font-semibold text-slate-900">
                End Test &amp; Submit Attempt?
              </h2>
              <p className="text-sm text-slate-500">
                Unattempted questions will be counted as skipped.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            aria-label="Close modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 grid grid-cols-3 gap-3">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-center">
            <div className="flex items-center justify-center gap-1 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {hasAnswerKey ? 'Answered' : 'Saved'}
            </div>
            <div className="mt-1 text-2xl font-bold text-emerald-900">{answeredCount}</div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-center">
            <div className="flex items-center justify-center gap-1 text-xs font-medium text-slate-600">
              <HelpCircle className="h-3.5 w-3.5" />
              Unanswered
            </div>
            <div className="mt-1 text-2xl font-bold text-slate-900">{unansweredCount}</div>
          </div>

          <div className="rounded-xl border border-purple-200 bg-purple-50/70 p-3 text-center">
            <div className="flex items-center justify-center gap-1 text-xs font-medium text-purple-700">
              <Flag className="h-3.5 w-3.5" />
              Marked
            </div>
            <div className="mt-1 text-2xl font-bold text-purple-900">{markedCount}</div>
          </div>
        </div>

        <p className="mt-4 text-xs text-slate-500">
          Total questions in paper: <span className="font-semibold text-slate-700">{totalQuestions}</span>.{' '}
          {hasAnswerKey
            ? 'Once submitted, this attempt is saved to your local Attempt History and your result breakdown opens immediately.'
            : 'This paper has no official answer key. Your saved responses will be stored in Attempt History without right/wrong grading.'}
        </p>

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Resume Test
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-rose-700"
          >
            Submit &amp; View Results
          </button>
        </div>
      </div>
    </div>
  );
};
