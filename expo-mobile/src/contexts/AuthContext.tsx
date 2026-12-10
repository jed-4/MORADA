import { createContext, useContext, useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { apiRequest, apiFetch, loadSession, saveSession, clearSession, getSessionId, setUnauthorizedHandler } from '../services/api';
import { registerForPushNotifications, unregisterPushNotifications } from '../services/pushNotifications';
import { startSyncService, stopSyncService } from '../services/syncService';
import { connectSocket, disconnectSocket } from '../services/socket';
import { clearCachedSelections } from '../services/selectionsOffline';
import { clearWidgets } from '../services/widgetSnapshot';
import { endClockActivityOnLogout } from '../services/liveActivity';
import { clearCache } from '../services/cache';
import { saveSessionUser, loadSessionUser, clearSessionUser } from '../services/sessionUser';
import { forgetLocalOwner, setActiveUserId, switchLocalOwner } from '../services/localOwner';
import { adoptUntaggedActions, removeActionsOf, syncQueue } from '../services/offlineQueue';
import { writeActiveTimesheet } from '../services/activeTimesheet';
import { clearUnsentMessages } from '../lib/unsentMessages';
import { isSignedOutError } from '../lib/authCheck';

/** Opening the app: how long to wait for the server when the user is stored. */
const LAUNCH_WAIT_MS = 3000;
/** Signed in from the stored copy: how often to try for a fresh one. */
const RECHECK_MS = 30_000;
/** Signing out: how long unsent changes get to go first. */
const LOGOUT_DRAIN_MS = 6000;

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * The server says this session is over. Only a 401 (#545): a 403, a 5xx or a
 * dropped connection says nothing about the session.
 */
const isSessionOver = isSignedOutError;

interface User {
  id: string;
  email: string;
  fullName?: string;
  firstName?: string;
  lastName?: string;
  companyId?: string;
  companyNickname?: string;
  role?: string;
  roleId?: string;
  roleName?: string;
  userCategory?: string;
  profileImageUrl?: string;
  /**
   * Permission key -> allowed actions, and the admin bypass flag. Both are
   * returned by GET /api/auth/user and mirror the web client; see
   * usePermission in ../lib/usePermission.
   */
  effectivePermissions?: Record<string, string[]>;
  isAdminLike?: boolean;
}

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  /** Signed in from the saved session, with nothing typed: the app lock still applies. */
  restored: boolean;
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  loginWithSession: (sessionId: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  deleteAccount: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // There is a session, but the server hasn't confirmed the user this launch.
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const signedInRef = useRef<string | null>(null);
  const [restored, setRestored] = useState(false);

  /** Sign this person in with the current session. `fresh` = straight from the server. */
  const enter = useCallback(async (userData: User, sid: string, fresh: boolean) => {
    if (signedInRef.current !== userData.id) {
      clearCache();
      // Whose local data this is, before any screen can show or send it.
      await switchLocalOwner(userData.id).catch(e => console.warn('Local owner:', e));
      await adoptUntaggedActions(userData.id).catch(e => console.warn('Queue owner:', e));
    }
    if (getSessionId() !== sid) return; // signed out meanwhile
    if (!fresh && signedInRef.current) return; // the server's answer came first
    signedInRef.current = userData.id;
    setActiveUserId(userData.id);
    setUser(userData);
    setNeedsRefresh(!fresh);
    startSyncService();
    connectSocket();
    if (fresh) {
      saveSessionUser(sid, userData);
      registerForPushNotifications();
    }
  }, []);

  /** Back to the login screen, with nothing of this person's left to see. */
  const endSession = useCallback(async () => {
    signedInRef.current = null;
    setActiveUserId(null);
    stopSyncService();
    disconnectSocket();
    clearCache();
    clearUnsentMessages();
    clearWidgets();
    endClockActivityOnLogout();
    setNeedsRefresh(false);
    setUser(null);
    await Promise.all([clearSession(), clearSessionUser()]);
  }, []);

  // Only the server saying the session is over signs anyone out. With no
  // signal the person stays in and this is tried again (see below).
  const refreshUser = useCallback(async () => {
    const sid = getSessionId();
    if (!sid) return;
    try {
      const userData = await apiFetch<User>('/api/auth/user');
      if (getSessionId() === sid) {
        if (!signedInRef.current) setRestored(true);
        await enter(userData, sid, true);
      }
    } catch (err) {
      if (getSessionId() !== sid) return;
      if (isSessionOver(err)) await endSession();
      else setNeedsRefresh(true);
    }
  }, [enter, endSession]);

  useEffect(() => {
    const init = async () => {
      await loadSession();
      const sid = getSessionId();
      if (sid) {
        const stored = await loadSessionUser<User>(sid);
        const fresh = refreshUser();
        if (stored) {
          // Bad signal: open with the stored copy, the fresh one follows.
          await Promise.race([fresh, wait(LAUNCH_WAIT_MS)]);
          if (getSessionId() === sid && !signedInRef.current) {
            setRestored(true);
            await enter(stored, sid, false);
          }
        } else {
          await fresh;
        }
      }
      setIsLoading(false);
    };
    init();
  }, [enter, refreshUser]);

  // Not confirmed yet: try again when signal returns, the app comes to the
  // front, or after a while (a server restart looks like neither). With no
  // stored user this is also what gets the login screen out of the way.
  useEffect(() => {
    if (!needsRefresh) return;
    let busy = false;
    const retry = async () => {
      if (busy) return;
      busy = true;
      await refreshUser();
      busy = false;
    };
    let wasOnline: boolean | null = null;
    const offNet = NetInfo.addEventListener(state => {
      const online = !!(state.isConnected && state.isInternetReachable !== false);
      if (online && wasOnline === false) retry();
      wasOnline = online;
    });
    const appState = AppState.addEventListener('change', state => { if (state === 'active') retry(); });
    const timer = setInterval(retry, RECHECK_MS);
    return () => {
      offNet();
      appState.remove();
      clearInterval(timer);
    };
  }, [needsRefresh, refreshUser]);

  // Expired/revoked session (401 on an authenticated request): clear local
  // state so the navigator returns to the login screen, instead of every
  // screen failing individually with generic errors. Unsent changes stay in
  // the offline queue under this person's name.
  useEffect(() => {
    setUnauthorizedHandler(() => { endSession(); });
    return () => setUnauthorizedHandler(null);
  }, [endSession]);

  const login = async (email: string, password: string) => {
    try {
      // apiRequest throws on non-2xx with the server's message.
      const response = await apiRequest('/api/auth/login', 'POST', { email, password });
      const data = await response.json();

      if (!data.sessionId) {
        return { success: false, error: 'Session not returned. Please try again.' };
      }

      await saveSession(data.sessionId);
      const userData = await apiFetch<User>('/api/auth/user');
      setRestored(false);
      await enter(userData, data.sessionId, true);
      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message || 'Network error. Check your connection.' };
    }
  };

  const loginWithSession = async (sid: string) => {
    try {
      await saveSession(sid);
      const userData = await apiFetch<User>('/api/auth/user');
      setRestored(false);
      await enter(userData, sid, true);
      return { success: true };
    } catch (error: any) {
      await clearSession();
      return { success: false, error: error.message || 'Session invalid. Please try again.' };
    }
  };

  const logout = async () => {
    stopSyncService();
    setNeedsRefresh(false);
    // Last chance for unsent changes. Anything left waits for this person's
    // next sign-in; nobody else can send or see it.
    await Promise.race([syncQueue(), wait(LOGOUT_DRAIN_MS)]).catch(() => {});
    setActiveUserId(null); // a drain still running stops after its current step
    disconnectSocket();
    // Unregister this device first, while the session is still valid.
    await unregisterPushNotifications();
    try {
      await apiRequest('/api/auth/logout', 'POST');
    } catch {}
    // The selections spec sheet is cached to disk so it works with no signal —
    // drop it on the way out so a shared site phone can't serve it to whoever
    // logs in next.
    await clearCachedSelections();
    await endSession();
  };

  // Permanently deletes the signed-in person's account (App Store guideline
  // 5.1.1(v)); see server/accountDeletion.ts for what is wiped and what stays.
  // Throws with the server's message (e.g. the only Owner must hand over
  // first) so the caller can show it. The server has already dropped this
  // device's push tokens and every session, so only local state is left.
  const deleteAccount = async () => {
    await apiRequest('/api/auth/delete-account', 'POST', { confirm: true });
    const id = signedInRef.current;
    await clearCachedSelections();
    await endSession();
    if (id) {
      // The account is gone: its unsent changes can never be sent.
      await Promise.all([removeActionsOf(id), forgetLocalOwner(id), writeActiveTimesheet(id, null)]).catch(() => {});
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        isAuthenticated: !!user,
        restored,
        login,
        loginWithSession,
        logout,
        deleteAccount,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
