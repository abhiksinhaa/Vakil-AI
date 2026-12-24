'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Navbar from './Navbar';
import BottomNav from './BottomNav';
import DraftPreview from './DraftPreview';
import DocumentReviewOverlay from './DocumentReviewOverlay';
import DocumentDiffView from './DocumentDiffView';
import { useApp } from '../context/AppContext';
import { supabase } from '../lib/supabase';
import { fetchAuthenticatedBlob, updateRecord } from '../lib/recordApi';
import {
  DISCLAIMER,
  filterSelectedAnchoredIssues,
  shouldShowRegenerateButton,
  type AnalyzedIssue,
} from '../lib/documentAi';

type Tab = 'overview' | 'content' | 'details';
type AIAction = 'summary' | 'analyze' | 'risks' | 'extract' | null;

interface ReviewState {
  draftId: string;
  documentHash: string;
  extractedText: string;
  filename: string;
  summary: string;
  issues: AnalyzedIssue[];
}

interface Message {
  role: 'user' | 'assistant';
  content: string;
}

export default function DocumentWorkspace({ draftId }: { draftId: string }) {
  const router = useRouter();
  const { session, profile, refreshAccount } = useApp();

  const [doc, setDoc] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  
  const [activeTab, setActiveTab] = useState<Tab>('overview');
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);

  // AI State (other 4 actions + Ask AI)
  const [aiAction, setAiAction] = useState<AIAction>(null);
  const [aiResult, setAiResult] = useState<any>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [showIndicTextNotice, setShowIndicTextNotice] = useState(false);

  // Review & Regenerate Flow State
  const [reviewState, setReviewState] = useState<ReviewState | null>(null);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [noIssuesFound, setNoIssuesFound] = useState(false);
  const [isReviewOpen, setIsReviewOpen] = useState(false);
  const [hasReviewedOnce, setHasReviewedOnce] = useState(false);
  const [selectedIssueIds, setSelectedIssueIds] = useState<string[]>([]);

  const [regenLoading, setRegenLoading] = useState(false);
  const [regenError, setRegenError] = useState<string | null>(null);
  const [revisedDraft, setRevisedDraft] = useState('');
  const [revisedDraftId, setRevisedDraftId] = useState<string | null>(null);
  const [revisedTitle, setRevisedTitle] = useState('');
  const [originalTextForDiff, setOriginalTextForDiff] = useState('');
  const [compareWithOriginal, setCompareWithOriginal] = useState(false);
  const [isSavingRevised, setIsSavingRevised] = useState(false);
  const [revisedSaveSuccess, setRevisedSaveSuccess] = useState(false);

  // Chat State
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<Message[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  
  // Organization State
  const [matters, setMatters] = useState<any[]>([]);
  const [showMatterSelect, setShowMatterSelect] = useState(false);
  const [savingAction, setSavingAction] = useState(false);
  
  const chatEndRef = useRef<HTMLDivElement>(null);
  const previewBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Clear review/regenerate state whenever active document changes.
    setReviewState(null);
    setReviewLoading(false);
    setReviewError(null);
    setNoIssuesFound(false);
    setIsReviewOpen(false);
    setHasReviewedOnce(false);
    setSelectedIssueIds([]);
    setRegenLoading(false);
    setRegenError(null);
    setRevisedDraft('');
    setRevisedDraftId(null);
    setRevisedTitle('');
    setOriginalTextForDiff('');
    setCompareWithOriginal(false);
    setRevisedSaveSuccess(false);
  }, [draftId]);

  useEffect(() => {
    if (isChatOpen) {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatMessages, isChatOpen]);

  useEffect(() => () => {
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
  }, [pdfUrl]);

  useEffect(() => {
    const fetchDoc = async () => {
      if (!session?.user?.id) return;
      try {
        const { data, error } = await supabase
          .from('drafts')
          .select('*')
          .eq('id', draftId)
          .eq('user_id', session.user.id)
          .single();

        if (error) throw error;
        setDoc(data);

        // Pre-fetch matters for 'Add to Matter'
        const { data: mData } = await supabase
          .from('matters')
          .select('id, title, case_type')
          .eq('user_id', session.user.id);
        if (mData) setMatters(mData);

        // Fetch private PDFs through an authenticated server route, never a signed URL.
        if (data.amount) {
          try {
            const pdfBlob = await fetchAuthenticatedBlob(`/api/documents/${encodeURIComponent(draftId)}/pdf`);
            setPdfUrl(URL.createObjectURL(pdfBlob));
          } catch (pdfError) {
            console.error('Failed to load private PDF preview', pdfError);
          }
        }
      } catch (err: any) {
        console.error('Failed to load document', err);
        setError('Document not found or access denied.');
      } finally {
        setLoading(false);
      }
    };
    fetchDoc();
  }, [draftId, session?.user?.id]);

  const runAIAction = async (action: AIAction) => {
    if (!action) return;
    setAiAction(action);
    setAiResult(null);
    setAiLoading(true);

    try {
      const { data: { session }, error: authError } = await supabase.auth.getSession();
      if (authError || !session?.access_token) {
        throw new Error(authError?.message || 'Authentication required. Please sign in again.');
      }

      const res = await fetch('/api/document-ai', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          draftId,
          actionType: action
        })
      });
      
      const data = await res.json();
      if (!res.ok) {
        const message = typeof data?.error === 'string'
          ? data.error
          : data?.error?.message || 'Failed to analyze document';
        throw new Error(message);
      }
      
      setShowIndicTextNotice(Boolean(data.containsIndicText));
      setAiResult(data.result);
      
      // If it's a summary and we don't have one saved, optionally save it to generated_draft
      if (action === 'summary' && !doc.generated_draft) {
        await updateRecord(draftId, { type: 'draft', generatedDraft: data.result });
        setDoc(prev => ({ ...prev, generated_draft: data.result }));
      }
      
    } catch (err: any) {
      setAiResult(`Error: ${err.message}. Please try again.`);
    } finally {
      setAiLoading(false);
    }
  };

  const sendChatMessage = async () => {
    if (!chatInput.trim() || chatLoading) return;
    
    const userText = chatInput.trim();
    setChatInput('');
    setChatMessages(prev => [...prev, { role: 'user', content: userText }]);
    setChatLoading(true);

    try {
      const { data: { session }, error: authError } = await supabase.auth.getSession();
      if (authError || !session?.access_token) {
        throw new Error(authError?.message || 'Authentication required. Please sign in again.');
      }

      const res = await fetch('/api/document-ai', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          draftId,
          actionType: 'chat',
          userMessage: userText
        })
      });
      
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Chat failed');
      
      setShowIndicTextNotice(Boolean(data.containsIndicText));
      setChatMessages(prev => [...prev, {
        role: 'assistant',
        content: typeof data.result === 'object' ? data.result.answer : data.result,
      }]);
    } catch (err: any) {
      setChatMessages(prev => [...prev, { role: 'assistant', content: `Error: ${err.message}` }]);
    } finally {
      setChatLoading(false);
    }
  };

  const handleStartDocumentReview = async () => {
    if (reviewLoading) return;
    setReviewLoading(true);
    setReviewError(null);
    setNoIssuesFound(false);

    try {
      const { data: { session: authSession }, error: authError } = await supabase.auth.getSession();
      if (authError || !authSession?.access_token) {
        throw new Error(authError?.message || 'Authentication required. Please sign in again.');
      }

      const response = await fetch('/api/document-ai', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authSession.access_token}`,
        },
        body: JSON.stringify({
          draftId,
          actionType: 'find_mistakes',
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message = typeof data?.error === 'string'
          ? data.error
          : data?.error?.message || 'Failed to inspect the document.';
        throw new Error(message);
      }

      setShowIndicTextNotice(Boolean(data.containsIndicText));
      const issues: AnalyzedIssue[] = Array.isArray(data?.result?.issues) ? data.result.issues : [];
      if (issues.length === 0) {
        setReviewState(null);
        setSelectedIssueIds([]);
        setNoIssuesFound(true);
        setIsReviewOpen(false);
        return;
      }

      const nextReviewState: ReviewState = {
        draftId,
        documentHash: String(data.result.documentHash || ''),
        extractedText: String(data.result.extractedText || ''),
        filename: String(data.result.filename || doc?.party1_name || 'Document'),
        summary: String(data.result.summary || ''),
        issues,
      };
      setReviewState(nextReviewState);
      setSelectedIssueIds(issues.filter((issue) => issue.anchored).map((issue) => issue.id));
      setIsReviewOpen(true);
      setHasReviewedOnce(false);
    } catch (err: any) {
      setReviewError(err?.message || 'Could not analyze the document. Please try again.');
    } finally {
      setReviewLoading(false);
    }
  };

  const handleToggleIssueSelection = (issueId: string) => {
    setSelectedIssueIds((current) =>
      current.includes(issueId)
        ? current.filter((id) => id !== issueId)
        : [...current, issueId],
    );
  };

  const handleCloseReview = () => {
    setIsReviewOpen(false);
    setHasReviewedOnce(true);
  };

  const handleRegenerateDraft = async () => {
    if (!reviewState || reviewState.draftId !== draftId || regenLoading) return;

    const selectedAnchoredIssues = filterSelectedAnchoredIssues(reviewState.issues, selectedIssueIds);
    if (selectedAnchoredIssues.length === 0) {
      setRegenError('Select at least one matched issue to regenerate.');
      return;
    }

    setActiveTab('overview');
    setRegenLoading(true);
    setRegenError(null);
    setCompareWithOriginal(false);
    previewBoxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

    try {
      const { data: { session: authSession }, error: authError } = await supabase.auth.getSession();
      if (authError || !authSession?.access_token) {
        throw new Error(authError?.message || 'Authentication required. Please sign in again.');
      }

      const response = await fetch('/api/document-ai', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authSession.access_token}`,
        },
        body: JSON.stringify({
          draftId,
          actionType: 'regenerate_draft',
          documentHash: reviewState.documentHash,
          selectedIssues: selectedAnchoredIssues.map((issue) => ({
            id: issue.id,
            original_text: issue.original_text,
            problem: issue.problem,
            suggested_replacement_text: issue.suggested_replacement_text,
          })),
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 409) {
          setReviewState(null);
          setHasReviewedOnce(false);
          setSelectedIssueIds([]);
        }
        const message = typeof data?.error === 'string'
          ? data.error
          : data?.error?.message || 'Failed to regenerate the draft.';
        throw new Error(message);
      }

      setShowIndicTextNotice(Boolean(data.containsIndicText));
      setRevisedDraft(String(data.result.revised_draft || ''));
      setRevisedDraftId(data.result.draft_id || null);
      setRevisedTitle(String(data.result.title || `Revised: ${reviewState.filename}`));
      setOriginalTextForDiff(reviewState.extractedText);
      setRevisedSaveSuccess(true);
    } catch (err: any) {
      setRegenError(err?.message || 'Regeneration failed. Please try again.');
    } finally {
      setRegenLoading(false);
    }
  };

  const handleSaveRevisedDraft = async () => {
    if (!revisedDraftId || isSavingRevised) return;
    setIsSavingRevised(true);
    try {
      await updateRecord(revisedDraftId, { type: 'draft', generatedDraft: revisedDraft });
      setRevisedSaveSuccess(true);
    } catch (err: any) {
      setRegenError(err?.message || 'Failed to update saved draft.');
    } finally {
      setIsSavingRevised(false);
    }
  };

  const handleSaveToLibrary = async () => {
    setSavingAction(true);
    try {
      await updateRecord(draftId, { type: 'draft', draftType: 'Uploaded Document' });
      setDoc(prev => ({ ...prev, draft_type: 'Uploaded Document' }));
      alert('Saved to Library successfully.');
    } catch (err: any) {
      alert('Failed to save: ' + err.message);
    } finally {
      setSavingAction(false);
    }
  };

  const handleAddToMatter = async (matterId: string) => {
    setShowMatterSelect(false);
    setSavingAction(true);
    try {
      await updateRecord(draftId, { type: 'draft', matterId });
      setDoc(prev => ({ ...prev, matter_id: matterId }));
      alert('Added to matter successfully.');
    } catch (err: any) {
      alert('Failed to link to matter: ' + err.message);
    } finally {
      setSavingAction(false);
    }
  };

  const renderAIResult = () => {
    if (!aiResult) return null;
    if (aiAction === 'summary') {
      return (
        <div className="space-y-4">
          <p className="text-cream/90 leading-relaxed">{aiResult.summary}</p>
          {Array.isArray(aiResult.key_points) && aiResult.key_points.length > 0 && (
            <ul className="space-y-2">{aiResult.key_points.map((point: string, i: number) => (
              <li key={i} className="rounded-xl border border-border bg-navy px-4 py-3 text-sm text-cream/80">{point}</li>
            ))}</ul>
          )}
        </div>
      );
    }
    if (aiAction === 'analyze') {
      return (
        <div className="space-y-4">
          <div className="rounded-xl border border-border bg-navy p-4 text-sm text-cream/80">Document type: {aiResult.document_type}</div>
          {Array.isArray(aiResult.key_information) && aiResult.key_information.map((item: any, i: number) => (
            <div key={i} className="rounded-xl border border-border bg-navy p-4">
              <div className="text-gold text-xs uppercase tracking-wider mb-1">{item.label}</div>
              <div className="text-sm text-cream/80">{item.value}</div>
            </div>
          ))}
        </div>
      );
    }
    if (aiAction === 'risks') {
      return (
        <div className="space-y-3">
          {Array.isArray(aiResult.issues) ? aiResult.issues.map((issue: any) => (
            <div key={issue.id} className="rounded-xl border border-border bg-navy p-4">
              <div className="flex items-center justify-between gap-3 mb-2">
                <div className="font-medium text-cream text-sm">{issue.problem}</div>
                <span className={`text-xs px-2 py-1 rounded-full ${issue.severity === 'High' ? 'bg-red-50 text-red-700' : issue.severity === 'Medium' ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-700'}`}>{issue.severity}</span>
              </div>
              {issue.original_text && <div className="text-xs text-cream/50 mb-1">Original: {issue.original_text}</div>}
              {issue.suggested_replacement_text && <div className="text-sm text-cream/80">Suggested: {issue.suggested_replacement_text}</div>}
            </div>
          )) : <p className="text-cream/70">No issues were identified.</p>}
        </div>
      );
    }
    if (aiAction === 'extract') {
      return (
        <div className="grid gap-3">
          {Array.isArray(aiResult.key_information) && aiResult.key_information.map((item: any, i: number) => (
            <div key={i} className="rounded-xl border border-border bg-navy p-4">
              <div className="text-gold text-xs uppercase tracking-wider mb-1">{item.label}</div>
              <div className="text-sm text-cream/80">{item.value}</div>
            </div>
          ))}
        </div>
      );
    }
    return <pre className="whitespace-pre-wrap text-sm text-cream/80">{JSON.stringify(aiResult, null, 2)}</pre>;
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-navy flex flex-col">
        <Navbar />
        <div className="flex-1 flex items-center justify-center text-cream/50">Loading Document...</div>
      </div>
    );
  }

  if (error || !doc) {
    return (
      <div className="min-h-screen bg-navy flex flex-col">
        <Navbar />
        <div className="flex-1 flex items-center justify-center">
          <div className="text-center p-8 bg-card border border-border rounded-3xl max-w-sm mx-4">
            <h3 className="text-red-400 font-medium mb-2">Document Unavailable</h3>
            <p className="text-cream/50 text-sm mb-6">{error}</p>
            <button onClick={() => router.push('/dashboard')} className="px-6 py-2 rounded-md bg-white border border-border text-cream text-sm">
              Go Back
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isSaved = doc.draft_type === 'Uploaded Document';

  return (
    <div className="min-h-screen bg-navy flex flex-col pb-24">
      <Navbar />

      <main className="flex-1 max-w-5xl mx-auto w-full px-4 sm:px-6 py-8">
        
        {/* Workspace Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-2">
              <span className="px-2 py-0.5 rounded text-[10px] font-bold tracking-wider uppercase bg-gold/10 text-gold border border-gold/20">
                Workspace
              </span>
              {isSaved && (
                <span className="px-2 py-0.5 rounded text-[10px] font-bold tracking-wider uppercase bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                  In Library
                </span>
              )}
            </div>
            <h1 className="font-display text-2xl md:text-3xl text-cream truncate">
              {doc.party1_name || 'Document Workspace'}
            </h1>
          </div>
          
          <div className="flex items-center gap-2 shrink-0">
            <button 
              onClick={() => setShowMatterSelect(!showMatterSelect)}
              className="keep-control px-4 py-2 rounded-xl border border-border bg-card hover:bg-card-elevated text-sm text-cream transition-colors relative"
              disabled={savingAction}
            >
              Add to Matter
              
              {showMatterSelect && (
                <div className="keep-box absolute right-0 top-full mt-2 w-64 bg-card border border-border rounded-xl shadow-xl z-50 py-2 max-h-60 overflow-y-auto">
                  <div className="px-4 py-2 text-xs font-semibold text-cream/50 uppercase tracking-wider">Select Matter</div>
                  {matters.length === 0 ? (
                    <div className="px-4 py-3 text-sm text-cream/50">No active matters.</div>
                  ) : (
                    matters.map(m => (
                      <button 
                        key={m.id}
                        onClick={() => handleAddToMatter(m.id)}
                        className="w-full text-left px-4 py-3 hover:bg-card-elevated text-sm text-cream truncate transition-colors"
                      >
                        {m.title}
                      </button>
                    ))
                  )}
                </div>
              )}
            </button>
            {!isSaved && (
              <button 
                onClick={handleSaveToLibrary}
                className="keep-action-box px-4 py-2 rounded-xl bg-gold text-navy font-medium text-sm hover:bg-gold/90 transition-colors"
                disabled={savingAction}
              >
                Save to Library
              </button>
            )}
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-2 border-b border-border mb-6 overflow-x-auto hide-scrollbar">
          {(['overview', 'content', 'details'] as Tab[]).map(tab => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`px-4 py-3 text-sm font-medium capitalize border-b-2 transition-colors whitespace-nowrap ${
                activeTab === tab 
                  ? 'border-gold text-gold' 
                  : 'border-transparent text-cream/50 hover:text-cream/80'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          
          {/* Main Content Area */}
          <div className="lg:col-span-2 space-y-6">
            
            {activeTab === 'overview' && (
              <>
                <div className="bg-card border border-border rounded-2xl p-6 flex items-center justify-between">
                  <div>
                    <h3 className="text-cream font-medium text-lg mb-1">{doc.party1_name}</h3>
                    <p className="text-cream/50 text-sm">{doc.party2_name} • {doc.situation}</p>
                  </div>
                  <div className="w-12 h-12 rounded-xl bg-navy flex items-center justify-center border border-border">
                    <svg className="w-6 h-6 text-gold" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" /></svg>
                  </div>
                </div>

                {/* AI Result Area */}
                {aiAction && (
                  <div className="bg-card border border-border rounded-2xl p-6 animate-fade-in relative">
                    <button 
                      onClick={() => setAiAction(null)}
                      className="absolute top-4 right-4 text-cream/40 hover:text-cream/80"
                    >
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M6 18L18 6M6 6l12 12" /></svg>
                    </button>
                    
                    <h3 className="text-gold font-display text-xl capitalize mb-4 flex items-center gap-2">
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>
                      AI {aiAction}
                    </h3>
                    
                    {aiLoading ? (
                      <div className="py-8 flex flex-col items-center justify-center space-y-3">
                        <svg className="w-8 h-8 text-gold animate-spin" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                        <span className="text-cream/50 text-sm animate-pulse">Analyzing document...</span>
                      </div>
                    ) : (
                      <>
                        {showIndicTextNotice && (
                          <p className="mb-4 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-cream/60">
                            Text extracted from Hindi or Bengali PDFs may show spacing issues. Please review carefully.
                          </p>
                        )}
                        <div className="prose prose-invert prose-sm max-w-none prose-p:text-cream/90 prose-headings:text-cream prose-strong:text-gold prose-ul:text-cream/80">
                          {typeof aiResult === 'string'
                            ? <p className="text-red-300 text-sm">{aiResult}</p>
                            : renderAIResult()}
                          {aiAction === 'risks' && (
                            <div className="mt-6 p-4 rounded-xl bg-red-500/5 border border-red-500/20 text-xs text-cream/50">
                              <strong>Disclaimer:</strong> This is an AI-generated analysis of potential issues. It does not constitute definitive legal advice. Please review carefully.
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* Revised Draft Preview Box (same page, same box) */}
                {(regenLoading || revisedDraft || regenError) && (
                  <div
                    ref={previewBoxRef}
                    id="revised-draft-preview-box"
                    className="keep-box bg-white border border-border rounded-lg p-5 space-y-4 animate-fade-in"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border">
                      <div className="min-w-0">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-gold block">
                          Revised Document Draft
                        </span>
                        <h3 className="text-base font-semibold text-cream truncate">
                          {revisedTitle || `Revised: ${doc.party1_name || 'Document'}`}
                        </h3>
                      </div>

                      {revisedDraft && !regenLoading && !regenError && (
                        <button
                          type="button"
                          onClick={() => setCompareWithOriginal((prev) => !prev)}
                          aria-pressed={compareWithOriginal}
                          className={`keep-control px-3 py-1.5 rounded border text-xs font-medium transition-colors ${
                            compareWithOriginal
                              ? 'bg-gold text-white border-gold'
                              : 'bg-white text-cream border-border hover:border-gold hover:text-gold'
                          }`}
                        >
                          {compareWithOriginal ? 'Back to Draft Preview' : 'Compare with original'}
                        </button>
                      )}
                    </div>

                    {compareWithOriginal && revisedDraft && !regenLoading && !regenError ? (
                      <DocumentDiffView
                        originalText={originalTextForDiff || reviewState?.extractedText || ''}
                        revisedText={revisedDraft}
                      />
                    ) : (
                      <DraftPreview
                        draft={revisedDraft}
                        draftId={revisedDraftId}
                        onDraftChange={(next) => {
                          setRevisedDraft(next);
                          setRevisedSaveSuccess(false);
                        }}
                        formData={{ draftType: revisedTitle || `Revised: ${doc.party1_name || 'Document'}` }}
                        onRegenerate={handleRegenerateDraft}
                        onSave={handleSaveRevisedDraft}
                        isGenerating={regenLoading}
                        isSaving={isSavingRevised}
                        saveSuccess={revisedSaveSuccess}
                        error={regenError}
                        offlineWarning={null}
                        onRetry={handleRegenerateDraft}
                        profile={profile}
                        refreshAccount={refreshAccount}
                      />
                    )}

                    <p className="text-xs text-cream/60 pt-2 border-t border-border">
                      {DISCLAIMER}
                    </p>
                  </div>
                )}

                {/* Pre-existing Summary */}
                {!aiAction && doc.generated_draft && (
                  <div className="bg-card border border-border rounded-2xl p-6">
                    <h3 className="text-cream font-medium text-lg mb-4">Document Summary</h3>
                    <div className="text-sm text-cream/80 leading-relaxed whitespace-pre-wrap">
                      {doc.generated_draft}
                    </div>
                  </div>
                )}
              </>
            )}

            {activeTab === 'content' && (
              <div className="bg-card border border-border rounded-2xl p-2 h-[600px] overflow-hidden flex items-center justify-center">
                {pdfUrl ? (
                  <iframe src={pdfUrl} className="w-full h-full rounded-xl bg-white" title="Document Preview" />
                ) : (
                  <div className="text-cream/50 flex flex-col items-center">
                    <svg className="w-10 h-10 mb-2 opacity-50" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                    Preview unavailable
                  </div>
                )}
              </div>
            )}

            {activeTab === 'details' && (
              <div className="bg-card border border-border rounded-2xl p-6 space-y-4">
                <h3 className="text-cream font-medium text-lg mb-4">Document Details</h3>
                
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div className="text-cream/50">File Name</div>
                  <div className="text-cream text-right break-all">{doc.party1_name}</div>
                  
                  <div className="text-cream/50">Size</div>
                  <div className="text-cream text-right">{doc.party2_name}</div>
                  
                  <div className="text-cream/50">Type</div>
                  <div className="text-cream text-right">{doc.situation}</div>
                  
                  <div className="text-cream/50">Uploaded</div>
                  <div className="text-cream text-right">{new Date(doc.created_at).toLocaleString()}</div>
                  
                  <div className="text-cream/50">Matter Link</div>
                  <div className="text-cream text-right">{doc.matter_id ? (matters.find(m => m.id === doc.matter_id)?.title || 'Linked') : 'None'}</div>
                  
                  <div className="text-cream/50">Library Status</div>
                  <div className="text-cream text-right">{isSaved ? 'Saved' : 'Temporary'}</div>
                </div>
              </div>
            )}

          </div>

          {/* Right Sidebar - AI Actions */}
          <div className="space-y-4">
            
            <div className="bg-card border border-border rounded-2xl p-5">
              <h3 className="text-cream font-medium text-sm mb-4 uppercase tracking-wider">AI Capabilities</h3>
              
              <div className="space-y-2">
                {[
                  { id: 'summary', title: 'AI Summary', desc: 'Get a concise summary', icon: 'M4 6h16M4 12h16M4 18h7' },
                  { id: 'analyze', title: 'Analyze Document', desc: 'Understand obligations & structure', icon: 'M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2' },
                  { id: 'risks', title: 'Find Risks & Issues', desc: 'Identify unfavorable clauses', icon: 'M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z' },
                  { id: 'extract', title: 'Extract Key Information', desc: 'Parties, dates, amounts', icon: 'M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z' },
                ].map(action => (
                  <button 
                    key={action.id}
                    onClick={() => { setActiveTab('overview'); runAIAction(action.id as AIAction); }}
                    className={`w-full flex items-center gap-3 p-3 rounded-xl border text-left transition-all ${
                      aiAction === action.id 
                        ? 'bg-gold/10 border-gold/50 text-gold' 
                        : 'bg-navy border-border hover:border-gold/30 hover:bg-card-elevated text-cream'
                    }`}
                  >
                    <svg className="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d={action.icon} />
                    </svg>
                    <div>
                      <div className="font-medium text-sm">{action.title}</div>
                      <div className={`text-[10px] ${aiAction === action.id ? 'text-gold/70' : 'text-cream/40'}`}>{action.desc}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Ask AI Trigger */}
            <button 
              onClick={() => setIsChatOpen(true)}
              className="w-full flex items-center justify-between p-4 rounded-md bg-white border border-border hover:border-gold transition-colors group"
            >
              <div className="flex items-center gap-3">
                <svg className="w-4 h-4 text-gold" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" /></svg>
                <div className="text-left">
                  <div className="text-gold font-medium text-sm">Ask AI</div>
                  <div className="text-cream/50 text-[10px]">Chat with this document</div>
                </div>
              </div>
              <svg className="w-5 h-5 text-gold group-hover:translate-x-1 transition-transform" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 5l7 7-7 7" /></svg>
            </button>
            
            <div className="pt-2 space-y-2.5">
              <button
                type="button"
                onClick={handleStartDocumentReview}
                disabled={reviewLoading}
                className="keep-action-box w-full py-2.5 px-4 rounded-md bg-gold text-white text-sm font-medium hover:bg-gold/90 transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
              >
                {reviewLoading ? (
                  <>
                    <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin inline-block" />
                    Checking document issues...
                  </>
                ) : (
                  'Create new draft from this document'
                )}
              </button>

              {reviewError && (
                <div className="keep-box rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-700 space-y-2">
                  <p>{reviewError}</p>
                  <button
                    type="button"
                    onClick={handleStartDocumentReview}
                    className="font-semibold underline underline-offset-2 hover:text-red-900"
                  >
                    Retry check
                  </button>
                </div>
              )}

              {noIssuesFound && (
                <div className="keep-box rounded-md border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
                  No issues found in this document.
                </div>
              )}

              {reviewState &&
                reviewState.draftId === draftId &&
                shouldShowRegenerateButton({
                  issuesCount: reviewState.issues.length,
                  noIssuesFound,
                  isReviewOpen,
                  hasReviewedOnce,
                }) && (
                  <div className="keep-box rounded-md border border-border bg-white p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs text-cream/75">
                      <span>
                        {filterSelectedAnchoredIssues(reviewState.issues, selectedIssueIds).length} of{' '}
                        {reviewState.issues.length} selected
                      </span>
                      <button
                        type="button"
                        onClick={() => setIsReviewOpen(true)}
                        className="text-gold font-medium hover:underline"
                      >
                        Reopen review
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={handleRegenerateDraft}
                      disabled={
                        regenLoading ||
                        filterSelectedAnchoredIssues(reviewState.issues, selectedIssueIds).length === 0
                      }
                      className="keep-action-box w-full py-2.5 px-4 rounded-md bg-gold text-white text-sm font-medium hover:bg-gold/90 transition-colors disabled:opacity-50"
                    >
                      {regenLoading ? 'Regenerating draft...' : 'Regenerate with AI'}
                    </button>
                  </div>
                )}
            </div>
            
          </div>
        </div>
      </main>

      {/* Review Screen Modal */}
      {reviewState && reviewState.draftId === draftId && (
        <DocumentReviewOverlay
          isOpen={isReviewOpen}
          filename={reviewState.filename}
          extractedText={reviewState.extractedText}
          issues={reviewState.issues}
          selectedIds={selectedIssueIds}
          onToggleIssue={handleToggleIssueSelection}
          onClose={handleCloseReview}
        />
      )}

      {/* Ask AI Chat Modal */}
      {isChatOpen && (
        <div className="fixed inset-x-0 top-0 bottom-[calc(64px+env(safe-area-inset-bottom))] z-50 flex justify-end bg-[#142d57]/45 sm:inset-0 sm:p-4">
          <div className="keep-box w-full sm:w-[400px] h-full bg-card sm:rounded-3xl border-l sm:border-y sm:border-r border-border shadow-2xl flex flex-col animate-slide-in-right">
            
            {/* Chat Header */}
            <div className="p-4 border-b border-border flex items-center justify-between bg-navy/50 sm:rounded-t-3xl">
              <div className="flex items-center gap-2">
                <svg className="w-4 h-4 text-gold" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" /></svg>
                <h3 className="text-cream font-medium text-sm">Ask AI</h3>
              </div>
              <button onClick={() => setIsChatOpen(false)} className="p-2 text-cream/50 hover:text-cream transition-colors">
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
            
            {/* Chat Messages */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-card">
              {showIndicTextNotice && (
                <p className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-cream/60">
                  Text extracted from Hindi or Bengali PDFs may show spacing issues. Please review carefully.
                </p>
              )}
              {chatMessages.length === 0 && (
                <div className="text-center mt-10 text-cream/40 text-sm px-6">
                  <svg className="w-12 h-12 mx-auto mb-4 opacity-30 text-gold" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" /></svg>
                  Ask any questions about <strong>{doc.party1_name}</strong>. The AI will answer based strictly on the document content.
                </div>
              )}
              {chatMessages.map((msg, idx) => (
                <div key={idx} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                    msg.role === 'user' 
                      ? 'bg-gold text-navy font-medium rounded-tr-sm' 
                      : 'bg-navy border border-border text-cream/90 rounded-tl-sm'
                  }`}>
                    {msg.content}
                  </div>
                </div>
              ))}
              {chatLoading && (
                <div className="flex justify-start">
                  <div className="bg-navy border border-border rounded-2xl rounded-tl-sm px-4 py-3 flex items-center gap-1">
                    <div className="w-1.5 h-1.5 bg-gold/50 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                    <div className="w-1.5 h-1.5 bg-gold/50 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                    <div className="w-1.5 h-1.5 bg-gold/50 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
                  </div>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            {/* Chat Input */}
            <div className="p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] border-t border-border bg-card sm:rounded-b-3xl sm:pb-4">
              <div className="relative flex items-center">
                <input
                  type="text"
                  value={chatInput}
                  onChange={e => setChatInput(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && sendChatMessage()}
                  placeholder="Ask anything about this document..."
                  className="w-full bg-white border border-border rounded-md pl-5 pr-12 py-3.5 text-sm text-cream focus:border-gold/50 outline-none transition-colors"
                  disabled={chatLoading}
                />
                <button 
                  onClick={sendChatMessage}
                  disabled={!chatInput.trim() || chatLoading}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-md bg-gold text-white flex items-center justify-center disabled:opacity-50 disabled:cursor-not-allowed transition-opacity"
                >
                  <svg className="w-4 h-4 ml-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 12h14M12 5l7 7-7 7" /></svg>
                </button>
              </div>
            </div>
            
          </div>
        </div>
      )}

    </div>
  );
}
