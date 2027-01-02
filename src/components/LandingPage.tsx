'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Building2,
  Check,
  FileText,
  Mail,
  Play,
  Scale,
  ShieldCheck,
  Sparkles,
  User,
  Users,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { resolveWorkspaceHomePath } from '../lib/onboardingRouting';
import { PLAN_CONFIG } from '../lib/plans';
import { FIRM_PLAN_CATALOG, formatInrFromPaise } from '../lib/firm/pricing';
import TermsContent from './TermsContent';
import PrivacyContent from './PrivacyContent';
import '../styles/landing.css';

type PreviewTab = 'personal' | 'firm';
type LegalModalType = 'terms' | 'privacy' | null;
type BillingView = 'monthly' | 'annual';

const PERSONAL_EDITION_POINTS = [
  'Structured drafting across 13 legal matters and 194 document types',
  '11 Indian languages with native script output and voice input',
  'Advocate profile auto-fill, Draft History, and Personal Matters',
  'Tasks, court hearings, deadlines, and Quick Notes in one view',
  'Upload existing PDFs for analysis and Ask Draftee AI research',
  'Clean PDF, Word (.docx), WhatsApp, and Email exports with no watermark',
];

const FIRM_EDITION_POINTS = [
  'Shared workspace for law firms, chambers, and multi-lawyer teams',
  'Client and Matter management with ethical walls and access scopes',
  'Granular RBAC roles, team invitations, and immutable audit logs',
  'AI drafting with version history and partner approval workflows',
  'Private Firm Knowledge Base (PDF, DOCX, TXT) and 10 GB storage',
  'Hearings calendar (IST), task delegation, client invoices, and reports',
];

const CORE_PILLARS = [
  {
    icon: FileText,
    title: 'Indian Legal Drafting',
    description:
      'Skip blank pages and generic prompts. Select the matter and document type, add facts by typing or voice, and generate structured drafts grounded in BNS, BNSS, BSA 2023 as well as IPC, CrPC, and IEA.',
  },
  {
    icon: Scale,
    title: 'Matters, Hearings & Deadlines',
    description:
      'Keep every client, matter, hearing date (IST), task, and deadline linked in one workspace—whether you practice independently or coordinate across associates and partners.',
  },
  {
    icon: ShieldCheck,
    title: 'Privacy, RBAC & Ethical Walls',
    description:
      'Personal accounts stay private to the individual lawyer. Firm organizations remain tenant-isolated, with matter-level access scopes, role permissions, and audited approvals.',
  },
  {
    icon: Sparkles,
    title: 'Document Analysis & Legal Research',
    description:
      'Upload PDFs for structured summaries and improvement tools, research statutes and precedents with Ask Draftee AI, and retrieve firm knowledge from private PDF, DOCX, and TXT uploads.',
  },
  {
    icon: Users,
    title: 'Team Collaboration & Approvals',
    description:
      'Assign matters, track pooled team drafting usage, route drafts through partner review and approval, and maintain clean version histories before sharing or filing.',
  },
  {
    icon: Building2,
    title: 'Client Billing & Clean Exports',
    description:
      'Export unbranded PDFs and Word (.docx) documents, share via WhatsApp or email, and—inside Firm Edition—manage client invoices, expenses, and practice reports separately from your Draftee subscription.',
  },
];

const WORKFLOW_STEPS = [
  {
    number: '01',
    title: 'Choose Matter & Document',
    description:
      'Pick from 13 legal matters and 194 document types—from legal notices and bail applications to agreements, petitions, and affidavits—in 11 Indian languages.',
  },
  {
    number: '02',
    title: 'Add Facts or Source Files',
    description:
      'Enter party names, dates, and facts (or dictate by voice). In Firm Edition, attach the draft directly to a client matter and reference firm knowledge documents.',
  },
  {
    number: '03',
    title: 'Review, Approve & Export',
    description:
      'Edit in place, route through partner approval inside a firm workspace, and export clean, unbranded PDF or Word (.docx) files after advocate verification.',
  },
];

const EXISTING_TESTIMONIALS = [
  {
    quote:
      '"I have done legal drafting worth more than ₹60,000 through legal school. If I had known about Draftee earlier, I wouldn\'t have invested that much. Draftee has made legal drafting incredibly easy. It is truly helpful for anyone in the legal fraternity."',
    author: 'Adv. Soniya Makwana',
    role: 'Advocate',
  },
  {
    quote:
      '"Really impressed with Draftee.in. The app is easy to navigate, performs smoothly, and offers a great user experience.\n\nDraftee.in is one of the most useful legal apps I\'ve used. It simplifies legal drafting and is very helpful for both practicing lawyers and law students.\n\nIt stands out because it is designed around the real needs of lawyers and law students. It is intuitive, efficient, and genuinely useful. More than just an app, it is a valuable legal companion. Wishing the team continued success."',
    author: 'Adv. Shabnam Khan',
    role: 'Advocate',
  },
  {
    quote: '"Great! Now it\'s perfect."',
    author: 'Adv. Shakshi Dhari Singh',
    role: 'Advocate',
  },
];

const VIDEO_EMBED_URL = 'https://www.youtube.com/embed/9b8OuLwqtFI';
const SUPPORT_EMAIL = 'drafteesupport@gmail.com';
const DEMO_MAILTO = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Draftee Firm Edition Pilot Walkthrough')}`;

export default function LandingPage() {
  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [previewTab, setPreviewTab] = useState<PreviewTab>('personal');
  const [billingView, setBillingView] = useState<BillingView>('monthly');
  const [isDemoModalOpen, setIsDemoModalOpen] = useState(false);
  const [legalModal, setLegalModal] = useState<LegalModalType>(null);

  const {
    session,
    needsOnboarding,
    isFirmOnly,
    activeWorkspace,
    firmWorkspaces,
    accountLoading,
    workspacesLoaded,
  } = useApp();

  const dashboardHref =
    accountLoading || !workspacesLoaded
      ? '/welcome'
      : resolveWorkspaceHomePath({
          needsOnboarding,
          isFirmOnly,
          activeWorkspaceType: activeWorkspace.type,
          firmCount: firmWorkspaces.length,
        });

  const dashboardLabel =
    dashboardHref === '/welcome'
      ? 'Continue Setup'
      : dashboardHref.startsWith('/firm')
        ? 'Go to Firm Workspace'
        : 'Go to Dashboard';

  const firmPlan = FIRM_PLAN_CATALOG.law_firm;
  const trialPlan = PLAN_CONFIG.free;
  const basicPlan = PLAN_CONFIG.basic;
  const proPlan = PLAN_CONFIG.pro;

  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 24);
    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsDemoModalOpen(false);
        setLegalModal(null);
      }
    };

    if (isDemoModalOpen || legalModal) {
      document.addEventListener('keydown', onKeyDown);
      document.body.style.overflow = 'hidden';
    }

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = '';
    };
  }, [isDemoModalOpen, legalModal]);

  const closeMenu = () => setMobileMenuOpen(false);

  return (
    <div className="landing-body firm-modern-ui">
      {/* Navigation */}
      <nav className={`landing-nav ${scrolled ? 'scrolled' : ''}`} aria-label="Primary navigation">
        <Link href="/" className="landing-logo" aria-label="Draftee.in home">
          <img src="/logo.png" alt="Draftee" />
          <span className="landing-wordmark" aria-hidden="true">
            <span className="landing-wordmark-brand">Draftee</span>
            <span className="landing-wordmark-tld">.in</span>
          </span>
        </Link>

        <div className={`landing-nav-menu ${mobileMenuOpen ? 'mobile-open' : ''}`}>
          <div className="landing-nav-links">
            <a href="#editions" className="landing-nav-link" onClick={closeMenu}>Editions</a>
            <a href="#features" className="landing-nav-link" onClick={closeMenu}>Features</a>
            <a href="#pricing" className="landing-nav-link" onClick={closeMenu}>Pricing</a>
            <a href="#demo" className="landing-nav-link" onClick={closeMenu}>Demo</a>
          </div>
          <div className="landing-nav-actions">
            {session ? (
              <Link href={dashboardHref} className="landing-btn-primary keep-action-box" onClick={closeMenu}>
                {dashboardLabel}
              </Link>
            ) : (
              <>
                <Link href="/signup?intent=firm" className="landing-btn-text" onClick={closeMenu}>
                  For Law Firms
                </Link>
                <Link href="/login" className="landing-btn-text" onClick={closeMenu}>
                  Sign In
                </Link>
                <Link href="/signup" className="landing-btn-primary keep-action-box" onClick={closeMenu}>
                  Start Free Trial
                </Link>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          className="landing-mobile-menu-btn"
          onClick={() => setMobileMenuOpen((prev) => !prev)}
          aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={mobileMenuOpen}
        >
          {mobileMenuOpen ? <X size={24} /> : (
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          )}
        </button>
      </nav>

      {/* Hero Section */}
      <header className="landing-hero">
        <div className="landing-hero-inner">
          <div className="landing-hero-content">
            <span className="landing-eyebrow">Built for Indian Legal Practice</span>
            <h1 className="landing-h1">
              AI Legal Workspace for Lawyers, Advocates and Law Firms.
            </h1>
            <p className="landing-hero-subtext">
              Draft structured legal documents in seconds across 13 legal matters, 194 document types,
              and 11 Indian languages—then manage matters, hearings, documents, teams, and client
              billing inside one private workspace.
            </p>

            <div className="landing-hero-btns">
              {session ? (
                <Link href={dashboardHref} className="landing-btn-primary keep-action-box">
                  {dashboardLabel}
                </Link>
              ) : (
                <Link href="/signup" className="landing-btn-primary keep-action-box">
                  Start 7-Day Free Trial
                </Link>
              )}
              <button
                type="button"
                className="landing-btn-outline keep-action-box"
                onClick={() => setIsDemoModalOpen(true)}
              >
                <Play size={16} aria-hidden="true" />
                Watch Demo
              </button>
            </div>

            {!session && (
              <p className="landing-hero-secondary-link">
                Setting up a chamber or law firm?{' '}
                <Link href="/signup?intent=firm">Explore Firm Edition →</Link>
              </p>
            )}

            <div className="landing-hero-meta" aria-label="Platform capabilities">
              <span>BNS, BNSS &amp; BSA 2023 · IPC, CrPC &amp; IEA</span>
              <span>11 Indian languages</span>
              <span>Clean PDF &amp; Word (.docx) export</span>
            </div>
          </div>

          {/* Genuine Interactive HTML/CSS Product Preview */}
          <div className="landing-hero-visual" aria-label="Draftee product interface preview">
            <div className="landing-preview-shell keep-box">
              <div className="landing-preview-header">
                <div className="landing-preview-brand">
                  <img src="/logo.png" alt="" />
                  <span>Draftee Workspace</span>
                </div>
                <div className="landing-preview-tabs" role="tablist" aria-label="Workspace preview">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={previewTab === 'personal'}
                    className={`landing-preview-tab ${previewTab === 'personal' ? 'is-active' : ''}`}
                    onClick={() => setPreviewTab('personal')}
                  >
                    Personal Edition
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={previewTab === 'firm'}
                    className={`landing-preview-tab ${previewTab === 'firm' ? 'is-active' : ''}`}
                    onClick={() => setPreviewTab('firm')}
                  >
                    Firm Edition
                  </button>
                </div>
              </div>

              {previewTab === 'personal' ? (
                <div className="landing-ui-grid" role="tabpanel" aria-label="Personal Edition interface preview">
                  <aside className="landing-ui-sidebar">
                    <span className="is-current">New Draft</span>
                    <span>Draft History</span>
                    <span>My Matters</span>
                    <span>Hearings (IST)</span>
                    <span>Ask Draftee AI</span>
                  </aside>

                  <div className="landing-ui-main">
                    <div className="landing-ui-section-title">
                      <strong>Generate Legal Draft</strong>
                      <span>Personal workspace</span>
                    </div>
                    <div className="landing-ui-field-group">
                      <span className="landing-ui-label">Legal Matter</span>
                      <div className="landing-ui-input">Criminal Law &amp; Procedure</div>
                    </div>
                    <div className="landing-ui-row-2">
                      <div className="landing-ui-field-group">
                        <span className="landing-ui-label">Document Type</span>
                        <div className="landing-ui-input">Regular Bail Application</div>
                      </div>
                      <div className="landing-ui-field-group">
                        <span className="landing-ui-label">Language</span>
                        <div className="landing-ui-input">English / Hindi / +9</div>
                      </div>
                    </div>
                    <div className="landing-ui-field-group">
                      <span className="landing-ui-label">Key Facts</span>
                      <div className="landing-ui-textarea">
                        FIR details, court jurisdiction, custody duration, and grounds for relief…
                      </div>
                    </div>
                    <div className="landing-ui-actions">
                      <span className="landing-ui-btn">Generate Draft</span>
                      <span className="landing-ui-chip">Voice Input</span>
                    </div>
                  </div>

                  <div className="landing-ui-preview-pane">
                    <div className="landing-ui-doc-head">
                      <strong>Draft Preview</strong>
                      <span className="landing-ui-badge">Structured</span>
                    </div>
                    <p className="landing-ui-doc-title">IN THE COURT OF SESSIONS JUDGE</p>
                    <p className="landing-ui-doc-sub">Application under BNSS for grant of bail</p>
                    <div className="landing-ui-doc-lines">
                      <span />
                      <span />
                      <span className="short" />
                      <span />
                      <span className="mid" />
                    </div>
                    <div className="landing-ui-export-row">
                      <span>PDF</span>
                      <span>DOCX</span>
                      <span>WhatsApp</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="landing-ui-grid is-firm" role="tabpanel" aria-label="Firm Edition interface preview">
                  <aside className="landing-ui-sidebar">
                    <span className="is-current">Overview</span>
                    <span>Clients</span>
                    <span>Matters</span>
                    <span>Hearings</span>
                    <span>AI Drafting</span>
                    <span>Knowledge Base</span>
                    <span>Invoices</span>
                    <span>Team &amp; RBAC</span>
                  </aside>

                  <div className="landing-ui-firm-main">
                    <div className="landing-ui-section-title">
                      <strong>Chamber &amp; Firm Overview</strong>
                      <span className="landing-ui-badge">Ethical Walls Active</span>
                    </div>

                    <div className="landing-ui-module-grid">
                      <div className="landing-ui-mini-card">
                        <span className="label">Included Seats</span>
                        <strong>{firmPlan.seatLimit} Active</strong>
                      </div>
                      <div className="landing-ui-mini-card">
                        <span className="label">Shared Draft Pool</span>
                        <strong>{firmPlan.draftsLimit} / month</strong>
                      </div>
                      <div className="landing-ui-mini-card">
                        <span className="label">Private Storage</span>
                        <strong>10 GB</strong>
                      </div>
                    </div>

                    <div className="landing-ui-list">
                      <div className="landing-ui-list-row">
                        <span>Client &amp; Matter Workspace</span>
                        <span className="tag">Assigned Only</span>
                      </div>
                      <div className="landing-ui-list-row">
                        <span>Draft Version Review</span>
                        <span className="tag blue">Partner Approval</span>
                      </div>
                      <div className="landing-ui-list-row">
                        <span>Firm Knowledge (RAG)</span>
                        <span className="tag">PDF · DOCX · TXT</span>
                      </div>
                      <div className="landing-ui-list-row">
                        <span>Client Invoices &amp; Expenses</span>
                        <span className="tag">Separate Ledger</span>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <div className="landing-preview-footnote">
                Illustrative interface preview · Actual workspace reflects your role and permissions
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* Value Strip */}
      <section className="landing-strip" aria-label="Core workspace pillars">
        <div className="landing-strip-inner">
          <div>
            <FileText size={19} aria-hidden="true" />
            <span>13 Legal Matters · 194 Draft Types</span>
          </div>
          <div>
            <Scale size={19} aria-hidden="true" />
            <span>11 Indian Languages</span>
          </div>
          <div>
            <ShieldCheck size={19} aria-hidden="true" />
            <span>Tenant Isolation &amp; Ethical Walls</span>
          </div>
          <div>
            <Building2 size={19} aria-hidden="true" />
            <span>Personal &amp; Firm Editions in One App</span>
          </div>
        </div>
      </section>

      {/* Two Editions */}
      <section id="editions" className="landing-section">
        <div className="landing-section-head">
          <span className="landing-eyebrow">Two Distinct Experiences</span>
          <h2 className="landing-h2">One Draftee platform, built for solo advocates and law firms.</h2>
          <p className="landing-p">
            Choose your workspace during signup. Personal advocates stay focused on fast individual
            drafting, while law firms unlock a complete practice-management and collaboration suite.
          </p>
        </div>

        <div className="landing-editions-grid">
          <article className="landing-edition-card keep-box">
            <div className="landing-edition-top">
              <div className="landing-edition-icon">
                <User size={22} aria-hidden="true" />
              </div>
              <span className="landing-pill">For Individual Lawyers &amp; Advocates</span>
            </div>
            <h3 className="landing-edition-title">Personal Edition</h3>
            <p className="landing-edition-desc">
              Designed for solo advocates, junior counsel, and independent practitioners who want
              reliable first drafts and organized personal matters without firm overhead.
            </p>
            <ul className="landing-check-list">
              {PERSONAL_EDITION_POINTS.map((point) => (
                <li key={point}>
                  <Check size={16} aria-hidden="true" />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
            <div className="landing-edition-footer">
              <div className="landing-edition-price">
                <span>Starting at </span>
                <strong>{formatInrFromPaise(basicPlan.monthlyAmount)}/month</strong>
                <span className="muted"> · 7-day free trial</span>
              </div>
              <div className="landing-edition-ctas">
                <Link href="/signup" className="landing-btn-outline keep-action-box">
                  Start Personal Trial
                </Link>
                <Link href="/pricing" className="landing-inline-link">
                  Compare Personal plans →
                </Link>
              </div>
            </div>
          </article>

          <article className="landing-edition-card is-firm keep-box">
            <div className="landing-edition-top">
              <div className="landing-edition-icon is-firm">
                <Building2 size={22} aria-hidden="true" />
              </div>
              <span className="landing-pill is-firm">For Law Firms &amp; Chambers</span>
            </div>
            <h3 className="landing-edition-title">Firm Edition</h3>
            <p className="landing-edition-desc">
              Built for law firms managing clients, matters, hearings, documents, team roles,
              ethical walls, draft approvals, knowledge libraries, and client billing in one place.
            </p>
            <ul className="landing-check-list">
              {FIRM_EDITION_POINTS.map((point) => (
                <li key={point}>
                  <Check size={16} aria-hidden="true" />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
            <div className="landing-edition-footer">
              <div className="landing-edition-price">
                <strong>{formatInrFromPaise(firmPlan.monthlyAmountPaise)}/month</strong>
                <span className="muted">
                  {' '}· {firmPlan.seatLimit} seats &amp; {firmPlan.draftsLimit} pooled drafts
                </span>
              </div>
              <div className="landing-edition-ctas">
                <Link href="/signup?intent=firm" className="landing-btn-primary keep-action-box">
                  Create Firm Workspace
                </Link>
                <Link href="/firm/pricing" className="landing-inline-link">
                  View Firm pricing details →
                </Link>
              </div>
            </div>
          </article>
        </div>
      </section>

      {/* Core Features */}
      <section id="features" className="landing-section landing-section-tinted">
        <div className="landing-section-head">
          <span className="landing-eyebrow">Core Capabilities</span>
          <h2 className="landing-h2">Everything needed from first facts to final filing.</h2>
          <p className="landing-p">
            General AI chat windows forget your matters and mix up team work. Draftee structures
            every draft, document, deadline, and approval around real Indian legal workflows.
          </p>
        </div>

        <div className="landing-pillars-grid">
          {CORE_PILLARS.map((pillar) => {
            const Icon = pillar.icon;
            return (
              <div key={pillar.title} className="landing-pillar-card keep-box">
                <div className="landing-pillar-icon">
                  <Icon size={20} aria-hidden="true" />
                </div>
                <h3 className="landing-card-title">{pillar.title}</h3>
                <p className="landing-card-p">{pillar.description}</p>
              </div>
            );
          })}
        </div>

        {/* 3-Step Workflow */}
        <div className="landing-workflow">
          <h3 className="landing-workflow-heading">How Draftee works</h3>
          <div className="landing-steps-grid">
            {WORKFLOW_STEPS.map((step) => (
              <div key={step.number} className="landing-step-card">
                <span className="landing-step-number">{step.number}</span>
                <h4 className="landing-card-title">{step.title}</h4>
                <p className="landing-card-p">{step.description}</p>
              </div>
            ))}
          </div>
          <p className="landing-ai-disclaimer">
            Draftee generates AI-assisted legal drafts and research summaries. Always review
            citations, statutory sections, and facts with a qualified advocate before filing or
            sending.
          </p>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="landing-section">
        <div className="landing-section-head is-centered">
          <span className="landing-eyebrow">Transparent INR Pricing</span>
          <h2 className="landing-h2">Simple plans. One-time payments. No AutoPay.</h2>
          <p className="landing-p">
            Personal subscriptions and Firm subscriptions are billed separately with one-time
            Razorpay payments and manual renewal—no surprise recurring charges.
          </p>
        </div>

        <div className="landing-billing-toggle-wrap">
          <span className="landing-billing-label">Personal billing:</span>
          <div className="landing-billing-toggle" role="group" aria-label="Personal plan billing cycle">
            <button
              type="button"
              className={billingView === 'monthly' ? 'is-active' : ''}
              onClick={() => setBillingView('monthly')}
            >
              Monthly
            </button>
            <button
              type="button"
              className={billingView === 'annual' ? 'is-active' : ''}
              onClick={() => setBillingView('annual')}
            >
              Annual
            </button>
          </div>
        </div>

        <div className="landing-pricing-grid">
          <div className="landing-price-card keep-box">
            <div className="landing-price-tier">Personal · Trial</div>
            <h3 className="landing-price-name">{trialPlan.label}</h3>
            <div className="landing-price-amount">
              <strong>{formatInrFromPaise(trialPlan.monthlyAmount)}</strong>
              <span>for 7 days</span>
            </div>
            <ul className="landing-check-list compact">
              {trialPlan.features.map((feat) => (
                <li key={feat}>
                  <Check size={15} aria-hidden="true" />
                  <span>{feat}</span>
                </li>
              ))}
            </ul>
            <Link href="/signup" className="landing-btn-outline keep-action-box w-full">
              Start Free Trial
            </Link>
          </div>

          <div className="landing-price-card keep-box">
            <div className="landing-price-tier">Personal</div>
            <h3 className="landing-price-name">{basicPlan.label}</h3>
            <div className="landing-price-amount">
              <strong>
                {formatInrFromPaise(
                  billingView === 'monthly' ? basicPlan.monthlyAmount : basicPlan.annualAmount,
                )}
              </strong>
              <span>/{billingView === 'monthly' ? 'month' : 'year'}</span>
            </div>
            <ul className="landing-check-list compact">
              {basicPlan.features.map((feat) => (
                <li key={feat}>
                  <Check size={15} aria-hidden="true" />
                  <span>{feat}</span>
                </li>
              ))}
              <li>
                <Check size={15} aria-hidden="true" />
                <span>All 13 matters &amp; 11 Indian languages</span>
              </li>
            </ul>
            <Link href="/pricing" className="landing-btn-outline keep-action-box w-full">
              Choose Basic
            </Link>
          </div>

          <div className="landing-price-card is-highlight keep-box">
            <div className="landing-price-tier">Personal · Popular</div>
            <h3 className="landing-price-name">{proPlan.label}</h3>
            <div className="landing-price-amount">
              <strong>
                {formatInrFromPaise(
                  billingView === 'monthly' ? proPlan.monthlyAmount : proPlan.annualAmount,
                )}
              </strong>
              <span>/{billingView === 'monthly' ? 'month' : 'year'}</span>
            </div>
            <ul className="landing-check-list compact">
              {proPlan.features.map((feat) => (
                <li key={feat}>
                  <Check size={15} aria-hidden="true" />
                  <span>{feat}</span>
                </li>
              ))}
              <li>
                <Check size={15} aria-hidden="true" />
                <span>All 13 matters &amp; 11 Indian languages</span>
              </li>
            </ul>
            <Link href="/pricing" className="landing-btn-primary keep-action-box w-full">
              Choose Pro
            </Link>
          </div>

          <div className="landing-price-card is-firm-navy keep-box">
            <div className="landing-price-tier light">Law Firms &amp; Chambers</div>
            <h3 className="landing-price-name light">{firmPlan.name}</h3>
            <div className="landing-price-amount light">
              <strong>{formatInrFromPaise(firmPlan.monthlyAmountPaise)}</strong>
              <span>/month</span>
            </div>
            <p className="landing-price-note">
              Monthly one-time payment · {formatInrFromPaise(firmPlan.extraSeatMonthlyPaise)} per
              additional active member/month beyond {firmPlan.seatLimit} seats.
            </p>
            <ul className="landing-check-list compact light">
              <li>
                <Check size={15} aria-hidden="true" />
                <span>{firmPlan.seatLimit} active member seats included</span>
              </li>
              <li>
                <Check size={15} aria-hidden="true" />
                <span>{firmPlan.draftsLimit} shared pooled drafts/month</span>
              </li>
              <li>
                <Check size={15} aria-hidden="true" />
                <span>Clients, matters, hearings, tasks &amp; billing</span>
              </li>
              <li>
                <Check size={15} aria-hidden="true" />
                <span>RBAC, ethical walls, approvals &amp; audit logs</span>
              </li>
              <li>
                <Check size={15} aria-hidden="true" />
                <span>Firm Knowledge Base (10 GB private storage)</span>
              </li>
            </ul>
            <Link href="/signup?intent=firm" className="landing-btn-white keep-action-box w-full">
              Start Firm Workspace
            </Link>
          </div>
        </div>
      </section>

      {/* Product Demo */}
      <section id="demo" className="landing-section landing-section-tinted">
        <div className="landing-demo-layout">
          <div className="landing-demo-copy">
            <span className="landing-eyebrow">Product Walkthrough</span>
            <h2 className="landing-h2">Watch Draftee in action.</h2>
            <p className="landing-p">
              See how advocates pick a document type, add key facts, and generate a structured
              Indian legal draft ready for review and export.
            </p>
            <div className="landing-demo-actions">
              <a href={DEMO_MAILTO} className="landing-btn-outline keep-action-box">
                <Mail size={16} aria-hidden="true" />
                Request a Firm Walkthrough
              </a>
            </div>
          </div>
          <div className="landing-demo-player keep-box">
            <iframe
              src={VIDEO_EMBED_URL}
              title="Draftee demo video"
              loading="lazy"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
            />
          </div>
        </div>
      </section>

      {/* Existing Advocate Feedback */}
      <section id="testimonials" className="landing-section">
        <div className="landing-section-head">
          <span className="landing-eyebrow">Advocate Feedback</span>
          <h2 className="landing-h2">What advocates say</h2>
        </div>
        <div className="landing-testimonials-grid">
          {EXISTING_TESTIMONIALS.map((item) => (
            <blockquote key={item.author} className="landing-testimonial keep-box">
              <p className="landing-testimonial-quote">{item.quote}</p>
              <footer className="landing-testimonial-author">
                <strong>{item.author}</strong>
                <span>{item.role}</span>
              </footer>
            </blockquote>
          ))}
        </div>
        <p className="landing-feedback-note">
          Built with continuous feedback from practicing advocates across India.
        </p>
      </section>

      {/* Final CTA */}
      <section className="landing-cta">
        <div className="landing-cta-inner">
          <h2 className="landing-cta-title">
            Ready to bring drafting and practice management into one workspace?
          </h2>
          <p className="landing-cta-sub">
            Start with Personal Edition for your independent practice, or set up a Firm Workspace
            for your chamber or legal team.
          </p>
          <div className="landing-cta-btns">
            {session ? (
              <Link href={dashboardHref} className="landing-btn-white keep-action-box">
                {dashboardLabel}
              </Link>
            ) : (
              <>
                <Link href="/signup" className="landing-btn-white keep-action-box">
                  Start 7-Day Free Trial
                </Link>
                <Link href="/signup?intent=firm" className="landing-btn-navy-outline keep-action-box">
                  Set Up Firm Workspace
                </Link>
              </>
            )}
            <a href={DEMO_MAILTO} className="landing-btn-navy-link">
              Contact: {SUPPORT_EMAIL}
            </a>
          </div>
        </div>
      </section>

      {/* Demo Video Modal */}
      {isDemoModalOpen && (
        <div
          className="landing-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Draftee demo video"
          onClick={() => setIsDemoModalOpen(false)}
        >
          <div className="landing-demo-modal" onClick={(event) => event.stopPropagation()}>
            <button
              type="button"
              className="landing-modal-close"
              onClick={() => setIsDemoModalOpen(false)}
              aria-label="Close demo video"
            >
              <X size={20} />
            </button>
            <div className="landing-demo-modal-player">
              <iframe
                src={VIDEO_EMBED_URL}
                title="Draftee demo video"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
              />
            </div>
          </div>
        </div>
      )}

      {/* Terms / Privacy Modal */}
      {legalModal && (
        <div
          className="landing-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={legalModal === 'terms' ? 'Terms of Use' : 'Privacy Policy'}
          onClick={() => setLegalModal(null)}
        >
          <div className="landing-legal-modal" onClick={(event) => event.stopPropagation()}>
            <div className="landing-legal-modal-bar">
              <span>{legalModal === 'terms' ? 'Terms of Use' : 'Privacy Policy'}</span>
              <button
                type="button"
                className="landing-modal-close-inline"
                onClick={() => setLegalModal(null)}
                aria-label="Close legal document"
              >
                <X size={18} />
              </button>
            </div>
            <div className="landing-legal-modal-body">
              {legalModal === 'terms' ? <TermsContent /> : <PrivacyContent />}
            </div>
          </div>
        </div>
      )}

      {/* Footer */}
      <footer className="landing-footer">
        <div className="landing-footer-inner">
          <div className="landing-footer-brand">
            <Link href="/" className="landing-logo" aria-label="Draftee.in home">
              <img src="/logo.png" alt="Draftee" />
              <span className="landing-wordmark" aria-hidden="true">
                <span className="landing-wordmark-brand">Draftee</span>
                <span className="landing-wordmark-tld">.in</span>
              </span>
            </Link>
            <p className="landing-footer-copy">
              © 2027 Draftee.in · AI Legal Workspace for Lawyers, Advocates and Law Firms.
            </p>
          </div>
          <div className="landing-footer-links">
            <Link href="/pricing" className="landing-footer-link">Personal Pricing</Link>
            <Link href="/firm/pricing" className="landing-footer-link">Firm Pricing</Link>
            <Link href="/help" className="landing-footer-link">Help Center</Link>
            <button
              type="button"
              className="landing-footer-link landing-footer-btn"
              onClick={() => setLegalModal('terms')}
            >
              Terms of Use
            </button>
            <button
              type="button"
              className="landing-footer-link landing-footer-btn"
              onClick={() => setLegalModal('privacy')}
            >
              Privacy Policy
            </button>
            <a href={`mailto:${SUPPORT_EMAIL}`} className="landing-footer-link">
              {SUPPORT_EMAIL}
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
