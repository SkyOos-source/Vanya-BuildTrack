import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { BuildingIcon } from "../common/components";
import { readSession, rolePath } from "../common/data";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

function isBeforeInstallPromptEvent(event: Event): event is BeforeInstallPromptEvent {
  return "prompt" in event && typeof event.prompt === "function" && "userChoice" in event;
}

export function LandingPage() {
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installHelp, setInstallHelp] = useState<"ios" | "browser" | "error" | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);

  useEffect(() => {
    const displayMode = window.matchMedia("(display-mode: standalone)");
    setIsInstalled(displayMode.matches);

    const handleDisplayModeChange = (event: MediaQueryListEvent) => setIsInstalled(event.matches);
    const handleBeforeInstallPrompt = (event: Event) => {
      if (!isBeforeInstallPromptEvent(event)) return;
      event.preventDefault();
      setInstallPrompt(event);
    };
    const handleAppInstalled = () => {
      setIsInstalled(true);
      setInstallPrompt(null);
      setInstallHelp(null);
    };

    displayMode.addEventListener("change", handleDisplayModeChange);
    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);
    return () => {
      displayMode.removeEventListener("change", handleDisplayModeChange);
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  const installApp = async () => {
    if (!installPrompt) {
      const isIos = /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      setInstallHelp(isIos ? "ios" : "browser");
      return;
    }

    try {
      await installPrompt.prompt();
      const { outcome } = await installPrompt.userChoice;
      if (outcome === "accepted") setIsInstalled(true);
      setInstallPrompt(null);
    } catch (error) {
      console.error("Unable to open the BuildTrack app install prompt:", error);
      setInstallHelp("error");
    }
  };

  const session = readSession();
  if (session) return <Navigate to={rolePath(session.role)} replace />;

  return <main className="landing-page">
    <header className="landing-nav">
      <Link className="brand landing-brand" to="/">
        <span className="brand-mark"><BuildingIcon /></span>
        <span className="brand-copy"><strong>BuildTrack</strong><small>Construction workspace</small></span>
      </Link>
      <nav className="landing-links" aria-label="Main navigation">
        <a href="#platform">Platform</a>
        <a href="#teams">For your team</a>
      </nav>
      <div className="landing-nav-actions">
        <Link className="landing-signin" to="/signin">Sign in <span aria-hidden="true">↗</span></Link>
      </div>
    </header>

    <section className="landing-hero">
      <div className="landing-hero-copy">
        <span className="landing-kicker"><i /> BUILT FOR THE WAY YOU BUILD</span>
        <h1>Every project.<br />A clearer <span>way forward.</span></h1>
        <p>Bring your sites, people, progress, and finances together in one calm, connected workspace.</p>
        <div className="landing-actions">
          <Link to="/signin" className="button button-primary landing-cta">Get started <span>→</span></Link>
          {!isInstalled && <button type="button" className="button button-outline landing-install" onClick={() => void installApp()}>Install app <span>↓</span></button>}
        </div>
        <div className="landing-proof"><span className="landing-proof-icon">✓</span><span>Made for owners, site teams, and clients</span></div>
        {installHelp && <aside className="landing-install-help" role="status">
          {installHelp === "ios" ? <>
            <strong>Install BuildTrack on your iPhone or iPad</strong>
            <ol>
              <li>Open this page in Safari.</li>
              <li>Tap the <strong>Share</strong> button <span aria-label="Share" role="img">↑</span>.</li>
              <li>Scroll down and tap <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.</li>
            </ol>
          </> : installHelp === "error"
            ? "Could not open the install prompt. Use your browser menu to choose Install app or Add to Home Screen."
            : "To install BuildTrack, open your browser menu and choose Install app or Add to Home Screen."}
        </aside>}
      </div>

      <div className="landing-hero-visual" aria-label="Illustration of the BuildTrack project dashboard">
        <div className="landing-orbit landing-orbit-one" />
        <div className="landing-orbit landing-orbit-two" />
        <div className="landing-dashboard">
          <div className="landing-dashboard-top">
            <div className="landing-dashboard-brand">
              <BuildingIcon />
              <span className="landing-dashboard-brand-divider" aria-hidden="true" />
              <span className="landing-dashboard-brand-copy"><strong>BuildTrack</strong><small>Construction workspace</small></span>
            </div>
            <div className="landing-dashboard-user">HT</div>
          </div>
          <div className="landing-dashboard-content">
            <div className="landing-dashboard-heading"><div><small>MONDAY, OCTOBER 21</small><strong>Your workspace</strong></div><span className="landing-dashboard-filter">All projects⌄</span></div>
            <div className="landing-stat-row">
              <article><span>Active projects</span><strong>08</strong><small><i /> All moving forward</small></article>
              <article><span>Team on site</span><strong>24</strong><small><i /> Across 5 locations</small></article>
              <article><span>To review</span><strong>03</strong><small className="landing-stat-attention">Needs your attention</small></article>
            </div>
            <div className="landing-projects-head"><strong>Project progress</strong><span>View all →</span></div>
            <div className="landing-project-row">
              <span className="landing-project-thumb landing-thumb-house">⌂</span>
              <span className="landing-project-info"><strong>Maplewood Residence</strong><small>North District · Updated today</small></span>
              <span className="landing-project-progress"><strong>68%</strong><i><b style={{ width: "68%" }} /></i></span>
            </div>
            <div className="landing-project-row">
              <span className="landing-project-thumb landing-thumb-tower">▥</span>
              <span className="landing-project-info"><strong>Riverside Offices</strong><small>Downtown · Updated yesterday</small></span>
              <span className="landing-project-progress"><strong>42%</strong><i><b style={{ width: "42%" }} /></i></span>
            </div>
            <div className="landing-project-row">
              <span className="landing-project-thumb landing-thumb-home">⌂</span>
              <span className="landing-project-info"><strong>Garden Court</strong><small>West End · Updated Monday</small></span>
              <span className="landing-project-progress"><strong>91%</strong><i><b style={{ width: "91%" }} /></i></span>
            </div>
          </div>
        </div>
        <div className="landing-float-card"><span>↗</span><div><strong>Progress, made visible</strong><small>Every site, one clear view</small></div></div>
      </div>
    </section>

    <section className="landing-platform" id="platform">
      <div className="landing-section-intro">
        <span className="panel-kicker">LESS CHASING. MORE BUILDING.</span>
        <h2>All the moving parts,<br />moving together.</h2>
        <p>Keep the details close and the whole project in view — from the first site update to the final handover.</p>
      </div>
      <div className="landing-feature-grid">
        <article className="landing-feature-card landing-feature-wide">
          <span className="landing-feature-icon">↗</span><small>PROJECTS & PROGRESS</small>
          <h3>Know what’s happening<br />at every site.</h3>
          <p>Share daily updates, photos, and milestones. Give everyone a useful view of what’s next.</p>
          <div className="landing-mini-progress"><span><i style={{ width: "72%" }} /></span><span>Site progress <strong>72%</strong></span></div>
        </article>
        <article className="landing-feature-card">
          <span className="landing-feature-icon">◈</span><small>MATERIALS & EXPENSES</small>
          <h3>Keep the numbers<br />and needs in check.</h3>
          <p>Track spending, log materials, and bring requests into one simple workflow.</p>
          <div className="landing-receipt"><span>Site materials</span><strong>Request received <i>✓</i></strong></div>
        </article>
        <article className="landing-feature-card">
          <span className="landing-feature-icon">◎</span><small>PEOPLE & COMMUNICATION</small>
          <h3>Keep your whole team<br />in the loop.</h3>
          <p>Connect owners, project managers, site teams, and clients with the context they need.</p>
          <div className="landing-team-dots"><span>O</span><span>P</span><span>S</span><span>C</span><small>One team, on the same page</small></div>
        </article>
      </div>
    </section>

    <section className="landing-teams" id="teams">
      <div className="landing-teams-intro">
        <span className="panel-kicker">ONE WORKSPACE, EVERY ROLE</span>
        <h2>Built around the<br />people who build.</h2>
      </div>
      <div className="landing-team-cards">
        <article><span>01 / OWNERS</span><h3>See the whole picture.</h3><p>Keep projects, budgets, people, and approvals within reach.</p><span className="landing-team-arrow">↗</span></article>
        <article><span>02 / SITE TEAMS</span><h3>Keep work moving.</h3><p>Share progress, coordinate materials, and stay close to the site.</p><span className="landing-team-arrow">↗</span></article>
        <article><span>03 / CLIENTS</span><h3>Feel part of the build.</h3><p>Follow milestones, view updates, and keep in touch with your team.</p><span className="landing-team-arrow">↗</span></article>
      </div>
    </section>

    <section className="landing-bottom-cta">
      <div><span className="landing-kicker"><i /> YOUR NEXT PROJECT STARTS HERE</span><h2>Bring your build<br />into focus.</h2><p>A better view for the people bringing every project to life.</p></div>
      <Link to="/signin" className="button landing-bottom-button">Get started <span>→</span></Link>
      <span className="landing-cta-mark"><BuildingIcon /></span>
    </section>

    <footer className="landing-footer">
      <span>© 2026 Vanya BuildTrack</span><span>Made for the people who build.</span>
      <nav aria-label="Legal"><Link to="/privacy-policy">Privacy Policy</Link><Link to="/data-usage">Data Usage</Link></nav>
    </footer>
  </main>;
}
