'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Building2,
  Check,
  FileText,
  Mail,
  Play,
  Scale,
  ShieldCheck,
  User,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { resolveWorkspaceHomePath } from '../lib/onboardingRouting';
import { PLAN_CONFIG } from '../lib/plans';
import { FIRM_PLAN_CATALOG, formatInrFromPaise } from '../lib/firm/pricing';
import TermsContent from './TermsContent';
import PrivacyContent from './PrivacyContent';
import {
  CapabilitiesBento,
  HeroWorkspaceStage,
  WorkflowShowcase,
  type HeroPreviewMode,
} from './landing/ProductStageDemos';
import { useScrollReveal } from './landing/useReveal';
import '../styles/landing.css';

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
    title: 'Indian Legal Drafting',
    description:
      'Skip blank pages and generic prompts. Select the matter and document type, add facts by typing or voice, and generate structured drafts grounded in BNS, BNSS, BSA 2023 as well as IPC, CrPC, and IEA.',
  },
  {
    title: 'Matters, Hearings & Deadlines',
    description:
      'Keep every client, matter, hearing date (IST), task, and deadline linked in one workspace—whether you practice independently or coordinate across associates and partners.',
  },
  {
    title: 'Privacy, RBAC & Ethical Walls',
    description:
      'Personal accounts stay private to the individual lawyer. Firm organizations remain tenant-isolated, with matter-level access scopes, role permissions, and audited approvals.',
  },
  {
    title: 'Document Analysis & Legal Research',
    description:
      'Upload PDFs for structured summaries and improvement tools, research statutes and precedents with Ask Draftee AI, and retrieve firm knowledge from private PDF, DOCX, and TXT uploads.',
  },
  {
    title: 'Team Collaboration & Approvals',
    description:
      'Assign matters, track pooled team drafting usage, route drafts through partner review and approval, and maintain clean version histories before sharing or filing.',
  },
  {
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
    detailTags: ['13 legal matters', '194 document types', '11 Indian languages'],
  },
  {
    number: '02',
    title: 'Add Facts or Source Files',
    description:
      'Enter party names, dates, and facts (or dictate by voice). In Firm Edition, attach the draft directly to a client matter and reference firm knowledge documents.',
    detailTags: ['Guided input', 'Voice dictation', 'Firm RAG sources'],
  },
  {
    number: '03',
    title: 'Review, Approve & Export',
    description:
      'Edit in place, route through partner approval inside a firm workspace, and export clean, unbranded PDF or Word (.docx) files after advocate verification.',
    detailTags: ['Version history', 'Partner approval', 'Clean PDF & DOCX'],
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
  const [navState, setNavState] = useState<'top' | 'dark' | 'light'>('top');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [heroMode, setHeroMode] = useState<HeroPreviewMode>('personal');
  const [activeStep, setActiveStep] = useState(0);
  const [billingView, setBillingView] = useState<BillingView>('monthly');
  const [isDemoModalOpen, setIsDemoModalOpen] = useState(false);
  const [legalModal, setLegalModal] = useState<LegalModalType>(null);

  const editionsRef = useRef<HTMLElement | null>(null);
  const featuresRef = useRef<HTMLElement | null>(null);
  const workflowRef = useRef<HTMLElement | null>(null);
  const demoRef = useRef<HTMLElement | null>(null);
  const testimonialsRef = useRef<HTMLElement | null>(null);

  const editionsReveal = useScrollReveal<HTMLDivElement>();
  const workflowReveal = useScrollReveal<HTMLDivElement>();
  const pricingReveal = useScrollReveal<HTMLDivElement>();
  const demoReveal = useScrollReveal<HTMLDivElement>();
  const feedbackReveal = useScrollReveal<HTMLDivElement>();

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
    const updateNavPolarity = () => {
      const y = window.scrollY;
      if (y < 40) {
        setNavState('top');
        return;
      }

      const probeY = 48;
      const lightSections = [workflowRef.current, testimonialsRef.current];
      const pricingEl = document.getElementById('pricing');
      if (pricingEl) lightSections.push(pricingEl);

      const overLight = lightSections.some((el) => {
        if (!el) return false;
        const rect = el.getBoundingClientRect();
        return rect.top <= probeY && rect.bottom > probeY;
      });

      if (overLight) {
        setNavState('light');
        return;
      }

      // Editions split has dark left / light right on desktop, default dark bar fits seamlessly.
      if (editionsRef.current) {
        const rect = editionsRef.current.getBoundingClientRect();
        if (rect.top <= probeY && rect.bottom > probeY && window.innerWidth > 900) {
          setNavState('light');
          return;
        }
      }

      setNavState('dark');
    };

    updateNavPolarity();
    window.addEventListener('scroll', updateNavPolarity, { passive: true });
    window.addEventListener('resize', updateNavPolarity, { passive: true });
    return () => {
      window.removeEventListener('scroll', updateNavPolarity);
      window.removeEventListener('resize', updateNavPolarity);
    };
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
  const currentStep = WORKFLOW_STEPS[activeStep] ?? WORKFLOW_STEPS[0];

  return (
    <div className="landing-body firm-modern-ui">
      {/* Adaptive Polarity Navbar */}
      <nav
        className={`landing-nav is-${navState} ${mobileMenuOpen ? 'menu-is-open' : ''}`}
        aria-label="Primary navigation"
      >
        <div className="landing-nav-inner">
          <div className="landing-nav-links desktop-only">
            <a href="#editions" className="landing-nav-link">Editions</a>
            <a href="#features" className="landing-nav-link">Features</a>
            <a href="#pricing" className="landing-nav-link">Pricing</a>
            <a href="#demo" className="landing-nav-link">Demo</a>
          </div>

          <Link href="/" className="landing-logo" aria-label="Draftee.in home">
            <img src="/logo.png" alt="Draftee" />
            <span className="landing-wordmark" aria-hidden="true">
              <span className="landing-wordmark-brand">Draftee</span>
              <span className="landing-wordmark-tld">.in</span>
            </span>
          </Link>

          <div className="landing-nav-actions desktop-only">
            {session ? (
              <Link href={dashboardHref} className="landing-btn-blue keep-action-box">
                {dashboardLabel}
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
            ) : (
              <>
                <Link href="/signup?intent=firm" className="landing-nav-link">
                  For Law Firms
                </Link>
                <Link href="/login" className="landing-btn-nav-outline keep-action-box">
                  Sign In
                </Link>
                <Link href="/signup" className="landing-btn-blue keep-action-box">
                  Start Free Trial
                </Link>
              </>
            )}
          </div>

          <button
            type="button"
            className="landing-mobile-menu-btn"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? (
              <X size={22} aria-hidden="true" />
            ) : (
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                aria-hidden="true"
              >
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
            )}
          </button>
        </div>

        {mobileMenuOpen && (
          <div className="landing-mobile-drawer">
            <a href="#editions" className="landing-mobile-link" onClick={closeMenu}>Editions</a>
            <a href="#features" className="landing-mobile-link" onClick={closeMenu}>Features</a>
            <a href="#pricing" className="landing-mobile-link" onClick={closeMenu}>Pricing</a>
            <a href="#demo" className="landing-mobile-link" onClick={closeMenu}>Demo</a>
            <div className="landing-mobile-drawer-divider" />
            {session ? (
              <Link
                href={dashboardHref}
                className="landing-btn-blue keep-action-box w-full"
                onClick={closeMenu}
              >
                {dashboardLabel}
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
            ) : (
              <>
                <Link href="/signup?intent=firm" className="landing-mobile-link" onClick={closeMenu}>
                  For Law Firms
                </Link>
                <Link
                  href="/login"
                  className="landing-btn-nav-outline keep-action-box w-full"
                  onClick={closeMenu}
                >
                  Sign In
                </Link>
                <Link
                  href="/signup"
                  className="landing-btn-blue keep-action-box w-full"
                  onClick={closeMenu}
                >
                  Start Free Trial
                </Link>
              </>
            )}
          </div>
        )}
      </nav>

      {/* Band 1: Product-First Deep Navy Hero + Full-Width Animated Workspace Stage */}
      <header className="oa-hero">
        <div className="oa-hero-bg-grid" aria-hidden="true" />
        <div className="oa-hero-vignette" aria-hidden="true" />

        <div className="oa-container">
          <div className="oa-hero-split">
            <div className="oa-hero-headline-col">
              <span className="oa-eyebrow dark">Built for Indian Legal Practice</span>
              <h1 className="oa-hero-h1">
                AI Legal Workspace for Lawyers, Advocates and Law Firms.
              </h1>
            </div>

            <div className="oa-hero-copy-col">
              <p className="oa-hero-sub">
                Draft structured legal documents in seconds across 13 legal matters, 194 document
                types, and 11 Indian languages—then manage matters, hearings, documents, teams, and
                client billing inside one private workspace.
              </p>

              <div className="oa-hero-actions">
                {session ? (
                  <Link href={dashboardHref} className="landing-btn-blue keep-action-box">
                    {dashboardLabel}
                    <ArrowRight size={16} aria-hidden="true" />
                  </Link>
                ) : (
                  <Link href="/signup" className="landing-btn-blue keep-action-box">
                    Start 7-Day Free Trial
                    <ArrowRight size={16} aria-hidden="true" />
                  </Link>
                )}
                <button
                  type="button"
                  className="oa-btn-dark-outline keep-action-box"
                  onClick={() => setIsDemoModalOpen(true)}
                >
                  <Play size={15} aria-hidden="true" />
                  Watch Demo
                </button>
              </div>

              {!session && (
                <p className="oa-hero-firm-link">
                  Setting up a chamber or law firm?{' '}
                  <Link href="/signup?intent=firm">Explore Firm Edition →</Link>
                </p>
              )}
            </div>
          </div>

          <HeroWorkspaceStage
            mode={heroMode}
            onModeChange={setHeroMode}
            seatLimit={firmPlan.seatLimit}
            draftsLimit={firmPlan.draftsLimit}
          />

          <div className="oa-hero-meta-strip" aria-label="Platform capabilities">
            <span>
              <FileText size={15} aria-hidden="true" />
              BNS, BNSS &amp; BSA 2023 · IPC, CrPC &amp; IEA
            </span>
            <span>
              <Scale size={15} aria-hidden="true" />
              13 Legal Matters · 194 Draft Types
            </span>
            <span>
              <ShieldCheck size={15} aria-hidden="true" />
              Tenant Isolation &amp; Ethical Walls
            </span>
            <span>
              <Building2 size={15} aria-hidden="true" />
              11 Indian Languages · Clean PDF &amp; DOCX
            </span>
          </div>
        </div>
      </header>

      {/* Band 2: Interactive Animated Workflow Demonstrations */}
      <section className="oa-section oa-dark-section" aria-labelledby="workflows-heading">
        <div className="oa-container">
          <div className="oa-section-head centered dark">
            <span className="oa-eyebrow dark">Interactive Walkthroughs</span>
            <h2 id="workflows-heading" className="oa-h2 dark">
              See how the workspace moves from first facts to final filing.
            </h2>
            <p className="oa-lead dark">
              Explore AI drafting, linked matter management, team collaboration, and the solo
              advocate workspace—all built inside one Draftee platform.
            </p>
          </div>

          <WorkflowShowcase />
        </div>
      </section>

      {/* Band 3: High-Contrast 50/50 Split — Personal Edition vs Firm Edition */}
      <section
        id="editions"
        ref={editionsRef}
        className="oa-editions-split"
        aria-labelledby="editions-heading"
      >
        <div ref={editionsReveal.ref} className={`oa-editions-inner oa-reveal ${editionsReveal.visible ? 'is-visible' : ''}`}>
          <div className="oa-editions-header">
            <span className="oa-eyebrow light">Two Distinct Experiences</span>
            <h2 id="editions-heading" className="oa-h2 light">
              One Draftee platform, built for solo advocates and law firms.
            </h2>
            <p className="oa-lead light">
              Choose your workspace during signup. Personal advocates stay focused on fast
              individual drafting, while law firms unlock a complete practice-management and
              collaboration suite.
            </p>
          </div>

          <div className="oa-split-band">
            {/* Personal Edition — Deep Navy Contrast Panel */}
            <article className="oa-split-panel is-navy">
              <div className="oa-split-top">
                <div className="oa-split-icon dark">
                  <User size={21} aria-hidden="true" />
                </div>
                <span className="oa-split-pill dark">For Individual Lawyers &amp; Advocates</span>
              </div>

              <h3>Personal Edition</h3>
              <p className="oa-split-desc">
                Designed for solo advocates, junior counsel, and independent practitioners who want
                reliable first drafts and organized personal matters without firm overhead.
              </p>

              <ul className="oa-split-list dark">
                {PERSONAL_EDITION_POINTS.map((point) => (
                  <li key={point}>
                    <Check size={16} aria-hidden="true" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>

              <div className="oa-split-footer dark">
                <div className="oa-split-price dark">
                  <span>Starting at </span>
                  <strong>{formatInrFromPaise(basicPlan.monthlyAmount)}/month</strong>
                  <span className="muted"> · 7-day free trial</span>
                </div>
                <div className="oa-split-ctas">
                  <Link href="/signup" className="oa-btn-white keep-action-box">
                    Start Personal Trial
                  </Link>
                  <Link href="/pricing" className="oa-inline-link light">
                    Compare Personal plans →
                  </Link>
                </div>
              </div>
            </article>

            {/* Firm Edition — Crisp White Staggered Panel */}
            <article className="oa-split-panel is-light">
              <div className="oa-split-top">
                <div className="oa-split-icon light">
                  <Building2 size={21} aria-hidden="true" />
                </div>
                <span className="oa-split-pill light">For Law Firms &amp; Chambers</span>
              </div>

              <h3>Firm Edition</h3>
              <p className="oa-split-desc">
                Built for law firms managing clients, matters, hearings, documents, team roles,
                ethical walls, draft approvals, knowledge libraries, and client billing in one
                place.
              </p>

              <ul className="oa-split-list light">
                {FIRM_EDITION_POINTS.map((point) => (
                  <li key={point}>
                    <Check size={16} aria-hidden="true" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>

              <div className="oa-split-footer light">
                <div className="oa-split-price light">
                  <strong>{formatInrFromPaise(firmPlan.monthlyAmountPaise)}/month</strong>
                  <span className="muted">
                    {' '}· {firmPlan.seatLimit} seats &amp; {firmPlan.draftsLimit} pooled drafts
                  </span>
                </div>
                <div className="oa-split-ctas">
                  <Link href="/signup?intent=firm" className="landing-btn-blue keep-action-box">
                    Create Firm Workspace
                  </Link>
                  <Link href="/firm/pricing" className="oa-inline-link dark">
                    View Firm pricing details →
                  </Link>
                </div>
              </div>
            </article>
          </div>
        </div>
      </section>

      {/* Band 4: Deep Navy Asymmetrical Interactive Bento Grid */}
      <section
        id="features"
        ref={featuresRef}
        className="oa-section oa-dark-section"
        aria-labelledby="features-heading"
      >
        <div className="oa-container">
          <div className="oa-section-head dark">
            <span className="oa-eyebrow dark">Core Capabilities</span>
            <h2 id="features-heading" className="oa-h2 dark">
              Everything needed from first facts to final filing.
            </h2>
            <p className="oa-lead dark">
              General AI chat windows forget your matters and mix up team work. Draftee structures
              every draft, document, deadline, and approval around real Indian legal workflows.
            </p>
          </div>

          <CapabilitiesBento pillars={CORE_PILLARS} />
        </div>
      </section>

      {/* Band 5: White Editorial Split — How Draftee Works */}
      <section
        ref={workflowRef}
        className="oa-section oa-light-section"
        aria-labelledby="how-heading"
      >
        <div className="oa-container">
          <div
            ref={workflowReveal.ref}
            className={`oa-editorial-split oa-reveal ${workflowReveal.visible ? 'is-visible' : ''}`}
          >
            <div className="oa-editorial-left">
              <span className="oa-eyebrow light">How Draftee works</span>
              <h2 id="how-heading" className="oa-h2 light">
                Three structured steps from intake to review.
              </h2>

              <div className="oa-step-triggers" role="tablist" aria-label="Workflow steps">
                {WORKFLOW_STEPS.map((step, idx) => (
                  <button
                    key={step.number}
                    type="button"
                    role="tab"
                    aria-selected={activeStep === idx}
                    className={`oa-step-trigger ${activeStep === idx ? 'is-active' : ''}`}
                    onClick={() => setActiveStep(idx)}
                  >
                    <span className="num">{step.number}</span>
                    <span className="label">{step.title}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="oa-editorial-right">
              <div key={currentStep.number} className="oa-editorial-card keep-box oa-fade-swap">
                <span className="oa-editorial-step-num">Step {currentStep.number}</span>
                <h3>{currentStep.title}</h3>
                <p>{currentStep.description}</p>
                <div className="oa-editorial-tags">
                  {currentStep.detailTags.map((tag) => (
                    <span key={tag}>{tag}</span>
                  ))}
                </div>
              </div>

              <div className="oa-editorial-all-mobile">
                {WORKFLOW_STEPS.map((step) => (
                  <div key={step.number} className="oa-editorial-mobile-item keep-box">
                    <span className="oa-editorial-step-num">{step.number}</span>
                    <h4>{step.title}</h4>
                    <p>{step.description}</p>
                  </div>
                ))}
              </div>

              <p className="oa-ai-disclaimer">
                Draftee generates AI-assisted legal drafts and research summaries. Always review
                citations, statutory sections, and facts with a qualified advocate before filing or
                sending.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Band 6: Neutral Slate Pricing Band */}
      <section id="pricing" className="oa-section oa-neutral-section" aria-labelledby="pricing-heading">
        <div className="oa-container">
          <div
            ref={pricingReveal.ref}
            className={`oa-reveal ${pricingReveal.visible ? 'is-visible' : ''}`}
          >
            <div className="oa-section-head centered light">
              <span className="oa-eyebrow light">Transparent INR Pricing</span>
              <h2 id="pricing-heading" className="oa-h2 light">
                Simple plans. One-time payments. No AutoPay.
              </h2>
              <p className="oa-lead light">
                Personal subscriptions and Firm subscriptions are billed separately with one-time
                Razorpay payments and manual renewal—no surprise recurring charges.
              </p>
            </div>

            <div className="oa-billing-toggle-wrap">
              <span className="oa-billing-label">Personal billing:</span>
              <div className="oa-billing-toggle" role="group" aria-label="Personal plan billing cycle">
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

            <div className="oa-pricing-grid">
              <div className="oa-price-card keep-box">
                <div className="oa-price-tier">Personal · Trial</div>
                <h3>{trialPlan.label}</h3>
                <div className="oa-price-amount">
                  <strong>{formatInrFromPaise(trialPlan.monthlyAmount)}</strong>
                  <span>for 7 days</span>
                </div>
                <ul className="oa-split-list light compact">
                  {trialPlan.features.map((feat) => (
                    <li key={feat}>
                      <Check size={15} aria-hidden="true" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
                <Link href="/signup" className="oa-btn-light-outline keep-action-box w-full">
                  Start Free Trial
                </Link>
              </div>

              <div className="oa-price-card keep-box">
                <div className="oa-price-tier">Personal</div>
                <h3>{basicPlan.label}</h3>
                <div className="oa-price-amount">
                  <strong>
                    {formatInrFromPaise(
                      billingView === 'monthly' ? basicPlan.monthlyAmount : basicPlan.annualAmount,
                    )}
                  </strong>
                  <span>/{billingView === 'monthly' ? 'month' : 'year'}</span>
                </div>
                <ul className="oa-split-list light compact">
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
                <Link href="/pricing" className="oa-btn-light-outline keep-action-box w-full">
                  Choose Basic
                </Link>
              </div>

              <div className="oa-price-card is-highlight keep-box">
                <div className="oa-price-tier">Personal · Popular</div>
                <h3>{proPlan.label}</h3>
                <div className="oa-price-amount">
                  <strong>
                    {formatInrFromPaise(
                      billingView === 'monthly' ? proPlan.monthlyAmount : proPlan.annualAmount,
                    )}
                  </strong>
                  <span>/{billingView === 'monthly' ? 'month' : 'year'}</span>
                </div>
                <ul className="oa-split-list light compact">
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
                <Link href="/pricing" className="landing-btn-blue keep-action-box w-full">
                  Choose Pro
                </Link>
              </div>

              <div className="oa-price-card is-firm-navy keep-box">
                <div className="oa-price-tier dark">Law Firms &amp; Chambers</div>
                <h3 className="text-white">{firmPlan.name}</h3>
                <div className="oa-price-amount dark">
                  <strong>{formatInrFromPaise(firmPlan.monthlyAmountPaise)}</strong>
                  <span>/month</span>
                </div>
                <p className="oa-price-note">
                  Monthly one-time payment · {formatInrFromPaise(firmPlan.extraSeatMonthlyPaise)}{' '}
                  per additional active member/month beyond {firmPlan.seatLimit} seats.
                </p>
                <ul className="oa-split-list dark compact">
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
                <Link href="/signup?intent=firm" className="oa-btn-white keep-action-box w-full">
                  Start Firm Workspace
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Band 7: Deep Navy Product Walkthrough Video */}
      <section
        id="demo"
        ref={demoRef}
        className="oa-section oa-dark-section"
        aria-labelledby="demo-heading"
      >
        <div className="oa-container">
          <div
            ref={demoReveal.ref}
            className={`oa-demo-layout oa-reveal ${demoReveal.visible ? 'is-visible' : ''}`}
          >
            <div className="oa-demo-copy">
              <span className="oa-eyebrow dark">Product Walkthrough</span>
              <h2 id="demo-heading" className="oa-h2 dark">
                Watch Draftee in action.
              </h2>
              <p className="oa-lead dark">
                See how advocates pick a document type, add key facts, and generate a structured
                Indian legal draft ready for review and export.
              </p>
              <div className="oa-demo-actions">
                <a href={DEMO_MAILTO} className="oa-btn-dark-outline keep-action-box">
                  <Mail size={16} aria-hidden="true" />
                  Request a Firm Walkthrough
                </a>
              </div>
            </div>

            <div className="oa-demo-frame">
              <div className="oa-demo-player">
                <iframe
                  src={VIDEO_EMBED_URL}
                  title="Draftee demo video"
                  loading="lazy"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  allowFullScreen
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Band 8: Crisp White Existing Advocate Feedback */}
      <section
        id="testimonials"
        ref={testimonialsRef}
        className="oa-section oa-light-section"
        aria-labelledby="testimonials-heading"
      >
        <div className="oa-container">
          <div
            ref={feedbackReveal.ref}
            className={`oa-reveal ${feedbackReveal.visible ? 'is-visible' : ''}`}
          >
            <div className="oa-section-head light">
              <span className="oa-eyebrow light">Advocate Feedback</span>
              <h2 id="testimonials-heading" className="oa-h2 light">
                What advocates say
              </h2>
            </div>

            <div className="oa-testimonials-grid">
              {EXISTING_TESTIMONIALS.map((item) => (
                <blockquote key={item.author} className="oa-testimonial keep-box">
                  <p className="oa-testimonial-quote">{item.quote}</p>
                  <footer className="oa-testimonial-author">
                    <strong>{item.author}</strong>
                    <span>{item.role}</span>
                  </footer>
                </blockquote>
              ))}
            </div>

            <p className="oa-feedback-note">
              Built with continuous feedback from practicing advocates across India.
            </p>
          </div>
        </div>
      </section>

      {/* Band 9: Deep Navy Closing CTA + Structured Footer */}
      <section className="oa-cta">
        <div className="oa-cta-grid-bg" aria-hidden="true" />
        <div className="oa-container oa-cta-inner">
          <h2 className="oa-cta-title">
            Ready to bring drafting and practice management into one workspace?
          </h2>
          <p className="oa-cta-sub">
            Start with Personal Edition for your independent practice, or set up a Firm Workspace
            for your chamber or legal team.
          </p>
          <div className="oa-cta-btns">
            {session ? (
              <Link href={dashboardHref} className="oa-btn-white keep-action-box">
                {dashboardLabel}
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            ) : (
              <>
                <Link href="/signup" className="oa-btn-white keep-action-box">
                  Start 7-Day Free Trial
                </Link>
                <Link href="/signup?intent=firm" className="oa-btn-dark-outline keep-action-box">
                  Set Up Firm Workspace
                </Link>
              </>
            )}
            <a href={DEMO_MAILTO} className="oa-cta-email-link">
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
              <X size={20} aria-hidden="true" />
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
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <div className="landing-legal-modal-body">
              {legalModal === 'terms' ? <TermsContent /> : <PrivacyContent />}
            </div>
          </div>
        </div>
      )}

      {/* Footer */}
      <footer className="oa-footer">
        <div className="oa-container">
          <div className="oa-footer-top">
            <div className="oa-footer-brand">
              <Link href="/" className="landing-logo dark" aria-label="Draftee.in home">
                <img src="/logo.png" alt="Draftee" />
                <span className="landing-wordmark" aria-hidden="true">
                  <span className="landing-wordmark-brand">Draftee</span>
                  <span className="landing-wordmark-tld">.in</span>
                </span>
              </Link>
              <p className="oa-footer-copy">
                © 2027 Draftee.in · AI Legal Workspace for Lawyers, Advocates and Law Firms.
              </p>
            </div>

            <div className="oa-footer-cols">
              <div>
                <span className="oa-footer-col-title">Plans</span>
                <Link href="/pricing" className="oa-footer-link">Personal Pricing</Link>
                <Link href="/firm/pricing" className="oa-footer-link">Firm Pricing</Link>
              </div>
              <div>
                <span className="oa-footer-col-title">Support &amp; Legal</span>
                <Link href="/help" className="oa-footer-link">Help Center</Link>
                <button
                  type="button"
                  className="oa-footer-link oa-footer-btn"
                  onClick={() => setLegalModal('terms')}
                >
                  Terms of Use
                </button>
                <button
                  type="button"
                  className="oa-footer-link oa-footer-btn"
                  onClick={() => setLegalModal('privacy')}
                >
                  Privacy Policy
                </button>
                <a href={`mailto:${SUPPORT_EMAIL}`} className="oa-footer-link">
                  {SUPPORT_EMAIL}
                </a>
              </div>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
