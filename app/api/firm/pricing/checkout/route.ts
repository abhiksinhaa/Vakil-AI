import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleFirmCreateOrder } from '@/lib/firm/pricingHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleFirmCreateOrder(req, { requireUser, adminDb });
}
