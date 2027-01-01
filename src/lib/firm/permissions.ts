export const FIRM_PERMISSIONS = [
  // Clients
  'clients.view',
  'clients.create',
  'clients.edit',
  'clients.archive',
  // Matters
  'matters.view',
  'matters.create',
  'matters.edit',
  'matters.assign',
  'matters.close',
  // Drafts
  'drafts.view',
  'drafts.generate',
  'drafts.edit',
  'drafts.review',
  'drafts.approve',
  'drafts.finalize',
  // Documents
  'documents.view',
  'documents.upload',
  'documents.download',
  'documents.delete',
  // Hearings
  'hearings.view',
  'hearings.create',
  'hearings.edit',
  'hearings.delete',
  // Tasks
  'tasks.view',
  'tasks.create',
  'tasks.assign',
  'tasks.edit',
  'tasks.delete',
  // Client Billing & Invoicing
  'billing.view',
  'billing.create',
  'billing.manage',
  'payments.record',
  // Team
  'firm.members.view',
  'firm.members.manage',
  'firm.roles.manage',
  // Administration
  'firm.settings.manage',
  'firm.ai.manage',
  'firm.audit.view',
  'firm.subscription.manage',
] as const;

export type FirmPermission = (typeof FIRM_PERMISSIONS)[number];

export type DefaultRoleDefinition = {
  slug: string;
  name: string;
  description: string;
  hierarchyRank: number;
  isDefault?: boolean;
  permissions: readonly FirmPermission[];
};

export const DEFAULT_FIRM_ROLES: readonly DefaultRoleDefinition[] = [
  {
    slug: 'firm_owner',
    name: 'Firm Owner',
    description: 'Organization administration, subscription management, and team governance',
    hierarchyRank: 10,
    permissions: [
      'clients.view', 'clients.create', 'clients.edit', 'clients.archive',
      'matters.view', 'matters.create', 'matters.edit', 'matters.assign', 'matters.close',
      'drafts.view', 'drafts.generate', 'drafts.edit', 'drafts.review', 'drafts.approve', 'drafts.finalize',
      'documents.view', 'documents.upload', 'documents.download', 'documents.delete',
      'hearings.view', 'hearings.create', 'hearings.edit', 'hearings.delete',
      'tasks.view', 'tasks.create', 'tasks.assign', 'tasks.edit', 'tasks.delete',
      'billing.view', 'billing.create', 'billing.manage', 'payments.record',
      'firm.members.view', 'firm.members.manage', 'firm.roles.manage',
      'firm.settings.manage', 'firm.ai.manage', 'firm.audit.view', 'firm.subscription.manage',
    ],
  },
  {
    slug: 'managing_partner',
    name: 'Managing Partner',
    description: 'Broad operational and legal practice leadership across firm workflows',
    hierarchyRank: 20,
    permissions: [
      'clients.view', 'clients.create', 'clients.edit', 'clients.archive',
      'matters.view', 'matters.create', 'matters.edit', 'matters.assign', 'matters.close',
      'drafts.view', 'drafts.generate', 'drafts.edit', 'drafts.review', 'drafts.approve', 'drafts.finalize',
      'documents.view', 'documents.upload', 'documents.download', 'documents.delete',
      'hearings.view', 'hearings.create', 'hearings.edit', 'hearings.delete',
      'tasks.view', 'tasks.create', 'tasks.assign', 'tasks.edit', 'tasks.delete',
      'billing.view', 'billing.create', 'billing.manage', 'payments.record',
      'firm.members.view', 'firm.members.manage', 'firm.ai.manage', 'firm.audit.view',
    ],
  },
  {
    slug: 'partner',
    name: 'Partner',
    description: 'Lead assigned matters, client management, draft review, and approvals',
    hierarchyRank: 30,
    permissions: [
      'clients.view', 'clients.create', 'clients.edit',
      'matters.view', 'matters.create', 'matters.edit', 'matters.assign', 'matters.close',
      'drafts.view', 'drafts.generate', 'drafts.edit', 'drafts.review', 'drafts.approve', 'drafts.finalize',
      'documents.view', 'documents.upload', 'documents.download',
      'hearings.view', 'hearings.create', 'hearings.edit',
      'tasks.view', 'tasks.create', 'tasks.assign', 'tasks.edit',
      'billing.view', 'billing.create',
      'firm.members.view', 'firm.ai.manage',
    ],
  },
  {
    slug: 'senior_advocate',
    name: 'Senior Advocate',
    description: 'Handle assigned matters, draft review, and approvals according to policy',
    hierarchyRank: 40,
    permissions: [
      'clients.view',
      'matters.view', 'matters.edit', 'matters.assign',
      'drafts.view', 'drafts.generate', 'drafts.edit', 'drafts.review', 'drafts.approve',
      'documents.view', 'documents.upload', 'documents.download',
      'hearings.view', 'hearings.create', 'hearings.edit',
      'tasks.view', 'tasks.create', 'tasks.assign', 'tasks.edit',
      'firm.members.view',
    ],
  },
  {
    slug: 'associate_advocate',
    name: 'Associate Advocate',
    description: 'Drafting, assigned matters, hearings, tasks, and document operations',
    hierarchyRank: 50,
    isDefault: true,
    permissions: [
      'clients.view',
      'matters.view', 'matters.create', 'matters.edit',
      'drafts.view', 'drafts.generate', 'drafts.edit',
      'documents.view', 'documents.upload', 'documents.download',
      'hearings.view', 'hearings.create', 'hearings.edit',
      'tasks.view', 'tasks.create', 'tasks.edit',
      'firm.members.view',
    ],
  },
  {
    slug: 'junior_advocate',
    name: 'Junior Advocate',
    description: 'Restricted matter access, drafting, and permitted tasks without approval rights',
    hierarchyRank: 60,
    permissions: [
      'clients.view',
      'matters.view',
      'drafts.view', 'drafts.generate', 'drafts.edit',
      'documents.view', 'documents.upload',
      'hearings.view',
      'tasks.view', 'tasks.create', 'tasks.edit',
    ],
  },
  {
    slug: 'paralegal',
    name: 'Paralegal / Legal Assistant',
    description: 'Assigned operational tasks and permitted document operations',
    hierarchyRank: 70,
    permissions: [
      'clients.view',
      'matters.view',
      'documents.view', 'documents.upload', 'documents.download',
      'hearings.view', 'hearings.create',
      'tasks.view', 'tasks.create', 'tasks.edit',
    ],
  },
  {
    slug: 'clerk',
    name: 'Clerk',
    description: 'Limited court scheduling and administrative task access',
    hierarchyRank: 80,
    permissions: [
      'matters.view',
      'documents.view',
      'hearings.view', 'hearings.create', 'hearings.edit',
      'tasks.view', 'tasks.edit',
    ],
  },
  {
    slug: 'receptionist',
    name: 'Receptionist',
    description: 'Permitted client contact intake and appointment scheduling only',
    hierarchyRank: 90,
    permissions: [
      'clients.view', 'clients.create',
      'hearings.view',
      'tasks.view',
    ],
  },
  {
    slug: 'finance_accountant',
    name: 'Finance / Accountant',
    description: 'Invoices, client payments, and billing records without legal draft access',
    hierarchyRank: 100,
    permissions: [
      'clients.view',
      'billing.view', 'billing.create', 'billing.manage', 'payments.record',
    ],
  },
];

const roleDefaultsMap = new Map<string, readonly FirmPermission[]>(
  DEFAULT_FIRM_ROLES.map((r) => [r.slug, r.permissions]),
);

export function getDefaultPermissionsForRoleSlug(slug?: string | null): readonly FirmPermission[] {
  const normalized = String(slug || '').trim().toLowerCase();
  if (normalized === 'owner' || normalized === 'admin') {
    return roleDefaultsMap.get('firm_owner') ?? [];
  }
  if (normalized === 'member') {
    return roleDefaultsMap.get('associate_advocate') ?? [];
  }
  return roleDefaultsMap.get(normalized) ?? [];
}

export function isValidFirmPermission(value: string): value is FirmPermission {
  return (FIRM_PERMISSIONS as readonly string[]).includes(value);
}

/**
 * Pure policy check for matter visibility scope & ethical walls, independent of
 * whether the caller holds `matters.view`. Used when filtering child records
 * (hearings, tasks, documents, drafts, knowledge sources, invoices) for roles
 * like Clerk, Receptionist, or Finance.
 */
export function canAccessMatterScope(params: {
  userId: string;
  matter: {
    id: string;
    access_scope?: string | null;
    created_by?: string | null;
    user_id?: string | null;
    assigned_partner?: string | null;
  };
  isExplicitMember: boolean;
  isEthicallyWalled: boolean;
}): boolean {
  if (params.isEthicallyWalled) {
    return false;
  }

  const scope = params.matter.access_scope || 'all_firm';
  if (scope === 'restricted' || scope === 'assigned_only') {
    return (
      params.isExplicitMember ||
      params.matter.created_by === params.userId ||
      params.matter.assigned_partner === params.userId
    );
  }

  return true;
}

/**
 * Pure policy check determining whether a member can see a specific matter.
 * Notably enforces ethical walls and restricted matters even for Firm Owners.
 */
export function canAccessFirmMatter(params: {
  userId: string;
  permissions: readonly string[];
  matter: {
    id: string;
    access_scope?: string | null;
    created_by?: string | null;
    user_id?: string | null;
    assigned_partner?: string | null;
  };
  isExplicitMember: boolean;
  isEthicallyWalled: boolean;
}): boolean {
  if (!params.permissions.includes('matters.view')) {
    return false;
  }
  return canAccessMatterScope(params);
}
