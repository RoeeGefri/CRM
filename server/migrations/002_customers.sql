-- Stage 1: customers (crm_customer)
CREATE TABLE crm_customer (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  first_name  TEXT NOT NULL,
  last_name   TEXT NOT NULL,
  birth_date  DATE,
  id_number   TEXT UNIQUE,                         -- unique, not required
  phone       TEXT CHECK (phone ~ '^[0-9]+$'),     -- digits only, international (972501234567), Q14
  email       TEXT,
  gender      SMALLINT CHECK (gender IN (1, 2)),   -- see QUESTIONS.md C1
  city        TEXT,
  street      TEXT,
  zip_code    TEXT,
  notes       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX crm_customer_last_name ON crm_customer (lower(last_name));
CREATE INDEX crm_customer_phone ON crm_customer (phone);
