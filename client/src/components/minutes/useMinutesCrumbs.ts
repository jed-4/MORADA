import { useQuery } from "@tanstack/react-query";

type ProjectRow = {
  id: string;
  name: string;
  status?: string | null;
  currentSystemPhase?: string | null;
  constructionStage?: string | null;
  clientName?: string | null;
  location?: string | null;
};

/** The project a minute belongs to, from the cached project list. */
export function useMinuteProject(projectId: string | null | undefined) {
  const { data: projects, isLoading } = useQuery<ProjectRow[]>({ queryKey: ["/api/projects"] });
  const project = projectId ? projects?.find((p) => p.id === projectId) ?? null : null;
  return { project, projects: projects ?? [], isLoading };
}
