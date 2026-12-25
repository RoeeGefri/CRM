-- Stage 7: reminders (crm_reminder). Every user writes them for themselves; never deleted, only canceled.
CREATE TABLE crm_reminder (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id      BIGINT NOT NULL REFERENCES crm_user (id),
  customer_id  BIGINT REFERENCES crm_customer (id),   -- optional
  event_id     BIGINT REFERENCES crm_event (id),      -- optional, an event of the same customer
  notes        TEXT NOT NULL,
  remind_at    TIMESTAMPTZ NOT NULL,
  status       SMALLINT NOT NULL DEFAULT 1 CHECK (status IN (1, 2, 3)),  -- 1 waiting, 2 fired, 3 canceled
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (event_id IS NULL OR customer_id IS NOT NULL)
);
CREATE INDEX crm_reminder_user ON crm_reminder (user_id, status, remind_at);
CREATE INDEX crm_reminder_due ON crm_reminder (remind_at) WHERE status = 1;

-- The reminder that made the notification: where a click goes when there is no event and no customer.
ALTER TABLE crm_notification ADD COLUMN reminder_id BIGINT REFERENCES crm_reminder (id);
