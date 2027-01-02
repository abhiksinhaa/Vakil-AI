export interface LandingMediaAsset {
  slotId: string;
  kind: 'recording' | 'screenshot';
  title: string;
  route: string;
  filename: string;
  aspect: string;
  resolution: string;
  note: string;
  /** Set once the real file is placed in public/landing/ */
  videoSrc: string | null;
  posterSrc: string | null;
  imageSrc: string | null;
}

/**
 * Registry of real Draftee screenshots and silent looping screen recordings.
 * Leave src fields as null until the real capture exists in public/landing/ so
 * visitors never see broken media or fake HTML mockups.
 */
export const LANDING_MEDIA: Record<
  'R1' | 'R1_MOBILE' | 'R2' | 'R3' | 'R4' | 'R5' | 'S1' | 'S2' | 'S3' | 'S4' | 'S5' | 'S6',
  LandingMediaAsset
> = {
  R1: {
    slotId: 'R1',
    kind: 'recording',
    title: 'Draftee Workspace Overview',
    route: '/firm/dashboard → /firm/drafting (or /dashboard)',
    filename: 'public/landing/hero-workspace.mp4',
    aspect: '16:10',
    resolution: '1920×1200',
    note: 'Real recording of the live Draftee workspace (muted loop, clean demo data).',
    videoSrc: null,
    posterSrc: null,
    imageSrc: null,
  },
  R1_MOBILE: {
    slotId: 'R1-M',
    kind: 'screenshot',
    title: 'Draftee Mobile Workspace',
    route: '/dashboard or /firm/dashboard (390×844)',
    filename: 'public/landing/hero-mobile.png',
    aspect: '4:3',
    resolution: '780×585 (2×)',
    note: 'Dedicated mobile crop so text stays crisp and legible on phones.',
    videoSrc: null,
    posterSrc: null,
    imageSrc: null,
  },
  R2: {
    slotId: 'R2',
    kind: 'recording',
    title: 'AI Drafting Workflow',
    route: '/generate or /firm/drafting',
    filename: 'public/landing/demo-ai-drafting.mp4',
    aspect: '16:10',
    resolution: '1920×1200',
    note: 'Matter selection → draft type → language → facts → generated draft & export actions.',
    videoSrc: null,
    posterSrc: null,
    imageSrc: null,
  },
  R3: {
    slotId: 'R3',
    kind: 'recording',
    title: 'Matter Management',
    route: '/firm/matters/[id]',
    filename: 'public/landing/demo-matters.mp4',
    aspect: '16:10',
    resolution: '1920×1200',
    note: 'Matter linking client record, documents, tasks, and IST hearing date.',
    videoSrc: null,
    posterSrc: null,
    imageSrc: null,
  },
  R4: {
    slotId: 'R4',
    kind: 'recording',
    title: 'Firm Workspace & Approvals',
    route: '/firm/dashboard → /firm/team → /firm/drafts/[id]',
    filename: 'public/landing/demo-firm.mp4',
    aspect: '16:10',
    resolution: '1920×1200',
    note: 'Team dashboard, RBAC roles, and draft review/approval workflow.',
    videoSrc: null,
    posterSrc: null,
    imageSrc: null,
  },
  R5: {
    slotId: 'R5',
    kind: 'recording',
    title: 'Personal Edition Workspace',
    route: '/dashboard → /history → /hearings',
    filename: 'public/landing/demo-personal.mp4',
    aspect: '16:10',
    resolution: '1920×1200',
    note: 'Independent advocate dashboard, draft history, and upcoming IST hearings.',
    videoSrc: null,
    posterSrc: null,
    imageSrc: null,
  },
  S1: {
    slotId: 'S1',
    kind: 'screenshot',
    title: 'Indian Legal Drafting',
    route: '/generate',
    filename: 'public/landing/cap-drafting.png',
    aspect: '4:3',
    resolution: '1600×1200',
    note: 'Matter/document selectors alongside a real generated BNS/BNSS/BSA draft.',
    videoSrc: null,
    posterSrc: null,
    imageSrc: null,
  },
  S2: {
    slotId: 'S2',
    kind: 'screenshot',
    title: 'Matters, Hearings & Deadlines',
    route: '/firm/hearings (or /hearings)',
    filename: 'public/landing/cap-hearings.png',
    aspect: '4:3',
    resolution: '1600×1200',
    note: 'Calendar/list view displaying sample court hearings and tasks in IST.',
    videoSrc: null,
    posterSrc: null,
    imageSrc: null,
  },
  S3: {
    slotId: 'S3',
    kind: 'screenshot',
    title: 'Privacy, RBAC & Ethical Walls',
    route: '/firm/team or /firm/settings',
    filename: 'public/landing/cap-rbac.png',
    aspect: '4:3',
    resolution: '1600×1200',
    note: 'Roles, member invitations, and matter visibility / ethical-wall controls.',
    videoSrc: null,
    posterSrc: null,
    imageSrc: null,
  },
  S4: {
    slotId: 'S4',
    kind: 'screenshot',
    title: 'Document Analysis & Legal Research',
    route: '/firm/library or /upload',
    filename: 'public/landing/cap-rag.png',
    aspect: '4:3',
    resolution: '1600×1200',
    note: 'Firm AI Library (PDF, DOCX, TXT) or Document AI analysis workspace.',
    videoSrc: null,
    posterSrc: null,
    imageSrc: null,
  },
  S5: {
    slotId: 'S5',
    kind: 'screenshot',
    title: 'Team Collaboration & Approvals',
    route: '/firm/drafts/[id]',
    filename: 'public/landing/cap-approvals.png',
    aspect: '4:3',
    resolution: '1600×1200',
    note: 'Draft version history and partner review / approval controls.',
    videoSrc: null,
    posterSrc: null,
    imageSrc: null,
  },
  S6: {
    slotId: 'S6',
    kind: 'screenshot',
    title: 'Client Billing & Clean Exports',
    route: '/firm/billing or /firm/reports',
    filename: 'public/landing/cap-billing.png',
    aspect: '4:3',
    resolution: '1600×1200',
    note: 'Client invoice ledger and reports kept separate from Draftee billing.',
    videoSrc: null,
    posterSrc: null,
    imageSrc: null,
  },
};
