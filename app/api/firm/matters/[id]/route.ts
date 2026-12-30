import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleGetMatterWorkspace, handleMutateMatter } from '@/lib/firm/clientMatterHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handleGetMatterWorkspace(req, id, { requireUser, adminDb });
}

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handleMutateMatter(req, id, { requireUser, adminDb });
}
