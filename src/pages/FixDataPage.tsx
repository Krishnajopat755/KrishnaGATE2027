import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { LOW_CONFIDENCE_THRESHOLD } from '../config/scoring';
import type {
  AnswerKey,
  NatRange,
  PaperData,
  PaperIndexEntry,
  Question,
  QuestionType,
} from '../types/gate';
import { fetchPaperData, fetchPapersManifest } from '../utils/papers';
import { formatAnswerKeyDisplay, normalizeOptionList } from '../utils/scoring';
import { isLocalEditorAvailable, resolveDataUrl } from '../utils/assets';
import { MathText } from '../components/MathText';

const SUBJECT_SUGGESTIONS = [
  'General Aptitude',
  'Probability & Statistics',
  'Linear Algebra',
  'Calculus & Optimization',
  'Programming, Data Structures & Algorithms',
  'Database Management & Warehousing',
  'Machine Learning',
  'Artificial Intelligence',
  'Discrete Mathematics',
  'Digital Logic',
  'Computer Organization & Architecture',
  'Theory of Computation',
  'Compiler Design',
  'Operating Systems',
  'Computer Networks',
  'Engineering Mathematics',
  'Network Theory',
  'Signals & Systems',
  'Electronic Devices',
  'Analog & Digital Circuits',
  'Control Systems',
  'Communications',
  'Electromagnetics',
  'Electrical Machines',
  'Power Systems',
  'Power Electronics',
  'Electrical & Electronic Measurements',
];

function parseAnswerInput(
  rawInput: string,
  type: QuestionType,
  isMTA: boolean,
): AnswerKey {
  const trimmed = rawInput.trim();
  if (isMTA || trimmed.toUpperCase() === 'MTA') {
    return { isMTA: true, raw: 'MTA' };
  }

  if (type === 'MCQ') {
    const parts = trimmed
      .split(/\s+or\s+|[,;/|]/i)
      .map((s) => s.trim().toUpperCase())
      .filter((s) => ['A', 'B', 'C', 'D'].includes(s));
    const mcq = normalizeOptionList(parts);
    return {
      isMTA: false,
      raw: mcq.join(' OR ') || trimmed,
      mcq,
    };
  }

  if (type === 'MSQ') {
    const setGroups = trimmed
      .split(/\s+or\s+/i)
      .map((grp) =>
        normalizeOptionList(
          grp
            .split(/[,;|\s]+/)
            .map((s) => s.trim().toUpperCase())
            .filter((s) => ['A', 'B', 'C', 'D'].includes(s)),
        ),
      )
      .filter((grp) => grp.length > 0);
    return {
      isMTA: false,
      raw: trimmed,
      msq: setGroups,
    };
  }

  // NAT
  const ranges: NatRange[] = [];
  for (const part of trimmed.split(/\s+or\s+/i)) {
    const clean = part.trim();
    const match = clean.match(/^(-?\d+(?:\.\d+)?)\s*(?:to|:)\s*(-?\d+(?:\.\d+)?)$/i);
    if (match) {
      const a = Number(match[1]);
      const b = Number(match[2]);
      if (Number.isFinite(a) && Number.isFinite(b)) {
        ranges.push({ min: Math.min(a, b), max: Math.max(a, b) });
      }
    } else {
      const single = Number(clean);
      if (clean !== '' && Number.isFinite(single)) {
        ranges.push({ min: single, max: single });
      }
    }
  }
  return {
    isMTA: false,
    raw: trimmed,
    nat: ranges,
  };
}

export const FixDataPage: React.FC = () => {
  const localAvailable = isLocalEditorAvailable();
  const [searchParams] = useSearchParams();

  const [manifest, setManifest] = useState<PaperIndexEntry[]>([]);
  const [selectedPaperId, setSelectedPaperId] = useState<string>('');
  const [paper, setPaper] = useState<PaperData | null>(null);
  const [selectedQuestionId, setSelectedQuestionId] = useState<string>('');
  const [filterMode, setFilterMode] = useState<'all' | 'low' | 'visual' | 'auto'>(
    searchParams.get('lowOnly') === '1' ? 'low' : 'all',
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saveBanner, setSaveBanner] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [answerDraft, setAnswerDraft] = useState('');

  useEffect(() => {
    if (!localAvailable) return;
    fetchPapersManifest()
      .then((list) => {
        setManifest(list);
        const paramPaper = searchParams.get('paper');
        const initial =
          list.find((p) => p.id === paramPaper)?.id ?? list[0]?.id ?? '';
        setSelectedPaperId(initial);
      })
      .catch((err) => {
        setSaveBanner({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Failed to load papers manifest',
        });
      });
  }, [localAvailable]);

  useEffect(() => {
    if (!localAvailable || !selectedPaperId) return;
    fetchPaperData(selectedPaperId)
      .then((loaded) => {
        setPaper(loaded);
        setDirty(false);
        setSaveBanner(null);
        const firstLow =
          filterMode === 'low'
            ? loaded.questions.find((q) => q.parseConfidence < LOW_CONFIDENCE_THRESHOLD)
            : loaded.questions[0];
        const firstQ = firstLow ?? loaded.questions[0];
        setSelectedQuestionId(firstQ?.id ?? '');
        if (firstQ) setAnswerDraft(firstQ.answer?.raw || '');
      })
      .catch((err) => {
        setSaveBanner({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Failed to load paper JSON',
        });
      });
  }, [localAvailable, selectedPaperId]);

  const filteredQuestions = useMemo(() => {
    if (!paper) return [];
    const qLower = searchQuery.trim().toLowerCase();
    return paper.questions.filter((q) => {
      if (filterMode === 'low' && q.parseConfidence >= LOW_CONFIDENCE_THRESHOLD) {
        return false;
      }
      if (filterMode === 'visual' && !q.hasVisual) return false;
      if (filterMode === 'auto' && !q.autoTagged) return false;
      if (!qLower) return true;
      return (
        String(q.number).includes(qLower) ||
        q.subject.toLowerCase().includes(qLower) ||
        q.topic.toLowerCase().includes(qLower) ||
        q.text.toLowerCase().includes(qLower)
      );
    });
  }, [paper, filterMode, searchQuery]);

  const activeQuestion = useMemo(
    () => paper?.questions.find((q) => q.id === selectedQuestionId) ?? null,
    [paper, selectedQuestionId],
  );

  useEffect(() => {
    if (activeQuestion) {
      setAnswerDraft(
        activeQuestion.answer
          ? activeQuestion.answer.raw ||
              formatAnswerKeyDisplay(activeQuestion.answer, activeQuestion.type)
          : '',
      );
    }
  }, [activeQuestion?.id]);

  const updateQuestion = (
    questionId: string,
    updater: (q: Question) => Question,
  ) => {
    setPaper((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        questions: prev.questions.map((q) => (q.id === questionId ? updater(q) : q)),
      };
    });
    setDirty(true);
    setSaveBanner(null);
  };

  const handleSaveToDisk = async () => {
    if (!paper) return;
    setSaving(true);
    setSaveBanner(null);

    const recomputedMarks = paper.questions.reduce((s, q) => s + Number(q.marks), 0);
    const hasAnyKey = paper.questions.some((q) => q.answer !== null);
    const updatedPaper: PaperData = {
      ...paper,
      hasAnswerKey: hasAnyKey,
      totalMarks: recomputedMarks,
      questionCount: paper.questions.length,
    };

    try {
      const res = await fetch('/__api/save-paper', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: `${paper.id}.json`,
          data: updatedPaper,
        }),
      });
      const payload = (await res.json()) as { ok?: boolean; error?: string; saved?: string };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || 'Local dev server save endpoint failed.');
      }
      setPaper(updatedPaper);
      setDirty(false);
      setSaveBanner({
        kind: 'success',
        text: `Saved public/data/${payload.saved} directly to disk.`,
      });
    } catch (err) {
      setSaveBanner({
        kind: 'error',
        text:
          err instanceof Error
            ? `${err.message} (You can use "Download JSON" below if running vite preview instead of npm run dev.)`
            : 'Save failed.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadJson = () => {
    if (!paper) return;
    const blob = new Blob([JSON.stringify(paper, null, 2) + '\n'], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${paper.id}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  if (!localAvailable) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16">
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-amber-900">
          <div className="flex items-center gap-2 font-bold">
            <ShieldAlert className="h-5 w-5" />
            Local-Only Tool
          </div>
          <p className="mt-2 text-sm">
            The <strong>Fix Data</strong> editor writes directly to local JSON files under{' '}
            <code>/public/data/</code> and is only enabled when running locally (
            <code>npm run dev</code>).
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 px-4 py-6 sm:px-6">
      {/* Header Toolbar */}
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:flex-row lg:items-center">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Fix Data — Local PDF Review Editor</h1>
          <p className="text-xs text-slate-500">
            Inspect cropped PDF renders beside parsed fields, verify LaTeX &amp; answer keys, and save directly to{' '}
            <code>public/data/</code>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={selectedPaperId}
            onChange={(e) => setSelectedPaperId(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800"
            aria-label="Select paper to edit"
          >
            {manifest.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id} ({p.questionCount} Qs · {p.lowConfidenceCount} low conf)
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleDownloadJson}
            disabled={!paper}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            Download JSON
          </button>

          <button
            type="button"
            onClick={handleSaveToDisk}
            disabled={!paper || saving}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50"
          >
            {saving ? (
              <RefreshCw className="h-4 w-4 animate-spin" />
            ) : (
              <Save className="h-4 w-4" />
            )}
            <span>{dirty ? 'Save Changes*' : 'Save Changes'}</span>
          </button>
        </div>
      </div>

      {saveBanner && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm ${
            saveBanner.kind === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          {saveBanner.kind === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0" />
          )}
          <span>{saveBanner.text}</span>
        </div>
      )}

      {paper && (
        <div className="grid gap-5 lg:grid-cols-[290px_1fr]">
          {/* Left sidebar: filter & question list */}
          <aside className="flex max-h-[calc(100vh-220px)] flex-col rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="space-y-2.5 border-b border-slate-200 p-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter Q#, subject, text..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs focus:border-indigo-500 focus:bg-white focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-1">
                {(
                  [
                    ['all', `All (${paper.questions.length})`],
                    [
                      'low',
                      `Low Conf (${
                        paper.questions.filter(
                          (q) => q.parseConfidence < LOW_CONFIDENCE_THRESHOLD,
                        ).length
                      })`,
                    ],
                    ['visual', 'Visuals'],
                    ['auto', 'Auto-tagged'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFilterMode(key)}
                    className={`rounded-lg px-2 py-1 text-[11px] font-semibold ${
                      filterMode === key
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 divide-y divide-slate-100 overflow-y-auto">
              {filteredQuestions.map((q) => {
                const selected = q.id === selectedQuestionId;
                const isLow = q.parseConfidence < LOW_CONFIDENCE_THRESHOLD;
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => setSelectedQuestionId(q.id)}
                    className={`flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors ${
                      selected ? 'bg-indigo-50 text-indigo-950' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-bold">
                        <span>Q.{q.number}</span>
                        <span className="rounded bg-slate-200/70 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                          {q.type} · {q.marks}M
                        </span>
                        {q.hasVisual && (
                          <span className="rounded bg-sky-100 px-1 py-0.5 text-[10px] font-semibold text-sky-800">
                            FIG
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-slate-500">
                        {q.subject}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${
                        isLow
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {Math.round(q.parseConfidence * 100)}%
                    </span>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Side-by-side workspace */}
          {activeQuestion ? (
            <div className="grid gap-5 xl:grid-cols-2">
              {/* Left: PDF Image Crop Reference */}
              <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      PDF Image Crop — Q.{activeQuestion.number} ({activeQuestion.section})
                    </h2>
                    <p className="text-xs text-slate-500">
                      Confidence: {Math.round(activeQuestion.parseConfidence * 100)}%
                      {activeQuestion.confidenceReasons?.length
                        ? ` · ${activeQuestion.confidenceReasons.join(', ')}`
                        : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      updateQuestion(activeQuestion.id, (q) => ({
                        ...q,
                        parseConfidence: 1.0,
                        confidenceReasons: [],
                        autoTagged: false,
                      }))
                    }
                    className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                  >
                    Mark Verified (100%)
                  </button>
                </div>

                {activeQuestion.imageUrl ? (
                  <div className="overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-2">
                    <img
                      src={resolveDataUrl(activeQuestion.imageUrl)}
                      alt={`PDF crop Q.${activeQuestion.number}`}
                      className="w-full rounded object-contain bg-white"
                    />
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-xs text-slate-400">
                    No imageUrl assigned.
                  </div>
                )}

                {activeQuestion.options.some((o) => o.imageUrl) && (
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-600">Option Images</div>
                    <div className="grid grid-cols-2 gap-2">
                      {activeQuestion.options
                        .filter((o) => o.imageUrl)
                        .map((o) => (
                          <div
                            key={o.label}
                            className="rounded-lg border border-slate-200 bg-slate-50 p-2"
                          >
                            <div className="mb-1 text-[11px] font-bold text-slate-600">
                              Option ({o.label})
                            </div>
                            <img
                              src={resolveDataUrl(o.imageUrl!)}
                              alt={`Opt ${o.label}`}
                              className="max-h-28 w-auto bg-white"
                            />
                          </div>
                        ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Right: Editable Fields & KaTeX Live Preview */}
              <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="grid gap-3 sm:grid-cols-4">
                  <label className="text-xs font-semibold text-slate-600">
                    Section
                    <input
                      type="text"
                      value={activeQuestion.section}
                      onChange={(e) =>
                        updateQuestion(activeQuestion.id, (q) => ({
                          ...q,
                          section: e.target.value,
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-medium text-slate-900"
                    />
                  </label>

                  <label className="text-xs font-semibold text-slate-600">
                    Type
                    <select
                      value={activeQuestion.type}
                      onChange={(e) => {
                        const nextType = e.target.value as QuestionType;
                        updateQuestion(activeQuestion.id, (q) => ({
                          ...q,
                          type: nextType,
                          options:
                            nextType === 'NAT'
                              ? []
                              : q.options.length === 4
                                ? q.options
                                : ['A', 'B', 'C', 'D'].map((label, idx) => ({
                                    label,
                                    text: q.options[idx]?.text ?? '',
                                    imageUrl: q.options[idx]?.imageUrl ?? null,
                                  })),
                          answer:
                            answerDraft.trim() || q.answer?.isMTA
                              ? parseAnswerInput(answerDraft, nextType, Boolean(q.answer?.isMTA))
                              : null,
                        }));
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-medium text-slate-900"
                    >
                      <option value="MCQ">MCQ</option>
                      <option value="MSQ">MSQ</option>
                      <option value="NAT">NAT</option>
                    </select>
                  </label>

                  <label className="text-xs font-semibold text-slate-600">
                    Marks
                    <select
                      value={activeQuestion.marks}
                      onChange={(e) =>
                        updateQuestion(activeQuestion.id, (q) => ({
                          ...q,
                          marks: Number(e.target.value) === 2 ? 2 : 1,
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-medium text-slate-900"
                    >
                      <option value={1}>1</option>
                      <option value={2}>2</option>
                    </select>
                  </label>

                  <label className="text-xs font-semibold text-slate-600">
                    Confidence (0–1)
                    <input
                      type="number"
                      min="0"
                      max="1"
                      step="0.05"
                      value={activeQuestion.parseConfidence}
                      onChange={(e) =>
                        updateQuestion(activeQuestion.id, (q) => ({
                          ...q,
                          parseConfidence: Math.min(
                            1,
                            Math.max(0, Number(e.target.value) || 0),
                          ),
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-sm text-slate-900"
                    />
                  </label>
                </div>

                {/* Subject & Topic */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-xs font-semibold text-slate-600">
                    Subject
                    <input
                      list="subject-suggestions"
                      type="text"
                      value={activeQuestion.subject}
                      onChange={(e) =>
                        updateQuestion(activeQuestion.id, (q) => ({
                          ...q,
                          subject: e.target.value,
                          autoTagged: false,
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900"
                    />
                    <datalist id="subject-suggestions">
                      {SUBJECT_SUGGESTIONS.map((s) => (
                        <option key={s} value={s} />
                      ))}
                    </datalist>
                  </label>

                  <label className="text-xs font-semibold text-slate-600">
                    Topic
                    <input
                      type="text"
                      value={activeQuestion.topic}
                      onChange={(e) =>
                        updateQuestion(activeQuestion.id, (q) => ({
                          ...q,
                          topic: e.target.value,
                          autoTagged: false,
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-5 text-xs text-slate-700">
                  <label className="inline-flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={activeQuestion.hasVisual}
                      onChange={(e) =>
                        updateQuestion(activeQuestion.id, (q) => ({
                          ...q,
                          hasVisual: e.target.checked,
                        }))
                      }
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    Always show PDF image in test (figure / table / heavy math)
                  </label>

                  <label className="inline-flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={activeQuestion.autoTagged}
                      onChange={(e) =>
                        updateQuestion(activeQuestion.id, (q) => ({
                          ...q,
                          autoTagged: e.target.checked,
                        }))
                      }
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    Auto-tagged
                  </label>
                </div>

                {/* Question Text + Live Preview */}
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-600">
                    Question Text (supports KaTeX <code>$...$</code> / <code>$$...$$</code> and <code>```code```</code>)
                    <textarea
                      rows={6}
                      value={activeQuestion.text}
                      onChange={(e) =>
                        updateQuestion(activeQuestion.id, (q) => ({
                          ...q,
                          text: e.target.value,
                        }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 p-3 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </label>
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                    <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      KaTeX Preview
                    </div>
                    <MathText text={activeQuestion.text} className="text-sm" />
                  </div>
                </div>

                {/* Options Editor */}
                {activeQuestion.type !== 'NAT' && (
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-600">Options</div>
                    {activeQuestion.options.map((opt, idx) => (
                      <div key={opt.label} className="space-y-1">
                        <div className="flex items-start gap-2">
                          <span className="mt-2 w-6 text-center text-xs font-bold text-slate-600">
                            {opt.label}
                          </span>
                          <input
                            type="text"
                            value={opt.text}
                            onChange={(e) =>
                              updateQuestion(activeQuestion.id, (q) => {
                                const nextOpts = [...q.options];
                                nextOpts[idx] = { ...opt, text: e.target.value };
                                return { ...q, options: nextOpts };
                              })
                            }
                            className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs text-slate-900"
                          />
                        </div>
                        {opt.text && (
                          <div className="ml-8 rounded bg-slate-50 px-2.5 py-1 text-xs">
                            <MathText text={opt.text} className="text-xs" />
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Answer Key Editor */}
                <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-700">Answer Key</span>
                    <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-800">
                      <input
                        type="checkbox"
                        checked={Boolean(activeQuestion.answer?.isMTA)}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          const nextDraft = checked ? 'MTA' : '';
                          setAnswerDraft(nextDraft);
                          updateQuestion(activeQuestion.id, (q) => ({
                            ...q,
                            answer: checked ? parseAnswerInput(nextDraft, q.type, true) : null,
                          }));
                        }}
                      />
                      MTA (Marks to All)
                    </label>
                  </div>

                  <input
                    type="text"
                    disabled={Boolean(activeQuestion.answer?.isMTA)}
                    value={answerDraft}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAnswerDraft(val);
                      updateQuestion(activeQuestion.id, (q) => ({
                        ...q,
                        answer: val.trim()
                          ? parseAnswerInput(val, q.type, Boolean(q.answer?.isMTA))
                          : null,
                      }));
                    }}
                    placeholder={
                      activeQuestion.type === 'MCQ'
                        ? 'e.g. B or C OR D'
                        : activeQuestion.type === 'MSQ'
                          ? 'e.g. A;B;C or A,C,D OR C,D'
                          : 'e.g. 8.90 to 9.10 or 2 to 2 OR 4 to 4'
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 disabled:bg-slate-100"
                  />
                  <div className="text-[11px] text-slate-500">
                    Parsed Key:{' '}
                    <span className="font-mono font-semibold text-emerald-700">
                      {formatAnswerKeyDisplay(activeQuestion.answer, activeQuestion.type)}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
              No question selected.
            </div>
          )}
        </div>
      )}
    </div>
  );
};
