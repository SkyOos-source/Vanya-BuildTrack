import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "../../common/api";
import { ProjectCards } from "../../common/components";
import type { DashboardData, Project, RecordModalType } from "../../common/types";
import { ProjectDetails } from "../../common/project-details";
import { useResponsivePageSize } from "../../common/pagination";

type OwnerProjectsProps = {
  projects: Project[];
  data: DashboardData;
  currentUser: string;
  search: string;
  filter: string;
  setSearch: (value: string) => void;
  onToast: (message: string) => void;
  onCreate: (modal: RecordModalType | null, project?: Project) => void;
  onEditProject: (project: Project) => void;
};

export function OwnerProjectsComponent({ data, currentUser, search, filter, setSearch, onToast, onCreate, onEditProject }: OwnerProjectsProps) {
  const projectsPageSize = useResponsivePageSize(5, 10);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [pageProjects, setPageProjects] = useState<Project[]>([]);
  const [hasMoreProjects, setHasMoreProjects] = useState(true);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [projectsLoadError, setProjectsLoadError] = useState("");
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const activeRequestRef = useRef<AbortController | null>(null);
  const requestInFlightRef = useRef(false);
  const selectedProject = data.projects.find((project) => project.id === selectedProjectId);

  const loadProjectPage = useCallback(async (offset: number, replace: boolean) => {
    if (requestInFlightRef.current) return;
    const controller = new AbortController();
    activeRequestRef.current = controller;
    requestInFlightRef.current = true;
    setLoadingProjects(true);
    setProjectsLoadError("");

    try {
      const params = new URLSearchParams({
        offset: String(offset),
        limit: String(projectsPageSize),
        search,
        status: filter
      });
      const response = await apiFetch(`/api/projects?${params}`, { signal: controller.signal });
      if (!response.ok) throw new Error(`Project list request failed (${response.status}).`);
      const result: unknown = await response.json();
      if (!Array.isArray(result)) throw new Error("Project list request returned invalid data.");
      const projects = result as Project[];
      if (controller.signal.aborted) return;
      setPageProjects((current) => replace ? projects : [...current, ...projects]);
      setHasMoreProjects(projects.length === projectsPageSize);
    } catch (error) {
      if (!controller.signal.aborted) {
        console.error("Unable to load another project page:", error);
        setProjectsLoadError(error instanceof Error ? error.message : "Project list request failed.");
      }
    } finally {
      if (activeRequestRef.current === controller) {
        activeRequestRef.current = null;
        requestInFlightRef.current = false;
        setLoadingProjects(false);
      }
    }
  }, [filter, projectsPageSize, search]);

  useEffect(() => {
    activeRequestRef.current?.abort();
    requestInFlightRef.current = false;
    setPageProjects([]);
    setHasMoreProjects(true);
    void loadProjectPage(0, true);
    return () => {
      activeRequestRef.current?.abort();
      requestInFlightRef.current = false;
    };
  }, [loadProjectPage]);

  useEffect(() => {
    const sentinel = loadMoreRef.current;
    if (!sentinel || loadingProjects || !hasMoreProjects || projectsLoadError || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        void loadProjectPage(pageProjects.length, false);
      }
    }, { rootMargin: "200px" });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreProjects, loadProjectPage, loadingProjects, pageProjects.length, projectsLoadError]);

  if (selectedProject) {
    return <div className="feature-page owner-projects-page"><ProjectDetails project={selectedProject} data={data} role="Owner" currentUser={currentUser} onBack={() => setSelectedProjectId(null)} onEdit={onEditProject} onCreate={onCreate} onToast={onToast} /></div>;
  }

  return <div className="feature-page owner-projects-page"><section className="panel feature-panel"><div className="list-toolbar owner-projects-toolbar"><div className="search-box"><span>⌕</span><input aria-label="Search projects" placeholder="Search projects, sites, clients..." value={search} onChange={(event) => setSearch(event.target.value)} /></div><div className="toolbar-actions"><button className="button button-primary" onClick={() => onCreate("project")}>＋ New project</button></div></div><ProjectCards projects={pageProjects} onOpen={(project) => setSelectedProjectId(project.id)} />{projectsLoadError ? <div className="projects-load-error" role="alert">{projectsLoadError} <button className="text-link" onClick={() => void loadProjectPage(pageProjects.length, pageProjects.length === 0)}>Retry</button></div> : hasMoreProjects && (typeof IntersectionObserver === "undefined" ? <button className="button button-outline projects-load-fallback" onClick={() => void loadProjectPage(pageProjects.length, false)} disabled={loadingProjects}>{loadingProjects ? "Loading…" : `Load ${projectsPageSize} more projects`}</button> : <div ref={loadMoreRef} className="projects-load-sentinel" role="status" aria-live="polite">{loadingProjects ? "Loading projects…" : "Scroll to load more projects"}</div>)}</section></div>;
}
