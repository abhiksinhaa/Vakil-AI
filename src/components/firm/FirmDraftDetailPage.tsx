'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import FirmLayout from './FirmLayout';
import { useApp } from '../../context/AppContext';
import { createDraftPdfBlob } from '../../lib/exportDraftPdf';
import { createFirmDraftDocxBlob } from '../../lib/firm/docxExport';
import { supabase } from '../../lib/supabase';

function plainTextToHtml(text: string): string {
  return String(text || '')
    .split('\n')
    .map((line) => `<p>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') || '<br />'}</p>`)
    .join('');
}

export default function FirmDraftDetailPage({ draftId }: { draftId: string }) {
  const { activeFirm, hasFirmPermission } = useApp();
  const [data, setData] = useState<any>(null);
  const [teamMembers, setTeamMembers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [editorText, setEditorText] = useState('');
  const [reviewerId, setReviewerId] = useState('');
  const [reviewNotes, setReviewNotes] = useState('');
  const [commentText, setCommentText] = useState('');
  const [compareVersion, setCompareVersion] = useState<number | null>(null);

  const editor = useEditor({
    extensions: [StarterKit],
    immediatelyRender: false,
    content: '',
    onUpdate: ({ editor: ed }) => {
      setEditorText(ed.getText({ blockSeparator: '\n' }));
    },
  });

  const loadDraft = useCallback(async () => {
    if (!activeFirm?.orgId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const { data: sessionRes } = await supabase.auth.getSession();
      const token = sessionRes.session?.access_token;
      if (!token) return;
      const [dRes, tRes] = await Promise.all([
        fetch(`/api/firm/drafts/${encodeURIComponent(draftId)}?orgId=${encodeURIComponent(activeFirm.orgId)}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        }),
        hasFirmPermission('firm.members.view')
          ? fetch(`/api/firm/team?orgId=${encodeURIComponent(activeFirm.orgId)}`, {
              headers: { Authorization: `Bearer ${token}` },
              cache: 'no-store',
            })
          : Promise.resolve(null),
      ]);
      const payload = await dRes.json().catch(() => ({}));
      if (!dRes.ok) throw new Error(payload?.error || 'Could not load draft.');
      setData(payload);
      const raw = payload?.draft?.generated_draft || '';
      const richHtml = payload?.draft?.generation_metadata?.richHtml;
      setEditorText(raw);
      editor?.commands.setContent(typeof richHtml === 'string' && richHtml.trim() ? richHtml : plainTextToHtml(raw));
      if (tRes?.ok) {
        const tJson = await tRes.json().catch(() => ({}));
        setTeamMembers((tJson.members ?? []).filter((m: any) => m.status === 'active' && m.user_id));
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load draft.');
    } finally {
      setLoading(false);
    }
  }, [activeFirm?.orgId, draftId, editor, hasFirmPermission]);

  useEffect(() => {
    loadDraft();
  }, [loadDraft]);

  const mutateDraft = async (body: Record<string, unknown>, okMessage?: string) => {
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const { data: sessionRes } = await supabase.auth.getSession();
      const token = sessionRes.session?.access_token;
      if (!token) throw new Error('Session expired.');
      const res = await fetch(`/api/firm/drafts/${encodeURIComponent(draftId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ orgId: activeFirm?.orgId, ...body }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload?.error || 'Action failed.');
      if (okMessage) setFeedback(okMessage);
      await loadDraft();
    } catch (err: any) {
      setError(err?.message || 'Unable to update draft.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportPdf = async () => {
    if (!data?.draft) return;
    const blob = await createDraftPdfBlob({
      draftType: data.draft.title || data.draft.document_type,
      generatedDraft: editorText,
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(data.draft.title || 'firm_draft').replace(/\s+/g, '_')}.pdf`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportDocx = async () => {
    if (!data?.draft) return;
    const blob = await createFirmDraftDocxBlob({
      title: data.draft.title || data.draft.document_type || 'Legal Draft',
      firmName: activeFirm?.orgName,
      content: editorText,
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(data.draft.title || 'firm_draft').replace(/\s+/g, '_')}.docx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const compareTarget = useMemo(() => {
    if (!compareVersion || !data?.versions) return null;
    return data.versions.find((v: any) => v.version_number === compareVersion) ?? null;
  }, [compareVersion, data?.versions]);

  const draft = data?.draft;
  const status = draft?.approval_status || 'DRAFT';
  const safeguards = data?.safeguards;

  return (
    <FirmLayout
      title={draft?.title || 'Firm Draft Editor'}
      subtitle={draft ? `Version ${draft.current_version || 1} • Status: ${status} • Mode: ${draft.drafting_mode || 'standard'}` : undefined}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <Link href="/firm/drafting" className="text-sm text-[#1d4ed8] hover:underline">
          ← Back to Firm Drafting
        </Link>
        {draft && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleExportPdf}
              className="rounded-lg border border-[#d1e0f5] bg-white px-3 py-1.5 text-xs font-medium text-[#142d57] cursor-pointer"
            >
              Export PDF
            </button>
            <button
              type="button"
              onClick={handleExportDocx}
              className="rounded-lg border border-[#d1e0f5] bg-white px-3 py-1.5 text-xs font-medium text-[#142d57] cursor-pointer"
            >
              Export DOCX
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="rounded-lg border border-[#d1e0f5] bg-white px-3 py-1.5 text-xs font-medium text-[#142d57] cursor-pointer"
            >
              Print
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="mb-4 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}
      {feedback && (
        <div className="mb-4 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {feedback}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-[#526b91]">Loading draft workspace…</p>
      ) : draft ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left 2 cols: Safeguards + Tiptap Rich Editor */}
          <div className="lg:col-span-2 space-y-4">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 space-y-1">
              <p className="font-semibold">
                Advocate Review Required — Verify All Facts & Citations Before Filing
              </p>
              {safeguards?.placeholders?.length > 0 && (
                <p>
                  Missing / Unconfirmed Placeholders ({safeguards.placeholders.length}):{' '}
                  {safeguards.placeholders.slice(0, 5).join(', ')}
                </p>
              )}
              {safeguards?.citationMatches?.length > 0 && (
                <p>
                  Citations Referenced (Verify against official reporter / India Code):{' '}
                  {safeguards.citationMatches.slice(0, 5).join(', ')}
                </p>
              )}
            </div>

            {/* Rich Text Toolbar */}
            <div className="rounded-xl border border-[#d1e0f5] bg-white overflow-hidden">
              <div className="px-4 py-2 border-b border-[#e5eefb] bg-[#f8fbff] flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => editor?.chain().focus().toggleBold().run()}
                    className="rounded border border-[#d1e0f5] bg-white px-2 py-1 font-bold cursor-pointer"
                  >
                    B
                  </button>
                  <button
                    type="button"
                    onClick={() => editor?.chain().focus().toggleItalic().run()}
                    className="rounded border border-[#d1e0f5] bg-white px-2 py-1 italic cursor-pointer"
                  >
                    I
                  </button>
                  <button
                    type="button"
                    onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}
                    className="rounded border border-[#d1e0f5] bg-white px-2 py-1 cursor-pointer"
                  >
                    H2
                  </button>
                  <button
                    type="button"
                    onClick={() => editor?.chain().focus().toggleOrderedList().run()}
                    className="rounded border border-[#d1e0f5] bg-white px-2 py-1 cursor-pointer"
                  >
                    1. List
                  </button>
                </div>

                {hasFirmPermission('drafts.edit') && status !== 'FINALIZED' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      mutateDraft(
                        { action: 'save_version', content: editorText, richHtml: editor?.getHTML() || '' },
                        'Saved new version.',
                      )
                    }
                    className="rounded-lg bg-[#1d4ed8] px-3 py-1.5 text-xs font-medium text-white cursor-pointer disabled:opacity-60"
                  >
                    {status === 'APPROVED' ? 'Save Revision (Resets Approval)' : 'Save New Version'}
                  </button>
                )}
              </div>

              <div className="p-5 prose prose-sm max-w-none min-h-[420px] focus:outline-none">
                <EditorContent editor={editor} />
              </div>
            </div>

            {compareTarget && (
              <div className="rounded-xl border border-[#d1e0f5] bg-white p-4">
                <div className="flex justify-between items-center mb-2">
                  <p className="text-xs font-semibold text-[#142d57]">
                    Comparing against Version {compareTarget.version_number}
                  </p>
                  <button
                    type="button"
                    onClick={() => setCompareVersion(null)}
                    className="text-xs text-[#1d4ed8] cursor-pointer"
                  >
                    Hide Comparison
                  </button>
                </div>
                <pre className="whitespace-pre-wrap text-xs text-[#526b91] bg-[#f8fbff] p-3 rounded border border-[#e5eefb] max-h-64 overflow-y-auto">
                  {compareTarget.content}
                </pre>
              </div>
            )}
          </div>

          {/* Right column: Review & Approval + Versions + Comments */}
          <div className="space-y-4">
            <section className="rounded-xl border border-[#d1e0f5] bg-white p-4 space-y-3">
              <h2 className="text-sm font-semibold text-[#142d57]">Review & Approval Workflow</h2>

              {(status === 'DRAFT' || status === 'CHANGES_REQUESTED') && hasFirmPermission('drafts.edit') && (
                <div className="space-y-2">
                  <select
                    value={reviewerId}
                    onChange={(e) => setReviewerId(e.target.value)}
                    className="w-full rounded-lg border border-[#d1e0f5] px-2.5 py-1.5 text-xs bg-white"
                  >
                    <option value="">Assign reviewer (optional)</option>
                    {teamMembers.map((m) => (
                      <option key={m.user_id} value={m.user_id}>{m.displayName} ({m.roleName})</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => mutateDraft({ action: 'submit_review', reviewerId: reviewerId || null }, 'Submitted for review.')}
                    className="w-full rounded-lg bg-[#1d4ed8] px-3 py-2 text-xs font-medium text-white cursor-pointer"
                  >
                    Submit for Review
                  </button>
                </div>
              )}

              {status === 'IN_REVIEW' && (
                <div className="space-y-2">
                  <textarea
                    rows={2}
                    value={reviewNotes}
                    onChange={(e) => setReviewNotes(e.target.value)}
                    placeholder="Reviewer notes or required change reason…"
                    className="w-full rounded-lg border border-[#d1e0f5] px-2.5 py-1.5 text-xs"
                  />
                  <div className="flex gap-2">
                    {hasFirmPermission('drafts.review') && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => mutateDraft({ action: 'request_changes', notes: reviewNotes }, 'Changes requested.')}
                        className="flex-1 rounded-lg border border-amber-600 text-amber-700 px-3 py-1.5 text-xs font-medium cursor-pointer"
                      >
                        Request Changes
                      </button>
                    )}
                    {hasFirmPermission('drafts.approve') && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => mutateDraft({ action: 'approve', notes: reviewNotes }, 'Draft approved.')}
                        className="flex-1 rounded-lg bg-emerald-600 text-white px-3 py-1.5 text-xs font-medium cursor-pointer"
                      >
                        Approve Draft
                      </button>
                    )}
                  </div>
                </div>
              )}

              {status === 'APPROVED' && hasFirmPermission('drafts.finalize') && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => mutateDraft({ action: 'finalize' }, 'Draft finalized.')}
                  className="w-full rounded-lg bg-[#142d57] px-3 py-2 text-xs font-medium text-white cursor-pointer"
                >
                  Mark as Finalized
                </button>
              )}

              {status === 'FINALIZED' && (
                <p className="text-xs text-emerald-700 font-medium">
                  Finalized (v{draft.approved_version || draft.current_version}). Ready for client/court export.
                </p>
              )}
            </section>

            <section className="rounded-xl border border-[#d1e0f5] bg-white p-4 space-y-2">
              <h2 className="text-sm font-semibold text-[#142d57]">Version History</h2>
              <ul className="divide-y divide-[#eef4fc] text-xs">
                {(data?.versions ?? []).map((v: any) => (
                  <li key={v.id} className="py-2 flex items-center justify-between">
                    <span>v{v.version_number} • {String(v.created_at).slice(0, 10)}</span>
                    <button
                      type="button"
                      onClick={() => setCompareVersion(v.version_number)}
                      className="text-[#1d4ed8] hover:underline cursor-pointer"
                    >
                      Compare
                    </button>
                  </li>
                ))}
              </ul>
            </section>

            <section className="rounded-xl border border-[#d1e0f5] bg-white p-4 space-y-3">
              <h2 className="text-sm font-semibold text-[#142d57]">Review Comments</h2>
              <form
                onSubmit={(e: FormEvent) => {
                  e.preventDefault();
                  if (!commentText.trim()) return;
                  mutateDraft({ action: 'add_comment', comment: commentText }, 'Comment posted.');
                  setCommentText('');
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="Add comment…"
                  className="flex-1 rounded-lg border border-[#d1e0f5] px-2.5 py-1.5 text-xs"
                />
                <button type="submit" className="rounded-lg bg-[#1d4ed8] px-3 py-1.5 text-xs font-medium text-white cursor-pointer">
                  Post
                </button>
              </form>
              <ul className="space-y-2 text-xs">
                {(data?.comments ?? []).map((c: any) => (
                  <li key={c.id} className="rounded bg-[#f8fbff] p-2.5 border border-[#e5eefb]">
                    <p className="text-[#142d57]">{c.comment_text}</p>
                    <p className="text-[10px] text-[#526b91] mt-1">{String(c.created_at).slice(0, 16).replace('T', ' ')}</p>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      ) : null}
    </FirmLayout>
  );
}
