export type CaseTypeGroup =
  | 'Civil'
  | 'Criminal'
  | 'Writ'
  | 'Appeals and Revisions'
  | 'Company and IBC'
  | 'Tax and Misc';

export interface CaseTypeOption {
  code: string;
  name: string;
  group: CaseTypeGroup;
}

export const CASE_TYPE_GROUPS: CaseTypeGroup[] = [
  'Civil',
  'Criminal',
  'Writ',
  'Appeals and Revisions',
  'Company and IBC',
  'Tax and Misc',
];

export const CASE_TYPES: CaseTypeOption[] = [
  { code: 'ABA', name: 'Anticipatory Bail Application', group: 'Criminal' },
  { code: 'ADM', name: 'Admission Matter', group: 'Tax and Misc' },
  { code: 'AFT_APPEAL', name: 'Appeal from Armed Forces Tribunal', group: 'Appeals and Revisions' },
  { code: 'ARB_A', name: 'Arbitration Appeal', group: 'Appeals and Revisions' },
  { code: 'ARB_PET', name: 'Arbitration Petition', group: 'Civil' },
  { code: 'AS', name: 'Appeal from Subordinate Court', group: 'Appeals and Revisions' },
  { code: 'Arb', name: 'Arbitration Case (DC)', group: 'Civil' },
  { code: 'Arb_Pet', name: 'Arbitration Petition', group: 'Civil' },
  { code: 'BA', name: 'Bail Application', group: 'Criminal' },
  { code: 'CA', name: 'Civil Appeal', group: 'Appeals and Revisions' },
  { code: 'CAPP_AT', name: 'Company Appeal (AT)', group: 'Company and IBC' },
  { code: 'CAPP_AT_INS', name: 'Company Appeal (AT) (Insolvency)', group: 'Company and IBC' },
  { code: 'CAPP_CA', name: 'Company Appeal (Companies Act)', group: 'Company and IBC' },
  { code: 'CAPP_IBC', name: 'Company Appeal (IBC)', group: 'Company and IBC' },
  { code: 'CAV', name: 'Caveat', group: 'Civil' },
  { code: 'CA_CA', name: 'Company Application (Companies Act)', group: 'Company and IBC' },
  { code: 'CA_IBC', name: 'Company Application (IBC)', group: 'Company and IBC' },
  { code: 'CA_MA_CA', name: 'Company Application, Merger and Amalgamation (Companies Act)', group: 'Company and IBC' },
  { code: 'CC', name: 'Criminal Complaint Case', group: 'Criminal' },
  { code: 'CMA', name: 'Civil Miscellaneous Appeal', group: 'Appeals and Revisions' },
  { code: 'CMAppl', name: 'Civil Miscellaneous Application', group: 'Civil' },
  { code: 'COMP_APP', name: 'Compensation Application', group: 'Civil' },
  { code: 'COMP_APPEAL', name: 'Competition Appeal (AT)', group: 'Company and IBC' },
  { code: 'COM_S', name: 'Commercial Suit', group: 'Civil' },
  { code: 'CONMT', name: 'Contempt Petition', group: 'Civil' },
  { code: 'CONT_AT', name: 'Contempt Case (AT)', group: 'Company and IBC' },
  { code: 'CONT_CA', name: 'Contempt Petition (Companies Act)', group: 'Company and IBC' },
  { code: 'CONT_IBC', name: 'Contempt Petition (IBC)', group: 'Company and IBC' },
  { code: 'COP', name: 'Company Petition', group: 'Company and IBC' },
  { code: 'CP_CA', name: 'Company Petition (Companies Act)', group: 'Company and IBC' },
  { code: 'CP_IBC', name: 'Company Petition (IBC)', group: 'Company and IBC' },
  { code: 'CP_MA_CA', name: 'Company Petition, Merger and Amalgamation (Companies Act)', group: 'Company and IBC' },
  { code: 'CR', name: 'Civil Revision (short form)', group: 'Appeals and Revisions' },
  { code: 'CRA', name: 'Criminal Appeal (DC)', group: 'Appeals and Revisions' },
  { code: 'CRLP', name: 'Criminal Leave Petition', group: 'Criminal' },
  { code: 'CRLRC', name: 'Criminal Revision Case', group: 'Appeals and Revisions' },
  { code: 'CRL_A', name: 'Criminal Appeal (CRLA)', group: 'Appeals and Revisions' },
  { code: 'CRL_MA', name: 'Criminal Miscellaneous Application (DC)', group: 'Criminal' },
  { code: 'CROSS_APPEAL_CA', name: 'Cross Appeal (Companies Act)', group: 'Company and IBC' },
  { code: 'CROSS_APPEAL_IBC', name: 'Cross Appeal (IBC)', group: 'Company and IBC' },
  { code: 'CROSS_CA', name: 'Cross Application (Companies Act)', group: 'Company and IBC' },
  { code: 'CROSS_IBC', name: 'Cross Application (IBC)', group: 'Company and IBC' },
  { code: 'CRP', name: 'Civil Revision Petition', group: 'Appeals and Revisions' },
  { code: 'CRR', name: 'Criminal Revision (DC)', group: 'Appeals and Revisions' },
  { code: 'CR_MISC', name: 'Criminal Miscellaneous', group: 'Criminal' },
  { code: 'CR_REV', name: 'Criminal Revision', group: 'Appeals and Revisions' },
  { code: 'CR_WJC', name: 'Criminal Writ Jurisdiction Case', group: 'Writ' },
  { code: 'CS', name: 'Civil Suit', group: 'Civil' },
  { code: 'CURP', name: 'Curative Petition', group: 'Tax and Misc' },
  { code: 'CWJC', name: 'Civil Writ Jurisdiction Case', group: 'Writ' },
  { code: 'C_REV', name: 'Civil Revision', group: 'Appeals and Revisions' },
  { code: 'DREF', name: 'Death Reference', group: 'Criminal' },
  { code: 'DV', name: 'Domestic Violence Case', group: 'Criminal' },
  { code: 'EA', name: 'Execution Application (Civil)', group: 'Civil' },
  { code: 'EP', name: 'Election Petition', group: 'Tax and Misc' },
  { code: 'FA', name: 'First Appeal (FAO)', group: 'Appeals and Revisions' },
  { code: 'FEMA', name: 'FEMA Case', group: 'Tax and Misc' },
  { code: 'GP', name: 'Guardianship Petition', group: 'Civil' },
  { code: 'G_APP', name: 'General Appeal', group: 'Appeals and Revisions' },
  { code: 'HCP', name: 'Habeas Corpus Petition', group: 'Writ' },
  { code: 'IA', name: 'Interlocutory Application', group: 'Civil' },
  { code: 'IA_CA', name: 'Interlocutory Application (Companies Act)', group: 'Company and IBC' },
  { code: 'IA_IBC', name: 'Interlocutory Application (IBC)', group: 'Company and IBC' },
  { code: 'IA_IBC_DIS', name: 'Interlocutory Application, Disposal (IBC)', group: 'Company and IBC' },
  { code: 'IA_IBC_LIQ', name: 'Interlocutory Application, Liquidation (IBC)', group: 'Company and IBC' },
  { code: 'IA_IBC_PLAN', name: 'Interlocutory Application, Plan (IBC)', group: 'Company and IBC' },
  { code: 'IA_LIQ_PR', name: 'IA Liquidation Progress Report', group: 'Company and IBC' },
  { code: 'IB_PREPACK', name: 'Insolvency and Bankruptcy, Pre-Packaged', group: 'Company and IBC' },
  { code: 'INT_CA', name: 'Intervention Petition (Companies Act)', group: 'Company and IBC' },
  { code: 'INT_IBC', name: 'Intervention Petition (IBC)', group: 'Company and IBC' },
  { code: 'IP', name: 'Insolvency Petition', group: 'Company and IBC' },
  { code: 'ITA', name: 'Income Tax Appeal', group: 'Tax and Misc' },
  { code: 'LC', name: 'Land Acquisition Case', group: 'Civil' },
  { code: 'LPA', name: 'Letters Patent Appeal', group: 'Appeals and Revisions' },
  { code: 'MA', name: 'Miscellaneous Application (Civil)', group: 'Civil' },
  { code: 'MACA', name: 'Motor Accident Claims Appeal (MACP)', group: 'Appeals and Revisions' },
  { code: 'MA_CA', name: 'Miscellaneous Application (Companies Act)', group: 'Company and IBC' },
  { code: 'MA_IBC', name: 'Miscellaneous Application (IBC)', group: 'Company and IBC' },
  { code: 'MCOC', name: 'Maintenance Case', group: 'Civil' },
  { code: 'MCrA', name: 'Miscellaneous Criminal Application', group: 'Criminal' },
  { code: 'MFA', name: 'Miscellaneous First Appeal', group: 'Appeals and Revisions' },
  { code: 'MJC', name: 'Miscellaneous Judicial Case (Civil)', group: 'Civil' },
  { code: 'NDPS', name: 'NDPS Act Case', group: 'Criminal' },
  { code: 'NGT_APPEAL', name: 'Appeal from National Green Tribunal', group: 'Appeals and Revisions' },
  { code: 'OMP', name: 'Original Miscellaneous Petition', group: 'Civil' },
  { code: 'OS', name: 'Original Suit', group: 'Civil' },
  { code: 'PIL', name: 'Public Interest Litigation (HC)', group: 'Writ' },
  { code: 'PP', name: 'Probate Petition', group: 'Civil' },
  { code: 'RA_CA', name: 'Restoration Application (Companies Act)', group: 'Company and IBC' },
  { code: 'RA_IBC', name: 'Restoration Application (IBC)', group: 'Company and IBC' },
  { code: 'RC', name: 'Rent Control Case', group: 'Civil' },
  { code: 'RCP_CA', name: 'Restored Company Petition (Companies Act)', group: 'Company and IBC' },
  { code: 'RCP_IBC', name: 'Restored Company Petition (IBC)', group: 'Company and IBC' },
  { code: 'RCS_A', name: 'Regular Civil Suit, Class A', group: 'Civil' },
  { code: 'RCS_B', name: 'Regular Civil Suit, Class B', group: 'Civil' },
  { code: 'RCT', name: 'Regular Criminal Trial', group: 'Criminal' },
  { code: 'REF', name: 'Reference (Advisory Jurisdiction)', group: 'Tax and Misc' },
  { code: 'REHAB_CA', name: 'Rehabilitation Petition (Companies Act)', group: 'Company and IBC' },
  { code: 'REHAB_IBC', name: 'Rehabilitation Petition (IBC)', group: 'Company and IBC' },
  { code: 'RERA', name: 'RERA Appeal', group: 'Appeals and Revisions' },
  { code: 'REST_APP', name: 'Restoration Application', group: 'Tax and Misc' },
  { code: 'REV_APP', name: 'Review Application', group: 'Appeals and Revisions' },
  { code: 'REV_CA', name: 'Review Application (Companies Act)', group: 'Company and IBC' },
  { code: 'REV_IBC', name: 'Review Application (IBC)', group: 'Company and IBC' },
  { code: 'RFA', name: 'Regular First Appeal', group: 'Appeals and Revisions' },
  { code: 'RP_C', name: 'Review Petition (Civil)', group: 'Appeals and Revisions' },
  { code: 'RP_CRL', name: 'Review Petition (Criminal)', group: 'Appeals and Revisions' },
  { code: 'RSA', name: 'Regular Second Appeal', group: 'Appeals and Revisions' },
  { code: 'RULE63_APPEAL', name: 'Rule 63 Appeal', group: 'Appeals and Revisions' },
  { code: 'SA', name: 'Second Appeal', group: 'Appeals and Revisions' },
  { code: 'SC', name: 'Sessions Case', group: 'Criminal' },
  { code: 'SCA', name: 'Special Civil Application', group: 'Writ' },
  { code: 'SC_ST', name: 'SC/ST Act Case', group: 'Criminal' },
  { code: 'SLP_C', name: 'Special Leave Petition (Civil)', group: 'Appeals and Revisions' },
  { code: 'SLP_CRL', name: 'Special Leave Petition (Criminal)', group: 'Appeals and Revisions' },
  { code: 'ST', name: 'Sessions Trial', group: 'Criminal' },
  { code: 'SUM', name: 'Summary Trial', group: 'Criminal' },
  { code: 'Special_Ref', name: 'Special Reference Case', group: 'Tax and Misc' },
  { code: 'TA_AT', name: 'Transfer Application (AT)', group: 'Company and IBC' },
  { code: 'TA_CA', name: 'Transfer Application (Companies Act)', group: 'Company and IBC' },
  { code: 'TA_IBC', name: 'Transfer Application (IBC)', group: 'Company and IBC' },
  { code: 'TOP_AT', name: 'Transfer of Proceedings (AT)', group: 'Company and IBC' },
  { code: 'TP_C', name: 'Transfer Petition (Civil)', group: 'Tax and Misc' },
  { code: 'TP_CA', name: 'Transfer Petition (Companies Act)', group: 'Company and IBC' },
  { code: 'TP_CRL', name: 'Transfer Petition (Criminal)', group: 'Tax and Misc' },
  { code: 'TP_IBC', name: 'Transfer Petition (IBC)', group: 'Company and IBC' },
  { code: 'TS', name: 'Testamentary Suit', group: 'Civil' },
  { code: 'Tax_Ref', name: 'Tax Reference Case', group: 'Tax and Misc' },
  { code: 'VL_IBC', name: 'Voluntary Liquidation (IBC)', group: 'Company and IBC' },
  { code: 'WA', name: 'Writ Appeal', group: 'Writ' },
  { code: 'WPC_O', name: 'Writ Petition (Original Jurisdiction)', group: 'Writ' },
  { code: 'WP_C', name: 'Writ Petition (Civil)', group: 'Writ' },
  { code: 'WP_CRL', name: 'Writ Petition (Criminal)', group: 'Writ' },
  { code: 'OTHER', name: 'Other (type manually)', group: 'Tax and Misc' },
];

export function filterCaseTypes(query: string): CaseTypeOption[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return CASE_TYPES;

  const matches = CASE_TYPES.filter(
    (item) =>
      item.code !== 'OTHER' &&
      (item.code.toLowerCase().includes(normalized) ||
        item.name.toLowerCase().includes(normalized)),
  );

  const otherOption = CASE_TYPES.find((item) => item.code === 'OTHER');
  return otherOption ? [...matches, otherOption] : matches;
}

export function findCaseTypeByCode(code?: string | null): CaseTypeOption | undefined {
  if (!code) return undefined;
  const trimmed = code.trim();
  return (
    CASE_TYPES.find((item) => item.code === trimmed) ||
    CASE_TYPES.find((item) => item.code.toLowerCase() === trimmed.toLowerCase())
  );
}
