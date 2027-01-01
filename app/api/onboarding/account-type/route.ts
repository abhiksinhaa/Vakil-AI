import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleSelectAccountTrack } from '@/lib/firm/onboardingHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleSelectAccountTrack(req, { requireUser, adminDb });
}
