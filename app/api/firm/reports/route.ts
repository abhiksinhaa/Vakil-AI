import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleGetFirmReports } from '@/lib/firm/billingReportsHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleGetFirmReports(req, { requireUser, adminDb });
}
