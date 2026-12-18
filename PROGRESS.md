# Build progress

Stages are built one by one. Each stage has its own branch and is merged into `main` when it passes its tests.

| Stage | Branch | Status |
|---|---|---|
| Setup (repo, spec, docs) | main | done |
| 0 Users and login | stage-0-users | done |
| 1 Customers | stage-1-customers | done |
| 2 Flows | stage-2-flows | done |
| 3 Events | stage-3-events | not started |
| 5 Notifications | stage-5-notifications | not started |
| 4 Automations (graph editor) | stage-4-automations | not started |
| 6 WhatsApp | stage-6-whatsapp | not started |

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
