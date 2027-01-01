import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleGetFirmDashboard } from '@/lib/firm/dashboardHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleGetFirmDashboard(req, { requireUser, adminDb });
}
