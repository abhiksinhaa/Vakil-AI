import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import {
  handleListFirmKnowledge,
  handleMutateFirmKnowledge,
} from '@/lib/firm/knowledgeHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: Request) {
  return handleListFirmKnowledge(req, { requireUser, adminDb });
}

export async function POST(req: Request) {
  return handleMutateFirmKnowledge(req, { requireUser, adminDb });
}
