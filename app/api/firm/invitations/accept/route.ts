import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import {
  handleAcceptFirmInviteToken,
  handlePreviewFirmInviteToken,
} from '@/lib/firm/onboardingHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handlePreviewFirmInviteToken(req, { requireUser, adminDb });
}

export async function POST(req: Request) {
  return handleAcceptFirmInviteToken(req, { requireUser, adminDb });
}
