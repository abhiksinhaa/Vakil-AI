import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleFirmOwnerWelcome } from '@/lib/firmFeatureHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleFirmOwnerWelcome(req, { requireUser, adminDb });
}

export async function POST(req: Request) {
  return handleFirmOwnerWelcome(req, { requireUser, adminDb });
}
