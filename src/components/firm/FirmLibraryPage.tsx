'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import FirmLayout from './FirmLayout';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';

const SOURCE_TYPES = [
  'previous_draft',
  'approved_template',
  'firm_precedent',
  'standard_clause',
  'internal_note',
  'drafting_guideline',
  'formatting_instruction',
  'reference_document',
] as const;

export default function FirmLibraryPage() {
  const { activeFirm, hasFirmPermission } = useApp();
  const [sources, setSources] = useState<any[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Add KB source
  const [mode, setMode] = useState<'none' | 'source' | 'template'>('none');
  const [title, setTitle] = useState('');
  const [sourceType, setSourceType] = useState('firm_precedent');
  const [jurisdiction, setJurisdiction] = useState('All India');
  const [content, setContent] = useState('');
  const [kbFile, setKbFile] = useState<File | null>(null);
  const [docType, setDocType] = useState('Legal Notice');
  const [saving, setSaving] = useState(false);

  const loadLibrary = useCallback(async (searchQuery = '') => {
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
      if (searchQuery.trim()) params.set('q', searchQuery.trim());
      const res = await fetch(`/api/firm/kb?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload?.error || 'Could not load Firm AI Library.');
      setSources(payload.sources ?? []);
      setTemplates(payload.templates ?? []);
      setSearchResults(payload.searchResults ?? []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load Firm AI Library.');
    } finally {
      setLoading(false);
    }
  }, [activeFirm?.orgId]);

  useEffect(() => {
    loadLibrary();
  }, [loadLibrary]);

  const mutateKb = async (body: Record<string, unknown>) => {
    setSaving(true);
    setError(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Session expired.');
      const res = await fetch('/api/firm/kb', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ orgId: activeFirm?.orgId, ...body }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload?.error || 'Action failed.');
      setTitle('');
      setContent('');
      setKbFile(null);
      setMode('none');
      await loadLibrary(query);
    } catch (err: any) {
      setError(err?.message || 'Unable to update Firm AI Library.');
    } finally {
      setSaving(false);
    }
  };

  const handleIngest = async (e: FormEvent) => {
    e.preventDefault();
    if (mode === 'template') {
      await mutateKb({
        action: 'create_template',
        name: title,
        document_type: docType,
        jurisdiction,
        content,
      });
    } else if (kbFile) {
      setSaving(true);
      setError(null);
      try {
        const { data } = await supabase.auth.getSession();
        const token = data.session?.access_token;
        if (!token) throw new Error('Session expired.');
        const form = new FormData();
        form.set('orgId', activeFirm?.orgId || '');
        form.set('action', 'ingest_source');
        form.set('title', title || kbFile.name);
        form.set('source_type', sourceType);
        form.set('jurisdiction', jurisdiction);
        form.set('autoApprove', 'true');
        form.set('file', kbFile);
        const res = await fetch('/api/firm/kb', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: form,
        });
        const payload = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(payload?.error || 'Upload failed.');
        setTitle('');
        setContent('');
        setKbFile(null);
        setMode('none');
        await loadLibrary(query);
      } catch (err: any) {
        setError(err?.message || 'Unable to ingest file into Firm AI Library.');
      } finally {
        setSaving(false);
      }
    } else {
      await mutateKb({
        action: 'ingest_source',
        title,
        source_type: sourceType,
        jurisdiction,
        content,
        autoApprove: true,
      });
    }
  };

  return (
    <FirmLayout
      title="Firm AI Knowledge Base & Precedent Library"
      subtitle="Organization-isolated RAG retrieval, approved firm templates, clauses & internal precedents"
      actions={
        hasFirmPermission('firm.ai.manage') ? (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setMode(mode === 'source' ? 'none' : 'source')}
              className="rounded-lg bg-[#1d4ed8] px-3 py-1.5 text-xs sm:text-sm font-medium text-white cursor-pointer"
            >
              + Add Precedent / Clause
            </button>
            <button
              type="button"
              onClick={() => setMode(mode === 'template' ? 'none' : 'template')}
              className="rounded-lg border border-[#1d4ed8] bg-white px-3 py-1.5 text-xs sm:text-sm font-medium text-[#1d4ed8] cursor-pointer"
            >
              + Add Firm Template
            </button>
          </div>
        ) : null
      }
    >
      {error && (
        <div className="mb-4 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {mode !== 'none' && (
        <form onSubmit={handleIngest} className="mb-6 rounded-xl border border-[#d1e0f5] bg-white p-5 space-y-4">
          <h2 className="text-base font-semibold">
            {mode === 'template' ? 'Create Approved Firm Template' : 'Ingest Knowledge Source into Firm RAG'}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Title *</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            {mode === 'template' ? (
              <div>
                <label className="block text-xs text-[#526b91] mb-1">Document Type</label>
                <input
                  type="text"
                  value={docType}
                  onChange={(e) => setDocType(e.target.value)}
                  className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
                />
              </div>
            ) : (
              <div>
                <label className="block text-xs text-[#526b91] mb-1">Source Category</label>
                <select
                  value={sourceType}
                  onChange={(e) => setSourceType(e.target.value)}
                  className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
                >
                  {SOURCE_TYPES.map((st) => (
                    <option key={st} value={st}>{st.replace('_', ' ')}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Jurisdiction</label>
              <input
                type="text"
                value={jurisdiction}
                onChange={(e) => setJurisdiction(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            {mode === 'source' && (
              <div className="sm:col-span-3">
                <label className="block text-xs text-[#526b91] mb-1">
                  Upload File (optional — PDF, DOCX, or TXT, max 15 MB)
                </label>
                <input
                  type="file"
                  accept=".pdf,.docx,.txt"
                  onChange={(e) => {
                    const selected = e.target.files?.[0] || null;
                    setKbFile(selected);
                    if (selected && !title.trim()) setTitle(selected.name);
                  }}
                  className="w-full text-xs border border-[#d1e0f5] rounded-lg px-2.5 py-2"
                />
              </div>
            )}
            <div className="sm:col-span-3">
              <label className="block text-xs text-[#526b91] mb-1">
                {mode === 'source' && kbFile ? 'Or paste additional text (optional)' : 'Legal Text / Clauses / Template Body *'}
              </label>
              <textarea
                rows={5}
                required={mode === 'template' || !kbFile}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="Paste approved precedent text, clauses, or firm drafting rules…"
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-[#1d4ed8] px-4 py-2 text-sm font-medium text-white cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Indexing…' : mode === 'template' ? 'Save Template' : 'Chunk & Index in Firm KB'}
            </button>
          </div>
        </form>
      )}

      {/* Semantic Search Test Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          loadLibrary(query);
        }}
        className="mb-6 flex gap-2"
      >
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search Firm Knowledge Base (precedents, clauses, guidelines)…"
          className="flex-1 rounded-lg border border-[#d1e0f5] bg-white px-3 py-2 text-sm"
        />
        <button type="submit" className="rounded-lg bg-[#1d4ed8] px-4 py-2 text-sm font-medium text-white cursor-pointer">
          Search RAG
        </button>
      </form>

      {searchResults.length > 0 && (
        <section className="mb-6 rounded-xl border border-[#bfdbfe] bg-white p-5 space-y-3">
          <h2 className="text-sm font-semibold text-[#1d4ed8]">Top Authorized Firm Matches</h2>
          {searchResults.map((res) => (
            <div key={res.chunkId} className="rounded-lg border border-[#e5eefb] p-3 text-sm">
              <div className="flex justify-between text-xs text-[#526b91] mb-1">
                <span className="font-semibold text-[#142d57]">{res.title}</span>
                <span>{res.provenanceLabel}</span>
              </div>
              <p className="text-xs text-[#142d57] whitespace-pre-wrap">{res.chunkContent}</p>
            </div>
          ))}
        </section>
      )}

      {loading ? (
        <p className="text-sm text-[#526b91]">Loading library…</p>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <section className="rounded-xl border border-[#d1e0f5] bg-white p-5">
            <h2 className="text-base font-semibold mb-3">Knowledge Sources ({sources.length})</h2>
            {sources.length === 0 ? (
              <p className="text-sm text-[#526b91]">No knowledge sources uploaded yet.</p>
            ) : (
              <ul className="divide-y divide-[#eef4fc] text-sm">
                {sources.map((s) => (
                  <li key={s.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-medium text-[#142d57]">{s.title}</p>
                      <p className="text-xs text-[#526b91]">
                        {s.source_type.replace('_', ' ')} • {s.jurisdiction} • {s.chunk_count} chunks
                      </p>
                    </div>
                    <span className="rounded-full px-2 py-0.5 text-xs bg-[#eff6ff] text-[#1d4ed8]">
                      {s.approval_status}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-xl border border-[#d1e0f5] bg-white p-5">
            <h2 className="text-base font-semibold mb-3">Approved Firm Templates ({templates.length})</h2>
            {templates.length === 0 ? (
              <p className="text-sm text-[#526b91]">No firm templates created yet.</p>
            ) : (
              <ul className="divide-y divide-[#eef4fc] text-sm">
                {templates.map((t) => (
                  <li key={t.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-medium text-[#142d57]">{t.name}</p>
                      <p className="text-xs text-[#526b91]">{t.document_type} • {t.jurisdiction}</p>
                    </div>
                    <span className="rounded-full px-2 py-0.5 text-xs bg-[#eff6ff] text-[#1d4ed8]">
                      {t.status}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </FirmLayout>
  );
}
