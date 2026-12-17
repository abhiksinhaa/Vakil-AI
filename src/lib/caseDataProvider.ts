export type CourtCategory =
  | 'Supreme Court'
  | 'High Court'
  | 'District Court'
  | 'Tribunal'
  | 'Other';

export const COURT_CATEGORIES: CourtCategory[] = [
  'Supreme Court',
  'High Court',
  'District Court',
  'Tribunal',
  'Other',
];

export type HearingEntryStatus = 'tentative' | 'confirmed';

export interface CaseDraftPayload {
  courtCategory: CourtCategory;
  state: string | null;
  caseTypeCode: string;
  caseTypeCustom: string | null;
  caseNumber: string;
  caseYear: number | null;
  cnr: string | null;
  petitionerName: string;
  respondentName: string;
  matterId: string | null;
  nextHearingDate: string | null;
  nextHearingTime: string | null;
  status: HearingEntryStatus;
  notes: string | null;
}

export interface CaseProviderResult {
  provider: 'manual';
  payload: CaseDraftPayload;
}

export interface CaseDataProvider {
  readonly id: string;
  readonly label: string;
  prepareCase(input: CaseDraftPayload): Promise<CaseProviderResult>;
}

export class ManualCaseDataProvider implements CaseDataProvider {
  readonly id = 'manual';
  readonly label = 'Manual entry';

  async prepareCase(input: CaseDraftPayload): Promise<CaseProviderResult> {
    return {
      provider: 'manual',
      payload: {
        ...input,
        state: input.courtCategory === 'Supreme Court' ? null : input.state,
      },
    };
  }
}

export function getCaseDataProvider(): CaseDataProvider {
  return new ManualCaseDataProvider();
}
