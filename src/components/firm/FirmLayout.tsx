'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  BarChart3,
  BookOpen,
  Briefcase,
  Building2,
  Calendar,
  CheckSquare,
  CreditCard,
  FileText,
  FolderOpen,
  LayoutDashboard,
  Menu,
  Scale,
  Settings,
  Users,
  X,
} from 'lucide-react';
import { Protected } from '../RouteGuard';
import { useApp } from '../../context/AppContext';
import WorkspaceSelector from '../WorkspaceSelector';
import NotificationBell from '../NotificationBell';

const FIRM_NAV_ITEMS: Array<{
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  permission?: string;
}> = [
  { href: '/firm/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/firm/clients', label: 'Clients', icon: Users, permission: 'clients.view' },
  { href: '/firm/matters', label: 'Matters', icon: Briefcase, permission: 'matters.view' },
  { href: '/firm/drafting', label: 'AI Drafting', icon: FileText, permission: 'drafts.view' },
  { href: '/firm/hearings', label: 'Hearings', icon: Calendar, permission: 'hearings.view' },
  { href: '/firm/tasks', label: 'Tasks', icon: CheckSquare, permission: 'tasks.view' },
  { href: '/firm/documents', label: 'Documents', icon: FolderOpen, permission: 'documents.view' },
  { href: '/firm/library', label: 'Firm AI Library', icon: BookOpen, permission: 'drafts.view' },
  { href: '/firm/team', label: 'Team', icon: Scale, permission: 'firm.members.view' },
  { href: '/firm/billing', label: 'Billing', icon: CreditCard, permission: 'billing.view' },
  { href: '/firm/reports', label: 'Reports', icon: BarChart3 },
  { href: '/firm/settings', label: 'Firm Settings', icon: Settings },
];

function FirmShell({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    session,
    profile,
    accountLoading,
    isFirmOnly,
    firmWorkspaces,
    activeFirm,
    hasFirmPermission,
    switchWorkspace,
  } = useApp();
  const [mobileOpen, setMobileOpen] = useState(false);

  // If user directly visits /firm/* while activeWorkspace is 'personal' but they belong to a firm,
  // switch into their first firm workspace automatically; if they belong to no firms, prompt onboarding.
  useEffect(() => {
    if (accountLoading || !session) return;
    if (!activeFirm && firmWorkspaces.length > 0) {
      switchWorkspace(firmWorkspaces[0].orgId).catch(() => {});
    }
  }, [accountLoading, session, activeFirm, firmWorkspaces, switchWorkspace]);

  if (!accountLoading && firmWorkspaces.length === 0) {
    return (
      <div className="firm-modern-ui min-h-screen bg-[#f8fbff] flex items-center justify-center px-4 py-12 text-[#142d57]">
        <div className="keep-box max-w-md w-full rounded-xl border border-[#d1e0f5] bg-white p-6 text-center space-y-4">
          <div className="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-[#e8f0fe] text-[#1d4ed8] mx-auto">
            <Building2 className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-semibold">No Active Firm Workspace</h1>
          <p className="text-sm text-[#526b91]">
            You do not currently belong to a Draftee Firm workspace. Create a new law firm or accept an invitation to continue.
          </p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center pt-2">
            <Link
              href="/firm/onboarding"
              className="rounded-lg bg-[#1d4ed8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1e40af]"
            >
              Create or Join Firm
            </Link>
            {!isFirmOnly && (
              <button
                type="button"
                onClick={() => router.push('/dashboard')}
                className="rounded-lg border border-[#d1e0f5] px-4 py-2 text-sm font-medium text-[#142d57] hover:bg-[#f8fbff] cursor-pointer"
              >
                Go to Personal Edition
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const visibleNavItems = FIRM_NAV_ITEMS.filter(
    (item) => !item.permission || hasFirmPermission(item.permission),
  );

  const memberName =
    profile?.advocate_name?.trim() ||
    profile?.full_name?.trim() ||
    session?.user?.email?.split('@')[0] ||
    'Member';

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0f2347] text-white">
      <div className="px-4 py-4 border-b border-white/10 flex items-center justify-between gap-2">
        <Link href="/firm/dashboard" className="flex items-center gap-2.5 min-w-0">
          {activeFirm?.logoUrl ? (
            <img
              src={activeFirm.logoUrl}
              alt={activeFirm.orgName}
              className="h-8 w-8 rounded-md object-cover bg-white shrink-0"
            />
          ) : (
            <div className="h-8 w-8 rounded-md bg-[#1d4ed8] flex items-center justify-center shrink-0 font-semibold text-sm">
              {(activeFirm?.orgName || 'F').slice(0, 1).toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <p className="text-sm font-semibold truncate">
              {activeFirm?.orgName || 'Draftee Firm'}
            </p>
            <p className="text-[11px] text-blue-200 truncate">
              {activeFirm?.roleName || 'Firm Workspace'}
            </p>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1 text-blue-200 hover:text-white cursor-pointer"
          aria-label="Close navigation"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {visibleNavItems.map((item) => {
          const Icon = item.icon;
          const isActive = pathname === item.href || pathname?.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-[#1d4ed8] text-white'
                  : 'text-blue-100/80 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="p-3 border-t border-white/10 text-xs text-blue-100/80 space-y-2">
        <div className="flex items-center justify-between gap-2 px-1">
          <span className="truncate font-medium text-white">{memberName}</span>
          <Link href="/settings" className="text-blue-200 hover:text-white underline shrink-0">
            Account
          </Link>
        </div>
        <Link
          href="/firm/pricing"
          className="block w-full text-center rounded-lg border border-white/20 py-1.5 text-xs font-medium text-white hover:bg-white/10"
        >
          Firm Plan & Billing
        </Link>
      </div>
    </div>
  );

  return (
    <div className="firm-modern-ui min-h-screen bg-[#f8fbff] text-[#142d57] flex overflow-x-clip">
      {/* Desktop persistent sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 h-full shadow-xl z-10">{sidebarContent}</div>
          <div
            className="flex-1 bg-black/40"
            onClick={() => setMobileOpen(false)}
          />
        </div>
      )}

      {/* Main area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 bg-white border-b border-[#d1e0f5] px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 rounded-md border border-[#d1e0f5] text-[#142d57] cursor-pointer"
              aria-label="Open firm menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <p className="text-sm sm:text-base font-semibold text-[#142d57] truncate">
                {title}
              </p>
              {subtitle && (
                <p className="hidden sm:block text-xs text-[#526b91] truncate">
                  {subtitle}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <WorkspaceSelector />
            <NotificationBell />
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 py-5 sm:py-6 pb-[max(2.5rem,env(safe-area-inset-bottom))] max-w-7xl w-full mx-auto min-w-0">
          {actions && (
            <div className="mb-5 flex flex-wrap items-center justify-start sm:justify-end gap-2">
              {actions}
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}

export default function FirmLayout(props: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Protected>
      <FirmShell {...props} />
    </Protected>
  );
}
