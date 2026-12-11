CREATE TABLE slack_attempts (
  user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  session_hash text NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
  state_hash text UNIQUE NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE slack_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid UNIQUE NOT NULL REFERENCES users ON DELETE CASCADE,
  workspace text NOT NULL,
  channel text NOT NULL,
  encrypted_hook text NOT NULL
);

CREATE TABLE slack_alerts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  connection_id uuid NOT NULL REFERENCES slack_connections ON DELETE CASCADE,
  sender text NOT NULL,
  hour_window timestamptz NOT NULL,
  sender_limit integer NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
  UNIQUE (connection_id, sender, hour_window)
);
CREATE INDEX slack_alerts_pending ON slack_alerts(next_attempt,id) WHERE status='pending';
