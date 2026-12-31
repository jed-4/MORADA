import { QueryClient, QueryFunction } from "@tanstack/react-query";
import { JOB_NUMBER_REQUIRED, JOB_NUMBER_REQUIRED_EVENT } from "./documentNumbers";

/**
 * Get the API base URL
 * - Web app: uses relative URLs (same domain)
 * - Mobile app: uses environment variable pointing to backend server
 */
export function getApiBaseUrl(): string {
  // Mobile apps will set VITE_API_BASE_URL to point to backend
  // Web app leaves it undefined to use relative URLs
  return import.meta.env.VITE_API_BASE_URL || "";
}

async function throwIfResNotOk(res: Response, isSave = false) {
  if (!res.ok) {
    const text = (await res.text()) || res.statusText;
    // Attempt to parse the body as JSON so callers can read structured fields
    // (e.g. error.payload.attachment) without re-fetching. Falls back to the
    // raw string if the body wasn't JSON.
    let payload: any = undefined;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = undefined;
      }
    }
    const messageFromBody =
      payload && typeof payload === "object" && typeof payload.error === "string"
        ? payload.error
        : (payload && typeof payload === "object" && typeof payload.message === "string"
          ? payload.message
          : text);
    // A "Validation failed" body carries the actual reason in `details`, and
    // every caller showed only the bare `error`, so the user saw
    // "400: Validation failed" while the server was naming the offending
    // field. Append it here so every form benefits. Limited to validation
    // errors deliberately: `details` on a 500 is the raw exception message and
    // does not belong in the UI.
    const detailsFromBody =
      payload &&
      typeof payload === "object" &&
      payload.error === "Validation failed" &&
      typeof payload.details === "string" &&
      payload.details.trim()
        ? ` — ${payload.details.trim()}`
        : "";
    const err = new Error(`${res.status}: ${messageFromBody}${detailsFromBody}`) as Error & {
      status?: number;
      payload?: any;
      body?: string;
    };
    err.status = res.status;
    err.payload = payload;
    err.body = text;
    // A document can't be numbered without the project's job number. Every
    // create flow gets the same prompt; previews (GETs) say it in the form.
    const block = payload?.code === JOB_NUMBER_REQUIRED ? payload : payload?.details;
    if (isSave && block?.code === JOB_NUMBER_REQUIRED && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(JOB_NUMBER_REQUIRED_EVENT, {
        detail: { projectId: block.projectId, projectName: block.projectName ?? null },
      }));
    }
    // "View as client" ran out its 30 minutes (server/impersonationPolicy.ts).
    // The server has already put the staff session back; this page was built
    // as the client, so reload it rather than mix the two.
    if (
      res.status === 409 &&
      payload?.error === "view_as_client_ended" &&
      typeof window !== "undefined" &&
      !(window as any).__viewAsClientReloading
    ) {
      (window as any).__viewAsClientReloading = true;
      // Tell the other open tabs too (same channel as ImpersonationBanner).
      try {
        const ch = new BroadcastChannel("morada-view-as-client");
        ch.postMessage({ from: "api-409" });
        ch.close();
      } catch {
        /* older browsers: they reload on their own 409 or timer */
      }
      window.location.reload();
    }
    throw err;
  }
}

export async function apiRequest(
  url: string,
  method: string,
  data?: unknown | undefined,
  extraHeaders?: Record<string, string>,
  /** Let it finish even if the page is closed while it's on its way. */
  options?: { keepalive?: boolean },
): Promise<any> {
  const baseUrl = getApiBaseUrl();
  const fullUrl = `${baseUrl}${url}`;
  
  const res = await fetch(fullUrl, {
    method,
    headers: { ...(data ? { "Content-Type": "application/json" } : {}), ...(extraHeaders ?? {}) },
    body: data ? JSON.stringify(data) : undefined,
    credentials: "include",
    ...(options?.keepalive ? { keepalive: true } : {}),
  });

  await throwIfResNotOk(res, method.toUpperCase() !== "GET");
  
  // Handle 204 No Content responses (e.g., successful DELETE)
  if (res.status === 204) {
    return null;
  }
  
  return await res.json();
}

type UnauthorizedBehavior = "returnNull" | "throw";
export const getQueryFn: <T>(options: {
  on401: UnauthorizedBehavior;
}) => QueryFunction<T> =
  ({ on401: unauthorizedBehavior }) =>
  async ({ queryKey }) => {
    const baseUrl = getApiBaseUrl();
    const fullUrl = `${baseUrl}${queryKey.join("/")}`;
    
    const res = await fetch(fullUrl, {
      credentials: "include",
    });

    if (unauthorizedBehavior === "returnNull" && res.status === 401) {
      return null;
    }

    await throwIfResNotOk(res);
    return await res.json();
  };

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      refetchInterval: false,
      refetchOnWindowFocus: false,
      staleTime: Infinity,
      retry: false,
    },
    mutations: {
      retry: false,
    },
  },
});
