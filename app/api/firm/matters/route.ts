import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleCreateMatter, handleListMatters } from '@/lib/firm/clientMatterHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleListMatters(req, { requireUser, adminDb });
}

export async function POST(req: Request) {
  return handleCreateMatter(req, { requireUser, adminDb });
}
