-- Stage 9: leads (crm_lead), one row per form someone filled: on the site, or inside a Google / Meta ad.
CREATE TABLE crm_lead (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  form_type    SMALLINT NOT NULL CHECK (form_type IN (1, 2, 3)),  -- 1 site form, 2 Google form, 3 Meta form
  source       SMALLINT NOT NULL CHECK (source IN (1, 2, 3)),     -- 1 Google paid, 2 Meta paid, 3 other
  campaign     TEXT,
  name         TEXT,
  phone        TEXT CHECK (phone ~ '^[0-9]+$'),                   -- normalized (Q14)
  email        TEXT,
  message      TEXT,                                              -- also the answers to extra questions
  customer_id  BIGINT REFERENCES crm_customer (id),               -- empty until linked
  external_id  TEXT UNIQUE,                                       -- the lead's id at Google / Meta; empty for the site
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX crm_lead_created ON crm_lead (created_at DESC, id DESC);
CREATE INDEX crm_lead_customer ON crm_lead (customer_id);

-- Trigger 7 (lead received), optionally only from one kind of form or one source.
ALTER TABLE crm_automation ADD COLUMN lead_form_type SMALLINT CHECK (lead_form_type IN (1, 2, 3));
ALTER TABLE crm_automation ADD COLUMN lead_source SMALLINT CHECK (lead_source IN (1, 2, 3));
ALTER TABLE crm_automation DROP CONSTRAINT crm_automation_trigger_type_check;
ALTER TABLE crm_automation ADD CONSTRAINT crm_automation_trigger_type_check CHECK (trigger_type BETWEEN 1 AND 7);
ALTER TABLE crm_automation_run ADD COLUMN lead_id BIGINT REFERENCES crm_lead (id);

-- Connections: 1 WhatsApp, 2 Instagram, 3 Facebook, 4 Google lead forms (its key is kept in webhook_verify_token).
ALTER TABLE crm_integration DROP CONSTRAINT crm_integration_kind_check;
ALTER TABLE crm_integration ADD CONSTRAINT crm_integration_kind_check CHECK (kind IN (1, 2, 3, 4));
ALTER TABLE crm_integration ADD COLUMN account_id TEXT;  -- kinds 2, 3: the Instagram account / Facebook page
