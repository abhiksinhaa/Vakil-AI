import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleListFirmHearings, handleMutateFirmHearing } from '@/lib/firm/hearingTaskHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleListFirmHearings(req, { requireUser, adminDb });
}

export async function POST(req: Request) {
  return handleMutateFirmHearing(req, { requireUser, adminDb });
}
