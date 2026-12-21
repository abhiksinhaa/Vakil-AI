'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { X, AlertCircle, Check } from 'lucide-react';
import type { AnalyzedIssue } from '../lib/documentAi';

interface DocumentReviewOverlayProps {
  isOpen: boolean;
  filename: string;
  extractedText: string;
  issues: AnalyzedIssue[];
  selectedIds: string[];
  onToggleIssue: (id: string) => void;
  onClose: () => void;
}

type TextSegment =
  | { kind: 'text'; key: string; content: string }
  | { kind: 'issue'; key: string; issue: AnalyzedIssue };

function severityBadgeClass(severity: AnalyzedIssue['severity']) {
  if (severity === 'High') return 'bg-red-50 text-red-700 border border-red-200';
  if (severity === 'Low') return 'bg-emerald-50 text-emerald-700 border border-emerald-200';
  return 'bg-amber-50 text-amber-800 border border-amber-200';
}

export default function DocumentReviewOverlay({
  isOpen,
  filename,
  extractedText,
  issues,
  selectedIds,
  onToggleIssue,
  onClose,
}: DocumentReviewOverlayProps) {
  const anchoredIssues = useMemo(
    () =>
      issues
        .filter((issue) => issue.anchored && issue.start !== null && issue.end !== null)
        .sort((a, b) => a.start! - b.start!),
    [issues],
  );
  const unanchoredIssues = useMemo(
    () => issues.filter((issue) => !issue.anchored),
    [issues],
  );

  const [activeIssueId, setActiveIssueId] = useState<string | null>(null);
  const spanRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    if (!isOpen) return;
    if (!activeIssueId || !issues.some((i) => i.id === activeIssueId)) {
      setActiveIssueId(anchoredIssues[0]?.id ?? issues[0]?.id ?? null);
    }
  }, [isOpen, activeIssueId, anchoredIssues, issues]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const segments = useMemo<TextSegment[]>(() => {
    const out: TextSegment[] = [];
    let cursor = 0;

    for (const issue of anchoredIssues) {
      const start = issue.start!;
      const end = issue.end!;
      if (start < cursor) continue;
      if (start > cursor) {
        out.push({
          kind: 'text',
          key: `txt-${cursor}`,
          content: extractedText.slice(cursor, start),
        });
      }
      out.push({
        kind: 'issue',
        key: `iss-${issue.id}`,
        issue,
      });
      cursor = end;
    }

    if (cursor < extractedText.length) {
      out.push({
        kind: 'text',
        key: `txt-${cursor}`,
        content: extractedText.slice(cursor),
      });
    }
    return out;
  }, [extractedText, anchoredIssues]);

  if (!isOpen) return null;

  const activeIssue = issues.find((issue) => issue.id === activeIssueId) ?? null;
  const selectedAnchoredCount = anchoredIssues.filter((issue) => selectedIds.includes(issue.id)).length;
  const totalIssuesCount = issues.length;

  const focusIssueInReader = (issueId: string) => {
    setActiveIssueId(issueId);
    const el = spanRefs.current[issueId];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#142d57]/45 sm:p-4 overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-labelledby="review-dialog-title"
    >
      <div className="keep-box flex-1 flex flex-col max-w-6xl w-full mx-auto bg-white sm:rounded-lg border border-border shadow-xl overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between gap-2 bg-white">
          <div className="min-w-0">
            <h2 id="review-dialog-title" className="text-base sm:text-lg font-semibold text-cream truncate">
              Review Document Issues
            </h2>
            <p className="text-xs text-cream/65 truncate">{filename}</p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="px-2.5 py-1 rounded bg-[#f4f8ff] border border-border text-xs font-medium text-cream">
              {selectedAnchoredCount} of {totalIssuesCount} selected
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close review screen"
              className="keep-control inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-border bg-white text-xs sm:text-sm font-medium text-cream hover:border-gold hover:text-gold transition-colors"
            >
              <X className="w-4 h-4" />
              Close
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-border overflow-y-auto lg:overflow-hidden">
          {/* Document Reader + Active Issue Card */}
          <div className="lg:col-span-7 flex flex-col min-h-0 bg-white">
            <div className="px-4 py-2 border-b border-border bg-[#f8fbff] flex items-center justify-between gap-2 text-xs text-cream/70">
              <span>Tap any red underline to review the issue and toggle include or ignore.</span>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 text-sm leading-relaxed text-cream whitespace-pre-wrap break-words font-normal">
              {segments.map((seg) => {
                if (seg.kind === 'text') {
                  return <span key={seg.key}>{seg.content}</span>;
                }
                const { issue } = seg;
                const isSelected = selectedIds.includes(issue.id);
                const isActive = activeIssue?.id === issue.id;
                return (
                  <button
                    key={seg.key}
                    ref={(el) => {
                      spanRefs.current[issue.id] = el;
                    }}
                    type="button"
                    onClick={() => setActiveIssueId(issue.id)}
                    aria-pressed={isActive}
                    className={`inline text-left font-inherit rounded px-0.5 transition-colors cursor-pointer ${
                      isSelected
                        ? 'underline decoration-red-600 decoration-2 underline-offset-4 bg-red-50 hover:bg-red-100 text-cream'
                        : 'underline decoration-slate-400 decoration-dashed underline-offset-4 bg-slate-100/70 text-cream/65 hover:bg-slate-200/70'
                    } ${isActive ? 'ring-2 ring-gold ring-offset-1' : ''}`}
                  >
                    {issue.original_text}
                  </button>
                );
              })}
            </div>

            {/* Active Issue Card */}
            {activeIssue && (
              <div className="border-t border-border bg-[#f8fbff] p-3.5 sm:p-4 space-y-2.5 shrink-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className={`text-[11px] font-medium px-2 py-0.5 rounded ${severityBadgeClass(activeIssue.severity)}`}>
                      {activeIssue.severity}
                    </span>
                    {!activeIssue.anchored && (
                      <span className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                        Not matched in text — excluded from regeneration
                      </span>
                    )}
                  </div>

                  {activeIssue.anchored && (
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-cream/80">
                        {selectedIds.includes(activeIssue.id) ? 'Included' : 'Ignored'}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={selectedIds.includes(activeIssue.id)}
                        aria-label={`Include issue ${activeIssue.id}`}
                        onClick={() => onToggleIssue(activeIssue.id)}
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
                          selectedIds.includes(activeIssue.id)
                            ? 'bg-gold border-gold'
                            : 'bg-slate-200 border-slate-300'
                        }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                            selectedIds.includes(activeIssue.id) ? 'translate-x-4' : 'translate-x-0.5'
                          }`}
                        />
                      </button>
                    </div>
                  )}
                </div>

                <div className="space-y-1 text-xs sm:text-sm">
                  <p className="text-cream font-medium">
                    <span className="text-cream/65 font-normal">What is wrong: </span>
                    {activeIssue.problem}
                  </p>
                  {activeIssue.suggested_replacement_text && (
                    <p className="text-emerald-900 bg-emerald-50 border border-emerald-200 rounded px-2.5 py-1.5">
                      <span className="font-medium">Suggested fix: </span>
                      {activeIssue.suggested_replacement_text}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Issue List Panel */}
          <div className="lg:col-span-5 flex flex-col min-h-0 bg-white">
            <div className="px-4 py-2.5 border-b border-border bg-[#f8fbff] flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-cream/75">
                Issues ({selectedAnchoredCount} of {totalIssuesCount} selected)
              </span>
              {unanchoredIssues.length > 0 && (
                <span className="text-[11px] text-amber-800">
                  {unanchoredIssues.length} unmatched
                </span>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-2.5">
              {issues.map((issue) => {
                const isSelected = selectedIds.includes(issue.id);
                const isActive = activeIssue?.id === issue.id;
                return (
                  <div
                    key={issue.id}
                    className={`keep-box rounded border p-3 transition-colors ${
                      isActive
                        ? 'border-gold bg-[#f4f8ff]'
                        : 'border-border bg-white hover:border-gold/50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 mb-1.5">
                      <button
                        type="button"
                        onClick={() => focusIssueInReader(issue.id)}
                        className="flex-1 text-left flex items-center gap-2 min-w-0"
                      >
                        <span className={`text-[11px] font-medium px-2 py-0.5 rounded shrink-0 ${severityBadgeClass(issue.severity)}`}>
                          {issue.severity}
                        </span>
                        <span className="text-xs sm:text-sm font-medium text-cream truncate">
                          {issue.problem}
                        </span>
                      </button>

                      {issue.anchored ? (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isSelected}
                          aria-label={`Include or ignore: ${issue.problem}`}
                          onClick={() => onToggleIssue(issue.id)}
                          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
                            isSelected ? 'bg-gold border-gold' : 'bg-slate-200 border-slate-300'
                          }`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                              isSelected ? 'translate-x-4' : 'translate-x-0.5'
                            }`}
                          />
                        </button>
                      ) : (
                        <span
                          title="Exact text could not be matched uniquely"
                          className="inline-flex items-center gap-1 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded shrink-0"
                        >
                          <AlertCircle className="w-3 h-3" />
                          No underline
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => focusIssueInReader(issue.id)}
                      className="w-full text-left space-y-1 text-xs"
                    >
                      {issue.original_text && (
                        <div className="text-cream/65 line-clamp-2">
                          Original: {issue.original_text}
                        </div>
                      )}
                      {issue.suggested_replacement_text && (
                        <div className="text-emerald-800 line-clamp-2">
                          Suggested: {issue.suggested_replacement_text}
                        </div>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-border bg-white flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-cream/65">
            {selectedAnchoredCount} of {totalIssuesCount} issues will be applied when you regenerate.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="btn-primary text-xs sm:text-sm py-2 px-4 inline-flex items-center gap-1.5"
          >
            <Check className="w-4 h-4" />
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
