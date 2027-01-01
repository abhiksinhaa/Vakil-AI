export type PostAuthDestination =
  | 'loading'
  | 'error'
  | '/login'
  | '/welcome'
  | '/firm/dashboard'
  | '/firm/onboarding'
  | '/dashboard';

export type WorkspaceRoutingState = {
  authLoading: boolean;
  hasSession: boolean;
  accountLoading: boolean;
  workspacesLoaded: boolean;
  workspacesError: string | null;
  needsOnboarding: boolean;
  isFirmOnly: boolean;
  activeWorkspaceType: 'personal' | 'firm';
  firmCount: number;
};

export function resolveWorkspaceHomePath(state: {
  needsOnboarding?: boolean;
  isFirmOnly: boolean;
  activeWorkspaceType: 'personal' | 'firm';
  firmCount: number;
}): '/welcome' | '/firm/dashboard' | '/firm/onboarding' | '/dashboard' {
  if (state.needsOnboarding) return '/welcome';
  if (state.isFirmOnly || state.activeWorkspaceType === 'firm') {
    return state.firmCount > 0 ? '/firm/dashboard' : '/firm/onboarding';
  }
  return '/dashboard';
}

export function resolvePostAuthDestination(state: WorkspaceRoutingState): PostAuthDestination {
  if (state.authLoading) return 'loading';
  if (!state.hasSession) return '/login';
  if (state.workspacesError) return 'error';
  if (state.accountLoading || !state.workspacesLoaded) return 'loading';
  return resolveWorkspaceHomePath({
    needsOnboarding: state.needsOnboarding,
    isFirmOnly: state.isFirmOnly,
    activeWorkspaceType: state.activeWorkspaceType,
    firmCount: state.firmCount,
  });
}

export function canAccessFirmNavigation(state: {
  accountTrack?: string | null;
  firmCount: number;
  orgId?: string | null;
}): boolean {
  return (
    state.accountTrack === 'firm' ||
    state.firmCount > 0 ||
    Boolean(state.orgId)
  );
}
