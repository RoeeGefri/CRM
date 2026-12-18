-- Stage 4: automations (4.1 basic + 4.2 IF branching) and system settings

-- System settings: a single row (one business per installation).
CREATE TABLE crm_settings (
  id                    INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  max_automation_depth  INT NOT NULL DEFAULT 5 CHECK (max_automation_depth >= 0)
);
INSERT INTO crm_settings (id) VALUES (1);

CREATE TABLE crm_automation (
  id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name                 TEXT NOT NULL,
  description          TEXT,
  is_active            BOOLEAN NOT NULL DEFAULT FALSE,
  -- 1 event opened, 2 event entered state, 3 customer created, 4 customer field changed, 5 time based
  trigger_type         SMALLINT NOT NULL CHECK (trigger_type BETWEEN 1 AND 5),
  flow_id              BIGINT REFERENCES crm_flow (id),         -- triggers 1, 2
  state_id             BIGINT REFERENCES crm_flow_state (id),   -- trigger 2
  field_name           TEXT,                                    -- triggers 4, 5
  offset_amount        INT,                                     -- trigger 5: negative = before, positive = after
  offset_unit          SMALLINT CHECK (offset_unit IN (1, 2)),  -- trigger 5: 1 hours, 2 days
  condition_logic      SMALLINT NOT NULL DEFAULT 1 CHECK (condition_logic IN (1, 2)), -- 1 AND, 2 OR
  max_steps_per_run    INT NOT NULL DEFAULT 50 CHECK (max_steps_per_run > 0),
  loop_ack_by_user_id  BIGINT REFERENCES crm_user (id),
  loop_ack_at          TIMESTAMPTZ
);

CREATE TABLE crm_automation_action (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  automation_id    BIGINT NOT NULL REFERENCES crm_automation (id) ON DELETE CASCADE,
  seq              INT NOT NULL,
  -- 1 update customer field, 2 move event, 3 open event, 4 email, 5 WhatsApp, 6 SMS, 7 notify user,
  -- 8 webhook, 9 wait, 10 IF, 11 assign owner, 12 end
  action_type      SMALLINT NOT NULL CHECK (action_type BETWEEN 1 AND 12),
  params           JSONB,                 -- not for type 10
  next_seq         INT,                   -- empty = the next seq in order; not for type 10
  on_failure       SMALLINT CHECK (on_failure IN (1, 2)), -- 1 the run fails, 2 continue to the next step
  condition_logic  SMALLINT CHECK (condition_logic IN (1, 2)), -- type 10 only
  then_seq         INT,                   -- type 10 only, empty = end of run
  else_seq         INT,                   -- type 10 only, empty = end of run
  UNIQUE (automation_id, seq)
);

CREATE TABLE crm_automation_condition (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  automation_id  BIGINT NOT NULL REFERENCES crm_automation (id) ON DELETE CASCADE,
  action_id      BIGINT REFERENCES crm_automation_action (id) ON DELETE CASCADE, -- empty = trigger condition
  -- 1 customer field, 2 event field, 3 event current state, 4 step result, 5 step execution count
  source         SMALLINT NOT NULL CHECK (source BETWEEN 1 AND 5),
  field_name     TEXT,                    -- sources 1, 2
  step_seq       INT,                     -- sources 4, 5
  -- 1 equals, 2 not equals, 3 greater, 4 less, 5 empty, 6 not empty, 7 contains, 8 greater or equal
  operator       SMALLINT NOT NULL CHECK (operator BETWEEN 1 AND 8),
  value          TEXT                     -- not for operators 5, 6
);
CREATE INDEX crm_automation_condition_automation ON crm_automation_condition (automation_id);

CREATE TABLE crm_automation_run (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  automation_id  BIGINT NOT NULL REFERENCES crm_automation (id) ON DELETE CASCADE,
  customer_id    BIGINT REFERENCES crm_customer (id),
  event_id       BIGINT REFERENCES crm_event (id),
  parent_run_id  BIGINT REFERENCES crm_automation_run (id),
  depth          INT NOT NULL DEFAULT 0,
  status         SMALLINT NOT NULL CHECK (status BETWEEN 1 AND 4), -- 1 waiting, 2 running, 3 succeeded, 4 failed
  started_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at    TIMESTAMPTZ,
  error          TEXT
);
CREATE INDEX crm_automation_run_automation ON crm_automation_run (automation_id, started_at DESC);
CREATE INDEX crm_automation_run_customer ON crm_automation_run (automation_id, customer_id, started_at DESC);

CREATE TABLE crm_automation_run_step (
  id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id            BIGINT NOT NULL REFERENCES crm_automation_run (id) ON DELETE CASCADE,
  action_id         BIGINT REFERENCES crm_automation_action (id) ON DELETE SET NULL, -- see QUESTIONS.md A3
  status            SMALLINT NOT NULL CHECK (status BETWEEN 1 AND 4), -- 1 waiting, 2 done, 3 failed, 4 skipped
  condition_result  BOOLEAN,              -- type 10 only
  scheduled_for     TIMESTAMPTZ NOT NULL DEFAULT now(),
  executed_at       TIMESTAMPTZ,
  error             TEXT
);
CREATE INDEX crm_automation_run_step_run ON crm_automation_run_step (run_id, id);
-- The worker picks waiting steps whose time has come.
CREATE INDEX crm_automation_run_step_due ON crm_automation_run_step (scheduled_for) WHERE status = 1;

ALTER TABLE crm_notification
  ADD CONSTRAINT crm_notification_run_fk FOREIGN KEY (run_id) REFERENCES crm_automation_run (id);

-- Re-creates the rows that must always exist (used by the tests after emptying the tables).
CREATE FUNCTION crm_seed() RETURNS void LANGUAGE sql AS
  $$ INSERT INTO crm_settings (id) VALUES (1) ON CONFLICT DO NOTHING $$;
