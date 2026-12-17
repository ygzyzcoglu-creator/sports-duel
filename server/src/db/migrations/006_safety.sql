-- SPORTS DUEL — safety, moderation and privacy (Aşama 6)

-- Roles are granted only from the command line (scripts/grantRole.ts), never through the API.
ALTER TABLE users
  ADD COLUMN role            text NOT NULL DEFAULT 'player' CHECK (role IN ('player', 'moderator', 'admin')),
  ADD COLUMN banned_until    timestamptz,
  ADD COLUMN ban_reason      text,
  ADD COLUMN failed_logins   integer NOT NULL DEFAULT 0,
  ADD COLUMN locked_until    timestamptz,
  ADD COLUMN terms_version   text,
  ADD COLUMN terms_accepted_at timestamptz,
  -- Account deletion anonymises the row instead of deleting it: purchase/ledger records must be kept
  -- for accounting, but nothing in them identifies the person any more.
  ADD COLUMN deleted_at      timestamptz;

-- Accounts created before consent tracking existed.
UPDATE users SET terms_version = 'pre-2026-12', terms_accepted_at = created_at WHERE terms_version IS NULL;

CREATE TABLE user_blocks (
  blocker_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
CREATE INDEX user_blocks_blocked_idx ON user_blocks (blocked_id);

CREATE TABLE reports (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid REFERENCES users(id) ON DELETE SET NULL,
  target_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason      text NOT NULL CHECK (reason IN ('cheating', 'boosting', 'offensive_name', 'harassment', 'other')),
  detail      text,
  match_id    uuid REFERENCES matches(id) ON DELETE SET NULL,
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'actioned', 'dismissed')),
  resolution  text,
  resolved_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE UNIQUE INDEX reports_one_open_uq ON reports (reporter_id, target_id) WHERE status = 'open';
CREATE INDEX reports_status_idx ON reports (status, created_at);

-- Automatic abuse signals (ranked pair limit hit, market wash-trading limit hit, ...) for moderators to review.
CREATE TABLE abuse_flags (
  id         bigserial PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  other_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  kind       text NOT NULL,
  detail     jsonb NOT NULL DEFAULT '{}',
  reviewed   boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX abuse_flags_open_idx ON abuse_flags (reviewed, created_at DESC);

-- Moderator actions are audited.
CREATE TABLE moderation_log (
  id           bigserial PRIMARY KEY,
  moderator_id uuid REFERENCES users(id) ON DELETE SET NULL,
  target_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  action       text NOT NULL,
  detail       jsonb NOT NULL DEFAULT '{}',
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- Why a ranked match did not change ratings (shown to both players).
ALTER TABLE matches ADD COLUMN unrated_reason text;
CREATE INDEX matches_ranked_pair_idx ON matches (finished_at) WHERE mode = 'ranked' AND rating_change IS NOT NULL;
