import { handleApplyReferral } from '@/lib/referralSecurityHandlers';
import { adminAuth, adminDb, requireUser } from '@/lib/supabaseAdmin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleApplyReferral(req, {
    requireUser,
    adminDb,
    getUserEmail: async (userId) => {
      const { data, error } = await adminAuth().admin.getUserById(userId);
      if (error) throw error;
      return data.user?.email ?? null;
    },
  });
}
