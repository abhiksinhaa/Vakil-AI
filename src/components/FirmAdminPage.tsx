'use client';

import { useEffect, useRef, useState } from 'react';
import Navbar from './Navbar';
import { useApp } from '../context/AppContext';
import { createClient } from '../lib/supabase';
import { startCheckout } from '../lib/razorpay';
import FirmDraftUsageNotice from './FirmDraftUsageNotice';
import { Users, Trash2, Mail, Plus, Eye, FileDown } from 'lucide-react';
import { createDraftPdfBlob } from '../lib/exportDraftPdf';
import { authenticatedRecordRequest, fetchAuthenticatedBlob, getRecordAccessToken } from '../lib/recordApi';

interface OrgMember {
  id: string;
  user_id: string | null;
  invited_email: string;
  role: string;
  status: string;
  drafts_total: number;
}

interface Organization {
  id: string;
  name: string;
  owner_id: string;
  seats_total: number;
  drafts_limit: number;
  plan_expires_at: string;
}

interface FirmDraft {
  id: string;
  draft_type: string;
  document_type?: string;
  party1_name?: string;
  party2_name?: string;
  created_at: string;
  creator: string;
  isUploadedDocument: boolean;
}

interface FirmTask {
  id: string;
  title: string;
  due_date: string | null;
  status: string;
  creator: string;
}

interface FirmHearing {
  id: string;
  hearing_date: string;
  hearing_time?: string | null;
  court_name?: string | null;
  notes?: string | null;
  status: string;
  creator: string;
}

interface AdminCounts {
  drafts: number;
  tasks: number;
  hearings: number;
  deadlines: number;
}

interface AdminPage {
  offset: number;
  size: number;
  hasMore: {
    drafts: boolean;
    tasks: boolean;
    hearings: boolean;
    deadlines: boolean;
  };
}

export default function FirmAdminPage() {
  const { session, profile, refreshAccount, authLoading, accountLoading } = useApp();
  const [org, setOrg] = useState<Organization | null>(null);
  const [members, setMembers] = useState<OrgMember[]>([]);
  const [drafts, setDrafts] = useState<FirmDraft[]>([]);
  const [tasks, setTasks] = useState<FirmTask[]>([]);
  const [hearings, setHearings] = useState<FirmHearing[]>([]);
  const [deadlines, setDeadlines] = useState<FirmTask[]>([]);
  const [counts, setCounts] = useState<AdminCounts>({ drafts: 0, tasks: 0, hearings: 0, deadlines: 0 });
  const [page, setPage] = useState<AdminPage | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteUrl, setInviteUrl] = useState('');
  const [inviteFeedback, setInviteFeedback] = useState('');
  const [copyFeedback, setCopyFeedback] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState('');
  const [pdfError, setPdfError] = useState('');
  const [pdfLoadingId, setPdfLoadingId] = useState<string | null>(null);
  const [pdfPreview, setPdfPreview] = useState<{ id: string; title: string; url: string } | null>(null);
  const pdfObjectUrl = useRef<string | null>(null);
  const loadedForUserId = useRef<string | null>(null);
  const hasLoadedDashboard = useRef(false);

  const supabase = createClient();

  useEffect(() => {
    const userId = session?.user?.id;
    if (authLoading) return;

    if (!userId) {
      loadedForUserId.current = null;
      hasLoadedDashboard.current = false;
      setLoading(false);
      setDashboardError('Please sign in to access Firm Administration.');
      return;
    }

    if (loadedForUserId.current && loadedForUserId.current !== userId) {
      loadedForUserId.current = null;
      hasLoadedDashboard.current = false;
      setOrg(null);
      setMembers([]);
      setDrafts([]);
      setTasks([]);
      setHearings([]);
      setDeadlines([]);
      setCounts({ drafts: 0, tasks: 0, hearings: 0, deadlines: 0 });
      setPage(null);
      setLoading(true);
      setDashboardError('');
    }

    if (loadedForUserId.current === userId) return;
    if (accountLoading) return;

    const profileUserId = profile?.user_id || profile?.id;
    if (profileUserId && profileUserId !== userId) return;

    if (!profile) {
      const timeout = window.setTimeout(() => {
        setLoading(false);
        setDashboardError('Your account details could not be loaded. Please retry or refresh the page.');
      }, 10000);
      return () => window.clearTimeout(timeout);
    }

    if (!profile.org_id) {
      setLoading(false);
      setDashboardError('This account is not associated with a Firm organization.');
      return;
    }

    loadedForUserId.current = userId;
    fetchOrgData();
  }, [session?.user?.id, profile?.user_id, profile?.id, profile?.org_id, authLoading, accountLoading]);

  useEffect(() => () => {
    if (pdfObjectUrl.current) URL.revokeObjectURL(pdfObjectUrl.current);
  }, []);

  const fetchOrgData = async (offset = 0, append = false) => {
    if (!profile?.org_id) {
      setLoading(false);
      setDashboardError('This account is not associated with a Firm organization.');
      return;
    }

    if (append) setLoadingMore(true);
    else if (!hasLoadedDashboard.current) setLoading(true);
    setDashboardError('');
    const controller = new AbortController();
    let timeout = 0;
    try {
      const request = (async () => {
        const accessToken = await getRecordAccessToken();
        const response = await fetch(`/api/firm/admin?offset=${offset}`, {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: 'no-store',
          signal: controller.signal,
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Unable to load Firm dashboard.');
        return data;
      })();
      const data = await Promise.race([
        request,
        new Promise<never>((_, reject) => {
          timeout = window.setTimeout(() => {
            controller.abort();
            reject(new DOMException('Firm dashboard request timed out.', 'AbortError'));
          }, 15000);
        }),
      ]);

      setOrg(data.organization);
      setMembers(data.members || []);
      setCounts(data.counts);
      setPage(data.page);
      hasLoadedDashboard.current = true;
      if (append) {
        setDrafts((existing) => [...existing, ...(data.drafts || [])]);
        setTasks((existing) => [...existing, ...(data.tasks || [])]);
        setHearings((existing) => [...existing, ...(data.hearings || [])]);
        setDeadlines((existing) => [...existing, ...(data.deadlines || [])]);
      } else {
        setDrafts(data.drafts || []);
        setTasks(data.tasks || []);
        setHearings(data.hearings || []);
        setDeadlines(data.deadlines || []);
      }
    } catch (err) {
      console.error('Failed to fetch Firm dashboard data', err);
      setDashboardError(err instanceof Error && err.name === 'AbortError'
        ? 'The Firm dashboard request timed out. Please retry.'
        : err instanceof Error
          ? err.message
          : 'Unable to load Firm dashboard.');
    } finally {
      window.clearTimeout(timeout);
      if (!hasLoadedDashboard.current) setLoading(false);
      setLoadingMore(false);
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail || !org) return;

    setActionLoading(true);
    setInviteFeedback('');
    setInviteUrl('');
    setCopyFeedback('');
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      const accessToken = sessionData.session?.access_token;
      if (!accessToken) throw new Error('Please sign in again.');

      const res = await fetch('/api/org/invite', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          email: inviteEmail,
          orgId: org.id,
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      
      setInviteEmail('');
      await fetchOrgData();
      setInviteUrl(data.inviteUrl || `${window.location.origin}/login`);
      setInviteFeedback(data.emailSent
        ? 'Invitation email sent. The invitee must sign in with the invited email and accept.'
        : data.emailStatus === 'failed'
          ? 'The invitation was created, but email delivery failed. Copy this sign-in link and send it to the invitee.'
          : 'The invitation was created, but email is not configured. Copy this sign-in link and send it to the invitee.');
    } catch (err: any) {
      setInviteFeedback(err.message || 'Failed to invite member');
    } finally {
      setActionLoading(false);
    }
  };

  const copyInviteLink = async () => {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopyFeedback('Sign-in link copied.');
    } catch {
      setCopyFeedback('Copy the sign-in link from the field above.');
    }
  };

  const handleRemove = async (memberId: string) => {
    if (!org) return;
    const member = members.find((item) => item.id === memberId);
    const isPendingInvite = member?.status === 'invited';
    if (!confirm(isPendingInvite ? 'Cancel this pending invitation?' : 'Remove this Firm member?')) return;

    setActionLoading(true);
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      const accessToken = sessionData.session?.access_token;
      if (!accessToken) throw new Error('Please sign in again.');

      const res = await fetch('/api/org/remove', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          memberId,
          orgId: org.id,
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      
      await fetchOrgData();
    } catch (err: any) {
      alert(err.message || 'Failed to remove member');
    } finally {
      setActionLoading(false);
    }
  };

  const handleBuySeat = async () => {
    if (!session?.user?.id) return;
    
    setActionLoading(true);
    try {
      await startCheckout({
        plan: 'firm_seat',
        billingCycle: 'monthly',
        userId: session.user.id,
        userEmail: session.user.email,
        userName: profile?.full_name || session.user.email,
        onSuccess: async () => {
          await fetchOrgData();
          alert('Seat purchased successfully!');
        }
      });
    } catch (err: any) {
      alert(err.message || 'Failed to purchase seat');
    } finally {
      setActionLoading(false);
    }
  };

  const getDraftPdf = async (draft: FirmDraft, download = false) => {
    if (draft.isUploadedDocument) {
      const suffix = download ? '?download=1' : '';
      return fetchAuthenticatedBlob(`/api/firm/admin/drafts/${encodeURIComponent(draft.id)}/pdf${suffix}`);
    }

    const authorizedDraft = await authenticatedRecordRequest(
      `/api/firm/admin/drafts/${encodeURIComponent(draft.id)}/pdf?metadata=1`,
    );
    return createDraftPdfBlob(authorizedDraft.generatedDraft, {
      draftType: authorizedDraft.draftType,
      party1Name: authorizedDraft.party1Name,
      party2Name: authorizedDraft.party2Name,
    });
  };

  const openDraftPdf = async (draft: FirmDraft) => {
    setPdfLoadingId(draft.id);
    setPdfError('');
    try {
      const blob = await getDraftPdf(draft);
      if (pdfObjectUrl.current) URL.revokeObjectURL(pdfObjectUrl.current);
      const url = URL.createObjectURL(blob);
      pdfObjectUrl.current = url;
      setPdfPreview({
        id: draft.id,
        title: draft.party1_name || draft.document_type || draft.draft_type,
        url,
      });
    } catch (error) {
      setPdfError(error instanceof Error ? error.message : 'Unable to open this PDF.');
    } finally {
      setPdfLoadingId(null);
    }
  };

  const downloadDraftPdf = async (draft: FirmDraft) => {
    setPdfLoadingId(draft.id);
    setPdfError('');
    try {
      const blob = await getDraftPdf(draft, true);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const name = (draft.party1_name || draft.document_type || draft.draft_type)
        .replace(/[^\w.-]+/g, '_')
        .replace(/\.pdf$/i, '');
      link.href = url;
      link.download = `${name || 'firm_draft'}.pdf`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (error) {
      setPdfError(error instanceof Error ? error.message : 'Unable to download this PDF.');
    } finally {
      setPdfLoadingId(null);
    }
  };

  const closePdfPreview = () => {
    if (pdfObjectUrl.current) URL.revokeObjectURL(pdfObjectUrl.current);
    pdfObjectUrl.current = null;
    setPdfPreview(null);
  };

  const loadMore = () => {
    if (!page || loadingMore) return;
    fetchOrgData(page.offset + page.size, true);
  };

  if (authLoading || (!profile && accountLoading) || loading) {
    return <div className="min-h-screen bg-[#020b14]"><Navbar /><div className="p-8 text-cream">Loading...</div></div>;
  }

  if (!org || org.owner_id !== session?.user?.id) {
    const accessError = dashboardError ||
      (!profile?.org_id
        ? 'This account is not associated with a Firm organization.'
        : 'Only the Firm owner can access this dashboard.');
    return (
      <div className="min-h-screen bg-[#020b14] flex flex-col">
        <Navbar />
        <div className="p-8 text-center mt-20">
          <h2 className="text-2xl font-display text-cream mb-4">Firm Administration</h2>
          <p role="alert" className="text-cream/70 mb-6">{accessError}</p>
          {dashboardError && (
            <button
              type="button"
              onClick={() => {
                if (!profile) void refreshAccount();
                else void fetchOrgData();
              }}
              className="mr-3 rounded-lg border border-gold/40 px-4 py-2 text-gold"
            >
              Retry
            </button>
          )}
          {!profile?.org_id && <a href="/pricing" className="btn-primary">View Pricing</a>}
        </div>
      </div>
    );
  }

  const ownerIsListed = members.some((member) => member.user_id === org.owner_id && member.status === 'active');
  const seatsUsed = Math.max(
    1,
    members.filter((member) => ['active', 'invited'].includes(member.status)).length + (ownerIsListed ? 0 : 1),
  );
  const seatLimit = Math.max(3, org.seats_total || 3);

  return (
    <div className="min-h-screen bg-[#020b14] flex flex-col relative">
      <Navbar />
      <div className="flex-1 max-w-5xl w-full mx-auto px-4 py-10 relative z-10 mt-16">
        
        <div className="mb-8 flex items-center justify-between">
          <div>
            <h1 className="font-display text-3xl font-bold text-cream mb-2">{org.name} Dashboard</h1>
            <p className="text-cream/70">Manage your team members and view pooled draft usage.</p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
          <div className="card p-6 border border-gold/30 bg-[#07111f]">
            <h3 className="text-lg font-semibold text-gold mb-2">Pooled Drafts (This Month)</h3>
            <FirmDraftUsageNotice enabled={!!profile?.org_id} className="mt-3" />
          </div>
          <div className="card p-6 border border-gold/30 bg-[#07111f]">
            <h3 className="text-lg font-semibold text-gold mb-2">Team Seats</h3>
            <div className="flex items-end gap-2">
              <span className="text-4xl font-bold text-cream">{seatsUsed}</span>
              <span className="text-cream/50 mb-1">/ {seatLimit} used</span>
            </div>
            <p className="mt-2 text-sm text-cream/60">
              3 seats are included (owner + 2 members){seatLimit > 3 ? '; paid extra seats are also active.' : '.'}
            </p>
            <button 
              onClick={handleBuySeat} 
              disabled={actionLoading}
              className="mt-4 w-full py-2 rounded-xl bg-gold/10 text-gold border border-gold/30 hover:bg-gold hover:text-[#020b14] transition-all text-sm font-medium flex items-center justify-center gap-2"
            >
              <Plus className="w-4 h-4" /> Buy Extra Seat (₹299)
            </button>
          </div>
        </div>

        <div className="card p-6 mb-8 border border-border">
          <h3 className="text-lg font-semibold text-cream mb-4">Invite Member</h3>
          <form onSubmit={handleInvite} className="flex gap-4">
            <input 
              type="email" 
              placeholder="colleague@firm.com" 
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              className="flex-1"
              required
            />
            <button 
              type="submit" 
              disabled={actionLoading || seatsUsed >= seatLimit}
              className="btn-primary flex items-center gap-2"
            >
              <Mail className="w-4 h-4" /> Send Invite
            </button>
          </form>
          {inviteFeedback && <p role="status" className="text-sm text-cream/80 mt-3">{inviteFeedback}</p>}
          {!actionLoading && inviteUrl && (
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input aria-label="Invitee sign-in link" type="url" readOnly value={inviteUrl} className="flex-1" />
              <button type="button" onClick={copyInviteLink} className="rounded-lg border border-gold/40 px-4 py-2 text-sm text-gold hover:bg-gold/10">
                Copy link
              </button>
            </div>
          )}
          {copyFeedback && <p role="status" className="text-sm text-cream/60 mt-2">{copyFeedback}</p>}
          {seatsUsed >= seatLimit && (
            <p className="text-red-400 text-sm mt-2">You have reached your seat limit. Please buy an extra seat to invite more members.</p>
          )}
        </div>

        {dashboardError && (
          <p role="alert" className="mb-6 rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
            {dashboardError}
          </p>
        )}

        <div className="grid grid-cols-2 gap-3 mb-8 lg:grid-cols-4">
          {[
            ['Firm drafts', counts.drafts],
            ['Tasks', counts.tasks],
            ['Hearings', counts.hearings],
            ['Deadlines', counts.deadlines],
          ].map(([label, count]) => (
            <div key={label} className="card border border-border p-4">
              <p className="text-sm text-cream/55">{label}</p>
              <p className="mt-1 text-2xl font-semibold text-cream">{count}</p>
            </div>
          ))}
        </div>

        <div className="card p-6 border border-border mb-8">
          <h3 className="text-lg font-semibold text-cream mb-4 flex items-center gap-2">
            <Users className="w-5 h-5 text-gold" /> Firm Members
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-cream/80">
              <thead className="border-b border-border text-cream/50 uppercase">
                <tr>
                  <th className="py-3 px-4">Email</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Firm drafts</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {members.map(member => (
                  <tr key={member.id} className="border-b border-border/50">
                    <td className="py-3 px-4 font-medium">{member.invited_email}</td>
                    <td className="py-3 px-4">
                      <span className={`px-2 py-1 rounded-full text-xs ${member.status === 'active' ? 'bg-emerald-500/10 text-emerald-400' : 'bg-yellow-500/10 text-yellow-400'}`}>
                        {member.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 capitalize">{member.role}</td>
                    <td className="py-3 px-4">{member.drafts_total}</td>
                    <td className="py-3 px-4 text-right">
                      {member.user_id !== org.owner_id && (
                        <button 
                          onClick={() => handleRemove(member.id)}
                          disabled={actionLoading}
                          className="p-2 rounded-lg text-red-400 hover:bg-red-500/10 transition-colors"
                          title={member.status === 'invited' ? 'Cancel Invite' : 'Remove Member'}
                          aria-label={member.status === 'invited' ? 'Cancel invite' : 'Remove member'}
                        >
                          <Trash2 className="w-4 h-4" />
                          <span className="ml-1">{member.status === 'invited' ? 'Cancel invite' : 'Remove'}</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <section className="card p-6 border border-border mb-8">
          <div className="mb-4 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-cream">Firm Drafts</h2>
              <p className="text-sm text-cream/55">{counts.drafts} total; only records created after your Firm membership began.</p>
            </div>
            <span className="text-sm text-cream/50">Showing {drafts.length}</span>
          </div>
          {pdfError && <p role="alert" className="mb-4 text-sm text-red-300">{pdfError}</p>}
          {drafts.length === 0 ? (
            <p className="py-8 text-center text-sm text-cream/50">No Firm drafts or documents yet.</p>
          ) : (
            <div className="divide-y divide-border/60">
              {drafts.map((draft) => (
                <div key={draft.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-cream">{draft.party1_name || draft.document_type || draft.draft_type}</p>
                    <p className="mt-1 text-xs text-cream/50">
                      {draft.isUploadedDocument ? 'Uploaded PDF' : draft.document_type || draft.draft_type}
                      {' · '}{draft.creator}
                      {' · '}{new Date(draft.created_at).toLocaleDateString()}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <button
                      type="button"
                      onClick={() => openDraftPdf(draft)}
                      disabled={pdfLoadingId === draft.id}
                      className="inline-flex items-center gap-2 rounded-lg border border-gold/40 px-3 py-2 text-sm text-gold hover:bg-gold/10 disabled:opacity-50"
                    >
                      <Eye className="h-4 w-4" /> View PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadDraftPdf(draft)}
                      disabled={pdfLoadingId === draft.id}
                      className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-cream/80 hover:bg-white/5 disabled:opacity-50"
                    >
                      <FileDown className="h-4 w-4" /> Download
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="card p-6 border border-border mb-8">
          <h2 className="text-lg font-semibold text-cream mb-4">My Tasks</h2>
          {tasks.length === 0 ? (
            <p className="py-6 text-center text-sm text-cream/50">No Firm tasks yet.</p>
          ) : (
            <div className="divide-y divide-border/60">
              {tasks.map((task) => (
                <div key={task.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-cream">{task.title}</p>
                  <p className="text-xs text-cream/50">{task.creator} · {task.status}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="card p-6 border border-border mb-8">
          <h2 className="text-lg font-semibold text-cream mb-4">Hearings ({counts.hearings})</h2>
          {hearings.length === 0 ? (
            <p className="py-6 text-center text-sm text-cream/50">No Firm hearings yet.</p>
          ) : (
            <div className="divide-y divide-border/60">
              {hearings.map((hearing) => (
                <div key={hearing.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-cream">{hearing.court_name || 'Hearing'} · {new Date(hearing.hearing_date).toLocaleDateString()}</p>
                  <p className="text-xs text-cream/50">{hearing.creator}{hearing.hearing_time ? ` · ${hearing.hearing_time}` : ''}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="card p-6 border border-border mb-8">
          <h2 className="text-lg font-semibold text-cream mb-4">Deadlines ({counts.deadlines})</h2>
          {deadlines.length === 0 ? (
            <p className="py-6 text-center text-sm text-cream/50">No Firm deadlines yet.</p>
          ) : (
            <div className="divide-y divide-border/60">
              {deadlines.map((deadline) => (
                <div key={deadline.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-cream">{deadline.title} · Due {deadline.due_date ? new Date(`${deadline.due_date}T00:00:00`).toLocaleDateString() : '—'}</p>
                  <p className="text-xs text-cream/50">{deadline.creator}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        {page && Object.values(page.hasMore).some(Boolean) && (
          <div className="mb-8 text-center">
            <button type="button" onClick={loadMore} disabled={loadingMore} className="rounded-lg border border-gold/40 px-5 py-2 text-sm text-gold disabled:opacity-50">
              {loadingMore ? 'Loading...' : 'Load older records'}
            </button>
          </div>
        )}

      </div>

      {pdfPreview && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/80 p-3 sm:p-8" role="presentation" onClick={closePdfPreview}>
          <section className="flex h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-border bg-[#07111f]" role="dialog" aria-modal="true" aria-labelledby="firm-pdf-title" onClick={(event) => event.stopPropagation()}>
            <header className="flex items-center justify-between gap-4 border-b border-border p-4">
              <h2 id="firm-pdf-title" className="truncate font-semibold text-cream">{pdfPreview.title}</h2>
              <button type="button" onClick={closePdfPreview} className="rounded-lg px-3 py-2 text-sm text-cream/70 hover:bg-white/5">Close</button>
            </header>
            <iframe title={`PDF preview: ${pdfPreview.title}`} src={pdfPreview.url} className="min-h-0 flex-1 bg-white" />
          </section>
        </div>
      )}
    </div>
  );
}
