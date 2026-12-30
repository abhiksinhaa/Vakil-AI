import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import {
  handleGenerateFirmDraft,
  handleListFirmDrafts,
} from '@/lib/firm/draftingHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: Request) {
  return handleListFirmDrafts(req, { requireUser, adminDb });
}

export async function POST(req: Request) {
  return handleGenerateFirmDraft(req, { requireUser, adminDb });
}
