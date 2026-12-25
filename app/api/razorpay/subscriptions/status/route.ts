import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleAutopayStatusGet } from '@/lib/autopayHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleAutopayStatusGet(req, { requireUser, adminDb });
}
