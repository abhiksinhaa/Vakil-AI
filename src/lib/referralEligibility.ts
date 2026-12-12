import type { Profile } from './types';

export function isFirmReferralRestricted(
  profile: Partial<Profile> | null | undefined,
  userId?: string,
) {
  return String(profile?.plan ?? '').toLowerCase() === 'firm' ||
    Boolean(profile?.org_id) ||
    Boolean(userId && profile?.organizations?.owner_id === userId);
}
