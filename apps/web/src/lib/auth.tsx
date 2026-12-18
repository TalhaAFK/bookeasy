'use client';

import type {
  AuthResponse,
  LoginInput,
  MeResponse,
  MembershipSummary,
  RegisterInput,
} from '@bookeasy/shared';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, use, useCallback, useEffect, useMemo, useState } from 'react';
import { api, refreshAccessToken, setAccessToken, setSessionExpiredHandler } from './api';

type AuthState =
  { status: 'loading' } | { status: 'anonymous' } | { status: 'authenticated'; me: MeResponse };

/** Remembers the chosen business per browser, so a reload opens the same one. */
const SELECTED_BUSINESS_KEY = 'bookeasy.business';

interface AuthContextValue {
  state: AuthState;
  /**
   * The business the dashboard works on: the one chosen in the switcher, or the user's first
   * business (oldest membership) if none was chosen or it's no longer theirs.
   */
  membership: MembershipSummary | null;
  selectBusiness(businessId: string): void;
  login(input: LoginInput): Promise<void>;
  register(input: RegisterInput): Promise<void>;
  logout(): Promise<void>;
  reloadMe(): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    typeof window === 'undefined' ? null : localStorage.getItem(SELECTED_BUSINESS_KEY),
  );

  const selectBusiness = useCallback((businessId: string) => {
    localStorage.setItem(SELECTED_BUSINESS_KEY, businessId);
    setSelectedId(businessId);
  }, []);

  const reloadMe = useCallback(async () => {
    const me = await api<MeResponse>('/auth/me');
    setState({ status: 'authenticated', me });
  }, []);

  const signOutLocally = useCallback(() => {
    setAccessToken(null);
    queryClient.clear();
    setState({ status: 'anonymous' });
  }, [queryClient]);

  // On page load the access token is gone (it was only in memory); the httpOnly refresh
  // cookie, if present, silently restores the session.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const token = await refreshAccessToken();
      if (cancelled) return;
      if (!token) return setState({ status: 'anonymous' });
      try {
        await reloadMe();
      } catch {
        if (!cancelled) setState({ status: 'anonymous' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadMe]);

  useEffect(() => {
    setSessionExpiredHandler(signOutLocally);
    return () => setSessionExpiredHandler(null);
  }, [signOutLocally]);

  const startSession = useCallback(
    async (path: string, body: LoginInput | RegisterInput) => {
      const res = await api<AuthResponse>(path, { method: 'POST', body });
      setAccessToken(res.accessToken);
      await reloadMe();
    },
    [reloadMe],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      membership:
        state.status === 'authenticated'
          ? (state.me.memberships.find((m) => m.business.id === selectedId) ??
            state.me.memberships[0] ??
            null)
          : null,
      selectBusiness,
      login: (input) => startSession('/auth/login', input),
      register: (input) => startSession('/auth/register', input),
      logout: async () => {
        await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
        signOutLocally();
      },
      reloadMe,
    }),
    [state, selectedId, selectBusiness, startSession, signOutLocally, reloadMe],
  );

  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthContextValue {
  const context = use(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}

/** For dashboard pages, which only render once a business is selected (see DashboardShell). */
export function useBusiness(): MembershipSummary['business'] & { isOwner: boolean } {
  const { membership } = useAuth();
  if (!membership) throw new Error('useBusiness used outside a business context');
  return { ...membership.business, isOwner: membership.role === 'OWNER' };
}
