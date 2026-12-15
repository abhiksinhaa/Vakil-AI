'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useApp } from '../context/AppContext';
import '../styles/landing.css';

export default function LandingPage() {
  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isDemoModalOpen, setIsDemoModalOpen] = useState(false);
  const { session } = useApp();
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
        <Link href="/" className="landing-logo">
          <img src="/logo.png" alt="Draftee"
            style={{ height: '36px', width: 'auto', objectFit: 'contain' }} />
        </Link>
        <div className={`landing-nav-menu ${mobileMenuOpen ? 'mobile-open' : ''}`}>
          <div className="landing-nav-links">
            <a href="#features" className="landing-nav-link" onClick={() => setMobileMenuOpen(false)}>Features</a>
            <a href="#how-it-works" className="landing-nav-link" onClick={() => setMobileMenuOpen(false)}>How it Works</a>
            <a href="#testimonials" className="landing-nav-link" onClick={() => setMobileMenuOpen(false)}>Testimonials</a>
          </div>
          <div className="landing-nav-actions">
            {session ? (
              <Link href="/dashboard" className="landing-btn-gold">Go to Dashboard</Link>
            ) : (
              <>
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
            Create legal drafts quickly with tools built for lawyers, advocates and law firms.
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
