import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleAutopayCreate } from '@/lib/autopayHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleAutopayCreate(req, { requireUser, adminDb });
}
