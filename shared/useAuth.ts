import { useQuery } from "@tanstack/react-query";
import { queryClient, getApiBaseUrl } from "./api";
import type { UserWithRole } from "./schema";
import { fetchAuthUser, shouldRetryAuthCheck, authCheckRetryDelay } from "./authUser";

export function useAuth() {
  const baseUrl = getApiBaseUrl();

  // Only a 401 resolves to null (signed out). Any other failure — a 5xx from a
  // database blip, a network error while a laptop wakes — throws inside
  // fetchAuthUser, so React Query keeps the last good user in `data` and
  // retries with backoff instead of sending the user to the login page.
  const { data: user, isLoading, error, isError, refetch } = useQuery<UserWithRole | null>({
    queryKey: ['/api/auth/user'],
    queryFn: ({ queryKey }) =>
      fetchAuthUser<UserWithRole>({
        baseUrl,
        previous: queryClient.getQueryData<UserWithRole | null>(queryKey),
      }),
    retry: shouldRetryAuthCheck,
    retryDelay: authCheckRetryDelay,
    staleTime: 5 * 60 * 1000, // Consider fresh for 5 minutes
    gcTime: Infinity,
    refetchOnMount: false, // Don't refetch on every component mount
    refetchOnWindowFocus: false, // Don't refetch on every tab focus
    refetchOnReconnect: true, // Re-check on reconnect; a failure here keeps the user
  });

  const logout = async () => {
    try {
      // Clear auth cache first
      queryClient.setQueryData(['/api/auth/user'], null);
      
      // For mobile, navigate to login screen instead of redirecting
      if (import.meta.env.VITE_API_BASE_URL) {
        // Mobile: just clear the cache and let the app handle navigation
        return;
      }
      
      // Web: Redirect to Replit Auth logout (GET endpoint)
      window.location.href = '/api/logout';
    } catch (error) {
      console.error('Logout error:', error);
      queryClient.setQueryData(['/api/auth/user'], null);
      
      if (!import.meta.env.VITE_API_BASE_URL) {
        window.location.href = '/';
      }
    }
  };

  return {
    user: user ?? null,
    isLoading,
    // Stays true while the last good user is cached, even if a re-check fails.
    isAuthenticated: !!user,
    error,
    /**
     * True when the sign-in check could not be completed and there is no
     * cached user to fall back on (first load while the server or network is
     * down). Show "can't connect, retry" — NOT the login page.
     */
    isAuthCheckUnavailable: isError && user === undefined,
    retryAuthCheck: () => refetch(),
    logout,
  };
}
