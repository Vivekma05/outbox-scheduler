CREATE TABLE campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  request_key text NOT NULL,
  request_hash text NOT NULL,
  sender text NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  delay_ms integer NOT NULL CHECK (delay_ms >= 0),
  hourly_limit integer NOT NULL CHECK (hourly_limit > 0),
  recipient_count integer NOT NULL,
  hour_window timestamptz,
  used integer NOT NULL DEFAULT 0,
  UNIQUE(user_id, request_key)
);

-- Each pending delivery is also an outbox record until it reaches a terminal state.
CREATE TABLE deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES campaigns(id),
  recipient text NOT NULL,
  position integer NOT NULL,
  due_at timestamptz NOT NULL,
  publish_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','sending','sent','failed','uncertain')),
  claimed_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  finished_at timestamptz,
  preview_url text,
  detail text,
  UNIQUE(campaign_id, recipient)
);
CREATE INDEX deliveries_outbox ON deliveries(publish_at, due_at) WHERE status = 'scheduled';
CREATE INDEX deliveries_in_flight ON deliveries(claimed_at) WHERE status = 'sending';
CREATE INDEX deliveries_by_campaign ON deliveries(campaign_id, position);

-- All worker instances share this row for a physical SMTP login.
CREATE TABLE sender_capacity (
  sender text PRIMARY KEY,
  hour_window timestamptz,
  used integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT '-infinity',
  active_delivery uuid
);

-- A later Slack consumer can notify the affected account once per window.
CREATE TABLE limit_events (
  user_id uuid NOT NULL REFERENCES users(id),
  sender text NOT NULL,
  scope text NOT NULL,
  hour_window timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id, sender, scope, hour_window)
);
