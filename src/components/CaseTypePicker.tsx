'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  CASE_TYPE_GROUPS,
  filterCaseTypes,
  findCaseTypeByCode,
  type CaseTypeOption,
} from '../data/caseTypes';

interface CaseTypePickerProps {
  value: string;
  onChange: (code: string) => void;
  id?: string;
  required?: boolean;
}

export default function CaseTypePicker({
  value,
  onChange,
  id,
  required = false,
}: CaseTypePickerProps) {
  const generatedId = useId();
  const inputId = id || `case-type-${generatedId}`;
  const listboxId = `case-type-listbox-${generatedId}`;
  const containerRef = useRef<HTMLDivElement>(null);

  const selectedOption = useMemo(() => findCaseTypeByCode(value), [value]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const filtered = useMemo(() => filterCaseTypes(query), [query]);

  const groupedSections = useMemo(() => {
    const otherOption = filtered.find((item) => item.code === 'OTHER');
    const sections = CASE_TYPE_GROUPS.map((group) => ({
      group,
      items: filtered.filter((item) => item.code !== 'OTHER' && item.group === group),
    })).filter((section) => section.items.length > 0);

    const flatList: CaseTypeOption[] = [
      ...sections.flatMap((section) => section.items),
      ...(otherOption ? [otherOption] : []),
    ];

    return { sections, otherOption, flatList };
  }, [filtered]);

  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  useEffect(() => {
    if (activeIndex >= groupedSections.flatList.length) {
      setActiveIndex(0);
    }
  }, [activeIndex, groupedSections.flatList.length]);

  const displayValue = open
    ? query
    : selectedOption
      ? `${selectedOption.code}  ${selectedOption.name}`
      : value;

  const selectOption = (option: CaseTypeOption) => {
    onChange(option.code);
    setQuery('');
    setOpen(false);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    const list = groupedSections.flatList;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(0);
      } else if (list.length > 0) {
        setActiveIndex((prev) => (prev + 1) % list.length);
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(Math.max(0, list.length - 1));
      } else if (list.length > 0) {
        setActiveIndex((prev) => (prev - 1 + list.length) % list.length);
      }
    } else if (event.key === 'Enter' && open) {
      event.preventDefault();
      const chosen = list[activeIndex];
      if (chosen) selectOption(chosen);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      setOpen(false);
      setQuery('');
    }
  };

  const activeOption = open ? groupedSections.flatList[activeIndex] : undefined;

  return (
    <div ref={containerRef} className="relative">
      <div className="relative">
        <input
          id={inputId}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={
            activeOption ? `${listboxId}-${activeOption.code}` : undefined
          }
          required={required}
          value={displayValue}
          placeholder="Search by code or name (e.g. CS or Writ)..."
          onFocus={() => {
            setOpen(true);
            setQuery('');
            setActiveIndex(0);
          }}
          onChange={(event) => {
            setOpen(true);
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={handleKeyDown}
          className="pr-9"
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label={open ? 'Close case types' : 'Show case types'}
          onClick={() => {
            if (open) {
              setOpen(false);
              setQuery('');
            } else {
              setOpen(true);
              setQuery('');
              setActiveIndex(0);
            }
          }}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-cream/60 hover:text-gold"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </button>
      </div>

      {open && (
        <div
          id={listboxId}
          role="listbox"
          aria-label="Case types"
          className="keep-box absolute left-0 right-0 z-50 mt-1 max-h-64 overflow-y-auto bg-white border border-border rounded-md"
        >
          {groupedSections.flatList.length === 0 ? (
            <div className="px-3 py-3 text-sm text-cream/60">No matching case types.</div>
          ) : (
            <>
              {groupedSections.sections.map((section) => (
                <div key={section.group}>
                  <div className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-gold border-b border-border bg-white sticky top-0">
                    {section.group}
                  </div>
                  {section.items.map((option) => {
                    const index = groupedSections.flatList.findIndex(
                      (item) => item.code === option.code,
                    );
                    const isActive = index === activeIndex;
                    const isSelected = option.code === value;
                    return (
                      <button
                        key={option.code}
                        id={`${listboxId}-${option.code}`}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => selectOption(option)}
                        className={`w-full text-left px-3 py-2 text-sm flex items-baseline gap-2 border-b border-border/50 transition-colors ${
                          isActive
                            ? 'bg-gold/10 text-gold'
                            : isSelected
                              ? 'text-gold font-medium'
                              : 'text-cream hover:bg-gold/5'
                        }`}
                      >
                        <span className="font-semibold shrink-0">{option.code}</span>
                        <span className="text-cream/80 truncate">{option.name}</span>
                      </button>
                    );
                  })}
                </div>
              ))}

              {groupedSections.otherOption && (
                <div>
                  <div className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-cream/60 border-b border-border">
                    Custom
                  </div>
                  {(() => {
                    const other = groupedSections.otherOption;
                    const index = groupedSections.flatList.findIndex(
                      (item) => item.code === other.code,
                    );
                    const isActive = index === activeIndex;
                    const isSelected = value === other.code;
                    return (
                      <button
                        id={`${listboxId}-${other.code}`}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => selectOption(other)}
                        className={`w-full text-left px-3 py-2.5 text-sm flex items-baseline gap-2 transition-colors ${
                          isActive
                            ? 'bg-gold/10 text-gold'
                            : isSelected
                              ? 'text-gold font-medium'
                              : 'text-cream hover:bg-gold/5'
                        }`}
                      >
                        <span className="font-semibold shrink-0">{other.code}</span>
                        <span className="text-cream/80">{other.name}</span>
                      </button>
                    );
                  })()}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
