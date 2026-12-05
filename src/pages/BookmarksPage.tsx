import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bookmark, Eye, EyeOff, Filter, Trash2 } from 'lucide-react';
import type { BookmarkItem, PaperData, Question } from '../types/gate';
import { fetchPaperData } from '../utils/papers';
import { formatAnswerKeyDisplay } from '../utils/scoring';
import { loadBookmarks, removeBookmark } from '../utils/storage';
import { formatDateTime, resolveDataUrl } from '../utils/assets';
import { MathText } from '../components/MathText';

export const BookmarksPage: React.FC = () => {
  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([]);
  const [papersById, setPapersById] = useState<Record<string, PaperData>>({});
  const [subjectFilter, setSubjectFilter] = useState<string>('ALL');
  const [revealedMap, setRevealedMap] = useState<Record<string, boolean>>({});
  const [showImageMap, setShowImageMap] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const list = loadBookmarks();
    setBookmarks(list);
    const uniquePaperIds = Array.from(new Set(list.map((b) => b.paperId)));
    Promise.all(
      uniquePaperIds.map(async (pid) => {
        try {
          const data = await fetchPaperData(pid);
          return [pid, data] as const;
        } catch {
          return null;
        }
      }),
    ).then((entries) => {
      const next: Record<string, PaperData> = {};
      for (const entry of entries) {
        if (entry) next[entry[0]] = entry[1];
      }
      setPapersById(next);
    });
  }, []);

  const subjects = useMemo(() => {
    return Array.from(new Set(bookmarks.map((b) => b.subject))).sort();
  }, [bookmarks]);

  const filtered = useMemo(() => {
    if (subjectFilter === 'ALL') return bookmarks;
    return bookmarks.filter((b) => b.subject === subjectFilter);
  }, [bookmarks, subjectFilter]);

  const handleRemove = (questionId: string) => {
    setBookmarks(removeBookmark(questionId));
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Bookmarked Questions
          </h1>
          <p className="text-sm text-slate-500">
            Questions you starred during tests remain saved here across attempts.
          </p>
        </div>

        {subjects.length > 0 && (
          <div className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
            <Filter className="h-4 w-4 text-slate-500" />
            <select
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              className="bg-transparent text-sm font-medium text-slate-700 focus:outline-none"
              aria-label="Filter bookmarks by subject"
            >
              <option value="ALL">All Subjects ({bookmarks.length})</option>
              {subjects.map((sub) => (
                <option key={sub} value={sub}>
                  {sub}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center shadow-sm">
          <Bookmark className="mx-auto h-10 w-10 text-slate-300" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">
            No bookmarked questions yet
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            Click the Bookmark star on any question while practicing or reviewing results.
          </p>
          <Link
            to="/"
            className="mt-5 inline-flex items-center rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Go to Papers
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((item) => {
            const paper = papersById[item.paperId];
            const question: Question | undefined = paper?.questions.find(
              (q) => q.id === item.questionId,
            );
            const revealed = Boolean(revealedMap[item.questionId]);
            const showImg =
              Boolean(question?.hasVisual) ||
              !question?.text?.trim() ||
              Boolean(showImageMap[item.questionId]);

            return (
              <article
                key={item.questionId}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-indigo-600 px-2.5 py-0.5 text-xs font-bold text-white">
                      {item.paper} {item.year} · Q.{item.number}
                    </span>
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                      {item.section}
                      {question ? ` · ${question.type} · ${question.marks}M` : ''}
                    </span>
                    <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">
                      {question?.subject ?? item.subject} — {question?.topic ?? item.topic}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-400">
                      Saved {formatDateTime(item.addedAt)}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemove(item.questionId)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Remove
                    </button>
                  </div>
                </div>

                {question ? (
                  <div className="mt-4 space-y-4">
                    {question.text && <MathText text={question.text} className="text-sm" />}

                    {!question.hasVisual && question.imageUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          setShowImageMap((prev) => ({
                            ...prev,
                            [item.questionId]: !prev[item.questionId],
                          }))
                        }
                        className="text-xs font-medium text-indigo-600 hover:underline"
                      >
                        {showImg ? 'Hide Original PDF Image' : 'Show Original PDF Image'}
                      </button>
                    )}

                    {showImg && question.imageUrl && (
                      <img
                        src={resolveDataUrl(question.imageUrl)}
                        alt={`Q.${question.number} PDF crop`}
                        className="max-h-96 rounded-lg border border-slate-200 bg-white p-1.5"
                      />
                    )}

                    {question.options.length > 0 && (
                      <div className="grid gap-2 sm:grid-cols-2">
                        {question.options.map((opt) => (
                          <div
                            key={opt.label}
                            className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 text-xs"
                          >
                            <span className="font-bold text-slate-700">({opt.label})</span>
                            <div className="min-w-0 flex-1 space-y-1">
                              {opt.text && <MathText text={opt.text} className="text-xs" />}
                              {opt.imageUrl && (
                                <img
                                  src={resolveDataUrl(opt.imageUrl)}
                                  alt={`Option ${opt.label}`}
                                  className="max-h-24 rounded border border-slate-200 bg-white p-0.5"
                                />
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {question.answer ? (
                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        <button
                          type="button"
                          onClick={() =>
                            setRevealedMap((prev) => ({
                              ...prev,
                              [item.questionId]: !prev[item.questionId],
                            }))
                          }
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          {revealed ? (
                            <>
                              <EyeOff className="h-3.5 w-3.5" />
                              Hide Answer
                            </>
                          ) : (
                            <>
                              <Eye className="h-3.5 w-3.5" />
                              Reveal Answer
                            </>
                          )}
                        </button>

                        {revealed && (
                          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 text-xs font-semibold text-emerald-900">
                            Answer:{' '}
                            <span className="font-mono">
                              {formatAnswerKeyDisplay(question.answer, question.type)}
                            </span>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="text-xs font-medium text-sky-700">
                        This paper has no official answer key.
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="mt-3 text-xs text-slate-500">Loading question content...</p>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
