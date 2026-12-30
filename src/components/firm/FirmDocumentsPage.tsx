'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import FirmLayout from './FirmLayout';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';

const CLASSIFICATIONS = ['general', 'pleading', 'evidence', 'agreement', 'correspondence', 'order'];

export default function FirmDocumentsPage() {
  const { activeFirm, hasFirmPermission } = useApp();
  const searchParams = useSearchParams();
  const queryMatterId = searchParams.get('matterId') || '';
  const [docs, setDocs] = useState<any[]>([]);
  const [matters, setMatters] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState('');

  // Upload state
  const [file, setFile] = useState<File | null>(null);
  const [matterId, setMatterId] = useState(queryMatterId);
  const [classification, setClassification] = useState('general');
  const [uploading, setUploading] = useState(false);

  // Preview modal
  const [preview, setPreview] = useState<{ title: string; url: string; mimeType: string } | null>(null);

  // Version modal
  const [versionDoc, setVersionDoc] = useState<any | null>(null);
  const [versions, setVersions] = useState<any[]>([]);
  const [versionFile, setVersionFile] = useState<File | null>(null);
  const [versionBusy, setVersionBusy] = useState(false);

  useEffect(() => {
    if (queryMatterId) setMatterId(queryMatterId);
  }, [queryMatterId]);

  const loadDocs = useCallback(async () => {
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
      if (search.trim()) params.set('q', search.trim());
      if (classFilter) params.set('classification', classFilter);

      const [dRes, mRes] = await Promise.all([
        fetch(`/api/firm/documents?${params.toString()}`, {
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
      if (!dRes.ok) throw new Error(dJson?.error || 'Could not load documents.');
      setDocs(dJson.documents ?? []);
      if (mRes?.ok) {
        const mJson = await mRes.json().catch(() => ({}));
        setMatters(mJson.matters ?? []);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load documents.');
    } finally {
      setLoading(false);
    }
  }, [activeFirm?.orgId, search, classFilter, hasFirmPermission]);

  useEffect(() => {
    loadDocs();
  }, [loadDocs]);

  const handleUpload = async (e: FormEvent) => {
    e.preventDefault();
    if (!file || !activeFirm?.orgId) return;
    setUploading(true);
    setError(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Session expired.');

      const form = new FormData();
      form.set('orgId', activeFirm.orgId);
      if (matterId) form.set('matterId', matterId);
      form.set('classification', classification);
      form.set('file', file);

      const res = await fetch('/api/firm/documents', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload?.error || 'Upload failed.');
      setFile(null);
      await loadDocs();
    } catch (err: any) {
      setError(err?.message || 'Unable to upload document.');
    } finally {
      setUploading(false);
    }
  };

  const openSignedUrl = async (doc: any, mode: 'preview' | 'download') => {
    setError(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) return;
      const res = await fetch(
        `/api/firm/documents/${encodeURIComponent(doc.id)}/signed-url?orgId=${encodeURIComponent(activeFirm?.orgId || '')}&mode=${mode}`,
        { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' },
      );
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload?.error || 'Document authorization failed.');

      if (mode === 'download') {
        window.open(payload.signedUrl, '_blank', 'noopener,noreferrer');
      } else {
        setPreview({ title: payload.fileName, url: payload.signedUrl, mimeType: payload.mimeType });
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to access document.');
    }
  };

  const openVersions = async (doc: any) => {
    setError(null);
    setVersionDoc(doc);
    setVersions([]);
    setVersionFile(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) return;
      const res = await fetch(
        `/api/firm/documents/${encodeURIComponent(doc.id)}?orgId=${encodeURIComponent(activeFirm?.orgId || '')}`,
        { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' },
      );
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload?.error || 'Unable to load versions.');
      setVersions(payload.versions ?? []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load document versions.');
    }
  };

  const handleUploadVersion = async (e: FormEvent) => {
    e.preventDefault();
    if (!versionDoc || !versionFile || !activeFirm?.orgId) return;
    setVersionBusy(true);
    setError(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Session expired.');
      const form = new FormData();
      form.set('orgId', activeFirm.orgId);
      form.set('file', versionFile);
      const res = await fetch(`/api/firm/documents/${encodeURIComponent(versionDoc.id)}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload?.error || 'Version upload failed.');
      setVersionFile(null);
      await loadDocs();
      await openVersions(payload.document || versionDoc);
    } catch (err: any) {
      setError(err?.message || 'Unable to upload new version.');
    } finally {
      setVersionBusy(false);
    }
  };

  const archiveDoc = async (docId: string) => {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;
    await fetch(`/api/firm/documents/${encodeURIComponent(docId)}`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ orgId: activeFirm?.orgId }),
    });
    await loadDocs();
  };

  return (
    <FirmLayout
      title="Firm Documents"
      subtitle="Confidential documents stored in private Supabase buckets with short-lived signed access"
    >
      {error && (
        <div className="mb-4 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {hasFirmPermission('documents.upload') && (
        <form onSubmit={handleUpload} className="mb-6 rounded-xl border border-[#d1e0f5] bg-white p-5 space-y-3">
          <h2 className="text-base font-semibold">Upload Document (PDF, DOCX, DOC, JPG, PNG, TXT)</h2>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div className="sm:col-span-2">
              <label className="block text-xs text-[#526b91] mb-1">Select File (max 15 MB)</label>
              <input
                type="file"
                accept=".pdf,.docx,.doc,.jpg,.jpeg,.png,.txt"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
                className="w-full text-xs border border-[#d1e0f5] rounded-lg px-2.5 py-2"
              />
            </div>
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Link Matter (optional)</label>
              <select
                value={matterId}
                onChange={(e) => setMatterId(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-xs bg-white"
              >
                <option value="">General Firm Document</option>
                {matters.map((m) => (
                  <option key={m.id} value={m.id}>{m.title}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Classification</label>
              <select
                value={classification}
                onChange={(e) => setClassification(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-xs bg-white"
              >
                {CLASSIFICATIONS.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={!file || uploading}
              className="rounded-lg bg-[#1d4ed8] px-4 py-2 text-xs sm:text-sm font-medium text-white cursor-pointer disabled:opacity-50"
            >
              {uploading ? 'Uploading…' : 'Upload to Private Vault'}
            </button>
          </div>
        </form>
      )}

      <div className="mb-4 flex flex-wrap gap-3">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search file names…"
          className="flex-1 min-w-[200px] rounded-lg border border-[#d1e0f5] bg-white px-3 py-2 text-sm"
        />
        <select
          value={classFilter}
          onChange={(e) => setClassFilter(e.target.value)}
          className="rounded-lg border border-[#d1e0f5] bg-white px-3 py-2 text-sm"
        >
          <option value="">All Categories</option>
          {CLASSIFICATIONS.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </div>

      <div className="rounded-xl border border-[#d1e0f5] bg-white overflow-x-auto">
        {loading ? (
          <p className="p-5 text-sm text-[#526b91]">Loading documents…</p>
        ) : docs.length === 0 ? (
          <p className="p-8 text-center text-sm text-[#526b91]">No accessible documents found.</p>
        ) : (
          <table className="w-full text-sm text-left">
            <thead className="bg-[#f8fbff] text-xs uppercase text-[#526b91]">
              <tr>
                <th className="px-5 py-3">File Name</th>
                <th className="px-5 py-3">Category</th>
                <th className="px-5 py-3">Size</th>
                <th className="px-5 py-3 text-right">Authorized Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef4fc]">
              {docs.map((doc) => (
                <tr key={doc.id}>
                  <td className="px-5 py-3 font-medium text-[#142d57]">{doc.file_name}</td>
                  <td className="px-5 py-3 capitalize text-xs text-[#526b91]">{doc.classification}</td>
                  <td className="px-5 py-3 text-xs text-[#526b91]">
                    {(Number(doc.file_size || 0) / 1024).toFixed(1)} KB
                  </td>
                  <td className="px-5 py-3 text-right space-x-3 text-xs">
                    {hasFirmPermission('documents.view') && (
                      <button
                        type="button"
                        onClick={() => openSignedUrl(doc, 'preview')}
                        className="text-[#1d4ed8] hover:underline cursor-pointer"
                      >
                        Preview
                      </button>
                    )}
                    {hasFirmPermission('documents.download') && (
                      <button
                        type="button"
                        onClick={() => openSignedUrl(doc, 'download')}
                        className="text-[#142d57] hover:underline cursor-pointer"
                      >
                        Download
                      </button>
                    )}
                    {hasFirmPermission('documents.view') && (
                      <button
                        type="button"
                        onClick={() => openVersions(doc)}
                        className="text-[#526b91] hover:underline cursor-pointer"
                      >
                        v{doc.current_version || 1}
                      </button>
                    )}
                    {hasFirmPermission('documents.delete') && (
                      <button
                        type="button"
                        onClick={() => archiveDoc(doc.id)}
                        className="text-red-600 hover:underline cursor-pointer"
                      >
                        Archive
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {preview && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-4xl w-full h-[80vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-[#d1e0f5] flex items-center justify-between">
              <p className="font-semibold text-sm truncate">{preview.title}</p>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="text-xs font-medium text-[#1d4ed8] cursor-pointer"
              >
                Close Preview
              </button>
            </div>
            <div className="flex-1 bg-[#f8fbff] p-2">
              {preview.mimeType.startsWith('image/') ? (
                <img src={preview.url} alt={preview.title} className="max-h-full mx-auto object-contain" />
              ) : (
                <iframe src={preview.url} title={preview.title} className="w-full h-full border-0 rounded" />
              )}
            </div>
          </div>
        </div>
      )}

      {versionDoc && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-lg w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[#eef4fc] pb-3">
              <h3 className="text-sm font-semibold text-[#142d57] truncate">
                Version History — {versionDoc.file_name}
              </h3>
              <button
                type="button"
                onClick={() => setVersionDoc(null)}
                className="text-xs font-medium text-[#1d4ed8] cursor-pointer"
              >
                Close
              </button>
            </div>
            <ul className="divide-y divide-[#eef4fc] max-h-56 overflow-y-auto text-xs">
              {versions.length === 0 ? (
                <li className="py-3 text-[#526b91]">No versions recorded yet.</li>
              ) : (
                versions.map((v) => (
                  <li key={v.id} className="py-2 flex items-center justify-between">
                    <span className="font-medium text-[#142d57]">Version {v.version_number}</span>
                    <span className="text-[#526b91]">
                      {(Number(v.file_size || 0) / 1024).toFixed(1)} KB • {String(v.created_at || '').slice(0, 10)}
                    </span>
                  </li>
                ))
              )}
            </ul>
            {hasFirmPermission('documents.upload') && (
              <form onSubmit={handleUploadVersion} className="pt-3 border-t border-[#eef4fc] space-y-2">
                <label className="block text-xs text-[#526b91]">Upload New Version (max 15 MB)</label>
                <input
                  type="file"
                  accept=".pdf,.docx,.doc,.jpg,.jpeg,.png,.txt"
                  onChange={(e) => setVersionFile(e.target.files?.[0] || null)}
                  className="w-full text-xs border border-[#d1e0f5] rounded-lg px-2.5 py-2"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={!versionFile || versionBusy}
                    className="rounded-lg bg-[#1d4ed8] px-3 py-1.5 text-xs font-medium text-white cursor-pointer disabled:opacity-50"
                  >
                    {versionBusy ? 'Uploading…' : 'Upload New Version'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </FirmLayout>
  );
}
