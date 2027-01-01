import { DRAFT_TYPES, MATTER_SUBTYPES, MATTERS } from '../data/legalDraftTypes';
import { LEGAL_DOCUMENT_CATALOG, LEGAL_DOCUMENT_CATEGORIES } from '../data/legalDocumentLibrary';
import {
  DYNAMIC_DOCUMENTS,
  normalizeDocumentName,
  type DynamicDocumentDefinition,
} from './legal-documents/registry';

export const DRAFT_LANGUAGE_OPTIONS = [
  'English',
  'Hindi',
  'Bengali',
  'Tamil',
  'Telugu',
  'Marathi',
  'Gujarati',
  'Kannada',
  'Malayalam',
  'Odia',
  'Assamese',
] as const;

export type DraftLanguage = (typeof DRAFT_LANGUAGE_OPTIONS)[number];

export const DRAFT_LANGUAGE_SCRIPT_INSTRUCTIONS: Record<DraftLanguage, string> = {
  English: 'Write entirely in formal English.',
  Hindi: 'Write in Hindi using Devanagari script with formal Indian legal terminology.',
  Bengali: 'Write in Bengali using Bengali script with formal Indian legal terminology.',
  Tamil: 'Write in Tamil using Tamil script with formal Indian legal terminology.',
  Telugu: 'Write in Telugu using Telugu script with formal Indian legal terminology.',
  Marathi: 'Write in Marathi using Devanagari script with formal Indian legal terminology.',
  Gujarati: 'Write in Gujarati using Gujarati script with formal Indian legal terminology.',
  Kannada: 'Write in Kannada using Kannada script with formal Indian legal terminology.',
  Malayalam: 'Write in Malayalam using Malayalam script with formal Indian legal terminology.',
  Odia: 'Write in Odia using Odia script with formal Indian legal terminology.',
  Assamese: 'Write in Assamese using Assamese script with formal Indian legal terminology.',
};

export const INDIAN_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar',
  'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh',
  'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra',
  'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab',
  'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura',
  'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
  'Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli',
  'Daman and Diu', 'Delhi', 'Jammu and Kashmir', 'Ladakh',
  'Lakshadweep', 'Puducherry',
] as const;

export const COURT_LEVELS = [
  'District Court / Sessions Court',
  'High Court',
  'Supreme Court of India',
  'Consumer Court (DCDRC/SCDRC/NCDRC)',
  'Family Court',
  'Tribunal',
  'Lok Adalat',
  'Magistrate Court',
  'Revenue Court',
] as const;

export const LIBRARY_CATEGORY_MATTERS: Record<string, string> = {
  'Civil Litigation': 'civil',
  'Criminal Law and Procedure': 'criminal',
  'Family Law': 'family',
  'Consumer, Banking and Financial Disputes': 'consumer',
  'Property and Real Estate': 'property',
  'Employment and Labour Law': 'employment',
  'Arbitration, Mediation, and Insolvency': 'arbitration',
};

export type SelectableMatter = {
  id: string;
  label: string;
};

export type DynamicDraftOption = {
  id: string;
  label: string;
  matterId: string;
  subcategory: string;
  document: DynamicDocumentDefinition;
};

export type StaticDraftOption = {
  id: string;
  label: string;
  party1Label: string;
  party2Label?: string;
  structure: string[];
};

const LIBRARY_MATTERS: SelectableMatter[] = LEGAL_DOCUMENT_CATEGORIES.map((category) => ({
  id: LIBRARY_CATEGORY_MATTERS[category.name] ?? `library-${category.id.toLowerCase()}`,
  label:
    MATTERS.find((matter) => matter.id === LIBRARY_CATEGORY_MATTERS[category.name])?.label ??
    category.name,
}));

export const SELECTABLE_MATTERS: SelectableMatter[] = [
  ...MATTERS,
  ...LIBRARY_MATTERS.filter((category) => !MATTERS.some((matter) => matter.id === category.id)),
];

const existingDropdownNames = new Set(
  Object.entries(MATTER_SUBTYPES)
    .flatMap(([, draftIds]) =>
      draftIds
        .filter((draftId) => Boolean(DRAFT_TYPES[draftId]))
        .flatMap((draftId) => [draftId, DRAFT_TYPES[draftId].label]),
    )
    .map(normalizeDocumentName),
);

const addedDynamicNames = new Set<string>();
export const DYNAMIC_DRAFT_OPTIONS: DynamicDraftOption[] = DYNAMIC_DOCUMENTS.flatMap((document) => {
  const workflowNames = new Set(
    [document.name, ...document.catalogueNames].map(normalizeDocumentName),
  );
  const catalogueRecords = LEGAL_DOCUMENT_CATALOG.filter((record) =>
    [record.name, ...record.aliases].some((name) => workflowNames.has(normalizeDocumentName(name))),
  );
  const catalogueRecord =
    catalogueRecords.find((record) => record.category === document.category) ?? catalogueRecords[0];

  if (!catalogueRecord) return [];

  const category = LEGAL_DOCUMENT_CATEGORIES.find((item) => item.name === catalogueRecord.category);
  if (!category) return [];

  const matterId = LIBRARY_CATEGORY_MATTERS[category.name] ?? `library-${category.id.toLowerCase()}`;
  const optionNames = [
    document.key,
    document.baselineTypeKey,
    document.schemaName,
    document.name,
    ...document.catalogueNames,
  ]
    .filter((name): name is string => Boolean(name))
    .map(normalizeDocumentName);

  if (optionNames.some((name) => existingDropdownNames.has(name) || addedDynamicNames.has(name))) {
    return [];
  }
  optionNames.forEach((name) => addedDynamicNames.add(name));

  return [
    {
      id: `dynamic:${document.key}`,
      label: document.name,
      matterId,
      subcategory: catalogueRecord.subcategory || 'Other documents',
      document,
    },
  ];
});

const dynamicDraftOptionsById = new Map(DYNAMIC_DRAFT_OPTIONS.map((option) => [option.id, option]));
const dynamicDocumentsByKey = new Map(DYNAMIC_DOCUMENTS.map((doc) => [doc.key, doc]));
const selectableMatterIds = new Set(SELECTABLE_MATTERS.map((matter) => matter.id));
const supportedLanguages = new Map<string, DraftLanguage>(
  DRAFT_LANGUAGE_OPTIONS.map((lang) => [lang.toLowerCase(), lang]),
);

export function isSupportedDraftLanguage(language: string): language is DraftLanguage {
  return supportedLanguages.has(language.trim().toLowerCase());
}

export function normalizeDraftLanguage(language: string): DraftLanguage | null {
  return supportedLanguages.get(language.trim().toLowerCase()) ?? null;
}

export function getLanguageScriptInstruction(language: DraftLanguage): string {
  return DRAFT_LANGUAGE_SCRIPT_INSTRUCTIONS[language];
}

export function getIncidentLawGuide(incidentTiming: string): string {
  if (incidentTiming === 'before') {
    return 'Incident before 1 July 2024 — cite IPC, CrPC, and Indian Evidence Act';
  }
  if (incidentTiming === 'after') {
    return 'Incident on or after 1 July 2024 — cite BNS, BNSS, and BSA 2023';
  }
  return 'Incident timing not specified — ask advocate to confirm applicable code';
}

export function getMatterDraftOptions(matterId: string): {
  staticOptions: StaticDraftOption[];
  dynamicOptions: DynamicDraftOption[];
  dynamicGroups: Array<{ subcategory: string; options: DynamicDraftOption[] }>;
  allIds: string[];
} {
  const staticIds = (MATTER_SUBTYPES[matterId] || []).filter((id) => Boolean(DRAFT_TYPES[id]));
  const staticOptions: StaticDraftOption[] = staticIds.map((id) => ({
    id,
    label: DRAFT_TYPES[id].label,
    party1Label: DRAFT_TYPES[id].party1Label,
    party2Label: DRAFT_TYPES[id].party2Label,
    structure: DRAFT_TYPES[id].structure,
  }));
  const dynamicOptions = DYNAMIC_DRAFT_OPTIONS.filter((option) => option.matterId === matterId);
  const subcategories = Array.from(new Set(dynamicOptions.map((option) => option.subcategory)));
  const dynamicGroups = subcategories.map((subcategory) => ({
    subcategory,
    options: dynamicOptions.filter((option) => option.subcategory === subcategory),
  }));
  return {
    staticOptions,
    dynamicOptions,
    dynamicGroups,
    allIds: [...staticIds, ...dynamicOptions.map((option) => option.id)],
  };
}

export type ResolvedFirmDraftSelection =
  | {
      ok: true;
      legalMatterId: string | null;
      draftTypeId: string;
      documentType: string;
      party1Label: string;
      party2Label: string | null;
      structure: string[];
      dynamicDocumentKey: string | null;
      dynamicDocument: DynamicDocumentDefinition | null;
    }
  | {
      ok: false;
      error: string;
    };

function findStaticDraftTypeByName(name: string): { id: string; def: (typeof DRAFT_TYPES)[string] } | null {
  const normalized = normalizeDocumentName(name);
  if (!normalized) return null;
  for (const [id, def] of Object.entries(DRAFT_TYPES)) {
    if (normalizeDocumentName(id) === normalized || normalizeDocumentName(def.label) === normalized) {
      return { id, def };
    }
  }
  return null;
}

function findDynamicDocumentByName(name: string): DynamicDocumentDefinition | null {
  const normalized = normalizeDocumentName(name);
  if (!normalized) return null;
  for (const doc of DYNAMIC_DOCUMENTS) {
    const candidates = [doc.key, doc.name, doc.schemaName, ...documentAliases(doc)]
      .filter((candidate): candidate is string => Boolean(candidate))
      .map(normalizeDocumentName);
    if (candidates.includes(normalized)) {
      return doc;
    }
  }
  return null;
}

function documentAliases(doc: DynamicDocumentDefinition): string[] {
  return doc.catalogueNames ?? [];
}

/**
 * Strictly validates and resolves a Firm draft request against Individual Draftee's
 * shared Legal Matter, Static Draft Type, and Dynamic Document catalogues.
 * Never silently falls back when an explicit option is unsupported or mismatched.
 */
export function resolveFirmDraftSelection(input: {
  legalMatterId?: string | null;
  draftTypeId?: string | null;
  dynamicDocumentKey?: string | null;
  documentType?: string | null;
}): ResolvedFirmDraftSelection {
  const legalMatterId = input.legalMatterId?.trim() || null;
  const rawDraftTypeId = input.draftTypeId?.trim() || '';
  const rawDynamicKey = input.dynamicDocumentKey?.trim() || '';
  const rawDocumentType = input.documentType?.trim() || '';

  if (legalMatterId && !selectableMatterIds.has(legalMatterId)) {
    return { ok: false, error: `Unsupported legal matter: ${legalMatterId}.` };
  }

  const resolvedDynamicKey =
    rawDynamicKey || (rawDraftTypeId.startsWith('dynamic:') ? rawDraftTypeId.slice('dynamic:'.length).trim() : '');

  if (resolvedDynamicKey) {
    const dynamicDoc = dynamicDocumentsByKey.get(resolvedDynamicKey);
    if (!dynamicDoc) {
      return { ok: false, error: `Unsupported draft type: ${resolvedDynamicKey}.` };
    }
    const option = dynamicDraftOptionsById.get(`dynamic:${dynamicDoc.key}`);
    if (legalMatterId && option && option.matterId !== legalMatterId) {
      return {
        ok: false,
        error: `Draft type "${dynamicDoc.name}" does not belong to legal matter "${legalMatterId}".`,
      };
    }
    return {
      ok: true,
      legalMatterId: legalMatterId ?? option?.matterId ?? null,
      draftTypeId: `dynamic:${dynamicDoc.key}`,
      documentType: dynamicDoc.name,
      party1Label: 'Person/Organization 1',
      party2Label: 'Person/Organization 2',
      structure: dynamicDoc.templateSections,
      dynamicDocumentKey: dynamicDoc.key,
      dynamicDocument: dynamicDoc,
    };
  }

  if (rawDraftTypeId) {
    const staticDef = DRAFT_TYPES[rawDraftTypeId];
    if (!staticDef) {
      return { ok: false, error: `Unsupported draft type: ${rawDraftTypeId}.` };
    }
    if (legalMatterId && !(MATTER_SUBTYPES[legalMatterId] || []).includes(rawDraftTypeId)) {
      return {
        ok: false,
        error: `Draft type "${staticDef.label}" does not belong to legal matter "${legalMatterId}".`,
      };
    }
    return {
      ok: true,
      legalMatterId,
      draftTypeId: rawDraftTypeId,
      documentType: staticDef.label,
      party1Label: staticDef.party1Label,
      party2Label: staticDef.party2Label ?? null,
      structure: staticDef.structure,
      dynamicDocumentKey: null,
      dynamicDocument: null,
    };
  }

  if (rawDocumentType) {
    const staticMatch = findStaticDraftTypeByName(rawDocumentType);
    if (staticMatch) {
      if (legalMatterId && !(MATTER_SUBTYPES[legalMatterId] || []).includes(staticMatch.id)) {
        return {
          ok: false,
          error: `Draft type "${staticMatch.def.label}" does not belong to legal matter "${legalMatterId}".`,
        };
      }
      return {
        ok: true,
        legalMatterId,
        draftTypeId: staticMatch.id,
        documentType: staticMatch.def.label,
        party1Label: staticMatch.def.party1Label,
        party2Label: staticMatch.def.party2Label ?? null,
        structure: staticMatch.def.structure,
        dynamicDocumentKey: null,
        dynamicDocument: null,
      };
    }

    const dynamicMatch = findDynamicDocumentByName(rawDocumentType);
    if (dynamicMatch) {
      const option = dynamicDraftOptionsById.get(`dynamic:${dynamicMatch.key}`);
      if (legalMatterId && option && option.matterId !== legalMatterId) {
        return {
          ok: false,
          error: `Draft type "${dynamicMatch.name}" does not belong to legal matter "${legalMatterId}".`,
        };
      }
      return {
        ok: true,
        legalMatterId: legalMatterId ?? option?.matterId ?? null,
        draftTypeId: `dynamic:${dynamicMatch.key}`,
        documentType: dynamicMatch.name,
        party1Label: 'Person/Organization 1',
        party2Label: 'Person/Organization 2',
        structure: dynamicMatch.templateSections,
        dynamicDocumentKey: dynamicMatch.key,
        dynamicDocument: dynamicMatch,
      };
    }

    return { ok: false, error: `Unsupported draft type: ${rawDocumentType}.` };
  }

  if (legalMatterId) {
    return {
      ok: false,
      error: `Please select a draft type for legal matter "${legalMatterId}".`,
    };
  }

  // Legacy default when callers omit matter/type entirely (e.g. backward-compatible API callers).
  const defaultDef = DRAFT_TYPES['legal-notice'];
  return {
    ok: true,
    legalMatterId: 'civil',
    draftTypeId: 'legal-notice',
    documentType: defaultDef.label,
    party1Label: defaultDef.party1Label,
    party2Label: defaultDef.party2Label ?? null,
    structure: defaultDef.structure,
    dynamicDocumentKey: null,
    dynamicDocument: null,
  };
}
