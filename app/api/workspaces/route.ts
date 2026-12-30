import { adminDb, requireUser } from '@/lib/supabaseAdmin';
import { handleGetWorkspaces, handleSwitchWorkspace } from '@/lib/firm/onboardingHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleGetWorkspaces(req, { requireUser, adminDb });
}

export async function POST(req: Request) {
  return handleSwitchWorkspace(req, { requireUser, adminDb });
}
