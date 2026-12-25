import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleRazorpayCreateOrder } from '@/lib/securityHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleRazorpayCreateOrder(req, { requireUser, adminDb });
}
