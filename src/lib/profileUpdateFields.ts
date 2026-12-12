import type { Profile } from './types';

export const EDITABLE_PROFILE_FIELDS = [
  'full_name',
  'advocate_name',
  'bar_council_number',
  'court_jurisdiction',
  'theme',
  'font_size',
  'language',
  'phone_number',
  'profile_photo_url',
  'state',
  'city',
  'email',
  'court_level',
  'whatsapp_number',
  'bio',
  'avatar_url',
  'response_style',
  'response_length',
  'default_ai_mode',
  'preferred_court_format',
  'preferred_draft_language',
  'default_jurisdiction',
  'preferred_date_format',
  'default_export_format',
  'auto_download_drafts',
  'cloud_backup_enabled',
  'auto_save_drafts',
  'voice_mode_enabled',
  'voice_type',
  'voice_speed',
  'auto_speak',
  'save_chat_history',
  'auto_delete_chats',
  'notify_product_updates',
  'notify_new_features',
  'notify_referrals',
  'promotional_emails',
  'two_factor_enabled',
] as const satisfies readonly (keyof Profile)[];

const editableProfileFields = new Set<string>(EDITABLE_PROFILE_FIELDS);

export function sanitizeProfileUpdates(updates: Partial<Profile>): Partial<Profile> {
  const forbiddenFields = Object.keys(updates).filter((field) => !editableProfileFields.has(field));
  if (forbiddenFields.length > 0) {
    throw new Error(`Profile fields cannot be edited from the client: ${forbiddenFields.join(', ')}`);
  }

  return Object.fromEntries(
    Object.entries(updates).filter(([, value]) => value !== undefined),
  ) as Partial<Profile>;
}
