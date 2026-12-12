import { adminAuth, adminDb, requireUser } from '../../../../src/lib/supabaseAdmin';
import { handleDeleteAccount } from '@/lib/accountSecurityHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleDeleteAccount(req, {
    requireUser,
    adminDb,
    deleteAuthUser: async (userId) => {
      const { error } = await adminAuth().admin.deleteUser(userId);
      if (error) throw error;
    },
  });
}
