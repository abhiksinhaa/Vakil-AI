import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleEnterpriseInquiry } from '@/lib/firm/pricingHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleEnterpriseInquiry(req, { requireUser, adminDb });
}
