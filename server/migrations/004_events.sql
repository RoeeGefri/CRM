-- Stage 3: events (crm_event, crm_event_state_log)
CREATE TABLE crm_event (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id    BIGINT NOT NULL REFERENCES crm_customer (id),
  flow_id        BIGINT NOT NULL REFERENCES crm_flow (id),
  opened_date    DATE NOT NULL DEFAULT CURRENT_DATE,
  owner_user_id  BIGINT REFERENCES crm_user (id)    -- optional
);
CREATE INDEX crm_event_customer ON crm_event (customer_id);
CREATE INDEX crm_event_flow ON crm_event (flow_id);
CREATE INDEX crm_event_owner ON crm_event (owner_user_id);

-- No current-state column: current state = to_state_id of the highest seq row that is not canceled.
-- No from-state column: it is the to_state_id of the previous active row.
CREATE TABLE crm_event_state_log (
  id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id             BIGINT NOT NULL REFERENCES crm_event (id),
  seq                  INT NOT NULL,
  to_state_id          BIGINT NOT NULL REFERENCES crm_flow_state (id),
  changed_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  changed_by_user_id   BIGINT REFERENCES crm_user (id),  -- empty when an automation made the change
  is_canceled          BOOLEAN NOT NULL DEFAULT FALSE,
  canceled_at          TIMESTAMPTZ,
  canceled_by_user_id  BIGINT REFERENCES crm_user (id),
  UNIQUE (event_id, seq),                                -- also the index for "latest row per event"
  CHECK (is_canceled = (canceled_at IS NOT NULL))
);
