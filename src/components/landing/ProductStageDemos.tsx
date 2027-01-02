'use client';

import { useEffect, useState } from 'react';
import {
  Briefcase,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  FileText,
  FolderOpen,
  Lock,
  Mic,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Upload,
  User,
  Users,
} from 'lucide-react';
import { usePrefersReducedMotion, useScrollReveal } from './useReveal';

export type HeroPreviewMode = 'personal' | 'firm';
export type WorkflowDemoTab = 'drafting' | 'matters' | 'firm' | 'personal';
type MatterNodeKey = 'client' | 'documents' | 'tasks' | 'hearings';

const SAMPLE_FACTS_TEXT =
  'Notice under NI Act / civil recovery facts: invoice dated 12 Aug, written demand served, seeking structured reply window and court-ready prayer.';

const DRAFT_PREVIEW_LINES = [
  '1. That the client engaged the services under documented terms and fulfilled all material obligations.',
  '2. That despite written reminders, the outstanding sum remains unpaid past the stipulated notice period.',
  '3. Take notice that you are hereby called upon to comply within 15 days of receipt hereof.',
];

const HERO_STATUS_META: Record<
  HeroPreviewMode,
  { badge: string; summary: string; pills: string[] }
> = {
  personal: {
    badge: 'Personal Edition',
    summary: 'Structured first drafts with matters, hearings (IST), and clean exports for solo advocates.',
    pills: ['13 legal matters', '194 draft types', '11 Indian languages'],
  },
  firm: {
    badge: 'Firm Edition',
    summary: 'Shared workspace for law firms with ethical walls, RBAC roles, approvals, and client billing.',
    pills: ['5 included seats', '500 pooled drafts/mo', '10 GB storage'],
  },
};

export function HeroWorkspaceStage({
  mode,
  onModeChange,
  seatLimit,
  draftsLimit,
}: {
  mode: HeroPreviewMode;
  onModeChange: (next: HeroPreviewMode) => void;
  seatLimit: number;
  draftsLimit: number;
}) {
  const status = HERO_STATUS_META[mode];

  return (
    <div className="oa-stage-backdrop" aria-label="Draftee workspace preview">
      <div className="oa-stage-grid-bg" aria-hidden="true" />
      <div className="oa-stage-glow" aria-hidden="true" />

      <div className="oa-stage-topbar">
        <div className="oa-mode-switcher" role="tablist" aria-label="Preview workspace edition">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'personal'}
            className={`oa-mode-pill ${mode === 'personal' ? 'is-active' : ''}`}
            onClick={() => onModeChange('personal')}
          >
            <User size={14} aria-hidden="true" />
            Personal Edition
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'firm'}
            className={`oa-mode-pill ${mode === 'firm' ? 'is-active' : ''}`}
            onClick={() => onModeChange('firm')}
          >
            <Building2 size={14} aria-hidden="true" />
            Firm Edition
          </button>
        </div>
        <span className="oa-stage-caption">Illustrative workspace preview</span>
      </div>

      {/* Elevated crisp white application frame */}
      <div className="oa-app-frame keep-box">
        <div className="oa-window-chrome">
          <div className="oa-window-dots" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <div className="oa-window-brand">
            <img src="/logo.png" alt="" />
            <span>Draftee · {mode === 'personal' ? 'Personal Workspace' : 'Firm Workspace'}</span>
          </div>
          <span className="oa-window-pill">
            {mode === 'personal' ? 'Private Account' : 'Tenant Isolated'}
          </span>
        </div>

        <div key={mode} className="oa-window-body oa-fade-swap">
          {mode === 'personal' ? (
            <div className="oa-hero-personal-layout">
              <aside className="oa-app-sidebar">
                <div className="oa-app-sidebar-item is-active">
                  <FileText size={14} aria-hidden="true" />
                  <span>New Draft</span>
                </div>
                <div className="oa-app-sidebar-item">
                  <FolderOpen size={14} aria-hidden="true" />
                  <span>Draft History</span>
                </div>
                <div className="oa-app-sidebar-item">
                  <Briefcase size={14} aria-hidden="true" />
                  <span>My Matters</span>
                </div>
                <div className="oa-app-sidebar-item">
                  <Calendar size={14} aria-hidden="true" />
                  <span>Hearings (IST)</span>
                </div>
                <div className="oa-app-sidebar-item">
                  <Sparkles size={14} aria-hidden="true" />
                  <span>Ask Draftee AI</span>
                </div>
              </aside>

              <div className="oa-hero-form-pane">
                <div className="oa-pane-header">
                  <div>
                    <strong>Create a Legal Draft</strong>
                    <span>Profile auto-fill enabled</span>
                  </div>
                  <span className="oa-status-chip blue">BNS · BNSS · BSA</span>
                </div>

                <div className="oa-form-grid-2">
                  <div className="oa-field">
                    <span className="oa-field-label">Legal Matter</span>
                    <div className="oa-field-value">Criminal Law &amp; Procedure</div>
                  </div>
                  <div className="oa-field">
                    <span className="oa-field-label">Language (11 available)</span>
                    <div className="oa-field-value">English / Hindi / +9</div>
                  </div>
                </div>

                <div className="oa-field">
                  <span className="oa-field-label">Document Type</span>
                  <div className="oa-field-value">Regular Bail Application</div>
                </div>

                <div className="oa-field">
                  <span className="oa-field-label">Key Facts</span>
                  <div className="oa-field-value multiline">
                    Court jurisdiction, FIR particulars, custody period, parity grounds, and relief sought…
                  </div>
                </div>

                <div className="oa-form-actions">
                  <span className="oa-fake-primary-btn">
                    <Sparkles size={13} aria-hidden="true" />
                    Generate Draft
                  </span>
                  <span className="oa-fake-ghost-btn">
                    <Mic size={13} aria-hidden="true" />
                    Voice Input
                  </span>
                </div>
              </div>

              <div className="oa-hero-doc-pane">
                <div className="oa-pane-header">
                  <strong>Structured Preview</strong>
                  <span className="oa-status-chip green">Ready</span>
                </div>
                <div className="oa-doc-sheet">
                  <div className="oa-doc-title">IN THE COURT OF SESSIONS JUDGE</div>
                  <div className="oa-doc-subtitle">Application for Grant of Bail under BNSS</div>
                  <div className="oa-doc-lines" aria-hidden="true">
                    <span className="w-full" />
                    <span className="w-11/12" />
                    <span className="w-4/6" />
                    <span className="w-full" />
                    <span className="w-5/6" />
                    <span className="w-3/5" />
                  </div>
                  <div className="oa-doc-exports">
                    <span>PDF</span>
                    <span>DOCX</span>
                    <span>WhatsApp</span>
                    <span>Email</span>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="oa-hero-firm-layout">
              <aside className="oa-app-sidebar">
                <div className="oa-app-sidebar-item is-active">
                  <Building2 size={14} aria-hidden="true" />
                  <span>Dashboard</span>
                </div>
                <div className="oa-app-sidebar-item">
                  <Users size={14} aria-hidden="true" />
                  <span>Clients</span>
                </div>
                <div className="oa-app-sidebar-item">
                  <Briefcase size={14} aria-hidden="true" />
                  <span>Matters</span>
                </div>
                <div className="oa-app-sidebar-item">
                  <FileText size={14} aria-hidden="true" />
                  <span>AI Drafting</span>
                </div>
                <div className="oa-app-sidebar-item">
                  <Calendar size={14} aria-hidden="true" />
                  <span>Hearings</span>
                </div>
                <div className="oa-app-sidebar-item">
                  <CheckSquare size={14} aria-hidden="true" />
                  <span>Tasks</span>
                </div>
                <div className="oa-app-sidebar-item">
                  <FolderOpen size={14} aria-hidden="true" />
                  <span>Documents</span>
                </div>
                <div className="oa-app-sidebar-item">
                  <ShieldCheck size={14} aria-hidden="true" />
                  <span>Team &amp; RBAC</span>
                </div>
              </aside>

              <div className="oa-hero-firm-main">
                <div className="oa-pane-header">
                  <div>
                    <strong>Firm Practice Overview</strong>
                    <span>Role-scoped access &amp; ethical walls</span>
                  </div>
                  <span className="oa-status-chip blue">
                    <Lock size={11} aria-hidden="true" />
                    Ethical Walls Active
                  </span>
                </div>

                <div className="oa-metric-strip">
                  <div className="oa-metric-card">
                    <span>Included Seats</span>
                    <strong>{seatLimit} Active</strong>
                  </div>
                  <div className="oa-metric-card">
                    <span>Pooled Drafts</span>
                    <strong>{draftsLimit} / month</strong>
                  </div>
                  <div className="oa-metric-card">
                    <span>Private Storage</span>
                    <strong>10 GB</strong>
                  </div>
                  <div className="oa-metric-card">
                    <span>Client Billing</span>
                    <strong>Separate Ledger</strong>
                  </div>
                </div>

                <div className="oa-firm-split-cards">
                  <div className="oa-mini-panel">
                    <div className="oa-mini-panel-title">Recent Matter &amp; Approval Activity</div>
                    <div className="oa-activity-row">
                      <span>Written Statement · v2</span>
                      <span className="oa-row-tag blue">Partner Approval</span>
                    </div>
                    <div className="oa-activity-row">
                      <span>Corporate Advisory Matter</span>
                      <span className="oa-row-tag">Assigned Only</span>
                    </div>
                    <div className="oa-activity-row">
                      <span>Hearing Scheduled · 10:30 IST</span>
                      <span className="oa-row-tag">Confirmed</span>
                    </div>
                  </div>

                  <div className="oa-mini-panel">
                    <div className="oa-mini-panel-title">Firm AI Library (RAG)</div>
                    <div className="oa-activity-row">
                      <span>Master Agreement Precedent</span>
                      <span className="oa-row-tag">DOCX</span>
                    </div>
                    <div className="oa-activity-row">
                      <span>Chamber Notice Style Guide</span>
                      <span className="oa-row-tag">PDF</span>
                    </div>
                    <div className="oa-activity-row">
                      <span>Filing Checklist Template</span>
                      <span className="oa-row-tag">TXT</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Subtle floating glassmorphic status bar inspired by product-first SaaS */}
      <div className="oa-floating-status">
        <div className="oa-floating-status-copy">
          <span className="oa-floating-badge">{status.badge}</span>
          <p>{status.summary}</p>
        </div>
        <div className="oa-floating-pills">
          {status.pills.map((pill) => (
            <span key={pill}>{pill}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Animated Workflow Showcase (4 interactive tabs)                            */
/* -------------------------------------------------------------------------- */

const WORKFLOW_TABS: Array<{
  id: WorkflowDemoTab;
  label: string;
  caption: string;
  chips: string[];
}> = [
  {
    id: 'drafting',
    label: 'AI Drafting',
    caption: 'Pick a legal matter and document type, add key facts, and watch a structured draft come together.',
    chips: ['BNS / BNSS / BSA 2023', 'IPC / CrPC / IEA', '11 Indian languages'],
  },
  {
    id: 'matters',
    label: 'Matter Management',
    caption: 'Link every client, document, task, and IST hearing directly to its matter instead of scattering files.',
    chips: ['Client link', 'IST hearing dates', 'Task tracking'],
  },
  {
    id: 'firm',
    label: 'Firm Workspace',
    caption: 'Coordinate partners and associates with role permissions, ethical walls, and draft approval logs.',
    chips: ['RBAC roles', 'Partner approvals', 'Immutable audit logs'],
  },
  {
    id: 'personal',
    label: 'Personal Edition',
    caption: 'A clean solo-advocate workspace with profile auto-fill, voice dictation, and unbranded exports.',
    chips: ['Advocate auto-fill', 'Quick Notes', 'PDF & DOCX export'],
  },
];

function AiDraftingDemo({ active }: { active: boolean }) {
  const reduced = usePrefersReducedMotion();
  const [runKey, setRunKey] = useState(0);
  const [typedLen, setTypedLen] = useState(reduced ? SAMPLE_FACTS_TEXT.length : 0);
  const [stage, setStage] = useState<'typing' | 'generating' | 'complete'>(
    reduced ? 'complete' : 'typing',
  );
  const [lang, setLang] = useState('English');

  useEffect(() => {
    if (!active) return;
    if (reduced) {
      setTypedLen(SAMPLE_FACTS_TEXT.length);
      setStage('complete');
      return;
    }

    setTypedLen(0);
    setStage('typing');

    let charIdx = 0;
    let genTimer: number | null = null;
    const typeInterval = window.setInterval(() => {
      charIdx += 4;
      if (charIdx >= SAMPLE_FACTS_TEXT.length) {
        setTypedLen(SAMPLE_FACTS_TEXT.length);
        window.clearInterval(typeInterval);
        setStage('generating');
        genTimer = window.setTimeout(() => setStage('complete'), 850);
      } else {
        setTypedLen(charIdx);
      }
    }, 38);

    return () => {
      window.clearInterval(typeInterval);
      if (genTimer) window.clearTimeout(genTimer);
    };
  }, [active, runKey, reduced]);

  const progressPct =
    stage === 'typing'
      ? Math.min(45, Math.round((typedLen / SAMPLE_FACTS_TEXT.length) * 45))
      : stage === 'generating'
        ? 78
        : 100;

  return (
    <div className="oa-demo-grid-2">
      <div className="oa-demo-pane">
        <div className="oa-pane-header">
          <div>
            <strong>Draft Configuration</strong>
            <span>Guided input · no prompt writing</span>
          </div>
          <button
            type="button"
            className="oa-replay-btn"
            onClick={() => setRunKey((k) => k + 1)}
            aria-label="Replay AI drafting demonstration"
          >
            <RotateCcw size={13} aria-hidden="true" />
            Replay
          </button>
        </div>

        <div className="oa-form-grid-2">
          <div className="oa-field">
            <span className="oa-field-label">Legal Matter</span>
            <div className="oa-field-value">Civil Litigation</div>
          </div>
          <div className="oa-field">
            <span className="oa-field-label">Document Type</span>
            <div className="oa-field-value">Legal Notice</div>
          </div>
        </div>

        <div className="oa-field">
          <span className="oa-field-label">Language Selection</span>
          <div className="oa-lang-pills" role="group" aria-label="Preview draft language">
            {['English', 'Hindi', 'Bengali', 'Marathi', 'Tamil'].map((item) => (
              <button
                key={item}
                type="button"
                className={`oa-lang-pill ${lang === item ? 'is-active' : ''}`}
                onClick={() => setLang(item)}
              >
                {item}
              </button>
            ))}
          </div>
        </div>

        <div className="oa-field">
          <span className="oa-field-label">Key Facts</span>
          <div className="oa-typing-box">
            {SAMPLE_FACTS_TEXT.slice(0, typedLen)}
            {stage === 'typing' && <span className="oa-cursor" aria-hidden="true" />}
          </div>
        </div>

        <div className="oa-progress-wrap">
          <div className="oa-progress-meta">
            <span>
              {stage === 'typing'
                ? 'Capturing key facts…'
                : stage === 'generating'
                  ? `Structuring draft in ${lang}…`
                  : 'Structured draft complete'}
            </span>
            <span>{progressPct}%</span>
          </div>
          <div className="oa-progress-track">
            <div className="oa-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>
        </div>
      </div>

      <div className="oa-demo-pane tint">
        <div className="oa-pane-header">
          <strong>Document Preview ({lang})</strong>
          <span className={`oa-status-chip ${stage === 'complete' ? 'green' : 'blue'}`}>
            {stage === 'complete' ? (
              <>
                <CheckCircle2 size={12} aria-hidden="true" />
                Completed
              </>
            ) : (
              'Drafting…'
            )}
          </span>
        </div>

        <div className="oa-doc-sheet tall">
          <div className="oa-doc-title">LEGAL NOTICE</div>
          <div className="oa-doc-subtitle">Registered Post AD / Email · Draft for Advocate Review</div>

          <div className="oa-doc-clauses">
            {DRAFT_PREVIEW_LINES.map((line, index) => (
              <p
                key={line}
                className={
                  stage === 'complete'
                    ? 'is-shown'
                    : stage === 'generating' && index === 0
                      ? 'is-shown'
                      : 'is-pending'
                }
                style={{ transitionDelay: `${index * 110}ms` }}
              >
                {line}
              </p>
            ))}
          </div>

          <div className="oa-doc-exports">
            <span>Clean PDF</span>
            <span>Word (.docx)</span>
            <span>WhatsApp</span>
            <span>Email</span>
          </div>
        </div>
      </div>
    </div>
  );
}

const MATTER_NODES: Record<
  MatterNodeKey,
  { title: string; subtitle: string; icon: typeof Users; details: string[] }
> = {
  client: {
    title: 'Client Record',
    subtitle: 'Linked contact & matter scope',
    icon: Users,
    details: [
      'Individual, company, or organization record',
      'Duplicate check before saving new client',
      'Client history isolated inside firm workspace',
    ],
  },
  documents: {
    title: 'Documents & Drafts',
    subtitle: 'Versioned files & AI drafts',
    icon: FolderOpen,
    details: [
      'Attached PDF, DOCX, and TXT case documents',
      'Draft versions saved with review status',
      'Clean private signed-URL access',
    ],
  },
  tasks: {
    title: 'Tasks & Deadlines',
    subtitle: 'Assigned work with due dates',
    icon: CheckSquare,
    details: [
      'Priority levels and due-date tracking',
      'Daily task reminder summaries (IST)',
      'Clear ownership across matter team',
    ],
  },
  hearings: {
    title: 'Hearings Calendar',
    subtitle: 'Day, Week, Month & List (IST)',
    icon: Calendar,
    details: [
      'Courtroom, purpose, and hearing status',
      'All dates tracked strictly in Asia/Kolkata',
      'Linked directly to the parent matter',
    ],
  },
};

function MatterHubDemo() {
  const [selected, setSelected] = useState<MatterNodeKey>('hearings');
  const activeNode = MATTER_NODES[selected];

  return (
    <div className="oa-matter-hub">
      <div className="oa-matter-hub-canvas">
        <div className="oa-hub-center">
          <span className="oa-hub-kicker">Active Matter</span>
          <strong>Civil Recovery Suit</strong>
          <span className="oa-hub-sub">Scope: Assigned Team Only</span>
        </div>

        <div className="oa-hub-connectors" aria-hidden="true">
          <span className={selected === 'client' ? 'is-lit' : ''} />
          <span className={selected === 'documents' ? 'is-lit' : ''} />
          <span className={selected === 'tasks' ? 'is-lit' : ''} />
          <span className={selected === 'hearings' ? 'is-lit' : ''} />
        </div>

        <div className="oa-hub-nodes" role="tablist" aria-label="Connected matter modules">
          {(Object.keys(MATTER_NODES) as MatterNodeKey[]).map((key) => {
            const node = MATTER_NODES[key];
            const Icon = node.icon;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={selected === key}
                className={`oa-hub-node ${selected === key ? 'is-active' : ''}`}
                onClick={() => setSelected(key)}
              >
                <span className="oa-hub-node-icon">
                  <Icon size={16} aria-hidden="true" />
                </span>
                <div>
                  <strong>{node.title}</strong>
                  <span>{node.subtitle}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div key={selected} className="oa-hub-detail oa-fade-swap">
        <span className="oa-status-chip blue">{activeNode.title}</span>
        <h4>{activeNode.subtitle}</h4>
        <ul>
          {activeNode.details.map((detail) => (
            <li key={detail}>
              <Check size={14} aria-hidden="true" />
              <span>{detail}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function FirmWorkspaceDemo() {
  const [approvalDone, setApprovalDone] = useState(false);

  const roles = [
    { role: 'Firm Owner', scope: 'Settings, Billing & Team Administration', badge: 'Ethical wall respected' },
    { role: 'Senior Partner', scope: 'Draft Review, Approval & Assigned Matters', badge: 'Approver' },
    { role: 'Associate', scope: 'Drafting, Tasks & Hearing Updates', badge: 'Assigned matters' },
    { role: 'Paralegal', scope: 'Client Records, Uploads & Scheduling', badge: 'Scoped access' },
  ];

  return (
    <div className="oa-demo-grid-2">
      <div className="oa-demo-pane">
        <div className="oa-pane-header">
          <div>
            <strong>Team Members &amp; Permissions</strong>
            <span>Granular RBAC · invitations &amp; audit logs</span>
          </div>
          <span className="oa-status-chip blue">5 seats included</span>
        </div>

        <div className="oa-role-list">
          {roles.map((member) => (
            <div key={member.role} className="oa-role-row">
              <div>
                <strong>{member.role}</strong>
                <span>{member.scope}</span>
              </div>
              <span className="oa-row-tag">{member.badge}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="oa-demo-pane tint">
        <div className="oa-pane-header">
          <div>
            <strong>Shared Draft &amp; Matter Activity</strong>
            <span>Version control with audited approval</span>
          </div>
          <span className={`oa-status-chip ${approvalDone ? 'green' : 'amber'}`}>
            {approvalDone ? 'Approved' : 'Pending Review'}
          </span>
        </div>

        <div className="oa-approval-card">
          <div className="oa-approval-top">
            <FileText size={16} aria-hidden="true" />
            <div>
              <strong>Reply to Commercial Notice (v2)</strong>
              <span>Linked to Client Matter · Shared quota tracked</span>
            </div>
          </div>

          <button
            type="button"
            className={`oa-approval-toggle ${approvalDone ? 'is-approved' : ''}`}
            onClick={() => setApprovalDone((prev) => !prev)}
          >
            {approvalDone ? (
              <>
                <CheckCircle2 size={14} aria-hidden="true" />
                Approved by Partner (Click to reset)
              </>
            ) : (
              'Preview Partner Approval Action'
            )}
          </button>
        </div>

        <div className="oa-timeline-mini">
          <div>
            <span className="dot" />
            <p>Draft generated and linked to matter</p>
          </div>
          <div>
            <span className="dot" />
            <p>Submitted for senior review with version note</p>
          </div>
          <div>
            <span className={`dot ${approvalDone ? 'is-green' : ''}`} />
            <p>{approvalDone ? 'Approval recorded in firm audit log' : 'Awaiting partner sign-off'}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

function PersonalWorkspaceDemo() {
  const [autofill, setAutofill] = useState(true);

  return (
    <div className="oa-demo-grid-2">
      <div className="oa-demo-pane">
        <div className="oa-pane-header">
          <div>
            <strong>Independent Advocate Desk</strong>
            <span>No firm setup or team overhead required</span>
          </div>
          <span className="oa-status-chip blue">Personal Edition</span>
        </div>

        <div className="oa-toggle-row">
          <div>
            <strong>Advocate Profile Auto-Fill</strong>
            <span>Applies saved name, Bar Council no. &amp; court</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={autofill}
            className={`oa-switch ${autofill ? 'is-on' : ''}`}
            onClick={() => setAutofill((prev) => !prev)}
          >
            <span />
          </button>
        </div>

        <div className="oa-role-list compact">
          <div className="oa-role-row">
            <div>
              <strong>Today&apos;s Hearings (IST)</strong>
              <span>Courtroom notes &amp; reminders linked to matters</span>
            </div>
            <span className="oa-row-tag blue">Calendar</span>
          </div>
          <div className="oa-role-row">
            <div>
              <strong>Upload Existing PDF</strong>
              <span>Summaries, key details &amp; AI review tools</span>
            </div>
            <span className="oa-row-tag">Private</span>
          </div>
          <div className="oa-role-row">
            <div>
              <strong>Quick Notes &amp; Draft History</strong>
              <span>Reopen, edit, and export past drafts anytime</span>
            </div>
            <span className="oa-row-tag">Saved</span>
          </div>
        </div>
      </div>

      <div className="oa-demo-pane tint">
        <div className="oa-pane-header">
          <strong>Header Block Preview</strong>
          <span className="oa-status-chip green">{autofill ? 'Auto-filled' : 'Manual'}</span>
        </div>
        <div className="oa-doc-sheet tall">
          <div className="oa-doc-title">CHAMBER DRAFT HEADER</div>
          <div className="oa-doc-subtitle">
            {autofill
              ? 'Advocate Name, Enrolment Number & Jurisdiction pre-filled from Profile'
              : 'Blank advocate signature fields ready for manual completion'}
          </div>
          <div className="oa-doc-lines" aria-hidden="true">
            <span className="w-full" />
            <span className="w-5/6" />
            <span className="w-full" />
            <span className="w-2/3" />
          </div>
          <div className="oa-doc-exports">
            <span>No Watermark</span>
            <span>PDF</span>
            <span>DOCX</span>
            <span>WhatsApp</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function WorkflowShowcase() {
  const [activeTab, setActiveTab] = useState<WorkflowDemoTab>('drafting');
  const { ref, visible } = useScrollReveal<HTMLDivElement>();
  const currentMeta = WORKFLOW_TABS.find((tab) => tab.id === activeTab) ?? WORKFLOW_TABS[0];

  return (
    <div ref={ref} className={`oa-workflow-showcase oa-reveal ${visible ? 'is-visible' : ''}`}>
      <div className="oa-pill-tabs" role="tablist" aria-label="Interactive product demonstrations">
        {WORKFLOW_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={`oa-pill-tab ${activeTab === tab.id ? 'is-active' : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="oa-showcase-stage">
        <div key={activeTab} className="oa-app-frame keep-box oa-fade-swap">
          <div className="oa-window-chrome">
            <div className="oa-window-dots" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <div className="oa-window-brand">
              <img src="/logo.png" alt="" />
              <span>Draftee · {currentMeta.label}</span>
            </div>
            <span className="oa-window-pill">Interactive Demo</span>
          </div>

          <div className="oa-showcase-body">
            {activeTab === 'drafting' && <AiDraftingDemo active={visible && activeTab === 'drafting'} />}
            {activeTab === 'matters' && <MatterHubDemo />}
            {activeTab === 'firm' && <FirmWorkspaceDemo />}
            {activeTab === 'personal' && <PersonalWorkspaceDemo />}
          </div>
        </div>

        <div className="oa-floating-status dark">
          <div className="oa-floating-status-copy">
            <span className="oa-floating-badge">{currentMeta.label}</span>
            <p>{currentMeta.caption}</p>
          </div>
          <div className="oa-floating-pills">
            {currentMeta.chips.map((chip) => (
              <span key={chip}>{chip}</span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Interactive Bento Grid (All 6 existing CORE_PILLARS preserved verbatim)    */
/* -------------------------------------------------------------------------- */

export interface PillarItem {
  title: string;
  description: string;
}

export function CapabilitiesBento({ pillars }: { pillars: PillarItem[] }) {
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [scopeMode, setScopeMode] = useState<'all_firm' | 'assigned_only' | 'restricted'>('restricted');
  const [reviewState, setReviewState] = useState<'pending' | 'approved'>('pending');
  const { ref, visible } = useScrollReveal<HTMLDivElement>(0.08);

  const tabLabels = [
    'Drafting',
    'Matters & IST',
    'Ethical Walls',
    'Research & RAG',
    'Approvals',
    'Billing & Export',
  ];

  const renderPreview = (index: number) => {
    switch (index) {
      case 0:
        return (
          <div className="oa-bento-ui">
            <div className="oa-bento-chip-row">
              <span className="on">BNS / BNSS / BSA</span>
              <span>IPC / CrPC / IEA</span>
              <span>11 Languages</span>
            </div>
            <div className="oa-bento-doc-bar">
              <FileText size={14} aria-hidden="true" />
              <span>13 legal matters · 194 document types</span>
            </div>
          </div>
        );
      case 1:
        return (
          <div className="oa-bento-ui">
            <div className="oa-bento-mini-row">
              <Calendar size={14} aria-hidden="true" />
              <span>Hearings calculated in Asia/Kolkata (IST)</span>
            </div>
            <div className="oa-bento-mini-row">
              <CheckSquare size={14} aria-hidden="true" />
              <span>Tasks &amp; deadlines tied to each matter</span>
            </div>
          </div>
        );
      case 2:
        return (
          <div className="oa-bento-ui">
            <div className="oa-bento-scope-tabs" role="group" aria-label="Preview matter visibility scope">
              {(
                [
                  ['all_firm', 'All Firm'],
                  ['assigned_only', 'Assigned'],
                  ['restricted', 'Restricted'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  className={scopeMode === val ? 'is-active' : ''}
                  onClick={(e) => {
                    e.stopPropagation();
                    setScopeMode(val);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="oa-bento-mini-row">
              <Lock size={14} aria-hidden="true" />
              <span>
                {scopeMode === 'restricted'
                  ? 'Ethical wall active · explicit authorization required'
                  : scopeMode === 'assigned_only'
                    ? 'Visible only to assigned team members'
                    : 'Shared with active members of the organization'}
              </span>
            </div>
          </div>
        );
      case 3:
        return (
          <div className="oa-bento-ui">
            <div className="oa-bento-dropzone">
              <Upload size={15} aria-hidden="true" />
              <span>Upload PDF, DOCX, or TXT knowledge files</span>
            </div>
            <div className="oa-bento-mini-row">
              <Sparkles size={14} aria-hidden="true" />
              <span>Ask Draftee AI &amp; private firm RAG retrieval</span>
            </div>
          </div>
        );
      case 4:
        return (
          <div className="oa-bento-ui">
            <button
              type="button"
              className={`oa-bento-approval-btn ${reviewState === 'approved' ? 'is-approved' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                setReviewState((prev) => (prev === 'pending' ? 'approved' : 'pending'));
              }}
            >
              <CheckCircle2 size={14} aria-hidden="true" />
              {reviewState === 'approved' ? 'Draft Approved · v2 Locked' : 'Mark Draft Approved (Preview)'}
            </button>
            <div className="oa-bento-mini-row">
              <Users size={14} aria-hidden="true" />
              <span>Pooled team quota tracked per member</span>
            </div>
          </div>
        );
      default:
        return (
          <div className="oa-bento-ui">
            <div className="oa-bento-chip-row">
              <span>Clean PDF</span>
              <span>Word (.docx)</span>
              <span>WhatsApp</span>
              <span>Email</span>
            </div>
            <div className="oa-bento-mini-row">
              <Building2 size={14} aria-hidden="true" />
              <span>Client invoices separated from Draftee billing</span>
            </div>
          </div>
        );
    }
  };

  return (
    <div ref={ref} className={`oa-bento-wrap oa-reveal ${visible ? 'is-visible' : ''}`}>
      <div className="oa-bento-underline-tabs" role="tablist" aria-label="Capability focus">
        {tabLabels.map((label, idx) => (
          <button
            key={label}
            type="button"
            role="tab"
            aria-selected={focusedIndex === idx}
            className={focusedIndex === idx ? 'is-active' : ''}
            onClick={() => setFocusedIndex(idx)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="oa-bento-grid">
        {pillars.map((pillar, idx) => {
          const isWide = idx === 0 || idx === 3;
          const isActive = focusedIndex === idx;
          return (
            <article
              key={pillar.title}
              className={`oa-bento-card ${isWide ? 'is-wide' : ''} ${isActive ? 'is-focused' : ''}`}
              onClick={() => setFocusedIndex(idx)}
              onMouseEnter={() => setFocusedIndex(idx)}
            >
              <div className="oa-bento-card-head">
                <span className="oa-bento-num">0{idx + 1}</span>
                <h3>{pillar.title}</h3>
              </div>
              <p>{pillar.description}</p>
              {renderPreview(idx)}
            </article>
          );
        })}
      </div>
    </div>
  );
}
