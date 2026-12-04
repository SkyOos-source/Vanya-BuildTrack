import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { BuildingIcon } from "./components";

function LegalLayout({ title, eyebrow, updated = "27 October 2026", children }: { title: string; eyebrow: string; updated?: string; children: ReactNode }) {
  return <main className="legal-page">
    <header className="landing-nav">
      <Link className="brand landing-brand" to="/"><span className="brand-mark"><BuildingIcon /></span><span className="brand-copy"><strong>Vanya BuildTrack</strong><small>Construction Manager</small></span></Link>
      <Link className="button button-outline" to="/">Home</Link>
    </header>
    <article className="legal-content">
      <span className="panel-kicker">{eyebrow}</span>
      <h1>{title}</h1>
      <p className="legal-updated">Last updated: {updated}</p>
      {children}
    </article>
    <footer className="landing-footer"><span>© 2026 Vanya BuildTrack</span><Link to="/data-usage">Data Usage</Link></footer>
  </main>;
}

export function PrivacyPolicyPage() {
  return <LegalLayout title="Privacy Policy" eyebrow="YOUR PRIVACY" updated="29 November 2026">
    <p>This policy explains how Vanya BuildTrack handles information when you use its construction project management workspace. The organization that provides your account operates the workspace and decides how its project records are managed. Ask that organization’s administrator if you have questions about a specific workspace.</p>
    <h2>Information handled by BuildTrack</h2>
    <ul>
      <li><strong>Account and workspace records:</strong> names, email addresses, roles, project and site details, assignments, schedules, quotations, payments, expenses, materials, progress updates, attendance, site visits, and feedback entered by workspace users.</li>
      <li><strong>Photos and attachments:</strong> images and documents users choose to attach to progress updates, attendance, site visits, expenses, payments, or quotations.</li>
      <li><strong>Location:</strong> if you allow location access and submit an attendance or site-visit check-in or check-out, the app can include your device’s location coordinates with that record. Location is requested for that action; it is not used for continuous background tracking.</li>
      <li><strong>Browser and device storage:</strong> BuildTrack stores minimal sign-in profile data, your selected display palette, and your cookie/storage preference in local storage. Session tokens are stored in HttpOnly cookies. The app also uses a service worker for installable app and notification features.</li>
      <li><strong>Push notifications:</strong> if you enable browser notifications, the browser provides a push subscription so the app can deliver workspace alerts to that device. You can turn notifications off in the app or revoke permission in your browser.</li>
    </ul>
    <h2>How information is used</h2>
    <p>BuildTrack uses workspace information to authenticate users, show role- and project-related records, support construction workflows, and send requested project notifications. Information is not used by BuildTrack for advertising or targeted advertising. The current app does not use analytics or advertising cookies.</p>
    <h2>Who can access information</h2>
    <p>Workspace information is available to authorized users according to their account role and project access. The organization operating the workspace and people it authorizes may access records to manage its projects. The app’s hosting, database, and file-storage services configured for a deployment may process information to operate the service.</p>
    <p>Do not add personal information or attachments unless you are authorized to share them with the workspace. BuildTrack does not sell workspace information.</p>
    <h2>Storage and security</h2>
    <p>Workspace records are stored by the backend and in any configured file or object storage. Session tokens are stored in HttpOnly cookies, while preferences and minimal sign-in profile data are kept in local storage on the device you use. Keep your device and account secure, sign out on shared devices, and do not share sign-in details. No internet service can guarantee absolute security.</p>
    <h2>Retention and your choices</h2>
    <p>The organization operating the workspace controls how long its project records are kept and can manage them through the app or its configured data store. Backups or deployment-specific retention procedures may keep copies for a period. Contact your workspace administrator to request access to, correction of, or deletion of workspace information.</p>
    <p>You can manage location access and notifications in your device or browser settings. Clearing browser storage removes locally saved session data and preferences from that browser, but does not delete records already stored in the workspace.</p>
    <h2>Policy updates</h2>
    <p>This policy may be updated when the app’s data practices change. The latest revision date appears above. The organization operating a deployment should review this policy and add any deployment-specific details, including its contact information, service providers, retention periods, and applicable privacy requirements.</p>
  </LegalLayout>;
}

export function DataUsagePage() {
  return <LegalLayout title="Data Usage" eyebrow="HOW BUILDTRACK USES DATA">
    <p>BuildTrack uses information submitted to the workspace to provide project management features. Use the application only with the security and operational controls appropriate for your organization.</p>
    <h2>Workspace data</h2>
    <ul>
      <li><strong>Projects:</strong> project names, locations, assigned engineers, status, and progress.</li>
      <li><strong>People:</strong> names, email addresses, roles, and project assignments.</li>
      <li><strong>Project activity:</strong> quotations and uploaded quotation PDFs, expenses, project payments and online payment proof images, materials, progress updates, site visits, and feedback.</li>
      <li><strong>Attendance:</strong> check-in and check-out timestamps, photos, and location coordinates when attendance is submitted.</li>
    </ul>
    <h2>What happens to the data</h2>
    <p>The frontend requests workspace records from the app API, and the backend persists them in the configured database. Session tokens are stored in HttpOnly cookies, and minimal sign-in profile data is stored in browser local storage. Uploaded attachments are stored with their related records.</p>
    <h2>Use and sharing</h2>
    <p>Data is displayed to support the selected workspace role and related project workflows. The app has no advertising or analytics integration. Only use this workspace if you are authorized to access its records.</p>
    <h2>Managing records</h2>
    <p>Workspace operators can manage records through the app and its configured data store. Contact the workspace administrator for access, correction, or deletion requests.</p>
  </LegalLayout>;
}

export function NotFoundPage() {
  return <main className="not-found-page">
    <Link className="brand landing-brand" to="/"><span className="brand-mark"><BuildingIcon /></span><span className="brand-copy"><strong>BuildTrack</strong><small>Construction Manager</small></span></Link>
    <section>
      <span className="not-found-code">404</span>
      <h1>Page not found</h1>
      <p>The page may have moved, or the address may be incorrect.</p>
      <div><Link className="button button-primary" to="/">Go to home</Link><Link className="button button-outline" to="/signin">Sign in</Link></div>
    </section>
  </main>;
}
