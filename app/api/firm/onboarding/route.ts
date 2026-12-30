import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleCreateFirmOrganization } from '@/lib/firm/onboardingHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleCreateFirmOrganization(req, { requireUser, adminDb });
}
