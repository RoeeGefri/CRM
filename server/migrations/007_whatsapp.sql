-- Stage 6: WhatsApp (official Meta Cloud API)

CREATE TABLE crm_integration (
  id                    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind                  SMALLINT NOT NULL UNIQUE CHECK (kind IN (1)),  -- 1 WhatsApp (more kinds later, e.g. SMS)
  is_active             BOOLEAN NOT NULL DEFAULT FALSE,
  phone_number          TEXT,
  phone_number_id       TEXT,
  business_account_id   TEXT UNIQUE,
  access_token          TEXT,          -- encrypted; never shown after saving
  webhook_verify_token  TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE crm_message_template (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name            TEXT NOT NULL,
  language        TEXT NOT NULL,
  category        SMALLINT CHECK (category IN (1, 2, 3)),  -- 1 marketing, 2 utility, 3 authentication
  body            TEXT,
  variable_count  INT NOT NULL DEFAULT 0,
  buttons         JSONB,
  status          SMALLINT NOT NULL CHECK (status IN (1, 2, 3)), -- 1 pending, 2 approved, 3 rejected
  external_id     TEXT,
  synced_at       TIMESTAMPTZ,
  UNIQUE (name, language)
);

CREATE TABLE crm_message (
  id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id          BIGINT REFERENCES crm_customer (id),  -- empty = unknown number ("unassigned", Q13)
  event_id             BIGINT REFERENCES crm_event (id),
  channel              SMALLINT NOT NULL DEFAULT 1 CHECK (channel IN (1)),   -- 1 WhatsApp
  direction            SMALLINT NOT NULL CHECK (direction IN (1, 2)),        -- 1 inbound, 2 outbound
  phone                TEXT NOT NULL CHECK (phone ~ '^[0-9]+$'),            -- the other side, normalized (Q14)
  kind                 SMALLINT NOT NULL CHECK (kind BETWEEN 1 AND 6), -- 1 text 2 template 3 buttons 4 media 5 location 6 button press
  body                 TEXT,
  template_id          BIGINT REFERENCES crm_message_template (id),
  media_url            TEXT,
  button_payload       TEXT,
  reply_to_message_id  BIGINT REFERENCES crm_message (id),
  external_id          TEXT UNIQUE,
  status               SMALLINT NOT NULL CHECK (status BETWEEN 1 AND 6), -- 1 queued 2 sent 3 delivered 4 read 5 failed 6 received
  error                TEXT,
  sent_by_user_id      BIGINT REFERENCES crm_user (id),
  run_step_id          BIGINT REFERENCES crm_automation_run_step (id),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  status_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX crm_message_customer ON crm_message (customer_id, created_at DESC);
CREATE INDEX crm_message_phone ON crm_message (phone, created_at DESC);

-- Automations: trigger 6 (WhatsApp message received), action 13 (wait for reply),
-- condition sources 6 reply text, 7 button pressed, 8 replied?
ALTER TABLE crm_automation ADD COLUMN new_contacts_only BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE crm_automation DROP CONSTRAINT crm_automation_trigger_type_check;
ALTER TABLE crm_automation ADD CONSTRAINT crm_automation_trigger_type_check CHECK (trigger_type BETWEEN 1 AND 6);
ALTER TABLE crm_automation_action DROP CONSTRAINT crm_automation_action_action_type_check;
ALTER TABLE crm_automation_action ADD CONSTRAINT crm_automation_action_action_type_check CHECK (action_type BETWEEN 1 AND 13);
ALTER TABLE crm_automation_condition DROP CONSTRAINT crm_automation_condition_source_check;
ALTER TABLE crm_automation_condition ADD CONSTRAINT crm_automation_condition_source_check CHECK (source BETWEEN 1 AND 8);
ALTER TABLE crm_automation_run_step ADD COLUMN reply_message_id BIGINT REFERENCES crm_message (id);
