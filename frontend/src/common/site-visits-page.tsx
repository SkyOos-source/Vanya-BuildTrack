import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { apiFetch } from "./api";
import type { Project, Role, SiteVisit, SiteVisitProof } from "./types";
import { DateInput, ImageAttachments, StatusBadge } from "./components";
import { captureCameraPhoto, compressImageFile, formatElapsedTime, siteVisitDateParts, withRetryGuidance } from "./utils";
import { useResponsivePageSize } from "./pagination";

export type SiteVisitAction = "check-in" | "check-out";

function localDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function VisitProof({ proof, label, fallbackLocation, onPreview }: { proof?: SiteVisitProof; label: string; fallbackLocation: string; onPreview: (proof: SiteVisitProof, label: string, fallbackLocation: string) => void }) {
  if (!proof) return null;
  const location = proof.locationName || fallbackLocation || "Location name unavailable";
  return <div className="visit-proof">
    <button className="attendance-photo" type="button" onClick={() => onPreview(proof, label, fallbackLocation)} aria-label={`View ${label} photo`}>
      <img src={proof.image} alt={`${label} photo`} /><span>View photo</span>
    </button>
    <span>{label}<small>{new Date(proof.capturedAt).toLocaleString()}</small><a href={`https://www.google.com/maps?q=${proof.latitude},${proof.longitude}`} target="_blank" rel="noreferrer">⌖ {location} · ±{Math.round(proof.accuracy)} m</a></span>
  </div>;
}

function getCurrentPosition(): Promise<GeolocationPosition> {
  if (!navigator.geolocation) {
    return Promise.reject(new Error("This browser does not support location capture."));
  }
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      resolve,
      (error) => reject(new Error(error.code === error.PERMISSION_DENIED
        ? "Location permission is required to record the site visit."
        : error.code === error.TIMEOUT
          ? "Location capture timed out. Try again."
          : "Could not get your location. Check device location settings and try again.")),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  });
}

export function SiteVisitsPage({ visits, projects, role, currentUser, onAction, onCheckIn }: {
  visits: SiteVisit[];
  projects: Project[];
  role: Role;
  currentUser: string;
  onAction: (visit: SiteVisit, action: SiteVisitAction, proof: SiteVisitProof, work?: { description?: string; image?: string }) => Promise<void>;
  onCheckIn: (project: string, site: string, createSite: boolean, proof: SiteVisitProof) => Promise<void>;
}) {
  const siteVisitsPageSize = useResponsivePageSize(5, 10);
  const [capture, setCapture] = useState<{ visit?: SiteVisit; action: SiteVisitAction } | null>(null);
  const [selectedProject, setSelectedProject] = useState(projects[0]?.name ?? "");
  const [createSite, setCreateSite] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [newProjectSite, setNewProjectSite] = useState("");
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraLoading, setCameraLoading] = useState(false);
  const [cameraFacingMode, setCameraFacingMode] = useState<"user" | "environment">("user");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [workDescription, setWorkDescription] = useState("");
  const [workImage, setWorkImage] = useState("");
  const [workPhotoCameraMode, setWorkPhotoCameraMode] = useState(false);
  const [workPhotoBusy, setWorkPhotoBusy] = useState(false);
  const [teamMemberFilter, setTeamMemberFilter] = useState("All");
  const [projectFilter, setProjectFilter] = useState("All");
  const [visitDateFilter, setVisitDateFilter] = useState(localDateKey(new Date()));
  const [photoPreview, setPhotoPreview] = useState<{ proof: SiteVisitProof; label: string; fallbackLocation: string } | null>(null);
  const [pageVisits, setPageVisits] = useState<SiteVisit[]>([]);
  const [hasMoreVisits, setHasMoreVisits] = useState(true);
  const [loadingVisits, setLoadingVisits] = useState(true);
  const [visitLoadError, setVisitLoadError] = useState("");
  const cameraVideoRef = useRef<HTMLVideoElement>(null);
  const cameraRequestRef = useRef(0);
  const warmedPositionRef = useRef<{ requestedAt: number; promise: Promise<GeolocationPosition> } | null>(null);
  const proofSubmissionInFlight = useRef(false);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const activeRequestRef = useRef<AbortController | null>(null);
  const requestInFlightRef = useRef(false);
  useEffect(() => {
    if (!cameraStream) return;
    if (cameraVideoRef.current) cameraVideoRef.current.srcObject = cameraStream;
    return () => cameraStream.getTracks().forEach((track) => track.stop());
  }, [cameraStream]);

  const loadSiteVisitPage = useCallback(async (offset: number, replace: boolean) => {
    if (requestInFlightRef.current) return;
    const controller = new AbortController();
    activeRequestRef.current = controller;
    requestInFlightRef.current = true;
    setLoadingVisits(true);
    setVisitLoadError("");

    try {
      const params = new URLSearchParams({
        offset: String(offset),
        limit: String(siteVisitsPageSize),
        engineer: role === "Owner" || role === "ProjectManager" ? teamMemberFilter : "All",
        project: projectFilter
      });
      if (visitDateFilter) params.set("date", visitDateFilter);
      const response = await apiFetch(`/api/site-visits?${params}`, { signal: controller.signal });
      if (!response.ok) throw new Error(`Site visits request failed (${response.status}).`);
      const result: unknown = await response.json();
      if (!Array.isArray(result)) throw new Error("Site visits request returned invalid data.");
      const records = result as SiteVisit[];
      if (controller.signal.aborted) return;
      setPageVisits((current) => replace ? records : [...current, ...records]);
      setHasMoreVisits(records.length === siteVisitsPageSize);
    } catch (loadError) {
      if (!controller.signal.aborted) {
        console.error("Unable to load site visit page:", loadError);
        setVisitLoadError(loadError instanceof Error ? loadError.message : "Site visits could not be loaded.");
      }
    } finally {
      if (activeRequestRef.current === controller) {
        activeRequestRef.current = null;
        requestInFlightRef.current = false;
        setLoadingVisits(false);
      }
    }
  }, [teamMemberFilter, projectFilter, role, visitDateFilter, siteVisitsPageSize]);

  useEffect(() => {
    activeRequestRef.current?.abort();
    requestInFlightRef.current = false;
    setPageVisits([]);
    setHasMoreVisits(true);
    void loadSiteVisitPage(0, true);
    return () => {
      activeRequestRef.current?.abort();
      requestInFlightRef.current = false;
    };
  }, [loadSiteVisitPage, visits]);

  useEffect(() => {
    const sentinel = loadMoreRef.current;
    if (!sentinel || loadingVisits || !hasMoreVisits || visitLoadError || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        void loadSiteVisitPage(pageVisits.length, false);
      }
    }, { rootMargin: "200px" });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreVisits, loadSiteVisitPage, loadingVisits, pageVisits.length, visitLoadError]);

  const openCamera = async (facingMode: "user" | "environment") => {
    const requestId = ++cameraRequestRef.current;
    setCameraFacingMode(facingMode);
    setError("");
    setCameraOpen(false);
    setCameraReady(false);
    cameraStream?.getTracks().forEach((track) => track.stop());
    setCameraStream(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Camera access is unavailable. Open this page over HTTPS and allow camera access.");
      return;
    }
    setCameraLoading(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facingMode } }, audio: false });
      if (requestId !== cameraRequestRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      setCameraStream(stream);
      setCameraOpen(true);
    } catch (cameraError) {
      if (requestId !== cameraRequestRef.current) return;
      console.error("Unable to open the site visit camera:", cameraError);
      setError(cameraError instanceof DOMException && cameraError.name === "NotAllowedError"
        ? "Camera permission was denied. Allow camera access in your browser settings."
        : "Could not open the camera. Check that it is connected and not being used by another app.");
    } finally {
      if (requestId === cameraRequestRef.current) setCameraLoading(false);
    }
  };

  const closeCapture = () => {
    cameraRequestRef.current += 1;
    setCapture(null);
    setCameraOpen(false);
    setCameraReady(false);
    setCameraLoading(false);
    setCameraStream(null);
    setWorkPhotoCameraMode(false);
  };

  const restoreProofCamera = () => {
    setWorkPhotoCameraMode(false);
    prefetchPosition();
    void openCamera("user");
  };

  const captureWorkPhoto = async () => {
    const video = cameraVideoRef.current;
    if (!workPhotoCameraMode || !cameraReady || !video) {
      setError("The camera is not ready yet. Please wait a moment and try again.");
      return;
    }
    setWorkPhotoBusy(true);
    setError("");
    try {
      const { file } = await captureCameraPhoto(video, "site-visit-work");
      setWorkImage(await compressImageFile(file));
      restoreProofCamera();
    } catch (imageError) {
      setError(withRetryGuidance(imageError instanceof Error ? imageError.message : "Could not capture the work photo."));
    } finally {
      setWorkPhotoBusy(false);
    }
  };

  const selectWorkImage = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setError("");
    try {
      setWorkImage(await compressImageFile(file));
      if (workPhotoCameraMode) restoreProofCamera();
    } catch (imageError) {
      setError(withRetryGuidance(imageError instanceof Error ? imageError.message : "Could not prepare the work photo."));
      if (workPhotoCameraMode) restoreProofCamera();
    }
  };

  const prefetchPosition = () => {
    const promise = getCurrentPosition();
    void promise.catch(() => undefined);
    warmedPositionRef.current = { requestedAt: Date.now(), promise };
  };

  const getPositionForCapture = () => {
    const warmed = warmedPositionRef.current;
    warmedPositionRef.current = null;
    return warmed && Date.now() - warmed.requestedAt < 30_000
      ? warmed.promise.catch(() => getCurrentPosition())
      : getCurrentPosition();
  };

  const visitDateKey = (value: string) => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return "";
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`;
  };
  const availableEngineers = [...new Set(visits.map((visit) => visit.engineer))].sort((left, right) => left.localeCompare(right));
  const availableProjects = [...new Set(visits
    .flatMap((visit) => role === "Owner" ? [visit.project, visit.site] : [visit.project]))]
    .sort((left, right) => left.localeCompare(right));
  const visibleVisits = pageVisits
    .filter((visit) => (role !== "Owner" && role !== "ProjectManager") || teamMemberFilter === "All" || visit.engineer === teamMemberFilter)
    .filter((visit) => role !== "Owner" || projectFilter === "All" || visit.project === projectFilter || visit.site === projectFilter)
    .filter((visit) => (role !== "Employee" && role !== "ProjectManager") || projectFilter === "All" || visit.project === projectFilter)
    .filter((visit) => !visitDateFilter || visitDateKey(visit.date) === visitDateFilter)
    .slice()
    .sort((left, right) => visitDateKey(right.date).localeCompare(visitDateKey(left.date)));

  const submitProof = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (proofSubmissionInFlight.current) return;
    const video = cameraVideoRef.current;
    if (!capture || !cameraReady || !video) {
      setError("Camera is not ready yet. Please wait a moment and try again.");
      return;
    }
    proofSubmissionInFlight.current = true;
    setSaving(true);
    setError("");
    try {
      const { file, capturedAt } = await captureCameraPhoto(video, "site-visit");
      const [position, image] = await Promise.all([
        getPositionForCapture(),
        compressImageFile(file)
      ]);
      const proof = {
        image,
        capturedAt,
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy
      };
      if (capture.visit) {
        const work = capture.action === "check-out"
          ? { description: workDescription.trim() || undefined, image: workImage || undefined }
          : undefined;
        await onAction(capture.visit, capture.action, proof, work);
      } else {
        if (createSite) {
          const name = newProjectName.trim();
          if (!name) throw new Error("Enter a name for the new site.");
          await onCheckIn(name, newProjectSite.trim() || name, true, proof);
        } else {
          if (!selectedProject) throw new Error("Select a project/site for check-in.");
          await onCheckIn(selectedProject, "", false, proof);
        }
      }
      setCapture(null);
      setCameraOpen(false);
      setCameraReady(false);
      setCameraStream(null);
    } catch (submitError) {
      setError(withRetryGuidance(submitError instanceof Error ? submitError.message : "Could not save the site visit photo."));
    } finally {
      proofSubmissionInFlight.current = false;
      setSaving(false);
    }
  };

  return <>
    <section className="panel feature-panel">
      <div className="list-toolbar">
        <div><span className="panel-kicker">{role === "Owner" ? "FIELD ACTIVITY" : role === "ProjectManager" ? "TEAM FIELD ACTIVITY" : "SITE ACTIVITY"}</span><h2 className="list-title">Site visits</h2></div>
        {(role === "Owner" || role === "Employee" || role === "ProjectManager") && <div className="toolbar-actions">
          {(role === "Owner" || role === "ProjectManager") && <select className="select-button" aria-label="Filter site visits by team member" value={teamMemberFilter} onChange={(event) => setTeamMemberFilter(event.target.value)}>
              <option value="All">All team members</option>
              {availableEngineers.map((engineer) => <option key={engineer} value={engineer}>{engineer}</option>)}
            </select>}
          {role === "Owner" && <select className="select-button" aria-label="Filter site visits by project or site" value={projectFilter} onChange={(event) => setProjectFilter(event.target.value)}>
              <option value="All">All projects and sites</option>
              {availableProjects.map((project) => <option key={project} value={project}>{project}</option>)}
            </select>}
          {(role === "Employee" || role === "ProjectManager") && <select className="select-button" aria-label="Filter site visits by project" value={projectFilter} onChange={(event) => setProjectFilter(event.target.value)}>
              <option value="All">All projects</option>
              {availableProjects.map((project) => <option key={project} value={project}>{project}</option>)}
            </select>}
          <label className="work-progress-date-filter"><DateInput aria-label="Filter site visits by date" value={visitDateFilter} onChange={(event) => setVisitDateFilter(event.target.value)} onClear={() => setVisitDateFilter("")} /></label>
          {(role === "Owner" || role === "Employee" || role === "ProjectManager") && <button className="button button-primary" onClick={() => {
            setError("");
            setCreateSite(projects.length === 0);
            setSelectedProject(projects[0]?.name ?? "");
            setNewProjectName("");
            setNewProjectSite("");
            setCameraOpen(false);
            setCameraStream(null);
            setCapture({ action: "check-in" });
            prefetchPosition();
            void openCamera("user");
          }}><span aria-hidden="true">＋</span><span>Check in at site</span></button>}
        </div>}
      </div>
      {visibleVisits.length
        ? <div className="visit-cards">{visibleVisits.map((visit) => {
          const date = siteVisitDateParts(visit.date);
          const visitDuration = visit.checkIn && visit.checkOut
            ? formatElapsedTime(visit.checkIn.capturedAt, visit.checkOut.capturedAt)
            : undefined;
          return <article className="visit-card" key={visit.id}>
          <div className="visit-card-status"><StatusBadge status={visit.status} /></div>
          <div className="visit-card-date"><span>{date.month}</span><strong>{date.day}</strong><small>{date.label}</small></div>
          <div className="visit-card-content">
            <h3>{visit.project}</h3>
            <p>⌖ {visit.site} · {visit.engineer.toLowerCase() === currentUser.toLowerCase() ? "Visited by you" : `Visited by: ${visit.engineer}`}</p>
            {visit.purpose && <div className="visit-purpose">{visit.purpose}</div>}
            {visit.workDescription && <div className="visit-purpose"><strong>Work at check-out:</strong> {visit.workDescription}</div>}
            {visit.workImage && <ImageAttachments images={[visit.workImage]} label="Site visit work" />}
            {visitDuration && <p className="visit-duration">Visit duration: <strong>{visitDuration}</strong></p>}
            {(visit.checkIn || visit.checkOut) && <div className="visit-proofs"><VisitProof proof={visit.checkIn} label="Check-in photo" fallbackLocation={visit.site} onPreview={(proof, label, fallbackLocation) => setPhotoPreview({ proof, label, fallbackLocation })} /><VisitProof proof={visit.checkOut} label="Check-out photo" fallbackLocation={visit.site} onPreview={(proof, label, fallbackLocation) => setPhotoPreview({ proof, label, fallbackLocation })} /></div>}
          </div>
          {(role === "Employee" || role === "Owner" || role === "ProjectManager") &&
            visit.engineer.toLowerCase() === currentUser.toLowerCase() &&
            (visit.status === "Scheduled" || visit.status === "Checked in") && <div className="visit-card-end">
            {visit.status === "Scheduled" && <button className="button button-primary" onClick={() => { setError(""); setCameraOpen(false); setCameraStream(null); setCapture({ visit, action: "check-in" }); prefetchPosition(); void openCamera("user"); }}>Check in with photo</button>}
            {visit.status === "Checked in" && <button className="button button-primary" onClick={() => { setError(""); setWorkDescription(""); setWorkImage(""); setCameraOpen(false); setCameraStream(null); setCapture({ visit, action: "check-out" }); prefetchPosition(); void openCamera("user"); }}>Check out with photo</button>}
          </div>}
        </article>;
        })}</div>
        : loadingVisits ? <div className="inline-empty">Loading site visits…</div>
          : <div className="inline-empty">{role === "Employee"
          ? projectFilter !== "All" || visitDateFilter ? "No site visits match these filters." : "No site visits are in progress or completed yet."
          : teamMemberFilter !== "All" || projectFilter !== "All" || visitDateFilter
            ? "No site visits match these filters."
            : "No site visits have been recorded yet."}</div>}
      {visitLoadError ? <div className="projects-load-error" role="alert">{visitLoadError} <button className="text-link" type="button" onClick={() => void loadSiteVisitPage(pageVisits.length, pageVisits.length === 0)}>Retry</button></div>
        : hasMoreVisits && (typeof IntersectionObserver === "undefined"
          ? <button className="button button-outline projects-load-fallback" type="button" onClick={() => void loadSiteVisitPage(pageVisits.length, false)} disabled={loadingVisits}>{loadingVisits ? "Loading…" : "Load 5 more site visits"}</button>
          : <div ref={loadMoreRef} className="projects-load-sentinel" role="status" aria-live="polite">{loadingVisits ? "Loading site visits…" : "Scroll to load more site visits"}</div>)}
    </section>

    {capture && <div className="attendance-preview-scrim" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !saving) closeCapture();
    }}>
      <form className="attendance-capture-dialog site-visit-capture-dialog" onSubmit={(event) => void submitProof(event)} role="dialog" aria-modal="true" aria-labelledby="site-visit-capture-title">
        <div className="attendance-preview-heading"><div><span className="panel-kicker">FIELD CHECK-IN</span><strong id="site-visit-capture-title">{capture.action === "check-in" ? "Site visit check-in" : "Site visit check-out"}</strong></div>
          <button type="button" aria-label="Close dialog" disabled={saving} onClick={closeCapture}>×</button>
        </div>
        {capture.visit
          ? <p>{capture.visit.project} · {capture.visit.site}<br />Photo and live location will be recorded when you confirm {capture.action === "check-in" ? "check-in" : "check-out"}.</p>
          : <>
            <p className="site-visit-location-note">Photo and live location will be recorded when you confirm check-in.</p>
            <label>Project / site
              <select value={createSite ? "__new" : selectedProject} onChange={(event) => {
                setCreateSite(event.target.value === "__new");
                if (event.target.value !== "__new") setSelectedProject(event.target.value);
              }}>
                {projects.length === 0 && <option value="" disabled>Select a project / site</option>}
                {projects.map((project) => <option key={project.id} value={project.name}>{project.name}</option>)}
                <option value="__new">＋ Add new site</option>
              </select>
            </label>
            {createSite && <>
              <label>New site name<input value={newProjectName} onChange={(event) => setNewProjectName(event.target.value)} placeholder="e.g. Lakeside Residence" required /></label>
              <label>Site location<input value={newProjectSite} onChange={(event) => setNewProjectSite(event.target.value)} placeholder="e.g. Whitefield, Bengaluru" /></label>
            </>}
          </>}
        {capture.action === "check-out" && <div className="site-visit-work-fields">
          <label>Work completed / notes (optional)<textarea value={workDescription} onChange={(event) => setWorkDescription(event.target.value)} maxLength={2000} rows={3} placeholder="Add any work completed during this visit..." /></label>
          <div className="work-request-upload">
            <span className="work-request-upload-title">Work photo <small>(optional)</small></span>
            <div className="work-request-upload-actions">
              <button className="button button-outline" type="button" disabled={saving || workPhotoBusy || cameraLoading || workPhotoCameraMode} onClick={() => {
                setWorkPhotoCameraMode(true);
                void openCamera("environment");
              }}>Take a photo</button>
              <label className="button button-outline">Choose from gallery<input type="file" accept="image/*" disabled={saving || workPhotoBusy} onChange={(event) => void selectWorkImage(event)} /></label>
            </div>
            {workPhotoCameraMode && cameraOpen && <button className="button button-primary" type="button" disabled={saving || workPhotoBusy || !cameraReady} onClick={() => void captureWorkPhoto()}>{workPhotoBusy ? "Capturing…" : "Capture work photo"}</button>}
            {workPhotoCameraMode && <button className="button button-outline" type="button" disabled={saving || workPhotoBusy} onClick={restoreProofCamera}>Cancel camera</button>}
            {workImage && <div className="work-request-photo-preview"><div>
              <img src={workImage} alt="Work photo preview" />
              <button type="button" aria-label="Remove work photo" disabled={saving} onClick={() => setWorkImage("")}>×</button>
            </div></div>}
          </div>
        </div>}
        {!workPhotoCameraMode && <div className="camera-facing-options" role="group" aria-label="Camera controls">
          <span className="camera-facing-hint">Tap the icon to switch cameras</span>
          <button className="icon-button camera-facing-toggle" type="button" aria-label={`Switch to ${cameraFacingMode === "user" ? "back" : "front"} camera`} title={`Switch to ${cameraFacingMode === "user" ? "back" : "front"} camera`} disabled={saving || cameraLoading} onClick={() => {
            setWorkPhotoCameraMode(false);
            void openCamera(cameraFacingMode === "user" ? "environment" : "user");
          }}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7"><path d="M7 3h10m-3-3 3 3-3 3M17 21H7m3-3-3 3 3 3"/><path d="M6 9h3l1-2h4l1 2h3v8H6z"/><circle cx="12" cy="13" r="2.2"/></g></svg>
          </button>
        </div>}
        {cameraLoading && <p>Opening {cameraFacingMode === "user" ? "front" : "back"} camera…</p>}
        {cameraOpen && <div className="attendance-live-camera"><video ref={cameraVideoRef} autoPlay muted playsInline aria-label="Live camera preview" onLoadedData={() => setCameraReady(true)} /></div>}
        {!cameraOpen && !cameraLoading && error && <button className="button button-outline attendance-photo-option" type="button" disabled={saving} onClick={() => void openCamera(workPhotoCameraMode ? "environment" : cameraFacingMode)}>Retry {workPhotoCameraMode ? "back" : cameraFacingMode === "user" ? "front" : "back"} camera</button>}
        {error && <p className="attendance-error" role="alert">{error}</p>}
        <div className="attendance-dialog-actions"><button className="button button-outline" type="button" disabled={saving || workPhotoBusy} onClick={closeCapture}>Cancel</button><button className="button button-primary" type="submit" disabled={saving || !cameraReady || workPhotoCameraMode}>{saving ? "Capturing & saving…" : capture.action === "check-in" ? "Confirm check-in" : "Confirm check-out"}</button></div>
      </form>
    </div>}
    {photoPreview && <div className="attendance-preview-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setPhotoPreview(null); }}>
      <section className="attendance-preview-dialog" role="dialog" aria-modal="true" aria-label={`${photoPreview.label} evidence`}>
        <div className="attendance-preview-heading"><strong>{photoPreview.label}</strong><button type="button" aria-label="Close photo preview" onClick={() => setPhotoPreview(null)}>×</button></div>
        <img src={photoPreview.proof.image} alt={`${photoPreview.label} site evidence`} />
        <p>{new Date(photoPreview.proof.capturedAt).toLocaleString()}</p>
        <a href={`https://www.google.com/maps?q=${photoPreview.proof.latitude},${photoPreview.proof.longitude}`} target="_blank" rel="noreferrer">
          ⌖ {photoPreview.proof.locationName || photoPreview.fallbackLocation || `${photoPreview.proof.latitude.toFixed(6)}, ${photoPreview.proof.longitude.toFixed(6)}`} · ±{Math.round(photoPreview.proof.accuracy)} m · View map ↗
        </a>
      </section>
    </div>}
  </>;
}
