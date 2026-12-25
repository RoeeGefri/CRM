# CRM

A small CRM that will grow over time. The spec comes first, then the code.

## How work is split

- **The spec is written in the Claude project chat, together with roee.** It lives in `spec/crm-spec.html` and is pushed here from there.
- **This repo is where development happens.** Do not change anything under `spec/`. If development shows a problem or a gap in the spec, say so and write it down for roee, who brings it back to the spec work.
- Never add entities, fields or functions on your own. roee decides the spec step by step; only build what the spec says.
- Run `git pull` before starting, so you work against the latest spec.

## Stack

- **Single business per installation.** Another business gets a separate installation with its own database. No `company_id` / tenant fields anywhere.

- Frontend: React (TypeScript).
- Backend: Node with TypeScript.
- Database: PostgreSQL.

The ERD in the spec uses its own field types (`ID`, `STRING`, `DATE`, `DATETIME`, `ENUM`, `BOOLEAN`, `INT`, `POINTER` = foreign key). Map them to PostgreSQL types when implementing.

## The spec (`spec/crm-spec.html`)

Open it in a browser. Tabs: ERD (in stages), processes (functions: inputs, outputs, calls, examples), open questions, future tasks. The ERD source is Mermaid `erDiagram` blocks inside the HTML; each field comment is `description ¦ constraints ¦ note`.

### Entities

0. **User** `crm_user`: id, full_name, email (unique, lowercase), google_sub (unique, set on first login), role (1 admin, 2 user), is_active, last_login_at, created_at. Login only with Google; no sign-up, users are added manually; login allowed only if the email exists and is active. All "changed_by"/"canceled_by" fields point here. Processes: Google login (match by google_sub, then email; store google_sub on first login), logout, current user (checks is_active on every request, so a deactivated user is kicked out immediately), add/update/list users (admin only; an admin cannot deactivate or demote themselves), create first admin (install only). **Digital Frame installation (roee, 2026-12-21):** `AUTH_PROVIDER=supabase`: users are the partners of Tal's business system (`public.partners` in his Supabase, read only, never altered); login with Google through that Supabase Auth (the server checks the access token with Supabase and that the email is an active partner); `crm_user` mirrors each partner with an email (`partner_id`, synced at login and at most once a minute), all partners are admins, no user management in the CRM. All CRM tables live in their own schema (`DB_SCHEMA=crm`) in the same database; the data starts fresh there.
1. **Customer** `crm_customer`: id, first_name, last_name, birth_date, id_number (unique, not required), phone, email, gender, city, street, zip_code, notes, created_at, updated_at. No status field on the customer.
2. **Flow** (a template state machine): `crm_flow` (name, description, is_active), `crm_flow_state` (flow_id, name, is_start, is_end; at least one start state per flow), `crm_flow_transition` (flow_id, from_state_id, to_state_id, both in the same flow).
3. **Event** (an instance of a flow for a customer): `crm_event` (customer_id, flow_id, opened_date, owner_user_id optional; no owner on the customer). A customer may have several open events in the same flow. `crm_event_state_log` (event_id, seq, to_state_id, changed_at, changed_by_user_id, is_canceled, canceled_at, canceled_by_user_id).

4. **Automation** (DRAFT, under review by roee): `crm_automation` (trigger_type: event opened, event entered state, customer created, customer field changed, time-based relative to a date field; trigger-specific fields; condition_logic AND/OR; max_steps_per_run), `crm_automation_condition` (action_id empty = trigger condition, set = condition of an IF action; source: customer field, event field, event current state, step result, step execution count; operator, value), `crm_automation_action` (seq, action_type ENUM incl. 10 = IF, 11 = assign event owner (fixed / round_robin / least_open), 12 = end run with explicit result (success / failed + message); reaching an empty next step still ends as success, params JSON per type, next_seq, on_failure; for IF: condition_logic, then_seq, else_seq, empty = end run), `crm_automation_run` (status, depth, parent_run_id), `crm_automation_run_step` (one row per execution, condition_result for IF, scheduled_for for waits). Action types are an ENUM in code, no catalog table.
5. **Notification** `crm_notification`: user_id, text, customer_id, event_id (optional links; click opens the event, else the customer), run_id (when created by an automation), is_read, read_at, created_at. In-app only (bell with unread count). Created by automation action 7. Processes: create, my notifications (each user sees only their own, including admins), unread count, open (marks read, returns event or customer link), mark all read. Notifications are never deleted.
6. **WhatsApp** (official Meta Cloud API, direct; under review by roee): `crm_integration` (kind, is_active, phone_number, phone_number_id, business_account_id, access_token encrypted, webhook_verify_token), `crm_message_template` (name+language unique, category marketing/utility/authentication, body with {{n}} vars, buttons, approval status, external_id), `crm_message` (customer_id nullable, event_id, channel, direction, phone normalized, kind, body, template_id, media_url, button_payload, reply_to_message_id, external_id unique, status queued/sent/delivered/read/failed/received, error, sent_by_user_id, run_step_id, contact_name = sender's WhatsApp profile name on inbound). Automations: trigger 6 = WhatsApp message received (+ new_contacts_only), action 13 = wait for reply, action 14 = create customer from the triggering message (trigger 6 only; phone from the message, first_name default {message.name} else the phone, last_name default "וואטסאפ"; links all unassigned messages from the number; becomes the run's customer; fails if the run already has a customer; fires trigger 3 as a child run), condition sources 6 reply text / 7 button pressed / 8 replied? / 9 has customer (yes/no), run_step.reply_message_id. Variables {message.phone} {message.name} {message.body} in trigger-6 runs. The 24h window is derived from the customer's last inbound message. A WhatsApp send step succeeds when delivered, not just sent. Processes: webhook intake (verify signature, answer Meta immediately, process in background, dedupe by external_id), inbound message (normalize phone, match customer or leave unassigned, resume runs waiting for a reply, fire trigger 6), message sent from the phone (coexistence echo `smb_message_echoes`: saved as outgoing, no sender and no run step = from the phone; starts no automation and does not open the 24h window), status update (never moves backwards), is-window-open, send (shared by manual send and action 5), inbox, conversation, link conversation to customer, template sync (admin only; templates are created in Meta).
7. **Reminder** `crm_reminder` (agreed by roee and built 2026-12-25): user_id (the employee; for now each user only for themselves), customer_id and event_id (both optional; choosing an event fills the customer; both empty = a plain reminder), notes, remind_at, status (1 waiting, 2 fired, 3 canceled; no "done" status for now), created_at. `crm_notification.reminder_id` (optional) links the notification to its reminder, for the click. Processes: add, update, cancel (reminders are never deleted), my reminders (by status, default waiting; by customer or event), fire due reminders (every minute: waiting and due -> bell notification, status fired). A user sees, edits and cancels only their own. A past remind_at is an error on add/update. A new remind_at sets the status back to waiting. Opening a notification goes to the event, else the customer, else the reminder. Later: admin sets reminders for everyone (F2), recurring reminders (F3).
8. **Instagram and Facebook chat** (approved by roee and built 2026-12-25; not connected to Meta yet): same inbox and `crm_message` as WhatsApp. `crm_message.channel` 1 WhatsApp / 2 Instagram / 3 Facebook, `sender_id` (channels 2-3, no phone there; phone only in channel 1), `crm_customer.instagram_id` / `facebook_id` (unique, optional), `crm_integration.kind` 2/3 + `account_id`. Trigger 6 becomes "message received" with optional `channel` (empty = all). Users reply from the inbox; answers written in the Instagram / Facebook apps are saved too, like the WhatsApp echo (roee, 2026-12-25). Whether automations also send there is open (Q16; action 5 sends only on WhatsApp).
9. **Lead** `crm_lead` (approved by roee and built 2026-12-25; not connected to Google / Meta / the site yet): one row per form someone filled: form_type (1 site, 2 Google, 3 Meta), source (1 Google paid, 2 Meta paid, 3 other; an ad click that ends in the site form counts as paid), campaign, name, phone, email, message, customer_id (matched by phone, else empty), external_id (unique, dedupe), created_at. Trigger 7 "lead received" with optional lead_form_type / lead_source; `crm_automation_run.lead_id`; variables {lead.*}; action 14 also works for trigger 7; `crm_integration.kind` 4 = Google lead forms. The site form needs a small change in Tal's `api/contact.js` (his approval); `public.leads` is not touched.

### Key decisions and why

- **No current-state field on the event.** Current state = `to_state_id` of the row with the highest `seq` that is not canceled. Index `(event_id, seq)`; in PostgreSQL use `DISTINCT ON` to get the latest row per event, including when filtering events by current state.
- **`seq`, not `changed_at`, orders the log**, because two steps can share a timestamp.
- **Undo last step = mark the last non-canceled row as canceled** (with when and who). No delete and no new row. Repeated undo walks back naturally. Undo may return to a state even if the flow graph has no such transition. The opening row cannot be undone.
- **No from-state in the log.** For an active row, from-state = to-state of the previous active row. For a canceled row, it is the previous active row at the time it was written. This always holds because rows are only canceled from the end.
- **Opening an event** writes row seq 1 with the chosen start state. A new flow is created inactive; activating it requires the validity check (at least one start, at least one end, every state reachable from a start state).
- Duplicate `id_number` on create or update is an error.

### Open questions (do not decide them in code)

- Q2: does a status belong to the customer or only to events?
- Q3: what happens to open events when a flow is edited (versions?). Affects removing a state or a transition.
- Q4: conditions or permissions on transitions. Not needed for now.
- Q5: undo when the previous state was deleted from the flow.
- Q6: deactivating or deleting a customer, and what happens to their events.
- Q7: undoing the last step of an event that reached an end state.
- Q8: redo after undo. For now: just make a new transition.
- Q9 (decided): on activation, build a graph (A -> B if an action of A can fire B's trigger); if there is a cycle, warn and show it, and the admin may activate anyway (stored in crm_automation.loop_ack_by_user_id / loop_ack_at). At runtime, max chain depth from crm_settings.max_automation_depth (single-row settings table, default 5, admin-editable); deeper runs fail with an error.
- Q10 (decided): everything in v1, including time-based triggers, waits and wait-for-reply. Scheduler = job queue on the same PostgreSQL (e.g. pg-boss). Long term roee wants as many trigger types as possible.
- Q12 (decided): admin only = user management, creating/editing flows (states, transitions), automations. Everyone = customers, events, state transitions, undo. Users are added only via an in-app admin screen; first admin seeded at install.
- Q13 (decided): a message from an unknown number is saved without a customer and shown in an "unassigned" inbox; a user links the conversation to an existing or new customer, and all messages from that number get linked.
- Q14 (decided): phones (customer and message) are stored as digits in international format (050-1234567 -> 972501234567) and displayed locally. If several customers share a phone, link to the most recently created one and warn the user.
- Q15: import the earlier WhatsApp app history (coexistence history sync)? Open; for now only messages from connection time are kept.
- Q11 (decided): conditions can be AND or OR, per automation and per IF action.
