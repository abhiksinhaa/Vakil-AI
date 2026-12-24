import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleEmailDraft } from '@/lib/securityHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleEmailDraft(req, { requireUser, adminDb });
}
