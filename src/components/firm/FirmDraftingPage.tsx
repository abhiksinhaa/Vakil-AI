'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import FirmLayout from './FirmLayout';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';

const DRAFTING_MODES = [
  { id: 'standard', label: 'Standard Drafting', desc: 'Firm-attributed AI draft using Draftee legal guidelines' },
  { id: 'firm_template', label: 'Firm Template', desc: 'Apply an approved firm template & formatting instructions' },
  { id: 'matter_context', label: 'Matter Context', desc: 'Ground draft in authorized matter details, client & hearings' },
  { id: 'precedent_assisted', label: 'Precedent-Assisted', desc: 'Retrieve approved firm precedents & clauses via RAG' },
] as const;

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

  // Generator state
  const [title, setTitle] = useState('');
  const [documentType, setDocumentType] = useState('Legal Notice');
  const [mode, setMode] = useState<'standard' | 'firm_template' | 'matter_context' | 'precedent_assisted'>(
    queryMatterId ? 'matter_context' : 'standard',
  );
  const [matterId, setMatterId] = useState(queryMatterId);
  const [templateId, setTemplateId] = useState('');
  const [language, setLanguage] = useState('English');
  const [facts, setFacts] = useState('');
  const [generating, setGenerating] = useState(false);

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
    setGenerating(true);
    setError(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Session expired.');
      const res = await fetch('/api/firm/drafts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          orgId: activeFirm?.orgId,
          title,
          documentType,
          mode,
          matterId: matterId || null,
          templateId: templateId || null,
          language,
          facts,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload?.error || 'Draft generation failed.');
      setFacts('');
      setTitle('');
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

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Draft Title (optional)</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Demand Notice v1"
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Document Type</label>
              <input
                type="text"
                value={documentType}
                onChange={(e) => setDocumentType(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Linked Matter</label>
              <select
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
              <label className="block text-xs text-[#526b91] mb-1">Language</label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
              >
                <option value="English">English</option>
                <option value="Hindi">Hindi</option>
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

          <div>
            <label className="block text-xs text-[#526b91] mb-1">Facts, Reliefs & Instructions *</label>
            <textarea
              rows={4}
              required
              value={facts}
              onChange={(e) => setFacts(e.target.value)}
              placeholder="Provide key facts, dates (indicate pre/post 1 July 2024 for criminal matters), and specific reliefs sought…"
              className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-[#526b91]">
              AI drafts always save as DRAFT and require advocate verification before approval.
            </span>
            <button
              type="submit"
              disabled={generating}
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
