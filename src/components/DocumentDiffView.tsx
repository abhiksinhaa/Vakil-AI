'use client';

import { useMemo } from 'react';
import { computeLineDiff } from '../lib/documentAi';

interface DocumentDiffViewProps {
  originalText: string;
  revisedText: string;
}

export default function DocumentDiffView({ originalText, revisedText }: DocumentDiffViewProps) {
  const diffLines = useMemo(
    () => computeLineDiff(originalText, revisedText),
    [originalText, revisedText],
  );

  const addedCount = diffLines.filter((line) => line.type === 'added').length;
  const removedCount = diffLines.filter((line) => line.type === 'removed').length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-cream/70">
        <span>Line-by-line comparison with the original extracted document</span>
        <div className="flex items-center gap-2">
          <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
            +{addedCount} revised
          </span>
          <span className="px-2 py-0.5 rounded bg-red-50 text-red-700 border border-red-200">
            -{removedCount} original
          </span>
        </div>
      </div>

      <div className="max-h-[500px] overflow-y-auto rounded-md border border-border bg-white font-mono text-xs leading-relaxed">
        {diffLines.map((line, index) => {
          const rowClass =
            line.type === 'added'
              ? 'bg-emerald-50 text-emerald-950 border-l-2 border-emerald-600'
              : line.type === 'removed'
                ? 'bg-red-50 text-red-950 border-l-2 border-red-600'
                : 'bg-white text-cream/85';
          const marker = line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' ';
          return (
            <div
              key={`${line.type}-${index}`}
              className={`px-3 py-1 flex items-start gap-2 border-b border-border/40 last:border-b-0 ${rowClass}`}
            >
              <span className="w-4 shrink-0 select-none font-semibold text-center">{marker}</span>
              <span className="flex-1 whitespace-pre-wrap break-words">
                {line.text || '\u00A0'}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
