'use client';

import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import FirmLayout from './FirmLayout';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';
import {
  COURT_LEVELS,
  DRAFT_LANGUAGE_OPTIONS,
  INDIAN_STATES,
  SELECTABLE_MATTERS,
  getMatterDraftOptions,
} from '../../lib/legalDraftingCatalog';
import {
  getActiveFields,
  validateDynamicDocument,
  type DynamicDocumentValues,
} from '../../lib/legal-documents/engine';
import type { DynamicField } from '../../lib/legal-documents/registry';

const DRAFTING_MODES = [
  { id: 'standard', label: 'Standard Drafting', desc: 'Firm-attributed AI draft using Draftee legal guidelines' },
  { id: 'firm_template', label: 'Firm Template', desc: 'Apply an approved firm template & formatting instructions' },
  { id: 'matter_context', label: 'Matter Context', desc: 'Ground draft in authorized matter details, client & hearings' },
  { id: 'precedent_assisted', label: 'Precedent-Assisted', desc: 'Retrieve approved firm precedents & clauses via RAG' },
] as const;

function renderDynamicField(
  field: DynamicField,
  value: string,
  onChange: (value: string) => void,
  hasError: boolean,
) {
  const className = `w-full rounded-lg border bg-white px-3 py-2 text-sm text-[#142d57] outline-none focus:border-[#1d4ed8] ${
    hasError ? 'border-red-400' : 'border-[#d1e0f5]'
  }`;
  const commonProps = {
    id: `firm-dyn-${field.id}`,
    name: field.id,
    required: field.required,
    value,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
      onChange(event.target.value),
    className,
    'aria-invalid': hasError,
  };

  if (field.type === 'textarea') {
    return <textarea {...commonProps} rows={3} maxLength={10000} placeholder={field.placeholder} />;
  }
  if (field.type === 'select') {
    return (
      <select {...commonProps}>
        <option value="">Select an option</option>
        {(field.options ?? []).map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  }
  return (
    <input
      {...commonProps}
      type={field.type}
      min={field.type === 'number' ? 0 : undefined}
      step={field.type === 'number' ? 'any' : undefined}
      maxLength={field.type === 'text' ? 10000 : undefined}
      placeholder={field.placeholder}
    />
  );
}

export default function FirmDraftingPage() {
  const { activeFirm, hasFirmPermission } = useApp();
  const searchParams = useSearchParams();
  const queryMatterId = searchParams.get('matterId') || '';
  const [drafts, setDrafts] = useState<any[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [matters, setMatters] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Generator state — driven by Individual Draftee's shared catalogue
  const initialMatterId = SELECTABLE_MATTERS[0].id;
  const initialOptions = getMatterDraftOptions(initialMatterId);
  const [title, setTitle] = useState('');
  const [legalMatterId, setLegalMatterId] = useState(initialMatterId);
  const [selectedDraftId, setSelectedDraftId] = useState(initialOptions.allIds[0] || '');
  const [mode, setMode] = useState<'standard' | 'firm_template' | 'matter_context' | 'precedent_assisted'>(
    queryMatterId ? 'matter_context' : 'standard',
  );
  const [matterId, setMatterId] = useState(queryMatterId);
  const [templateId, setTemplateId] = useState('');
  const [language, setLanguage] = useState<string>(DRAFT_LANGUAGE_OPTIONS[0]);
  const [state, setState] = useState('');
  const [courtLevel, setCourtLevel] = useState('');
  const [facts, setFacts] = useState('');
  const [dynamicValues, setDynamicValues] = useState<DynamicDocumentValues>({});
  const [dynamicErrors, setDynamicErrors] = useState<string[]>([]);
  const [showMoreDetails, setShowMoreDetails] = useState(false);
  const [partyMentionStyle, setPartyMentionStyle] = useState<'include' | 'party1_only' | 'simple'>('include');
  const [party1Name, setParty1Name] = useState('');
  const [party1Address, setParty1Address] = useState('');
  const [party2Name, setParty2Name] = useState('');
  const [party2Address, setParty2Address] = useState('');
  const [advocateName, setAdvocateName] = useState('');
  const [barCouncilNumber, setBarCouncilNumber] = useState('');
  const [advocateCity, setAdvocateCity] = useState('');
  const [incidentTiming, setIncidentTiming] = useState<'after' | 'before'>('after');
  const [generating, setGenerating] = useState(false);

  const matterOptions = useMemo(() => getMatterDraftOptions(legalMatterId), [legalMatterId]);
  const selectedStaticOption = useMemo(
    () => matterOptions.staticOptions.find((option) => option.id === selectedDraftId) ?? null,
    [matterOptions.staticOptions, selectedDraftId],
  );
  const selectedDynamicOption = useMemo(
    () => matterOptions.dynamicOptions.find((option) => option.id === selectedDraftId) ?? null,
    [matterOptions.dynamicOptions, selectedDraftId],
  );
  const selectedDynamicDoc = selectedDynamicOption?.document ?? null;
  const activeDynamicFields = useMemo(
    () => (selectedDynamicDoc ? getActiveFields(selectedDynamicDoc, dynamicValues) : []),
    [selectedDynamicDoc, dynamicValues],
  );
  const party1Label = selectedStaticOption?.party1Label || 'Party 1';
  const party2Label = selectedStaticOption?.party2Label || 'Party 2';

  const handleLegalMatterChange = (nextMatterId: string) => {
    setLegalMatterId(nextMatterId);
    const nextOptions = getMatterDraftOptions(nextMatterId);
    const nextDraftId = nextOptions.allIds.includes(selectedDraftId)
      ? selectedDraftId
      : nextOptions.allIds[0] || '';
    setSelectedDraftId(nextDraftId);
    setDynamicValues({});
    setDynamicErrors([]);
    if (nextDraftId === 'affidavit' || nextDraftId.startsWith('dynamic:')) {
      setPartyMentionStyle('simple');
    } else {
      setPartyMentionStyle('include');
    }
  };

  const handleDraftTypeChange = (nextDraftId: string) => {
    setSelectedDraftId(nextDraftId);
    setDynamicValues({});
    setDynamicErrors([]);
    if (nextDraftId === 'affidavit' || nextDraftId.startsWith('dynamic:')) {
      setPartyMentionStyle('simple');
    } else {
      setPartyMentionStyle('include');
    }
  };

  const updateDynamicValue = (fieldId: string, value: string) => {
    setDynamicValues((prev) => ({ ...prev, [fieldId]: value }));
    setDynamicErrors([]);
  };

  useEffect(() => {
    if (queryMatterId) {
      setMatterId(queryMatterId);
      setMode((prev) => (prev === 'standard' ? 'matter_context' : prev));
    }
  }, [queryMatterId]);

  const loadData = useCallback(async () => {
    if (!activeFirm?.orgId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) return;
      const params = new URLSearchParams({ orgId: activeFirm.orgId });
      if (statusFilter) params.set('status', statusFilter);

      const [dRes, mRes] = await Promise.all([
        fetch(`/api/firm/drafts?${params.toString()}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        }),
        hasFirmPermission('matters.view')
          ? fetch(`/api/firm/matters?orgId=${encodeURIComponent(activeFirm.orgId)}`, {
              headers: { Authorization: `Bearer ${token}` },
              cache: 'no-store',
            })
          : Promise.resolve(null),
      ]);
      const dJson = await dRes.json().catch(() => ({}));
      if (!dRes.ok) throw new Error(dJson?.error || 'Could not load drafts.');
      setDrafts(dJson.drafts ?? []);
      setTemplates(dJson.templates ?? []);
      if (mRes?.ok) setMatters((await mRes.json().catch(() => ({}))).matters ?? []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load drafts.');
    } finally {
      setLoading(false);
    }
  }, [activeFirm?.orgId, statusFilter, hasFirmPermission]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleGenerate = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setDynamicErrors([]);

    if (!selectedDraftId || (!selectedStaticOption && !selectedDynamicOption)) {
      setError('Please select a Legal Matter and Specific Draft Type.');
      return;
    }

    if (selectedDynamicDoc) {
      const validationErrors = validateDynamicDocument(selectedDynamicDoc, dynamicValues);
      if (validationErrors.length > 0) {
        setDynamicErrors(validationErrors);
        return;
      }
    }

    setGenerating(true);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Session expired.');
      const documentTypeLabel = selectedStaticOption?.label || selectedDynamicOption?.label || '';
      const res = await fetch('/api/firm/drafts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          orgId: activeFirm?.orgId,
          title,
          legalMatterId,
          draftTypeId: selectedDraftId,
          dynamicDocumentKey: selectedDynamicDoc?.key || null,
          documentType: documentTypeLabel,
          dynamicFields: selectedDynamicDoc ? dynamicValues : {},
          mode,
          matterId: matterId || null,
          templateId: templateId || null,
          language,
          state: state || null,
          courtLevel: courtLevel || null,
          incidentTiming,
          partyMentionStyle,
          party1Name: party1Name || null,
          party1Address: party1Address || null,
          party2Name: party2Name || null,
          party2Address: party2Address || null,
          advocateName: advocateName || null,
          barCouncilNumber: barCouncilNumber || null,
          advocateCity: advocateCity || null,
          facts,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload?.error || 'Draft generation failed.');
      setFacts('');
      setTitle('');
      setDynamicValues({});
      await loadData();
      if (payload?.draft?.id) {
        window.location.href = `/firm/drafts/${payload.draft.id}`;
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to generate draft.');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <FirmLayout
      title="Firm AI Legal Drafting & Review Queue"
      subtitle="Draft with Matter Context, Approved Templates, or Firm RAG Precedents. Human review required before approval."
    >
      {error && (
        <div className="mb-4 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {hasFirmPermission('drafts.generate') && (
        <form onSubmit={handleGenerate} className="mb-6 rounded-xl border border-[#d1e0f5] bg-white p-5 space-y-4">
          <h2 className="text-base font-semibold">Generate Firm Draft</h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {DRAFTING_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setMode(m.id)}
                className={`text-left rounded-lg border p-3 transition-colors cursor-pointer ${
                  mode === m.id
                    ? 'border-[#1d4ed8] bg-[#eff6ff]'
                    : 'border-[#d1e0f5] bg-white hover:border-[#1d4ed8]/60'
                }`}
              >
                <p className="text-xs font-semibold text-[#142d57]">{m.label}</p>
                <p className="text-[11px] text-[#526b91] mt-0.5">{m.desc}</p>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label htmlFor="firm-matter-category" className="block text-xs text-[#526b91] mb-1">
                Legal Matter
              </label>
              <select
                id="firm-matter-category"
                value={legalMatterId}
                onChange={(e) => handleLegalMatterChange(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
              >
                {SELECTABLE_MATTERS.map((matter) => (
                  <option key={matter.id} value={matter.id}>
                    {matter.label}
                  </option>
                ))}
              </select>
            </div>

            {matterOptions.allIds.length > 0 ? (
              <div>
                <label htmlFor="firm-draft-type" className="block text-xs text-[#526b91] mb-1">
                  Specific Draft Type
                </label>
                <select
                  id="firm-draft-type"
                  value={selectedDraftId}
                  onChange={(e) => handleDraftTypeChange(e.target.value)}
                  className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
                >
                  {matterOptions.staticOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                  {matterOptions.dynamicGroups.map((group) => (
                    <optgroup key={group.subcategory} label={group.subcategory}>
                      {group.options.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-xs text-[#526b91] mb-1">Specific Draft Type</label>
                <p className="rounded-lg border border-[#d1e0f5] bg-[#f8fbff] px-3 py-2 text-xs text-[#526b91]">
                  These documents are listed under Civil Matters and the core litigation categories.
                </p>
              </div>
            )}

            <div>
              <label htmlFor="firm-linked-matter" className="block text-xs text-[#526b91] mb-1">
                Linked Matter
              </label>
              <select
                id="firm-linked-matter"
                value={matterId}
                onChange={(e) => setMatterId(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
              >
                <option value="">No linked matter</option>
                {matters.map((m) => (
                  <option key={m.id} value={m.id}>{m.title}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="firm-draft-language" className="block text-xs text-[#526b91] mb-1">
                Select Language
              </label>
              <select
                id="firm-draft-language"
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
              >
                {DRAFT_LANGUAGE_OPTIONS.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="firm-draft-title" className="block text-xs text-[#526b91] mb-1">
                Draft Title (optional)
              </label>
              <input
                id="firm-draft-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Demand Notice v1"
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="firm-jurisdiction-state" className="block text-xs text-[#526b91] mb-1">
                Jurisdiction State (Optional)
              </label>
              <select
                id="firm-jurisdiction-state"
                value={state}
                onChange={(e) => setState(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
              >
                <option value="">Select State</option>
                {INDIAN_STATES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="firm-court-level" className="block text-xs text-[#526b91] mb-1">
                Court Level (Optional)
              </label>
              <select
                id="firm-court-level"
                value={courtLevel}
                onChange={(e) => setCourtLevel(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
              >
                <option value="">Select Court Level</option>
                {COURT_LEVELS.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          </div>

          {mode === 'firm_template' && (
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Approved Firm Template</label>
              <select
                value={templateId}
                onChange={(e) => setTemplateId(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
              >
                <option value="">Select approved template…</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>{t.name} ({t.document_type})</option>
                ))}
              </select>
            </div>
          )}

          {selectedDynamicDoc && (
            <div className="rounded-lg border border-[#d1e0f5] bg-[#f8fbff] p-4 space-y-4">
              <div>
                <p className="text-xs font-semibold text-[#142d57]">{selectedDynamicDoc.name}</p>
                <p className="text-xs text-[#526b91] mt-0.5">{selectedDynamicDoc.purpose}</p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {activeDynamicFields.map((field) => {
                  const hasError = dynamicErrors.some((msg) => msg.startsWith(`${field.label} `));
                  return (
                    <div key={field.id} className={field.type === 'textarea' ? 'sm:col-span-2' : ''}>
                      <label htmlFor={`firm-dyn-${field.id}`} className="block text-xs text-[#142d57] mb-1">
                        {field.label}
                        {field.required && <span className="ml-1 text-red-600" aria-label="required">*</span>}
                      </label>
                      {renderDynamicField(
                        field,
                        dynamicValues[field.id] ?? '',
                        (value) => updateDynamicValue(field.id, value),
                        hasError,
                      )}
                    </div>
                  );
                })}
              </div>
              {dynamicErrors.length > 0 && (
                <div role="alert" className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700">
                  <ul className="list-disc pl-4 space-y-0.5">
                    {dynamicErrors.map((msg) => (
                      <li key={msg}>{msg}</li>
                    ))}
                  </ul>
                </div>
              )}
              <details className="rounded-lg border border-[#d1e0f5] bg-white px-3 py-2">
                <summary className="cursor-pointer text-xs font-medium text-[#142d57]">Draft structure</summary>
                <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-xs text-[#526b91]">
                  {selectedDynamicDoc.templateSections.map((section) => (
                    <li key={section}>{section}</li>
                  ))}
                </ol>
              </details>
            </div>
          )}

          <div>
            <label htmlFor="firm-draft-facts" className="block text-xs text-[#526b91] mb-1">
              {selectedDynamicDoc
                ? 'Additional Facts, Reliefs & Instructions (Optional)'
                : 'Facts, Reliefs & Instructions *'}
            </label>
            <textarea
              id="firm-draft-facts"
              rows={4}
              required={!selectedDynamicDoc}
              value={facts}
              onChange={(e) => setFacts(e.target.value)}
              placeholder="Provide key facts, dates (indicate pre/post 1 July 2024 for criminal matters), and specific reliefs sought…"
              className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
            />
          </div>

          <div className="rounded-lg border border-[#d1e0f5] p-3">
            <button
              type="button"
              onClick={() => setShowMoreDetails((prev) => !prev)}
              className="w-full flex items-center justify-between text-xs font-semibold text-[#142d57] cursor-pointer"
            >
              <span>Add More Details (Optional — Parties, Advocate &amp; Criminal Code Timing)</span>
              <span>{showMoreDetails ? '▲' : '▼'}</span>
            </button>

            {showMoreDetails && (
              <div className="mt-3 pt-3 border-t border-[#eef4fc] space-y-4">
                <div>
                  <label htmlFor="firm-party-style" className="block text-xs text-[#526b91] mb-1">
                    Include Party Details
                  </label>
                  <select
                    id="firm-party-style"
                    value={partyMentionStyle}
                    onChange={(e) => setPartyMentionStyle(e.target.value as 'include' | 'party1_only' | 'simple')}
                    className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
                  >
                    <option value="include">Party 1 &amp; Party 2 Details</option>
                    <option value="party1_only">Party 1 Details Only</option>
                    <option value="simple">Simple Format (No Party Details)</option>
                  </select>
                </div>

                {(partyMentionStyle === 'include' || partyMentionStyle === 'party1_only') && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-[#526b91] mb-1">{party1Label} Name</label>
                      <input
                        type="text"
                        value={party1Name}
                        onChange={(e) => setParty1Name(e.target.value)}
                        className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#526b91] mb-1">{party1Label} Address</label>
                      <input
                        type="text"
                        value={party1Address}
                        onChange={(e) => setParty1Address(e.target.value)}
                        className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                )}

                {partyMentionStyle === 'include' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-[#526b91] mb-1">{party2Label} Name</label>
                      <input
                        type="text"
                        value={party2Name}
                        onChange={(e) => setParty2Name(e.target.value)}
                        className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#526b91] mb-1">{party2Label} Address</label>
                      <input
                        type="text"
                        value={party2Address}
                        onChange={(e) => setParty2Address(e.target.value)}
                        className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs text-[#526b91] mb-1">Advocate Name</label>
                    <input
                      type="text"
                      value={advocateName}
                      onChange={(e) => setAdvocateName(e.target.value)}
                      placeholder="Adv. Rajesh Kumar"
                      className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#526b91] mb-1">Bar Council Number</label>
                    <input
                      type="text"
                      value={barCouncilNumber}
                      onChange={(e) => setBarCouncilNumber(e.target.value)}
                      placeholder="D/1234/2015"
                      className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#526b91] mb-1">City / Court</label>
                    <input
                      type="text"
                      value={advocateCity}
                      onChange={(e) => setAdvocateCity(e.target.value)}
                      placeholder="Delhi District Court"
                      className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <fieldset>
                  <legend className="text-xs text-[#526b91] mb-1.5">
                    When did the incident occur? (For Criminal Law citations)
                  </legend>
                  <div className="flex flex-wrap gap-3 text-xs">
                    {[
                      { value: 'before', label: 'Before 1 July 2024 (IPC/CrPC/IEA)' },
                      { value: 'after', label: 'On or after 1 July 2024 (BNS/BNSS/BSA 2023)' },
                    ].map((opt) => (
                      <label
                        key={opt.value}
                        className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 cursor-pointer ${
                          incidentTiming === opt.value
                            ? 'border-[#1d4ed8] bg-[#eff6ff] text-[#142d57]'
                            : 'border-[#d1e0f5] text-[#526b91]'
                        }`}
                      >
                        <input
                          type="radio"
                          name="firmIncidentTiming"
                          value={opt.value}
                          checked={incidentTiming === opt.value}
                          onChange={() => setIncidentTiming(opt.value as 'before' | 'after')}
                        />
                        <span>{opt.label}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-[#526b91]">
              AI drafts always save as DRAFT and require advocate verification before approval.
            </span>
            <button
              type="submit"
              disabled={generating || matterOptions.allIds.length === 0 || !selectedDraftId}
              className="rounded-lg bg-[#1d4ed8] px-5 py-2 text-sm font-medium text-white hover:bg-[#1e40af] cursor-pointer disabled:opacity-60"
            >
              {generating ? 'Generating Draft…' : 'Generate Firm Draft'}
            </button>
          </div>
        </form>
      )}

      {/* Review Queue Filter */}
      <div className="mb-4 flex flex-wrap gap-2">
        {['', 'DRAFT', 'IN_REVIEW', 'CHANGES_REQUESTED', 'APPROVED', 'FINALIZED'].map((st) => (
          <button
            key={st || 'ALL'}
            type="button"
            onClick={() => setStatusFilter(st)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium border cursor-pointer ${
              statusFilter === st
                ? 'bg-[#1d4ed8] text-white border-[#1d4ed8]'
                : 'bg-white text-[#526b91] border-[#d1e0f5]'
            }`}
          >
            {st || 'All Drafts'}
          </button>
        ))}
      </div>

      {/* Drafts List */}
      <div className="rounded-xl border border-[#d1e0f5] bg-white divide-y divide-[#eef4fc]">
        {loading ? (
          <p className="p-5 text-sm text-[#526b91]">Loading drafts…</p>
        ) : drafts.length === 0 ? (
          <p className="p-8 text-center text-sm text-[#526b91]">No drafts found in this queue.</p>
        ) : (
          drafts.map((d) => (
            <div key={d.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-sm">
              <div>
                <Link href={`/firm/drafts/${d.id}`} className="font-semibold text-[#1d4ed8] hover:underline">
                  {d.title || d.document_type || d.draft_type}
                </Link>
                <p className="text-xs text-[#526b91]">
                  {d.document_type} • Mode: {d.drafting_mode || 'standard'} • v{d.current_version || 1}
                </p>
              </div>
              <span className="rounded-full px-2.5 py-0.5 text-xs bg-[#eff6ff] text-[#1d4ed8] font-medium">
                {d.approval_status || 'DRAFT'}
              </span>
            </div>
          ))
        )}
      </div>
    </FirmLayout>
  );
}
