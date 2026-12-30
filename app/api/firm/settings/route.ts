import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleGetFirmSettings, handleUpdateFirmSettings } from '@/lib/firm/dashboardHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleGetFirmSettings(req, { requireUser, adminDb });
}

export async function PATCH(req: Request) {
  return handleUpdateFirmSettings(req, { requireUser, adminDb });
}
