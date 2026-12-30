'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Building2, Check, ChevronDown, Plus, User } from 'lucide-react';
import { useApp } from '../context/AppContext';

export default function WorkspaceSelector() {
  const router = useRouter();
  const { firmWorkspaces, activeWorkspace, activeFirm, switchWorkspace, profile, isFirmOnly } = useApp();
  const [open, setOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  // Personal-only users without firm memberships or firm track should not see Firm workspace UI chrome
  if (firmWorkspaces.length === 0 && profile?.account_track !== 'firm') {
    return null;
  }

  const currentLabel = activeFirm ? activeFirm.orgName : 'Personal Edition';

  const handleSwitch = async (orgId: string | null) => {
    setSwitching(true);
    setOpen(false);
    try {
      await switchWorkspace(orgId);
      router.push(orgId ? '/firm/dashboard' : '/dashboard');
    } catch (error) {
      console.error('Workspace switch error:', error);
    } finally {
      setSwitching(false);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        disabled={switching}
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[#d1e0f5] bg-[#f8fbff] px-2.5 py-1.5 text-xs sm:text-sm font-medium text-[#142d57] hover:border-[#1d4ed8] transition-colors cursor-pointer max-w-[180px]"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {activeFirm ? (
          <Building2 className="w-3.5 h-3.5 text-[#1d4ed8] shrink-0" />
        ) : (
          <User className="w-3.5 h-3.5 text-[#1d4ed8] shrink-0" />
        )}
        <span className="truncate">{switching ? 'Switching…' : currentLabel}</span>
        <ChevronDown className="w-3.5 h-3.5 text-[#526b91] shrink-0" />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-64 rounded-lg border border-[#d1e0f5] bg-white py-1.5 shadow-sm z-[70]"
        >
          <div className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#526b91]">
            Workspaces
          </div>

          {!isFirmOnly && (
            <>
              <button
                type="button"
                onClick={() => handleSwitch(null)}
                className="w-full px-3 py-2 text-left text-sm text-[#142d57] hover:bg-[#eff6ff] flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <User className="w-4 h-4 text-[#1d4ed8] shrink-0" />
                  <span className="truncate">Personal Edition</span>
                </span>
                {activeWorkspace.type === 'personal' && (
                  <Check className="w-4 h-4 text-[#1d4ed8] shrink-0" />
                )}
              </button>

              {firmWorkspaces.length > 0 && (
                <div className="my-1 border-t border-[#e5eefb]" />
              )}
            </>
          )}

          {firmWorkspaces.map((firm) => {
            const isSelected = activeWorkspace.type === 'firm' && activeWorkspace.orgId === firm.orgId;
            return (
              <button
                key={firm.orgId}
                type="button"
                onClick={() => handleSwitch(firm.orgId)}
                className="w-full px-3 py-2 text-left text-sm text-[#142d57] hover:bg-[#eff6ff] flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="min-w-0">
                  <span className="flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-[#1d4ed8] shrink-0" />
                    <span className="truncate font-medium">{firm.orgName}</span>
                  </span>
                  <span className="block pl-6 text-[11px] text-[#526b91] truncate">
                    {firm.roleName}
                  </span>
                </span>
                {isSelected && <Check className="w-4 h-4 text-[#1d4ed8] shrink-0" />}
              </button>
            );
          })}

          <div className="my-1 border-t border-[#e5eefb]" />

          <button
            type="button"
            onClick={() => {
              setOpen(false);
              router.push('/firm/onboarding');
            }}
            className="w-full px-3 py-2 text-left text-sm text-[#1d4ed8] hover:bg-[#eff6ff] flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>Create or Join Firm</span>
          </button>
        </div>
      )}
    </div>
  );
}
