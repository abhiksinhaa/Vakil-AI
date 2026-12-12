import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleFirmUsage } from '@/lib/firmFeatureHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleFirmUsage(req, { requireUser, adminDb });
}
