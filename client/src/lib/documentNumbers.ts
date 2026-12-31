import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { JOB_NUMBER_REQUIRED, type DocumentType } from "@shared/documentNumbers";

export interface JobNumberBlock { projectId: string; projectName: string | null }

/** The project a save was refused for because it has no job number, if that's why. */
export function jobNumberBlock(err: unknown): JobNumberBlock | null {
  const payload = (err as any)?.payload;
  const body = payload?.code === JOB_NUMBER_REQUIRED ? payload : payload?.details;
  if (body?.code !== JOB_NUMBER_REQUIRED || !body.projectId) return null;
  return { projectId: body.projectId, projectName: body.projectName ?? null };
}

/** What the next document will be called. Only a preview: the number is taken on save. */
export function useNextNumber(type: DocumentType, projectId: string | null | undefined, enabled = true) {
  const q = useQuery<{ number: string | null }>({
    queryKey: ["/api/document-numbers/next", type, projectId || ""],
    queryFn: () => apiRequest(
      `/api/document-numbers/next?type=${type}${projectId ? `&projectId=${encodeURIComponent(projectId)}` : ""}`, "GET"),
    enabled,
    staleTime: 0,
    refetchOnMount: "always",
  });
  return { number: q.isError ? null : q.data?.number ?? null, blocked: q.isError ? jobNumberBlock(q.error) : null };
}

/** Checks a typed number as it is typed. `problem` is the sentence to show. */
export function useNumberCheck(type: DocumentType, value: string, id?: string | null) {
  const [asked, setAsked] = useState("");
  const typed = value.replace(/\s+/g, "");
  useEffect(() => {
    const t = setTimeout(() => setAsked(typed), 250);
    return () => clearTimeout(t);
  }, [typed]);
  const { data, isFetching, isError } = useQuery<{ ok: boolean; problem: string | null }>({
    queryKey: ["/api/document-numbers/check", type, asked, id ?? ""],
    queryFn: () => apiRequest(
      `/api/document-numbers/check?type=${type}&number=${encodeURIComponent(asked)}${id ? `&id=${id}` : ""}`, "GET"),
    enabled: !!asked,
    staleTime: 0,
    gcTime: 0,
  });
  const checking = !!typed && !isError && (typed !== asked || isFetching);
  return {
    checking,
    problem: !typed || checking ? null : data?.problem ?? null,
    // A failed check doesn't stop the save: the server checks again.
    ok: !!typed && !checking && (isError || !!data?.ok),
  };
}
