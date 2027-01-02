# Draftee Landing Page Media Assets

Place real, PII-free Draftee screen recordings and high-resolution screenshots in this folder, then set the matching `videoSrc` / `posterSrc` / `imageSrc` path in:

`src/components/landing/landingMediaManifest.ts`

Until a file path is set in the manifest, the landing page displays a clean architectural placeholder slot with zero broken requests and zero fake UI chrome.

## Recordings (silent muted H.264 `.mp4`, 8–20 s loop, ~3–5 MB max)

| Slot | Filename | Route | Spec |
| --- | --- | --- | --- |
| `R1` | `hero-workspace.mp4` + `hero-workspace-poster.png` | `/firm/dashboard` → `/firm/drafting` (or `/dashboard`) | `16:10`, `1920×1200` |
| `R2` | `demo-ai-drafting.mp4` + `demo-ai-drafting-poster.png` | `/generate` or `/firm/drafting` | `16:10`, `1920×1200` |
| `R3` | `demo-matters.mp4` + `demo-matters-poster.png` | `/firm/matters/[id]` | `16:10`, `1920×1200` |
| `R4` | `demo-firm.mp4` + `demo-firm-poster.png` | `/firm/dashboard` → `/firm/team` → `/firm/drafts/[id]` | `16:10`, `1920×1200` |
| `R5` | `demo-personal.mp4` + `demo-personal-poster.png` | `/dashboard` → `/history` → `/hearings` | `16:10`, `1920×1200` |

## Screenshots (`.png` or `.webp`, 2× Retina, light browser theme)

| Slot | Filename | Route | Spec |
| --- | --- | --- | --- |
| `S1` | `cap-drafting.png` | `/generate` | `4:3`, `1600×1200` |
| `S2` | `cap-hearings.png` | `/firm/hearings` (or `/hearings`) | `4:3`, `1600×1200` |
| `S3` | `cap-rbac.png` | `/firm/team` or `/firm/settings` | `4:3`, `1600×1200` |
| `S4` | `cap-rag.png` | `/firm/library` or `/upload` | `4:3`, `1600×1200` |
| `S5` | `cap-approvals.png` | `/firm/drafts/[id]` | `4:3`, `1600×1200` |
| `S6` | `cap-billing.png` | `/firm/billing` or `/firm/reports` | `4:3`, `1600×1200` |

## Dedicated Mobile Capture

| Slot | Filename | Route | Spec |
| --- | --- | --- | --- |
| `R1-M` | `hero-mobile.png` (or `.mp4`) | `/dashboard` or `/firm/dashboard` (`390×844`) | `4:3`, `780×585` |

> **Tip:** Always record from a demo/seed account with fictional names, hide browser bookmarks and tabs, and avoid any real client PII.
