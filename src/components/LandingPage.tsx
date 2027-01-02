'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { resolveWorkspaceHomePath } from '../lib/onboardingRouting';
import { PLAN_CONFIG } from '../lib/plans';
import { FIRM_PLAN_CATALOG, formatInrFromPaise } from '../lib/firm/pricing';
import TermsContent from './TermsContent';
import PrivacyContent from './PrivacyContent';
import { LANDING_MEDIA, type LandingMediaAsset } from './landing/landingMediaManifest';
import { RealMediaFrame } from './landing/RealMediaFrame';
import { useScrollReveal } from './landing/useReveal';
import '../styles/landing.css';

type LegalModalType = 'terms' | 'privacy' | null;
type BillingView = 'monthly' | 'annual';
type WalkthroughTab = 'drafting' | 'matters' | 'firm' | 'personal';

const WALKTHROUGH_TABS: Array<{
  id: WalkthroughTab;
  label: string;
  caption: string;
  meta: string[];
  asset: LandingMediaAsset;
}> = [
  {
    id: 'drafting',
    label: 'AI Drafting',
    caption:
      'Choose a legal matter and document type, enter key facts by typing or voice, and generate a structured draft ready for review and export.',
    meta: ['13 legal matters', '194 draft types', '11 Indian languages'],
    asset: LANDING_MEDIA.R2,
  },
  {
    id: 'matters',
    label: 'Matter Management',
    caption:
      'Keep every client record, attached document, assigned task, and IST hearing date connected inside one matter.',
    meta: ['Client link', 'IST hearing dates', 'Task tracking'],
    asset: LANDING_MEDIA.R3,
  },
  {
    id: 'firm',
    label: 'Firm Workspace',
    caption:
      'Coordinate partners, associates, and staff with granular RBAC roles, ethical walls, draft approvals, and immutable audit logs.',
    meta: ['RBAC roles', 'Partner approvals', 'Audit logs'],
    asset: LANDING_MEDIA.R4,
  },
  {
    id: 'personal',
    label: 'Personal Edition',
    caption:
      'A focused independent workspace with advocate profile auto-fill, Draft History, hearings (IST), and unbranded exports.',
    meta: ['Profile auto-fill', 'Draft History', 'PDF & DOCX'],
    asset: LANDING_MEDIA.R5,
  },
];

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

const CORE_PILLARS: Array<{
  tabLabel: string;
  title: string;
  description: string;
  asset: LandingMediaAsset;
}> = [
  {
    tabLabel: 'Drafting',
    title: 'Indian Legal Drafting',
    description:
      'Skip blank pages and generic prompts. Select the matter and document type, add facts by typing or voice, and generate structured drafts grounded in BNS, BNSS, BSA 2023 as well as IPC, CrPC, and IEA.',
    asset: LANDING_MEDIA.S1,
  },
  {
    tabLabel: 'Matters & IST',
    title: 'Matters, Hearings & Deadlines',
    description:
      'Keep every client, matter, hearing date (IST), task, and deadline linked in one workspace—whether you practice independently or coordinate across associates and partners.',
    asset: LANDING_MEDIA.S2,
  },
  {
    tabLabel: 'Ethical Walls',
    title: 'Privacy, RBAC & Ethical Walls',
    description:
      'Personal accounts stay private to the individual lawyer. Firm organizations remain tenant-isolated, with matter-level access scopes, role permissions, and audited approvals.',
    asset: LANDING_MEDIA.S3,
  },
  {
    tabLabel: 'Research & RAG',
    title: 'Document Analysis & Legal Research',
    description:
      'Upload PDFs for structured summaries and improvement tools, research statutes and precedents with Ask Draftee AI, and retrieve firm knowledge from private PDF, DOCX, and TXT uploads.',
    asset: LANDING_MEDIA.S4,
  },
  {
    tabLabel: 'Approvals',
    title: 'Team Collaboration & Approvals',
    description:
      'Assign matters, track pooled team drafting usage, route drafts through partner review and approval, and maintain clean version histories before sharing or filing.',
    asset: LANDING_MEDIA.S5,
  },
  {
    tabLabel: 'Billing & Exports',
    title: 'Client Billing & Clean Exports',
    description:
      'Export unbranded PDFs and Word (.docx) documents, share via WhatsApp or email, and—inside Firm Edition—manage client invoices, expenses, and practice reports separately from your Draftee subscription.',
    asset: LANDING_MEDIA.S6,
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
  const [navPolarity, setNavPolarity] = useState<'dark' | 'light'>('dark');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [walkthroughTab, setWalkthroughTab] = useState<WalkthroughTab>('drafting');
  const [activeCapability, setActiveCapability] = useState(0);
  const [activeStep, setActiveStep] = useState(0);
  const [billingView, setBillingView] = useState<BillingView>('monthly');
  const [isDemoModalOpen, setIsDemoModalOpen] = useState(false);
  const [legalModal, setLegalModal] = useState<LegalModalType>(null);

  const howRef = useRef<HTMLElement | null>(null);
  const pricingRef = useRef<HTMLElement | null>(null);
  const feedbackRef = useRef<HTMLElement | null>(null);

  const walkthroughReveal = useScrollReveal<HTMLDivElement>();
  const editionsReveal = useScrollReveal<HTMLDivElement>();
  const capabilitiesReveal = useScrollReveal<HTMLDivElement>();
  const howReveal = useScrollReveal<HTMLDivElement>();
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

  const activeWalkthrough =
    WALKTHROUGH_TABS.find((tab) => tab.id === walkthroughTab) ?? WALKTHROUGH_TABS[0];
  const currentCapability = CORE_PILLARS[activeCapability] ?? CORE_PILLARS[0];
  const currentStep = WORKFLOW_STEPS[activeStep] ?? WORKFLOW_STEPS[0];

  useEffect(() => {
    const updatePolarity = () => {
      const probeY = 44;
      const lightBands = [howRef.current, pricingRef.current, feedbackRef.current];
      const isOverLight = lightBands.some((el) => {
        if (!el) return false;
        const rect = el.getBoundingClientRect();
        return rect.top <= probeY && rect.bottom > probeY;
      });
      setNavPolarity(isOverLight ? 'light' : 'dark');
    };

    updatePolarity();
    window.addEventListener('scroll', updatePolarity, { passive: true });
    window.addEventListener('resize', updatePolarity, { passive: true });
    return () => {
      window.removeEventListener('scroll', updatePolarity);
      window.removeEventListener('resize', updatePolarity);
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

  return (
    <div className="landing-body firm-modern-ui">
      {/* Band 0: Adaptive Fixed Navbar */}
      <nav
        className={`v2-nav is-${navPolarity}`}
        aria-label="Primary navigation"
      >
        <div className="v2-nav-inner">
          <div className="v2-nav-left v2-desktop-only">
            <a href="#editions" className="v2-nav-link">Editions</a>
            <a href="#workflow" className="v2-nav-link">Workflow</a>
            <a href="#features" className="v2-nav-link">Features</a>
            <a href="#pricing" className="v2-nav-link">Pricing</a>
          </div>

          <Link href="/" className="v2-logo" aria-label="Draftee.in home">
            <img src="/logo.png" alt="Draftee" />
            <span className="v2-wordmark" aria-hidden="true">
              <span className="v2-wordmark-brand">Draftee</span>
              <span className="v2-wordmark-tld">.in</span>
            </span>
          </Link>

          <div className="v2-nav-right v2-desktop-only">
            {session ? (
              <Link href={dashboardHref} className="v2-btn-primary keep-action-box">
                {dashboardLabel}
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            ) : (
              <>
                <Link href="/signup?intent=firm" className="v2-nav-link">
                  For Law Firms
                </Link>
                <Link href="/login" className="v2-btn-nav-outline keep-action-box">
                  Sign In
                </Link>
                <Link href="/signup" className="v2-btn-primary keep-action-box">
                  Start Free Trial
                </Link>
              </>
            )}
          </div>

          <button
            type="button"
            className="v2-mobile-toggle"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? (
              <X size={20} aria-hidden="true" />
            ) : (
              <svg
                width="20"
                height="20"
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
          <div className="v2-mobile-drawer">
            <a href="#editions" className="v2-mobile-link" onClick={closeMenu}>Editions</a>
            <a href="#workflow" className="v2-mobile-link" onClick={closeMenu}>Workflow</a>
            <a href="#features" className="v2-mobile-link" onClick={closeMenu}>Features</a>
            <a href="#pricing" className="v2-mobile-link" onClick={closeMenu}>Pricing</a>
            <div className="v2-mobile-divider" />
            {session ? (
              <Link
                href={dashboardHref}
                className="v2-btn-primary keep-action-box v2-btn-block"
                onClick={closeMenu}
              >
                {dashboardLabel}
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
            ) : (
              <>
                <Link href="/signup?intent=firm" className="v2-mobile-link" onClick={closeMenu}>
                  For Law Firms
                </Link>
                <Link
                  href="/login"
                  className="v2-btn-nav-outline keep-action-box v2-btn-block"
                  onClick={closeMenu}
                >
                  Sign In
                </Link>
                <Link
                  href="/signup"
                  className="v2-btn-primary keep-action-box v2-btn-block"
                  onClick={closeMenu}
                >
                  Start Free Trial
                </Link>
              </>
            )}
          </div>
        )}
      </nav>

      {/* Band 1: Product-First Hero (Pure Typography → Full-Width Real Draftee Screen) */}
      <header className="v2-hero">
        <div className="v2-container-wide">
          <div className="v2-hero-split">
            <div className="v2-hero-left">
              <span className="v2-micro dark">Built for Indian Legal Practice</span>
              <h1 className="v2-h1">
                AI Legal Workspace for Lawyers, Advocates and Law Firms.
              </h1>
            </div>

            <div className="v2-hero-right">
              <p className="v2-hero-copy">
                Draft structured legal documents in seconds across 13 legal matters, 194 document
                types, and 11 Indian languages—then manage matters, hearings, documents, teams, and
                client billing inside one private workspace.
              </p>

              <div className="v2-hero-ctas">
                {session ? (
                  <Link href={dashboardHref} className="v2-btn-primary keep-action-box">
                    {dashboardLabel}
                    <ArrowRight size={15} aria-hidden="true" />
                  </Link>
                ) : (
                  <Link href="/signup" className="v2-btn-primary keep-action-box">
                    Start 7-Day Free Trial
                    <ArrowRight size={15} aria-hidden="true" />
                  </Link>
                )}
                <button
                  type="button"
                  className="v2-text-action dark"
                  onClick={() => setIsDemoModalOpen(true)}
                >
                  Watch Demo
                </button>
              </div>

              {!session && (
                <p className="v2-hero-sub-link">
                  Setting up a chamber or law firm?{' '}
                  <Link href="/signup?intent=firm">Explore Firm Edition →</Link>
                </p>
              )}
            </div>
          </div>

          {/* Desktop Real Screen Recording Slot (R1) */}
          <div className="v2-hero-stage v2-desktop-media">
            <RealMediaFrame asset={LANDING_MEDIA.R1} aspectClass="aspect-16-10" priority />
          </div>

          {/* Dedicated Mobile Real Capture Slot (R1-M) */}
          <div className="v2-hero-stage v2-mobile-media">
            <RealMediaFrame asset={LANDING_MEDIA.R1_MOBILE} aspectClass="aspect-4-3" priority />
          </div>

          <div className="v2-hero-meta">
            <span>BNS, BNSS &amp; BSA 2023 · IPC, CrPC &amp; IEA</span>
            <span>11 Indian languages · Clean PDF &amp; Word (.docx)</span>
          </div>
        </div>
      </header>

      {/* Band 2: Product Walkthrough Stage (4 Real Recordings) */}
      <section id="workflow" className="v2-band v2-band-navy-deep" aria-labelledby="walkthrough-heading">
        <div className="v2-container-wide">
          <div
            ref={walkthroughReveal.ref}
            className={`v2-reveal ${walkthroughReveal.visible ? 'is-visible' : ''}`}
          >
            <div className="v2-section-head centered">
              <span className="v2-micro dark">Product Walkthrough</span>
              <h2 id="walkthrough-heading" className="v2-h2 dark">
                Everything needed from first facts to final filing.
              </h2>
            </div>

            <div className="v2-walkthrough-tabs" role="tablist" aria-label="Workspace recordings">
              {WALKTHROUGH_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={walkthroughTab === tab.id}
                  className={`v2-walkthrough-tab ${walkthroughTab === tab.id ? 'is-active' : ''}`}
                  onClick={() => setWalkthroughTab(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div key={activeWalkthrough.id} className="v2-fade-swap">
              <RealMediaFrame asset={activeWalkthrough.asset} aspectClass="aspect-16-10" />

              <div className="v2-stage-caption-bar">
                <p>{activeWalkthrough.caption}</p>
                <div className="v2-stage-meta-items">
                  {activeWalkthrough.meta.map((item) => (
                    <span key={item}>{item}</span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Band 3: Full-Bleed 50/50 Editions Contrast Split (Zero cards, zero icons, zero checkboxes) */}
      <section id="editions" className="v2-split-section" aria-labelledby="editions-heading">
        <h2 id="editions-heading" className="v2-sr-only">
          One Draftee platform, built for solo advocates and law firms.
        </h2>

        <div
          ref={editionsReveal.ref}
          className={`v2-split-grid v2-reveal ${editionsReveal.visible ? 'is-visible' : ''}`}
        >
          {/* Left Half: Personal Edition on Deep Navy */}
          <article className="v2-split-half is-navy">
            <div className="v2-split-content">
              <span className="v2-micro dark">Personal Edition</span>
              <h3>Individual Lawyers &amp; Advocates</h3>
              <p className="v2-split-intro">
                Designed for solo advocates, junior counsel, and independent practitioners who want
                reliable first drafts and organized personal matters without firm overhead.
              </p>

              <ul className="v2-split-points">
                {PERSONAL_EDITION_POINTS.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>

              <div className="v2-split-footer">
                <div className="v2-split-price">
                  Starting at <strong>{formatInrFromPaise(basicPlan.monthlyAmount)}/month</strong> ·
                  7-day free trial
                </div>
                <div className="v2-split-actions">
                  <Link href="/pricing" className="v2-inline-link dark">
                    Compare Personal plans →
                  </Link>
                  <Link href="/signup" className="v2-btn-white keep-action-box">
                    Start Personal Trial
                  </Link>
                </div>
              </div>
            </div>
          </article>

          {/* Right Half: Firm Edition on Pure White (staggered lower on desktop) */}
          <article className="v2-split-half is-white">
            <div className="v2-split-content">
              <span className="v2-micro light">Firm Edition</span>
              <h3>Law Firms &amp; Chambers</h3>
              <p className="v2-split-intro">
                Built for law firms managing clients, matters, hearings, documents, team roles,
                ethical walls, draft approvals, knowledge libraries, and client billing in one
                place.
              </p>

              <ul className="v2-split-points">
                {FIRM_EDITION_POINTS.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>

              <div className="v2-split-footer">
                <div className="v2-split-price">
                  <strong>{formatInrFromPaise(firmPlan.monthlyAmountPaise)}/month</strong> ·{' '}
                  {firmPlan.seatLimit} seats &amp; {firmPlan.draftsLimit} pooled drafts
                </div>
                <div className="v2-split-actions">
                  <Link href="/signup?intent=firm" className="v2-btn-primary keep-action-box">
                    Create Firm Workspace
                  </Link>
                  <Link href="/firm/pricing" className="v2-inline-link light">
                    View Firm pricing details →
                  </Link>
                </div>
              </div>
            </div>
          </article>
        </div>
      </section>

      {/* Band 4: Core Capabilities Spotlight (Real Screenshots S1–S6, Zero Card Grid) */}
      <section id="features" className="v2-band v2-band-navy" aria-labelledby="features-heading">
        <div className="v2-container-wide">
          <div
            ref={capabilitiesReveal.ref}
            className={`v2-reveal ${capabilitiesReveal.visible ? 'is-visible' : ''}`}
          >
            <div className="v2-section-head">
              <span className="v2-micro dark">Core Capabilities</span>
              <h2 id="features-heading" className="v2-h2 dark">
                One Draftee platform, built for solo advocates and law firms.
              </h2>
              <p className="v2-lead dark">
                General AI chat windows forget your matters and mix up team work. Draftee structures
                every draft, document, deadline, and approval around real Indian legal workflows.
              </p>
            </div>

            {/* Desktop 6-tab horizontal hairline bar */}
            <div className="v2-cap-tabs v2-desktop-only" role="tablist" aria-label="Core capabilities">
              {CORE_PILLARS.map((pillar, idx) => (
                <button
                  key={pillar.title}
                  type="button"
                  role="tab"
                  aria-selected={activeCapability === idx}
                  className={activeCapability === idx ? 'is-active' : ''}
                  onClick={() => setActiveCapability(idx)}
                >
                  {pillar.tabLabel}
                </button>
              ))}
            </div>

            {/* Desktop 40/60 Spotlight Split */}
            <div className="v2-cap-spotlight v2-desktop-only-grid">
              <div className="v2-cap-list">
                {CORE_PILLARS.map((pillar, idx) => {
                  const isActive = activeCapability === idx;
                  return (
                    <button
                      key={pillar.title}
                      type="button"
                      className={`v2-cap-row ${isActive ? 'is-active' : ''}`}
                      onClick={() => setActiveCapability(idx)}
                    >
                      <span className="v2-cap-row-head">
                        <span className="v2-cap-num">0{idx + 1}</span>
                        <span className="v2-cap-title">{pillar.title}</span>
                      </span>
                      {isActive && <span className="v2-cap-desc">{pillar.description}</span>}
                    </button>
                  );
                })}
              </div>

              <div key={currentCapability.title} className="v2-cap-media v2-fade-swap">
                <RealMediaFrame asset={currentCapability.asset} aspectClass="aspect-4-3" />
              </div>
            </div>

            {/* Mobile Vertical Accordion */}
            <div className="v2-cap-mobile">
              {CORE_PILLARS.map((pillar, idx) => {
                const isOpen = activeCapability === idx;
                return (
                  <div key={pillar.title} className={`v2-cap-mobile-item ${isOpen ? 'is-open' : ''}`}>
                    <button
                      type="button"
                      className="v2-cap-mobile-trigger"
                      aria-expanded={isOpen}
                      onClick={() => setActiveCapability(idx)}
                    >
                      <span className="v2-cap-num">0{idx + 1}</span>
                      <span className="v2-cap-mobile-title">{pillar.title}</span>
                    </button>
                    {isOpen && (
                      <div className="v2-cap-mobile-body v2-fade-swap">
                        <p>{pillar.description}</p>
                        <RealMediaFrame asset={pillar.asset} aspectClass="aspect-4-3" />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Band 5: How Draftee Works — Pure White Editorial Split (Zero Boxes) */}
      <section ref={howRef} className="v2-band v2-band-white" aria-labelledby="how-heading">
        <div className="v2-container">
          <div
            ref={howReveal.ref}
            className={`v2-editorial-grid v2-reveal ${howReveal.visible ? 'is-visible' : ''}`}
          >
            <div className="v2-editorial-left">
              <span className="v2-micro light">How Draftee Works</span>
              <h2 id="how-heading" className="v2-sr-only">
                How Draftee works
              </h2>

              <div className="v2-step-list v2-desktop-only-flex" role="tablist" aria-label="Workflow steps">
                {WORKFLOW_STEPS.map((step, idx) => (
                  <button
                    key={step.number}
                    type="button"
                    role="tab"
                    aria-selected={activeStep === idx}
                    className={`v2-step-btn ${activeStep === idx ? 'is-active' : ''}`}
                    onClick={() => setActiveStep(idx)}
                  >
                    {step.number} · {step.title}
                  </button>
                ))}
              </div>
            </div>

            <div className="v2-editorial-right">
              <div key={currentStep.number} className="v2-editorial-active v2-desktop-only v2-fade-swap">
                <p className="v2-editorial-copy">{currentStep.description}</p>
              </div>

              <div className="v2-steps-mobile">
                {WORKFLOW_STEPS.map((step) => (
                  <div key={step.number} className="v2-step-mobile-row">
                    <span className="v2-step-mobile-num">{step.number}</span>
                    <h3>{step.title}</h3>
                    <p>{step.description}</p>
                  </div>
                ))}
              </div>

              <p className="v2-disclaimer">
                Draftee generates AI-assisted legal drafts and research summaries. Always review
                citations, statutory sections, and facts with a qualified advocate before filing or
                sending.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Band 6: Transparent INR Pricing Ledger (Neutral Surface) */}
      <section
        id="pricing"
        ref={pricingRef}
        className="v2-band v2-band-neutral"
        aria-labelledby="pricing-heading"
      >
        <div className="v2-container">
          <div
            ref={pricingReveal.ref}
            className={`v2-reveal ${pricingReveal.visible ? 'is-visible' : ''}`}
          >
            <div className="v2-section-head centered">
              <span className="v2-micro light">Transparent INR Pricing</span>
              <h2 id="pricing-heading" className="v2-h2 light">
                Simple plans. One-time payments. No AutoPay.
              </h2>
              <p className="v2-lead light">
                Personal subscriptions and Firm subscriptions are billed separately with one-time
                Razorpay payments and manual renewal—no surprise recurring charges.
              </p>
            </div>

            <div className="v2-billing-bar">
              <span className="v2-billing-label">Personal billing</span>
              <div className="v2-billing-toggle" role="group" aria-label="Personal plan billing cycle">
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

            <div className="v2-ledger">
              {/* Row 1: Personal Edition — 3 flat hairline-divided columns */}
              <div className="v2-ledger-personal">
                <div className="v2-ledger-col">
                  <span className="v2-ledger-tier">Personal · Trial</span>
                  <h3>{trialPlan.label}</h3>
                  <div className="v2-ledger-price">
                    <strong>{formatInrFromPaise(trialPlan.monthlyAmount)}</strong>
                    <span>for 7 days</span>
                  </div>
                  <ul className="v2-ledger-list">
                    {trialPlan.features.map((feat) => (
                      <li key={feat}>{feat}</li>
                    ))}
                  </ul>
                  <Link href="/signup" className="v2-btn-light-outline keep-action-box">
                    Start Free Trial
                  </Link>
                </div>

                <div className="v2-ledger-col">
                  <span className="v2-ledger-tier">Personal</span>
                  <h3>{basicPlan.label}</h3>
                  <div className="v2-ledger-price">
                    <strong>
                      {formatInrFromPaise(
                        billingView === 'monthly' ? basicPlan.monthlyAmount : basicPlan.annualAmount,
                      )}
                    </strong>
                    <span>/{billingView === 'monthly' ? 'month' : 'year'}</span>
                  </div>
                  <ul className="v2-ledger-list">
                    {basicPlan.features.map((feat) => (
                      <li key={feat}>{feat}</li>
                    ))}
                    <li>All 13 matters &amp; 11 Indian languages</li>
                  </ul>
                  <Link href="/pricing" className="v2-btn-light-outline keep-action-box">
                    Choose Basic
                  </Link>
                </div>

                <div className="v2-ledger-col">
                  <span className="v2-ledger-tier is-blue">Personal · Popular</span>
                  <h3>{proPlan.label}</h3>
                  <div className="v2-ledger-price">
                    <strong>
                      {formatInrFromPaise(
                        billingView === 'monthly' ? proPlan.monthlyAmount : proPlan.annualAmount,
                      )}
                    </strong>
                    <span>/{billingView === 'monthly' ? 'month' : 'year'}</span>
                  </div>
                  <ul className="v2-ledger-list">
                    {proPlan.features.map((feat) => (
                      <li key={feat}>{feat}</li>
                    ))}
                    <li>All 13 matters &amp; 11 Indian languages</li>
                  </ul>
                  <Link href="/pricing" className="v2-btn-primary keep-action-box">
                    Choose Pro
                  </Link>
                </div>
              </div>

              {/* Row 2: Firm Edition — single full-width deep navy band */}
              <div className="v2-ledger-firm">
                <div className="v2-ledger-firm-left">
                  <span className="v2-micro dark">Law Firms &amp; Chambers</span>
                  <h3>{firmPlan.name}</h3>
                  <div className="v2-ledger-price dark">
                    <strong>{formatInrFromPaise(firmPlan.monthlyAmountPaise)}</strong>
                    <span>/month</span>
                  </div>
                  <p>
                    Monthly one-time payment · {formatInrFromPaise(firmPlan.extraSeatMonthlyPaise)}{' '}
                    per additional active member/month beyond {firmPlan.seatLimit} seats.
                  </p>
                </div>

                <ul className="v2-ledger-firm-list">
                  <li>{firmPlan.seatLimit} active member seats included</li>
                  <li>{firmPlan.draftsLimit} shared pooled drafts/month</li>
                  <li>Clients, matters, hearings, tasks &amp; billing</li>
                  <li>RBAC, ethical walls, approvals &amp; audit logs</li>
                  <li>Firm Knowledge Base (10 GB private storage)</li>
                </ul>

                <div className="v2-ledger-firm-actions">
                  <Link href="/signup?intent=firm" className="v2-btn-white keep-action-box">
                    Start Firm Workspace
                  </Link>
                  <Link href="/firm/pricing" className="v2-inline-link dark">
                    View Firm pricing details →
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Band 7: Product Walkthrough Video */}
      <section id="demo" className="v2-band v2-band-navy" aria-labelledby="demo-heading">
        <div className="v2-container-wide">
          <div
            ref={demoReveal.ref}
            className={`v2-demo-grid v2-reveal ${demoReveal.visible ? 'is-visible' : ''}`}
          >
            <div className="v2-demo-copy">
              <span className="v2-micro dark">Walkthrough Video</span>
              <h2 id="demo-heading" className="v2-h2 dark">
                Watch Draftee in action.
              </h2>
              <p className="v2-lead dark">
                See how advocates pick a document type, add key facts, and generate a structured
                Indian legal draft ready for review and export.
              </p>
              <a href={DEMO_MAILTO} className="v2-btn-dark-outline keep-action-box">
                Request a Firm Walkthrough
              </a>
            </div>

            <div className="v2-video-frame">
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
      </section>

      {/* Band 8: Existing Advocate Feedback (Open Hairline Columns, Verbatim Only) */}
      <section
        id="testimonials"
        ref={feedbackRef}
        className="v2-band v2-band-white"
        aria-labelledby="testimonials-heading"
      >
        <div className="v2-container">
          <div
            ref={feedbackReveal.ref}
            className={`v2-reveal ${feedbackReveal.visible ? 'is-visible' : ''}`}
          >
            <div className="v2-section-head">
              <span className="v2-micro light">Advocate Feedback</span>
              <h2 id="testimonials-heading" className="v2-h2 light">
                What advocates say
              </h2>
            </div>

            <div className="v2-quotes-grid">
              {EXISTING_TESTIMONIALS.map((item) => (
                <blockquote key={item.author} className="v2-quote">
                  <p>{item.quote}</p>
                  <footer>
                    <strong>{item.author}</strong>
                    <span>{item.role}</span>
                  </footer>
                </blockquote>
              ))}
            </div>

            <p className="v2-feedback-note">
              Built with continuous feedback from practicing advocates across India.
            </p>
          </div>
        </div>
      </section>

      {/* Band 9: Closing Statement & Minimal Architectural Footer */}
      <footer className="v2-footer">
        <div className="v2-container">
          <div className="v2-footer-top">
            <div className="v2-footer-cta">
              <h2>
                Ready to bring drafting and practice management into one workspace?
              </h2>
              <p>
                Start with Personal Edition for your independent practice, or set up a Firm
                Workspace for your chamber or legal team.
              </p>
              <div className="v2-footer-actions">
                {session ? (
                  <Link href={dashboardHref} className="v2-btn-primary keep-action-box">
                    {dashboardLabel}
                    <ArrowRight size={15} aria-hidden="true" />
                  </Link>
                ) : (
                  <>
                    <Link href="/signup" className="v2-btn-primary keep-action-box">
                      Start 7-Day Free Trial
                    </Link>
                    <Link href="/signup?intent=firm" className="v2-inline-link dark">
                      Set Up Firm Workspace →
                    </Link>
                  </>
                )}
              </div>
            </div>

            <div className="v2-footer-cols">
              <div>
                <span className="v2-footer-heading">Plans</span>
                <Link href="/pricing" className="v2-footer-link">Personal Pricing</Link>
                <Link href="/firm/pricing" className="v2-footer-link">Firm Pricing</Link>
              </div>
              <div>
                <span className="v2-footer-heading">Support &amp; Legal</span>
                <Link href="/help" className="v2-footer-link">Help Center</Link>
                <button
                  type="button"
                  className="v2-footer-link v2-footer-btn"
                  onClick={() => setLegalModal('terms')}
                >
                  Terms of Use
                </button>
                <button
                  type="button"
                  className="v2-footer-link v2-footer-btn"
                  onClick={() => setLegalModal('privacy')}
                >
                  Privacy Policy
                </button>
                <a href={DEMO_MAILTO} className="v2-footer-link">
                  {SUPPORT_EMAIL}
                </a>
              </div>
            </div>
          </div>

          <div className="v2-footer-bottom">
            <Link href="/" className="v2-logo is-footer" aria-label="Draftee.in home">
              <img src="/logo.png" alt="Draftee" />
              <span className="v2-wordmark" aria-hidden="true">
                <span className="v2-wordmark-brand">Draftee</span>
                <span className="v2-wordmark-tld">.in</span>
              </span>
            </Link>
            <p>© 2027 Draftee.in · AI Legal Workspace for Lawyers, Advocates and Law Firms.</p>
          </div>
        </div>
      </footer>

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
    </div>
  );
}
