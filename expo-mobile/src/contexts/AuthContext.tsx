import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from 'react';
import { apiRequest, apiFetch, loadSession, saveSession, clearSession, getSessionId, setUnauthorizedHandler } from '../services/api';
import { registerForPushNotifications, unregisterPushNotifications } from '../services/pushNotifications';
import { startSyncService, stopSyncService } from '../services/syncService';
import { connectSocket, disconnectSocket } from '../services/socket';
import { clearCachedSelections } from '../services/selectionsOffline';
import { clearWidgets } from '../services/widgetSnapshot';
import { endClockActivityOnLogout } from '../services/liveActivity';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { isSignedOutError, withAuthRetry } from '../lib/authCheck';

// The last user /api/auth/user returned, so a launch with no signal (or while
// the server has a blip) opens the app instead of the login screen. Cleared
// on sign-out, account deletion and a real 401.
const LAST_USER_KEY = 'auth_last_user';
const saveLastUser = (u: unknown) => {
  AsyncStorage.setItem(LAST_USER_KEY, JSON.stringify(u)).catch(() => {});
};
const clearLastUser = () => AsyncStorage.removeItem(LAST_USER_KEY).catch(() => {});
async function loadLastUser<T>(): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(LAST_USER_KEY);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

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

  const refreshUser = useCallback(async () => {
    try {
      const userData = await apiFetch<User>('/api/auth/user');
      setUser(userData);
      saveLastUser(userData);
    } catch (err) {
      // Only a 401 means signed out. A network error or 5xx keeps the user we
      // already have — dropping to the login screen for a blip is the bug.
      if (isSignedOutError(err)) {
        clearLastUser();
        setUser(null);
      }
    }
  }, []);

  useEffect(() => {
    const init = async () => {
      await loadSession();
      if (getSessionId()) {
        let userData: User | null = null;
        try {
          userData = await withAuthRetry(() => apiFetch<User>('/api/auth/user'));
          saveLastUser(userData);
        } catch (err) {
          if (isSignedOutError(err)) {
            // The server says this session is gone: back to the login screen.
            await clearSession();
            await clearLastUser();
          } else {
            // No signal or a server blip. The session is probably fine, so
            // keep it and open the app as the last known user; the next
            // request that gets a real 401 still signs them out.
            userData = await loadLastUser<User>();
          }
        }
        if (userData) {
          setUser(userData);
          registerForPushNotifications();
          startSyncService();
          connectSocket();
        }
      }
      setIsLoading(false);
    };
    init();
  }, []);

  // Expired/revoked session (401 on an authenticated request): clear local
  // state so the navigator returns to the login screen, instead of every
  // screen failing individually with generic errors.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSession();
      stopSyncService();
      disconnectSocket();
      clearWidgets();
      endClockActivityOnLogout();
      clearLastUser();
      setUser(null);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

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
      setUser(userData);
      saveLastUser(userData);
      registerForPushNotifications();
      startSyncService();
      connectSocket();
      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message || 'Network error. Check your connection.' };
    }
  };

  const loginWithSession = async (sid: string) => {
    try {
      await saveSession(sid);
      const userData = await apiFetch<User>('/api/auth/user');
      setUser(userData);
      saveLastUser(userData);
      registerForPushNotifications();
      startSyncService();
      connectSocket();
      return { success: true };
    } catch (error: any) {
      await clearSession();
      return { success: false, error: error.message || 'Session invalid. Please try again.' };
    }
  };

  const logout = async () => {
    stopSyncService();
    disconnectSocket();
    // Unregister this device first, while the session is still valid.
    await unregisterPushNotifications();
    try {
      await apiRequest('/api/auth/logout', 'POST');
    } catch {}
    await clearSession();
    await clearLastUser();
    // The selections spec sheet is cached to disk so it works with no signal —
    // drop it on the way out so a shared site phone can't serve it to whoever
    // logs in next.
    await clearCachedSelections();
    // Home Screen widgets + Lock Screen timer: nothing of yours left behind.
    clearWidgets();
    endClockActivityOnLogout();
    setUser(null);
  };

  // Permanently deletes the signed-in person's account (App Store guideline
  // 5.1.1(v)); see server/accountDeletion.ts for what is wiped and what stays.
  // Throws with the server's message (e.g. the only Owner must hand over
  // first) so the caller can show it. The server has already dropped this
  // device's push tokens and every session, so only local state is left.
  const deleteAccount = async () => {
    await apiRequest('/api/auth/delete-account', 'POST', { confirm: true });
    stopSyncService();
    disconnectSocket();
    await clearSession();
    await clearLastUser();
    await clearCachedSelections();
    clearWidgets();
    endClockActivityOnLogout();
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        isAuthenticated: !!user,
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
