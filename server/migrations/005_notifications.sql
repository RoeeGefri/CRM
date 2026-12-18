-- Stage 5: notifications (crm_notification). In-app only; never deleted.
CREATE TABLE crm_notification (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id      BIGINT NOT NULL REFERENCES crm_user (id),
  text         TEXT NOT NULL,
  customer_id  BIGINT REFERENCES crm_customer (id),   -- optional
  event_id     BIGINT REFERENCES crm_event (id),      -- optional, an event of the same customer
  run_id       BIGINT,                                -- set when an automation created it (FK added in stage 4)
  is_read      BOOLEAN NOT NULL DEFAULT FALSE,
  read_at      TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (is_read = (read_at IS NOT NULL))
);
CREATE INDEX crm_notification_user ON crm_notification (user_id, created_at DESC);
CREATE INDEX crm_notification_unread ON crm_notification (user_id) WHERE NOT is_read;
