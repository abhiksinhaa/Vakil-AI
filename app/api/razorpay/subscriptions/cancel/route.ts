import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleAutopayCancel } from '@/lib/autopayHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleAutopayCancel(req, { requireUser, adminDb });
}
