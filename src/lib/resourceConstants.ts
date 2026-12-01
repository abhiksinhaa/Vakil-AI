export const docNames: Record<string, string> = {
  'legal-notice': 'Legal Notice',
  affidavit: 'Affidavit',
  plaint: 'Plaint',
  'written-statement': 'Written Statement',
  'reply-to-legal-notice': 'Reply to Legal Notice',
  vakalatnama: 'Vakalatnama',
  'power-of-attorney': 'Power of Attorney',
  'writ-petition': 'Writ Petition',
  appeal: 'Appeal',
  revision: 'Revision',
  'review-petition': 'Review Petition',
  'execution-petition': 'Execution Petition',
};

export const resourceLanguages = [
  { code: 'en', name: 'English' },
  { code: 'hi', name: 'Hindi' },
  { code: 'bn', name: 'Bengali' },
  { code: 'ta', name: 'Tamil' },
  { code: 'te', name: 'Telugu' },
  { code: 'mr', name: 'Marathi' },
  { code: 'gu', name: 'Gujarati' },
  { code: 'kn', name: 'Kannada' },
  { code: 'ml', name: 'Malayalam' },
  { code: 'or', name: 'Odia' },
  { code: 'as', name: 'Assamese' },
] as const;

export type ResourceLanguage = (typeof resourceLanguages)[number]['code'];
