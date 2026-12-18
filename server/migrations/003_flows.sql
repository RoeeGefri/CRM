-- Stage 2: flows (crm_flow, crm_flow_state, crm_flow_transition)
CREATE TABLE crm_flow (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT,
  is_active   BOOLEAN NOT NULL DEFAULT FALSE  -- a new flow is created inactive
);

CREATE TABLE crm_flow_state (
  id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  flow_id   BIGINT NOT NULL REFERENCES crm_flow (id),
  name      TEXT NOT NULL,
  is_start  BOOLEAN NOT NULL DEFAULT FALSE,
  is_end    BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (flow_id, id)
);
CREATE INDEX crm_flow_state_flow ON crm_flow_state (flow_id);

CREATE TABLE crm_flow_transition (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  flow_id        BIGINT NOT NULL REFERENCES crm_flow (id),
  from_state_id  BIGINT NOT NULL,
  to_state_id    BIGINT NOT NULL,
  -- both states must belong to the same flow
  FOREIGN KEY (flow_id, from_state_id) REFERENCES crm_flow_state (flow_id, id),
  FOREIGN KEY (flow_id, to_state_id) REFERENCES crm_flow_state (flow_id, id),
  UNIQUE (from_state_id, to_state_id)
);
CREATE INDEX crm_flow_transition_flow ON crm_flow_transition (flow_id);
