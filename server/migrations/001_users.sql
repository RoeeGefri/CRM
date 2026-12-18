-- Stage 0: users (crm_user)
CREATE TABLE crm_user (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  full_name     TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE CHECK (email = lower(email)),
  google_sub    TEXT UNIQUE,
  role          SMALLINT NOT NULL CHECK (role IN (1, 2)), -- 1 admin, 2 user
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
