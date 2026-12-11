ALTER TABLE campaigns
  ADD COLUMN html text,
  ADD COLUMN attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN indexed_at timestamptz;

ALTER TABLE deliveries ADD COLUMN starred boolean NOT NULL DEFAULT false;
CREATE INDEX campaigns_unindexed ON campaigns(id) WHERE indexed_at IS NULL;
CREATE INDEX campaigns_owner ON campaigns(user_id, id);
CREATE INDEX deliveries_open ON deliveries(campaign_id, position) WHERE status IN ('scheduled', 'sending');
