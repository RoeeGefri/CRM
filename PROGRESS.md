# Build progress

Stages are built one by one. Each stage has its own branch and is merged into `main` when it passes its tests.

| Stage | Branch | Status |
|---|---|---|
| Setup (repo, spec, docs) | main | done |
| 0 Users and login | stage-0-users | done |
| 1 Customers | stage-1-customers | done |
| 2 Flows | stage-2-flows | done |
| 3 Events | stage-3-events | done |
| 5 Notifications | stage-5-notifications | done |
| 4 Automations (graph editor) | stage-4-automations | done |
| 6 WhatsApp | stage-6-whatsapp | done, merged to main |

## Stage notes

### Stage 0: users and login
- Table `crm_user`. Functions: Google login, logout, current user (checked on every request, so a deactivated user is out on their next click), add / update / list users (admin only, an admin cannot deactivate or demote themselves), create first admin (`npm run create-admin`).
- Login session = a signed cookie with the user id (the spec has no session table).
- Dev login for localhost (`DEV_LOGIN=true`), approved by roee on 2026-12-18.
- Infrastructure table outside the ERD: `schema_migrations` (which migration files already ran).

### Stage 1: customers
- Table `crm_customer`. Functions: create customer, update customer (duplicate id_number = error), search customers (filters, field + value, all must match).
- Phones are stored digits-only international and shown local (Q14).
- Screens: customer list with filters, create, customer page with update.

### Stage 2: flows
- Tables `crm_flow`, `crm_flow_state`, `crm_flow_transition`. All 9 functions from the spec. Changes are admin only; everyone can read flows.
- Screens: flow list, flow page with a graph of states and transitions, states, transitions, validity check, activate / deactivate.

### Stage 3: events
- Tables `crm_event`, `crm_event_state_log`. All 8 functions: open event, current state, move, undo last step, history (from-state computed), customer events, search events, change owner.
- Current state is never stored: it is the latest non-canceled log row (DISTINCT ON + the (event_id, seq) index).
- Screens: events search, event page (move buttons, undo, flow graph with the current state, history), events on the customer page, open event.
- A state that events used can no longer be removed from its flow (QUESTIONS.md F1).

### Stage 5: notifications
- Table `crm_notification`. Functions: create (used by automation action 7, no screen creates them), my notifications, unread count, open (marks read, returns event or customer link), mark all read. Never deleted.
- Screens: bell with unread count in the menu (refreshes every 30 seconds), notifications list.
- Built before stage 4 because automation action 7 needs it.

### Stage 4: automations
- Tables `crm_settings`, `crm_automation`, `crm_automation_condition`, `crm_automation_action`, `crm_automation_run`, `crm_automation_run_step`.
- Triggers 1-5. Actions 1, 2, 3, 4 (email over SMTP), 7, 8, 9, 10 (IF), 11, 12. Action 6 (SMS) is not built (future task F1); action 5 (WhatsApp) comes in stage 6.
- Trigger conditions and IF conditions (sources 1-5, operators 1-8, AND/OR). Variables in text: `{customer.x}`, `{event.flow}`, `{event.state}`, `{owner.full_name}`.
- Runs: steps wait in `crm_automation_run_step` (status 1 + scheduled_for) and a worker in the server picks them from PostgreSQL, so waits survive a restart. No extra job tables.
- Loops (Q9): checked on activation and on save of an active automation; a warning the admin can accept ("להמשיך בכל זאת"), stored in loop_ack_by/at. At runtime, depth above `crm_settings.max_automation_depth` fails the run; `max_steps_per_run` stops loops inside one automation.
- Screens: automations list with the max-depth setting, graph editor (trigger, steps, arrows for next / yes / no, drag to connect), runs and their steps.

### Stage 6: WhatsApp
- Meta Cloud API: webhook (verify + signed POST), inbound messages, delivery statuses, 24h window, send text/template, inbox (assigned + unassigned), conversation, link to customer, template sync.
- Automations: trigger 6 (message received, optional "new contacts only"), action 5 (send WhatsApp, waits for delivery), action 13 (wait for reply with timeout), condition sources 6-8 (reply text / button / replied).
- Screens: וואטסאפ inbox + conversation, settings + templates (admin), editor support for the new trigger/actions/sources.
- Open questions: W1-W6 in QUESTIONS.md.

### WhatsApp: messages sent from the phone (2026-12-18)
- Coexistence echoes (`smb_message_echoes`) are saved as outgoing messages and shown as "📱 מהטלפון" in the conversation. Spec: new function in process 6, Q15 (history import) open.

## 2026-12-19: create customer from WhatsApp (roee approved)
- Action 14 "יצירת לקוח" (trigger 6 only): customer from the triggering message (phone; first name = WhatsApp profile name, else the phone; last name default "וואטסאפ"; optional other fields), links the number's unassigned messages, becomes the run's customer, fires trigger 3 as a child run. Fails if the run already has a customer.
- Condition source 9 "יש לקוח" (yes/no), in trigger conditions and IF.
- crm_message.contact_name (profile name from the webhook contacts). Variables {message.phone} {message.name} {message.body}. Migration 008.

## 2026-12-21: Digital Frame installation (roee)
- DB_SCHEMA=crm: all CRM tables in their own schema on Tal's Supabase; his tables are never changed. Fresh data there.
- AUTH_PROVIDER=supabase: users = public.partners (read only), Google login through his Supabase Auth, crm_user.partner_id mirror (migration 009), all partners admins, users screen hidden.

## 2026-12-22: runs on the Digital Frame site (Vercel + Supabase, no other server)

- Screens at `/admin/crm` (built into `admin/crm/`), API as one Vercel function (`api/crm.mjs`, `npm run build:site`).
- Server timers replaced by `POST /api/worker/tick` (CRON_SECRET), called every minute by Supabase pg_cron (`supabase/crm-tick-cron.sql`). Background work after a response uses `waitUntil` on Vercel (`src/background.ts`).
- Settings on Vercel carry a `CRM_` prefix. 69 server tests pass.

## 2026-12-25: stages 7 to 9 (roee approved; built here first, copied to the site only after his OK)

### Stage 7: reminders
- Table `crm_reminder`, `crm_notification.reminder_id` (migration 010). Functions: add, update, cancel, my reminders, fire due reminders (every minute; on Vercel inside `POST /api/worker/tick`).
- Screens: תזכורות (menu), "התזכורות שלי" on the customer page and the event page. A click on a plain reminder's notification opens the reminder.
- "⏰ תזכורת חדשה" at the top of the customer page and the event page, and ⏰ on every card of the board, with the customer / event already filled (roee, 2026-12-25).

### Stage 9: leads
- Table `crm_lead`, `crm_automation.lead_form_type / lead_source`, `crm_automation_run.lead_id`, `crm_integration` kinds 1 to 4 + `account_id` (migration 011).
- Intake: `POST /api/leads/google` (checked by the key of connection 4; test leads are answered but not saved), Meta's `leadgen` in the existing webhook (details fetched with the Facebook connection's token; a failed fetch answers 500 so Meta sends it again), `POST /api/leads/site` for the site's server (`SITE_LEAD_SECRET`, off when empty).
- Automations: trigger 7 (by form and source), `{lead.*}` variables, action 14 also creates a customer from a lead.
- Screens: פניות, leads on the customer page, חיבורים (all connections in one admin screen, replaces the WhatsApp settings screen).
- Fake leads for testing: the "פניית ניסיון" button, only where the dev login works (localhost).
- Fixed: the automation graph (and the flow picture) sometimes stayed empty.

### Stage 8: Instagram and Facebook messages
- `crm_message.channel / sender_id`, `crm_customer.instagram_id / facebook_id`, `crm_automation.channel` (migration 012). WhatsApp automations that existed before stay on WhatsApp.
- The same webhook address serves the three channels. Inbound messages, delivered / read, text answers inside the 24h window (each channel by itself), linking a sender to a customer.
- Trigger 6 "הודעה התקבלה" by channel; action 14 works from every channel.
- Screens: the inbox is now הודעות (all channels in one conversation per customer, with a choice of where to answer), Instagram and Facebook in חיבורים, a "הודעת ניסיון" button for fake messages (localhost only).
- Answers written in the Instagram / Facebook apps are saved as outgoing ("📱 מהאפליקציה"). On Facebook this needs the webhook field `message_echoes`; on Instagram it is part of `messages`.
- Checked against a fake Meta only. Sending and receiving with the real Instagram / Facebook still has to be tried once they are connected.
