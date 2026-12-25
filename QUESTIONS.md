# Questions that came up during development

Questions that came up while building. Nothing here was decided in code: where a choice was needed to keep going, the simplest behaviour that matches the spec was used and is written next to the question. roee decides, then the spec is updated.

## Stage 0: users

- **U1. A Google account whose email matches a user that is already linked to a different Google account.** Can happen if a user's Google account was replaced. For now the login is refused ("אין הרשאת כניסה"). Should an admin be able to reset the link?

## Stage 1: customers

- **C1. Gender values.** The ERD says `gender` is an ENUM but not which values. Built as 1 זכר, 2 נקבה. Add "other" / "not specified"?
- **C2. Required fields.** The ERD only says id_number is not required. Built with first name and last name required, everything else optional.
- **C3. Search match.** Built as an exact match (not case sensitive for text), as in the examples ("שם משפחה = כהן"). An empty value finds customers where the field is empty. Should text fields match partially ("contains", e.g. "כה" finds כהן)?

## Stage 2: flows

- **F1. Removing a state that events already passed through (Q3, Q5).** Until Q3/Q5 are decided, removing such a state is refused with an error ("יש אירועים שעברו במצב הזה"), because the event history points to it. A state no event used is removed with its transitions, as in the spec.
- **F2. A transition from a state to itself.** Refused as an error. Is that right?
- **F3. Editing an active flow.** Allowed, as the spec says (e.g. removing the only start state); the flow stays active even if it no longer passes the check. Should an active flow that becomes invalid be turned off?

## Stage 3: events

- **E1. "Who" in the history when an automation moves an event.** `changed_by_user_id` is left empty for automation steps and the screen shows "אוטומציה". Should the history point to the automation run instead?
- **E2. Undo at an end state (Q7).** Still open. For now undo works the same from any state, including an end state.
- **U2. Choosing an event owner.** Everyone can open events and change owners, but "רשימת משתמשים" is admin only. So there is a short list of active users (id and name only) that every user can read, used for the owner dropdown. Is that OK?

## Stage 4: automations

- **A1. Trigger 2 ("event entered state") when an event is opened.** Opening writes the start state, so trigger 2 also fires for the start state (together with trigger 1). Undo does not fire trigger 2. OK?
- **A2. Trigger conditions that don't match.** No run row is created (otherwise every customer change would leave a run). OK?
- **A3. Deleting an action that already ran.** The run history keeps its steps, but their link to the action is cleared (shown as "נמחקה"). A waiting step whose action was deleted fails the run.
- **A4. Round robin "who got the last one".** Derived from the current owner of the event of the last run where this action succeeded (there is no field for "assigned user" on the step). If that owner was changed by hand, the order shifts.
- **A5. Time-based trigger.** Checked every minute. `birth_date` counts every year (birthday, at local midnight, Asia/Jerusalem); `created_at` / `updated_at` count once. A run is started if the moment fell within the last day and the customer had no run of this automation since, so a server that was down more than a day skips it.
- **A6. Email (action 4).** Needs SMTP settings in `.env` (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM). Without them the step fails with a clear error. Which mail provider do you want?
- **A7. Positions of boxes in the graph editor.** The ERD has no field for them, so the graph is laid out automatically each time (you can drag boxes, but positions are not saved). Add x/y fields to crm_automation_action?
- **A8. Turning off an automation while runs are waiting.** The waiting runs continue. Should they stop?
- **A9. Who is "changed by" for an event moved by an automation** - see E1.

## Stage 6: WhatsApp

- **W1. Connection settings screen.** The spec has no function for saving `crm_integration` (phone number ID, WABA ID, token, verify token). Built a small admin screen (וואטסאפ > הגדרות) that saves the one row. Should this be added to the spec as a function?
- **W2. Trigger 6 for unknown numbers.** A message from a number with no customer can still start an automation, but actions that need a customer (update field, open event, send WhatsApp to customer...) fail in that run. Should trigger 6 run only for known customers, or should it create a customer?
- **W3. Media messages.** Images/files are stored as a reference (`meta-media:<id>`), not downloaded. Do you want media downloaded and shown?
- **W4. Manual send screen.** Supports free text (inside the 24h window) and approved templates. Sending media by hand is not built.
- **W5. Secrets.** `META_APP_SECRET` (checks the webhook signature) and `ENCRYPTION_KEY` (encrypts the access token) go in `.env`. Without META_APP_SECRET, outside production, the webhook is accepted unsigned.
- **W7. Message retention.** Meta's API can't return past messages, so `crm_message` is the CRM's only copy (needed for the inbox, the 24h window and wait-for-reply). Should old messages be deleted automatically after a period (e.g. 12 months)? Not in the spec yet.
- **W6. Webhook on localhost.** Meta needs a public https address. For testing on localhost use a tunnel such as ngrok and enter `https://<tunnel>/api/whatsapp/webhook` in Meta.

## Event board (added 2026-12-18 at roee's request)

- **B1. לוח אירועים screen.** A kanban per flow: a column per state, a card per event, drag to move. It uses only existing spec functions (חיפוש אירועים by flow, מעבר מצב), so no new entity or function. Should it be written into the spec's processes tab as a screen?
- **B2. Dragging back.** A card can be dropped only on a state that has a transition from its current state. Going back without a transition stays the job of "undo last step" on the event page. OK?
- **B3. End states on the board.** Events in end states are shown in their columns like any other. Hide closed events (or only show recent ones) once there are many?

## Security fixes (2026-12-18)

- **S1. Dev login was not really limited to localhost.** It only checked DEV_LOGIN, so a tunnel to the server would let anyone log in as any user. Fixed: dev login now also requires a loopback connection, a localhost Host header and no forwarding headers (tunnels add them). Nothing to decide; noted for the record.
- **S2. Unsigned webhooks outside production.** Without META_APP_SECRET the webhook accepts unsigned requests (W5). Set META_APP_SECRET before opening any tunnel.

## Stage 7: reminders

- **R1. A deactivated user's reminders.** They keep waiting and make no notification; if the user becomes active again, the overdue ones fire then. OK?
- **R2. Canceling a reminder that already fired.** An error: only a waiting reminder can be canceled. OK?

## Stage 9: leads

- **L1. How the site sends its form.** The spec has no entry point for the site itself. Built `POST /api/leads/site` with a shared secret in the settings (`SITE_LEAD_SECRET`), to be called from Tal's `api/contact.js` once he approves. OK?
- **L2. Forms on Meta that were filled without an ad** (organic). Saved as "ממומן במטא", like the spec says for every Meta form. Should they be "אחר"?
- **L3. An existing customer without a phone.** Linking a lead to them does not save the lead's phone on the customer (a conversation does). Should it?
- **L4. Which lead or message started a run.** A run keeps its lead (`lead_id`) but not its message. If the server restarts in the middle of a run for an unknown sender, the message is found again as the last unassigned one before the run started, which can be the wrong one when two unknown people write at the same moment. A `message_id` field on `crm_automation_run` would settle it. Add it to the ERD?

## Stage 8: Instagram and Facebook

- **M1. Answers written in the Instagram / Facebook apps.** Meta sends a copy of them, like the WhatsApp phone echo, but the spec describes only WhatsApp, so they are skipped and the conversation here misses them. Save them too?
- **M2. Two Instagram accounts of the same person.** A customer holds one Instagram id and one Facebook id, so linking a second account to the same customer is an error. OK?
- **M3. Text only.** On Instagram and Facebook the CRM sends text; buttons and files are not built.
- **M4. Wait for reply (action 13).** A reply in any channel resumes the run, also when the question was sent on WhatsApp. OK?
