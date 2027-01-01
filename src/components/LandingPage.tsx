'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useApp } from '../context/AppContext';
import { resolveWorkspaceHomePath } from '../lib/onboardingRouting';
import '../styles/landing.css';

export default function LandingPage() {
  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isDemoModalOpen, setIsDemoModalOpen] = useState(false);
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
  const videoEmbedUrl = 'https://www.youtube.com/embed/9b8OuLwqtFI';

  useEffect(() => {
    const handleScroll = () => {
      setScrolled(window.scrollY > 50);
    };
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsDemoModalOpen(false);
      }
    };

    if (isDemoModalOpen) {
      document.addEventListener('keydown', onKeyDown);
      document.body.style.overflow = 'hidden';
    }

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = '';
    };
  }, [isDemoModalOpen]);

  return (
    <div className="landing-body">
      {/* Navbar */}
      <nav className={`landing-nav ${scrolled ? 'scrolled' : ''}`}>
        <Link href="/" className="landing-logo" aria-label="Draftee.in home">
          <img src="/logo.png" alt="Draftee"
            style={{ height: '36px', width: 'auto', objectFit: 'contain' }} />
          <span className="landing-wordmark" aria-hidden="true">
            <span className="landing-wordmark-brand">Draftee</span>
            <span className="landing-wordmark-tld">.in</span>
          </span>
        </Link>
        <div className={`landing-nav-menu ${mobileMenuOpen ? 'mobile-open' : ''}`}>
          <div className="landing-nav-links">
            <a href="#features" className="landing-nav-link" onClick={() => setMobileMenuOpen(false)}>Features</a>
            <a href="#how-it-works" className="landing-nav-link" onClick={() => setMobileMenuOpen(false)}>How it Works</a>
            <a href="#testimonials" className="landing-nav-link" onClick={() => setMobileMenuOpen(false)}>Testimonials</a>
          </div>
          <div className="landing-nav-actions">
            {session ? (
              <Link href={dashboardHref} className="landing-btn-gold">{dashboardLabel}</Link>
            ) : (
              <>
                <Link href="/signup?intent=firm" className="landing-btn-text" onClick={() => setMobileMenuOpen(false)}>For Law Firms</Link>
                <Link href="/login" className="landing-btn-text">Sign In</Link>
                <Link href="/signup" className="landing-btn-gold">Get Started Free</Link>
              </>
            )}
          </div>
        </div>
        <button
          type="button"
          className="landing-mobile-menu-btn"
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={mobileMenuOpen}
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            {mobileMenuOpen
              ? <path d="m6 6 12 12M18 6 6 18" />
              : <path d="M4 7h16M4 12h16M4 17h16" />}
          </svg>
        </button>
      </nav>

      {/* Hero Section */}
      <header className="landing-hero">
        <div className="landing-hero-content">
          <h1 className="landing-h1">AI legal drafts in seconds only for lawyers, advocates and law firms.</h1>
          <p className="landing-p landing-hero-subtext">
            The AI drafting workspace built for Indian lawyers. Choose a document, add the key facts, and get a structured draft in seconds. Then manage your matters, tasks and hearings in the same place.
          </p>
          <div className="landing-hero-btns">
            {session ? (
              <Link href="/dashboard" className="landing-btn-gold">
                Go to Dashboard
              </Link>
            ) : (
              <Link href="/signup" className="landing-btn-gold">
                Get Started Free
              </Link>
            )}
            <button className="landing-btn-text" onClick={() => setIsDemoModalOpen(true)}>
              Watch Demo
            </button>
          </div>
        </div>

        <div className="landing-hero-visual" aria-label="Draftee draft workspace preview">
          <div className="landing-laptop">
            <div className="landing-laptop-screen">
              <div className="landing-app-bar">
                <img src="/logo.png" alt="" />
                <span>Draftee</span>
                <span className="landing-app-bar-label">Draft workspace</span>
              </div>
              <div className="landing-app-content">
                <aside className="landing-app-sidebar">
                  <span className="is-current">New Draft</span>
                  <span>Draft History</span>
                  <span>My Matters</span>
                </aside>
                <div className="landing-app-form">
                  <h2>Create a legal draft</h2>
                  <p>Choose a document and add the key details.</p>
                  <label>Legal matter</label>
                  <div className="landing-app-field">Legal Notice <span>⌄</span></div>
                  <label>Draft type</label>
                  <div className="landing-app-field">Legal Notice</div>
                  <label>Key facts</label>
                  <div className="landing-app-textarea">Describe the matter details here...</div>
                  <div className="landing-app-button">Generate Draft</div>
                </div>
                <div className="landing-app-preview">
                  <strong>Draft preview</strong>
                  <span />
                  <span />
                  <span />
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            </div>
            <div className="landing-laptop-base" />
          </div>
        </div>
      </header>

      <section className="landing-feature-row" aria-label="Draftee features">
        <div>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h7l5 5v13H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" /><path d="M14 3v6h6M9 13h7M9 17h7" /></svg>
          <span>Legal drafts</span>
        </div>
        <div>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5a2 2 0 0 1 2-2h10l4 4v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z" /><path d="M8 11h8M8 15h8M8 7h4" /></svg>
          <span>Document analysis</span>
        </div>
        <div>
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5M8 10h5M8 13h3" /></svg>
          <span>Legal research</span>
        </div>
      </section>

      {/* Why Draftee.in? */}
      <section className="landing-section landing-why-section">
        <div className="landing-why-layout">
          <div className="landing-why-intro">
            <h2 className="landing-h2 landing-section-heading">Why Draftee.in?</h2>
            <p className="landing-p">
              General AI chatbots answer anything. Draftee is built for one job: Indian legal drafting.
            </p>
          </div>
          <ul className="landing-why-list">
            <li>
              <strong>No prompt writing:</strong> Pick the document type, fill in a few key details, and generate.
            </li>
            <li>
              <strong>Your work stays organised:</strong> Drafts, matters, tasks, hearings and deadlines live together. A chat window forgets your matter.
            </li>
            <li>
              <strong>Draft in English or Hindi.</strong>
            </li>
            <li>
              <strong>Clean PDFs:</strong> Download without branding or watermarks.
            </li>
            <li>
              <strong>Private by design:</strong> Your documents are stored privately, and a law firm&apos;s records are never visible to another.
            </li>
          </ul>
        </div>
      </section>

      {/* Who is Draftee for? */}
      <section className="landing-section landing-audience-section">
        <h2 className="landing-h2">Who is Draftee for?</h2>
        <div className="landing-grid">
          <div className="landing-feature">
            <h3 className="landing-audience-title">Junior lawyers:</h3>
            <ul className="landing-audience-list">
              <li>Get a first draft of notices, petitions and affidavits in seconds instead of starting from a blank page.</li>
              <li>Learn the structure of each document by reviewing a complete draft.</li>
              <li>Track tasks and hearing dates so nothing is missed.</li>
            </ul>
          </div>
          <div className="landing-feature">
            <h3 className="landing-audience-title">Senior lawyers:</h3>
            <ul className="landing-audience-list">
              <li>Delegate the routine drafting and spend time on review and strategy.</li>
              <li>Keep every matter, draft and deadline in one workspace.</li>
              <li>Upload a document and work on it with Draftee.</li>
            </ul>
          </div>
          <div className="landing-feature">
            <h3 className="landing-audience-title">Law firms:</h3>
            <ul className="landing-audience-list">
              <li>One Firm plan at ₹1,999/month with 500 pooled drafts a month for up to 5 members (₹299 per additional active member/month).</li>
              <li>The owner invites members and sees an admin dashboard: drafts per member, tasks, hearings and deadlines.</li>
              <li>Review any document as a private PDF, with no download needed.</li>
            </ul>
          </div>
        </div>
      </section>

      {/* Everything you need, in one workspace */}
      <section className="landing-section landing-workspace-section">
        <h2 className="landing-h2">Everything you need, in one workspace</h2>

        <div className="landing-workspace-groups">
          <div className="landing-workspace-group">
            <h3 className="landing-workspace-category">DRAFTING</h3>
            <div className="landing-workspace-items">
              <div className="landing-workspace-item">
                <div className="landing-workspace-name">Create Draft</div>
                <p className="landing-workspace-desc">
                  Choose a legal matter and a document type, fill in a few key details, and Draftee generates a complete, structured draft. Documents that need more detail open a guided form.
                </p>
              </div>
              <div className="landing-workspace-item">
                <div className="landing-workspace-name">Draft in English or Hindi</div>
                <p className="landing-workspace-desc">Pick the language of your draft before you generate it.</p>
              </div>
              <div className="landing-workspace-item">
                <div className="landing-workspace-name">Voice input</div>
                <p className="landing-workspace-desc">Speak the key facts instead of typing them.</p>
              </div>
              <div className="landing-workspace-item">
                <div className="landing-workspace-name">Profile auto-fill</div>
                <p className="landing-workspace-desc">Save your advocate details once and they are filled into your drafts for you.</p>
              </div>
              <div className="landing-workspace-item">
                <div className="landing-workspace-name">Draft History</div>
                <p className="landing-workspace-desc">Every draft you generate is saved, so you can find it, reopen it and download it again.</p>
              </div>
              <div className="landing-workspace-item">
                <div className="landing-workspace-name">Share and export</div>
                <p className="landing-workspace-desc">Copy a draft, download it as a clean PDF with no branding or watermark, or send it by WhatsApp or email.</p>
              </div>
            </div>
          </div>

          <div className="landing-workspace-group">
            <h3 className="landing-workspace-category">DOCUMENTS</h3>
            <div className="landing-workspace-items">
              <div className="landing-workspace-item">
                <div className="landing-workspace-name">Upload Document</div>
                <p className="landing-workspace-desc">
                  Upload an existing PDF and work on it in a document workspace, with a summary, its key details and AI tools to help you improve it.
                </p>
              </div>
              <div className="landing-workspace-item">
                <div className="landing-workspace-name">Library</div>
                <p className="landing-workspace-desc">Browse documents by category and legal matter to find the right document type quickly.</p>
              </div>
            </div>
          </div>

          <div className="landing-workspace-group">
            <h3 className="landing-workspace-category">CASE WORK</h3>
            <div className="landing-workspace-items">
              <div className="landing-workspace-item">
                <div className="landing-workspace-name">Matters</div>
                <p className="landing-workspace-desc">Create a matter for each client or case and keep its details, drafts and related work together.</p>
              </div>
              <div className="landing-workspace-item">
                <div className="landing-workspace-name">Tasks</div>
                <p className="landing-workspace-desc">Add tasks, set priority and due dates, and mark them done.</p>
              </div>
              <div className="landing-workspace-item">
                <div className="landing-workspace-name">Deadlines</div>
                <p className="landing-workspace-desc">See which due dates are approaching so nothing is missed.</p>
              </div>
              <div className="landing-workspace-item">
                <div className="landing-workspace-name">Hearings</div>
                <p className="landing-workspace-desc">Record hearing dates with the court and notes, and see today&apos;s hearings on your home screen.</p>
              </div>
              <div className="landing-workspace-item">
                <div className="landing-workspace-name">Quick Notes</div>
                <p className="landing-workspace-desc">Save a quick note in a few seconds, from the home screen.</p>
              </div>
            </div>
          </div>

          <div className="landing-workspace-group">
            <h3 className="landing-workspace-category">RESEARCH AND LEARNING</h3>
            <div className="landing-workspace-items">
              <div className="landing-workspace-item">
                <div className="landing-workspace-name">Ask Draftee AI</div>
                <p className="landing-workspace-desc">Search case laws, BNSS sections and legal precedents. Always verify results against the original source.</p>
              </div>
              <div className="landing-workspace-item">
                <div className="landing-workspace-name">Legal Insights</div>
                <p className="landing-workspace-desc">Read short updates and articles on Supreme Court and High Court developments and other legal topics.</p>
              </div>
            </div>
          </div>

          <div className="landing-workspace-group">
            <h3 className="landing-workspace-category">FOR LAW FIRMS</h3>
            <div className="landing-workspace-items">
              <div className="landing-workspace-item">
                <div className="landing-workspace-name">Firm plan</div>
                <p className="landing-workspace-desc">₹1,999/month for up to 5 members with 500 pooled drafts a month (₹299 per additional active member/month).</p>
              </div>
              <div className="landing-workspace-item">
                <div className="landing-workspace-name">Team invites</div>
                <p className="landing-workspace-desc">The owner invites members, who accept or decline from their own account.</p>
              </div>
              <div className="landing-workspace-item">
                <div className="landing-workspace-name">Admin dashboard</div>
                <p className="landing-workspace-desc">The owner sees drafts per member and the tasks, hearings and deadlines the team adds, with due dates.</p>
              </div>
              <div className="landing-workspace-item">
                <div className="landing-workspace-name">Private document review</div>
                <p className="landing-workspace-desc">View a team document as a PDF inside the dashboard, or download it.</p>
              </div>
            </div>
          </div>

          <div className="landing-workspace-group">
            <h3 className="landing-workspace-category">ACCOUNT</h3>
            <div className="landing-workspace-items">
              <div className="landing-workspace-item">
                <div className="landing-workspace-name">Notifications</div>
                <p className="landing-workspace-desc">Get reminders and updates.</p>
              </div>
              <div className="landing-workspace-item">
                <div className="landing-workspace-name">Help Center</div>
                <p className="landing-workspace-desc">Answers to common questions.</p>
              </div>
              <div className="landing-workspace-item">
                <div className="landing-workspace-name">Refer and Earn</div>
                <p className="landing-workspace-desc">Invite colleagues and earn rewards on Basic and Pro plans.</p>
              </div>
            </div>
          </div>
        </div>

        <p className="landing-ai-disclaimer">
          Draftee drafts are AI-generated. Always review them before filing.
        </p>
      </section>

      <section className="landing-demo-section">
        <div className="landing-demo-card fade-in-on-scroll">
          <div className="landing-demo-copy">
            <h2 className="landing-h2 landing-demo-title">Watch Draftee in Action</h2>
            <p className="landing-p landing-demo-subtitle">
              See how Draftee helps legal professionals generate court-ready legal drafts in seconds.
            </p>
          </div>
          <div className="landing-demo-player">
            <iframe
              src={videoEmbedUrl}
              title="Draftee demo video"
              loading="lazy"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
            />
          </div>
        </div>
      </section>

      {/* Features Section */}
      <section id="features" className="landing-section">
        <h2 className="landing-h2 fade-in-on-scroll">Tools for legal work</h2>
        <div className="landing-grid">
          <div className="landing-feature fade-in-on-scroll">
            <h3 className="landing-card-title">Instant Legal Drafts</h3>
            <p className="landing-card-p">Generate Legal Notice, Cheque Bounce, Affidavit and more in seconds</p>
          </div>
          <div className="landing-feature fade-in-on-scroll" style={{ transitionDelay: '0.1s' }}>
            <h3 className="landing-card-title">AI Legal Assistant</h3>
            <p className="landing-card-p">Ask legal questions and get answers based on BNS, BNSS and BSA.</p>
          </div>
          <div className="landing-feature fade-in-on-scroll" style={{ transitionDelay: '0.2s' }}>
            <h3 className="landing-card-title">Secure &amp; Private</h3>
            <p className="landing-card-p">Your drafts remain private to your account.</p>
          </div>
        </div>
      </section>

      {/* How it Works Section */}
      <section id="how-it-works" className="landing-section landing-steps">
        <h2 className="landing-h2 fade-in-on-scroll">Three steps to your perfect draft</h2>
        <div className="landing-grid">
          <div className="landing-step fade-in-on-scroll">
            <div className="landing-step-number">01</div>
            <h3 className="landing-card-title">Choose Document</h3>
            <p className="landing-card-p">Select from 10+ legal document types including NDAs, Affidavits, and Notices.</p>
          </div>
          <div className="landing-step fade-in-on-scroll" style={{ transitionDelay: '0.1s' }}>
            <div className="landing-step-number">02</div>
            <h3 className="landing-card-title">Fill the Details</h3>
            <p className="landing-card-p">Enter party names, facts, and situation. You can even use your voice to explain.</p>
          </div>
          <div className="landing-step fade-in-on-scroll" style={{ transitionDelay: '0.2s' }}>
            <div className="landing-step-number">03</div>
            <h3 className="landing-card-title">Download & Use</h3>
            <p className="landing-card-p">Get a court-ready draft in seconds. Edit if needed, or download straight to PDF.</p>
          </div>
        </div>
      </section>

      {/* Testimonial Section */}
      <section id="testimonials" className="landing-section">
        <h2 className="landing-h2 fade-in-on-scroll">What advocates say</h2>
        <div className="landing-testimonials-grid">
          <div className="landing-testimonial fade-in-on-scroll">
            <p className="landing-testimonial-quote flex-grow">
              "I have done legal drafting worth more than ₹60,000 through legal school. If I had known about Draftee earlier, I wouldn't have invested that much. Draftee has made legal drafting incredibly easy. It is truly helpful for anyone in the legal fraternity."
            </p>
            <div className="landing-testimonial-author mt-auto">
              <div>
                <div className="font-semibold text-sm">Adv. Soniya Makwana</div>
                <div className="text-xs opacity-60">Advocate</div>
              </div>
            </div>
          </div>
          <div className="landing-testimonial fade-in-on-scroll" style={{ transitionDelay: '0.1s' }}>
            <p className="landing-testimonial-quote flex-grow">
              "Really impressed with Draftee.in. The app is easy to navigate, performs smoothly, and offers a great user experience.<br /><br />Draftee.in is one of the most useful legal apps I've used. It simplifies legal drafting and is very helpful for both practicing lawyers and law students.<br /><br />It stands out because it is designed around the real needs of lawyers and law students. It is intuitive, efficient, and genuinely useful. More than just an app, it is a valuable legal companion. Wishing the team continued success."
            </p>
            <div className="landing-testimonial-author mt-auto">
              <div>
                <div className="font-semibold text-sm">Adv. Shabnam Khan</div>
                <div className="text-xs opacity-60">Advocate</div>
              </div>
            </div>
          </div>
          <div className="landing-testimonial fade-in-on-scroll" style={{ transitionDelay: '0.2s' }}>
            <p className="landing-testimonial-quote flex-grow">
              "Great! Now it's perfect."
            </p>
            <div className="landing-testimonial-author mt-auto">
              <div>
                <div className="font-semibold text-sm">Adv. Shakshi Dhari Singh</div>
                <div className="text-xs opacity-60">Advocate</div>
              </div>
            </div>
          </div>
        </div>
        <p className="landing-p mx-auto text-center mt-12 fade-in-on-scroll">
          Built with continuous feedback from practicing advocates across India.
        </p>
      </section>

      {/* CTA Section */}
      <section className="landing-cta">
        <h2 className="landing-h2 mb-4">Ready to create your next legal draft?</h2>
        <p className="landing-p mx-auto mb-8">Get started with Draftee.</p>
        {session ? (
          <Link href="/dashboard" className="landing-btn-gold">
            Go to Dashboard
          </Link>
        ) : (
          <Link href="/signup" className="landing-btn-gold">
            Get Started Free
          </Link>
        )}
      </section>

      {isDemoModalOpen && (
        <div className="landing-demo-modal-overlay" onClick={() => setIsDemoModalOpen(false)}>
          <div className="landing-demo-modal" onClick={(event) => event.stopPropagation()}>
            <button
              className="landing-demo-modal-close"
              onClick={() => setIsDemoModalOpen(false)}
              aria-label="Close demo video"
            >
              ×
            </button>
            <div className="landing-demo-modal-player">
              <iframe
                src={videoEmbedUrl}
                title="Draftee demo video"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
              />
            </div>
          </div>
        </div>
      )}

      {/* Footer */}
      <footer className="landing-footer">
        <div className="landing-logo text-xl">
          <img src="/logo.png" alt="Draftee" 
            style={{ height: '36px', width: 'auto', objectFit: 'contain' }} />
        </div>
        <div className="text-sm opacity-60">© 2025 Draftee. Legal Drafts in Seconds.</div>
        <div className="landing-footer-links">
          <a href="#" className="landing-footer-link">Terms of Use</a>
          <a href="#" className="landing-footer-link">Privacy Policy</a>
          <a href="#" className="landing-footer-link">Help Center</a>
        </div>
      </footer>
    </div>
  );
}
