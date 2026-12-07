# Vanya BuildTrack

A construction project management SaaS starter with role-based Owner, Site Engineer, and Client portals. The frontend is a React + TypeScript single-page application; the backend is Node.js, Express, and TypeScript.

## Run BuildTrack

Requirements: Node.js 20.19+ or 22.12+ and npm. Production deployment requires Docker Compose.

```powershell
Copy-Item backend/.env.example backend/.env
npm install
npm run dev
```

Open http://localhost:5173. The public landing page is `/`, the sign-in page is `/signin`, and the three role portals are `/admin`, `/employee`, and `/client`. Portal pages have role-specific subroutes such as `/admin/projects-sites`, `/employee/progress-updates`, and `/client/quotations`.

### Install the app

BuildTrack can be installed from its landing page as a progressive web app. On a supported browser, select **Install app** to open the browser's install prompt. On iPhone or iPad, select **Install app** for the Safari **Share → Add to Home Screen** steps. App installation requires a secure site (HTTPS, or localhost for development).

The Vite frontend runs at http://localhost:5173 and the Express API runs at http://localhost:3001. Local development uses SQLite at `backend/prisma/sqlite/local.db` and applies its migrations when the backend starts. Production uses PostgreSQL. A new database starts empty and requires one-time owner setup.

To display readable place names for site-visit and attendance check-in/check-out locations, configure `VITE_REVERSE_GEOCODER_URL` with the URL of a self-hosted Nominatim-compatible `/reverse` endpoint. For local development, copy `frontend/.env.example` to `frontend/.env` and set the endpoint; allow the Vite origin in the geocoder's CORS settings. For Docker production, set the same variable in the deployment root `.env` and rebuild the image. When unset, coordinates and map links continue to work; site visits show the saved site name and attendance shows that the place name is unavailable.

### Deploy to a production VPS

The Docker deployment builds the React frontend and serves its static files from Express on the same origin as the API. Production uses a private PostgreSQL container with a persistent database volume; the app binds only to localhost port `3102`, so use a reverse proxy for public HTTPS access.

Before deploying, point `vanyabuildtrack.com` and `www.vanyabuildtrack.com` at the VPS public IP (an A record for `@` and a CNAME for `www` are typical). Install Docker Engine with the Compose plugin and Nginx on the VPS, then clone this repository. Configure Nginx for both hostnames using `deploy/nginx-buildtrack.conf.example`, then obtain HTTPS certificates for both with Certbot's Nginx plugin. MFA is off by default, so Twilio credentials are not required unless you decide to enable it.

On a VPS that currently has UAT, remove its app container and database volume before updating the Compose file. From the existing deployment directory, run:

```sh
docker compose --profile uat stop buildtrack-uat
docker compose --profile uat rm -f buildtrack-uat
docker volume ls --filter label=com.docker.compose.volume=buildtrack-uat-data
```

The last command lists the UAT volume (the full name may include the Compose project prefix). Verify it is the UAT volume, then remove that exact volume to delete its database and generated push keys:

```sh
docker volume rm <exact-uat-volume-name>
```

This volume deletion is permanent. Do not remove `buildtrack-prod-data` or `buildtrack-prod-postgres-data`, or any matching production volumes; they contain production data and push keys. The UAT cleanup commands must be run while the old Compose file that defines `buildtrack-uat` is still present.

Remove the UAT server block from the active Nginx site configuration, then test and reload Nginx (for example, `sudo nginx -t && sudo systemctl reload nginx`). The UAT DNS record can also be removed from its DNS provider.

Create the deployment environment file and set a unique PostgreSQL password. Generate a hexadecimal password with `openssl rand -hex 32`, then put it in the root `.env` as `POSTGRES_PASSWORD`. Do not commit this file.

```sh
cp .env.example .env
```

Start production:

```sh
docker compose --profile prod up -d --build
```

The first start creates the PostgreSQL database and applies migrations automatically. The new database starts empty; existing data is not imported, so complete owner setup again. Old database files may remain in the existing app-data volume alongside generated push keys; keep that volume until you have removed any old files you no longer need. PostgreSQL is not exposed on a host port. Configure Nginx using `deploy/nginx-buildtrack.conf.example`, enable that site, then obtain an HTTPS certificate with Certbot's Nginx plugin. The example proxy disables buffering so the app's live-update event stream works. Only ports 80 and 443 need to be publicly reachable; the app port is bound to `127.0.0.1`.

Before exposing a fresh production installation publicly, retrieve its setup code over SSH:

```sh
docker compose --profile prod logs --tail=100
```

Open the production HTTPS domain, choose **Complete initial setup**, and enter the setup code and two owner accounts. The random code is displayed only in the server logs and becomes invalid after setup or an application restart.

To deploy an update, pull the desired code and run `docker compose --profile prod up -d --build`. The API health endpoint should report `"database":"postgresql"` when the database is reachable. Back up PostgreSQL before upgrades or VPS maintenance. The named volume `buildtrack-prod-postgres-data` contains the production database; `buildtrack-prod-data` contains generated push keys and any old database files. Do not remove either volume when updating containers.

Protected API routes validate access tokens in HttpOnly, SameSite cookies and require CSRF tokens on state-changing requests. Production cookies are Secure. Backend request bodies use feature-specific Yup schemas, and all API query, path, and JSON input is bounded and structurally validated. For a separately hosted frontend, list its exact origin(s) in `CORS_ORIGINS` in the deployment `.env`, separated by commas; same-origin deployments do not need this setting. Owners have full workspace access; site engineers and clients are limited to their assigned projects and role-specific actions. Health, sign-in/setup, push configuration, and QR-linked public profiles remain public. The access token cache is process-local, so keep the app to one replica until workspace persistence is migrated to concurrency-safe multi-instance storage. This is a single-workspace app, not a multi-tenant service; continue to test backup and restore procedures before production use.

The initial setup page lets you choose names, emails, phone numbers, and passwords for two full-access owner accounts. Passwords are stored as bcrypt hashes in the workspace database; existing scrypt hashes are upgraded after the account next signs in. Passwords are not needed from the environment on later restarts. Successful owner changes are attributed to the signed-in owner and appear in **Logs**. Create employee and client logins from either owner's **People** page. The old ignored `backend/data/buildtrack.json` file is not read or imported.

### SMS two-step sign-in

SMS two-step sign-in is currently disabled by default. To enable it, set `MFA_ENABLED=true` after configuring Twilio Verify. When enabled, owners, site engineers, and project managers must verify a one-time SMS code after entering their password; client sign-in remains password-only. Phone numbers must include a country code in international format (for example, `+91 98765 43210`). Existing accounts without a saved phone number are asked to add and verify one at their next sign-in. New invitation forms require a phone number; it is verified at the invitee's first sign-in if MFA is enabled.

Each account email can successfully sign in up to five times per UTC calendar day, regardless of role. The quota is stored in the application database, shared by that email across roles, and resets at 00:00 UTC; incomplete SMS verification challenges do not count as successful sign-ins. Separately, five incorrect passwords for an email within 24 hours lock it for 24 hours from the fifth failure; a successful sign-in clears the failed-password counter.

Only when enabling MFA, create a Twilio Verify service and configure `MFA_ENABLED=true` plus these variables in the local backend environment (`backend/.env`, based on `backend/.env.example`) or the deployment root `.env`. Docker Compose passes the values to production:

```dotenv
TWILIO_ACCOUNT_SID=AC...
TWILIO_AUTH_TOKEN=...
TWILIO_VERIFY_SERVICE_SID=VA...
```

Keep the credentials private and do not commit `.env` files. MFA remains off unless `MFA_ENABLED=true`; sign-in verification cannot complete until all three Twilio values are configured. Restart or redeploy the backend after changing the setting.

### Cloudflare R2 image storage

Uploaded profile photos, progress photos, attendance and site-visit evidence, payment proofs, expense receipt images, quotation PDFs, and work-request photos are stored in Cloudflare R2. Configure an R2 API token and add these variables to the deployment root `.env`:

```dotenv
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET_NAME=
R2_PUBLIC_BASE_URL=https://images.example.com
```

`R2_PUBLIC_BASE_URL` must be a public R2 custom-domain or `r2.dev` bucket URL. The API rejects image uploads with HTTP 503 while R2 is not configured. Existing database images are automatically migrated to R2 once at startup when R2 is configured.

Site engineers can set overall project completion and mark a photo's stage when submitting a progress update. When a project reaches 100%, its client can open a completion report from the project details and compare photos marked as project start and completion (or the earliest and latest uploaded photos). Owners and assigned project managers can also complete the project to download a ZIP containing project images, quotation PDFs, a formatted workbook, and a PDF completion report. After the archive is received, unshared project-linked R2 images and quotation PDFs are removed and their references are cleared; shared files are retained, and project, progress, quotation, and financial records remain. On the client Feedback page, a rating and comment can be saved in BuildTrack for the owner and posted publicly through the Google review page. The default Google link opens the Vanya Concrete Technologies listing, where clients can select **Write a review**. To use a direct review form link instead, set `VITE_GOOGLE_REVIEW_URL` in `frontend/.env`.

### Browser push notifications

Owners, site engineers, and clients can enable browser push from the in-app Notifications drawer. Push alerts are delivered to owners for engineer-submitted expense and material requests, and to owners plus the assigned client for engineer work updates, including when the app is not open. In-app notifications continue to work independently.

Web Push requires HTTPS (localhost is supported for local development). If VAPID keys are not set, the backend generates a key pair on first start and persists it in the ignored `backend/data/vapid-keys.json` file so subscriptions continue to work after restarts. Keep this file and the private key secure, and persist the key file across deployments. For production, set `VAPID_SUBJECT` to a monitored contact address. To manage keys yourself, generate them with `npx web-push generate-vapid-keys` and set both `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` in `backend/.env`, based on `backend/.env.example`. Browser push requires permission on each device; in-app notifications continue to work independently.

### Backend architecture

The API uses TSOA decorators to generate Express route registration from the feature controllers in `backend/src/features`. Each feature is organized into `controller.ts` (HTTP paths and status responses), `service.ts` (validation and business rules), and `data.ts` (feature data access). `backend/src/data/store.ts` owns workspace collections, account credentials, sequence recovery, and database persistence. API writes are serialized within the app process because the workspace is persisted as one JSON record.

Profile QR codes link to the frontend origin. In local development, the API derives it from the request host and maps port `3001` to Vite's default port `5173`. If the frontend is hosted separately in production, set `FRONTEND_URL` to its public origin (for example, `https://buildtrack.example.com`).

Route and OpenAPI generation are configured for the backend. Build generates both automatically; they can also be generated explicitly:

```powershell
cd backend
npm run generate
npm run build
```

The generated Express bindings are written under `backend/src/generated`, and the OpenAPI document under `backend/openapi`. The TSOA configuration is `backend/tsoa.json`.

## Available commands

| Command | Description |
| --- | --- |
| `npm run dev` | Start the frontend and API in watch mode using local SQLite |
| `npm run build` | Build both workspaces |
| `npm run db:migrate` | Generate the local SQLite Prisma client and run SQLite development migrations |
| `npm run db:deploy` | Apply PostgreSQL migrations |
| `npm run db:studio` | Open Prisma Studio for the local SQLite database |

## Real-mode API

The dashboard loads its initial data from `GET /api/dashboard`. Feature pages request their own data from the matching resource endpoint. Protected requests use the HttpOnly session cookies; the frontend sends the readable CSRF cookie value in `X-CSRF-Token` for state-changing requests. The server scopes engineer/client responses and writes to the authenticated role and assigned projects.

- `GET /api/health` — API status and the configured database provider; also verifies database connectivity.
- `POST /api/auth/login` and `POST /api/auth/logout` — real-mode sign-in and sign-out.
- `GET /api/profiles/me?role=...&email=...`, `PATCH /api/profiles/me?role=...&email=...`, and `GET /api/profiles/:id` — load and update account profile phone numbers, generate owner/engineer QR codes, or view a QR-linked public profile.
- `GET /api/push/config`, `POST /api/push/subscriptions`, and `DELETE /api/push/subscriptions` — configure owner browser push subscriptions.
- `GET`, `POST /api/projects`, `PATCH /api/projects/:id`, and `DELETE /api/projects/:id` — manage projects.
- `GET`, `POST /api/quotations`, and `PATCH /api/quotations/:id` — manage quotations and client decisions.
- `GET`, `POST /api/expenses`, and `PATCH /api/expenses/:id` — submit expenses and update review status.
- `GET` and `POST /api/progress` — list progress updates and submit updates with optional photo attachments.
- `GET` and `POST /api/materials` — list inventory and log received/used materials.
- `GET` and `POST /api/material-allocations` — list and assign material quantities to project engineers.
- `GET` and `POST /api/material-usage` — list usage logs and consume quantities from assigned material balances.
- `GET`, `POST /api/material-requests`, and `PATCH /api/material-requests/:id` — submit requests for more materials and approve or decline requests; approval creates an assignment.
- `GET`, `POST /api/site-visits`, and `PATCH /api/site-visits/:id` — schedule visits and mark them complete or cancelled.
- `GET` and `POST /api/attendance` — retrieve attendance and record photo/location-backed check-in and check-out; an unfinished check-in becomes absent 24 hours after check-in, and a late employee check-out is rejected. `PATCH /api/attendance/:id/regularize` lets an owner enter the actual check-out time and reason for a missed check-out. `/api/attendance/leaves` supports listing, adding, and deleting owner-managed leave dates. Sundays and scheduled leave dates are treated as non-working days, not absences.
- `GET`, `POST /api/people`, and `DELETE /api/people/:id` — manage the workspace people list; new site engineers receive login credentials set by the owner.
- `GET` and `POST /api/feedback` — list and submit client feedback.
- `GET /api/reports/:type` — build project, expense, material, attendance, and progress reports.

The database stores the workspace state as a single serialized record to keep the existing feature services compatible while replacing the JSON-file datastore. Local development uses SQLite; production uses a private PostgreSQL service. Employee and client passwords are salted and hashed before storage. Express validates bearer tokens and applies role/project-scoped access; access tokens are cached in process memory, so production should run a single app replica.
