import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleFirmAdminDashboard } from '@/lib/firmAdminHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleFirmAdminDashboard(req, { requireUser, adminDb });
}
