import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleGetFirmTeam, handleMutateFirmTeam } from '@/lib/firm/teamHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleGetFirmTeam(req, { requireUser, adminDb });
}

export async function POST(req: Request) {
  return handleMutateFirmTeam(req, { requireUser, adminDb });
}
