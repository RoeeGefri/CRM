# CRM

A small CRM. The spec is in `spec/crm-spec.html` (open it in a browser). Build progress is in `PROGRESS.md`, and questions that came up during development are in `QUESTIONS.md`.

Stack: React + TypeScript (Vite) in `web/`, Node + TypeScript (Express) in `server/`, PostgreSQL.

## Run on localhost

You need **Node 22+** and **PostgreSQL 16** (either Docker, or a normal PostgreSQL install).

```bash
git clone https://github.com/RoeeGefri/CRM.git
cd CRM
npm install
cp .env.example .env          # Windows: copy .env.example .env
```

**Database**, one of:

- Docker: `docker compose up -d` (creates the `crm` and `crm_test` databases, user `postgres`, password `postgres`).
- Installed PostgreSQL: create two databases, `crm` and `crm_test`, and put the right user and password in `DATABASE_URL` and `TEST_DATABASE_URL` in `.env`.
- A shared database (e.g. Supabase): set `DATABASE_URL` to its connection string (on Supabase the **Session pooler**, port 5432) and `DB_SCHEMA=crm`. All CRM tables are created and used only inside the `crm` schema; nothing else in that database is read or changed. Tests always use `TEST_DATABASE_URL` without a schema.

**First admin** (runs once; creates the tables too):

```bash
npm run create-admin -- "Your Name" you@gmail.com
```

**Start**:

```bash
npm run dev
```

Open http://localhost:5173.

- **Dev login** (localhost only): with `DEV_LOGIN=true` in `.env`, the login screen has an email box. Type the email of an existing active user. It never works when `NODE_ENV=production`.
- **Google login**: create an OAuth Client ID (type "Web application") in Google Cloud Console, add `http://localhost:5173` to "Authorized JavaScript origins", and put the Client ID in `GOOGLE_CLIENT_ID` in `.env`.

## Trying it without Google and Meta

With the dev login on (`DEV_LOGIN=true`, localhost), the screens פניות and הודעות have a 🧪 button that makes a fake lead or a fake message on any channel. It goes through the same code as a real one: the customer is matched and automations run. Answering needs a real connection (חיבורים).

## WhatsApp (optional)

1. Create a Meta app with the WhatsApp product (a free test number is included).
2. Put the App Secret in `META_APP_SECRET` and a random string in `ENCRYPTION_KEY` in `.env`.
3. In the CRM: חיבורים > וואטסאפ. Enter the phone number ID, WhatsApp Business Account ID, access token and a verify token of your choice.
4. Meta needs a public https webhook. On localhost run a tunnel (e.g. `ngrok http 5173`) and set `https://<tunnel>/api/whatsapp/webhook` with the same verify token in Meta. Subscribe to the `messages` field.
5. Press "סנכרון מ-Meta" to load approved templates.

## Tests

```bash
npm test
```

The tests run against the `crm_test` database and wipe it on every run.

## Layout

- `server/migrations/` SQL migrations, one per stage. They run automatically when the server starts.
- `server/src/` the API. One folder per entity group (users, customers, flows, events, ...): `service.ts` holds the functions from the spec's processes tab, routes call them.
- `web/src/` the screens.

## On the Digital Frame site (/admin/crm)

Everything runs on the site's Vercel project and its Supabase, with no other server:

- **Screens:** `npm run build:site` (from `crm-app/`) builds the web app into `../admin/crm/` and the API into `../api/crm.mjs` (one bundled serverless function). Commit both: Vercel has no build step.
- **Routing (`vercel.json`):** `/admin/crm/api/<path>` goes to the function (`/api/crm?p=<path>`); every other `/admin/crm/...` path goes to `admin/crm/index.html`.
- **Settings:** Vercel environment variables with a `CRM_` prefix (the function strips it): `CRM_DATABASE_URL` (Supabase session pooler, port 5432, role `crm_app`), `CRM_DB_SCHEMA=crm`, `CRM_AUTH_PROVIDER=supabase`, `CRM_SUPABASE_URL`, `CRM_SUPABASE_ANON_KEY`, `CRM_SESSION_SECRET`, `CRM_ENCRYPTION_KEY`, `CRM_CRON_SECRET`, `CRM_PG_POOL_MAX=3`, and for WhatsApp `CRM_META_APP_SECRET`.
- **Timers:** a normal server runs automation timers itself. On Vercel, Supabase pg_cron calls `POST /admin/crm/api/worker/tick` every minute (`supabase/crm-tick-cron.sql`). Waits are therefore accurate to about a minute. Work right after a request (automation steps, the WhatsApp webhook) is kept alive with `waitUntil`.
- **Tables:** `DATABASE_URL=<crm_app pooler string> DB_SCHEMA=crm npm run db:migrate` from `crm-app/`, once and after every new migration.
- **Login:** Supabase Auth must allow the redirect URL `https://<site>/admin/crm/**`.
- **WhatsApp:** the Meta webhook URL is `https://<site>/admin/crm/api/whatsapp/webhook`.
