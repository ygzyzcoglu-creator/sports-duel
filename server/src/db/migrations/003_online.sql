-- SPORTS DUEL — online play (Aşama 3)

-- Refresh tokens: rotated on every use; reuse of a rotated token revokes the whole family.
CREATE TABLE refresh_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family      uuid NOT NULL,
  token_hash  text NOT NULL UNIQUE,           -- sha256 of the random token; the token itself is never stored
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens (family);

-- Uploaded profile pictures (small, re-encoded by the client, type-sniffed by the server).
CREATE TABLE user_avatars (
  user_id     uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mime        text NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp')),
  data        bytea NOT NULL CHECK (octet_length(data) <= 262144),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Friendships: one row per pair (stored with user_lo < user_hi), requester tells who asked.
CREATE TABLE friendships (
  user_lo     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_hi     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requester   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status      text NOT NULL CHECK (status IN ('pending', 'accepted')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  PRIMARY KEY (user_lo, user_hi),
  CHECK (user_lo < user_hi),
  CHECK (requester IN (user_lo, user_hi))
);
CREATE INDEX friendships_hi_idx ON friendships (user_hi);

-- Glicko-2 ratings per sport (ranked only).
CREATE TABLE ratings (
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sport       text NOT NULL CHECK (sport IN ('football', 'basketball')),
  rating      double precision NOT NULL DEFAULT 1500,
  rd          double precision NOT NULL DEFAULT 350,
  volatility  double precision NOT NULL DEFAULT 0.06,
  games       integer NOT NULL DEFAULT 0,
  wins        integer NOT NULL DEFAULT 0,
  losses      integer NOT NULL DEFAULT 0,
  draws       integer NOT NULL DEFAULT 0,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, sport)
);
CREATE INDEX ratings_board_idx ON ratings (sport, rating DESC);

-- Matchmaking queue (works across server instances via FOR UPDATE SKIP LOCKED).
CREATE TABLE mm_queue (
  user_id     uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  sport       text NOT NULL CHECK (sport IN ('football', 'basketball')),
  mode        text NOT NULL CHECK (mode IN ('quick', 'ranked')),
  rating      double precision NOT NULL,
  enqueued_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mm_queue_pool_idx ON mm_queue (sport, mode, enqueued_at);

-- Friendly match invites between friends.
CREATE TABLE match_invites (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_user   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sport       text NOT NULL CHECK (sport IN ('football', 'basketball')),
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled', 'expired')),
  match_id    uuid REFERENCES matches(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL
);
CREATE INDEX match_invites_to_idx ON match_invites (to_user, status);
CREATE UNIQUE INDEX match_invites_pending_uq ON match_invites (from_user, to_user) WHERE status = 'pending';

-- Private rooms joined with a short code.
CREATE TABLE private_rooms (
  code        text PRIMARY KEY CHECK (code ~ '^[A-Z2-9]{6}$'),
  host_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sport       text NOT NULL CHECK (sport IN ('football', 'basketball')),
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'started', 'closed')),
  match_id    uuid REFERENCES matches(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL
);
CREATE UNIQUE INDEX private_rooms_open_host_uq ON private_rooms (host_id) WHERE status = 'open';

-- Two-sided matches: per-side timeout counters.
ALTER TABLE matches RENAME COLUMN consecutive_timeouts TO timeouts1;
ALTER TABLE matches ADD COLUMN timeouts2 integer NOT NULL DEFAULT 0;
ALTER TABLE matches ADD COLUMN rating_change jsonb;
CREATE INDEX matches_p2_idx ON matches (player2_id, created_at DESC);
CREATE INDEX matches_deadline_idx ON matches (turn_deadline) WHERE status = 'active';

-- A user may be in at most one running match, whichever side they are on.
-- (Enforced by the database: a second insert for the same user fails.)
CREATE TABLE active_players (
  user_id   uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  match_id  uuid NOT NULL REFERENCES matches(id) ON DELETE CASCADE
);
INSERT INTO active_players (user_id, match_id) SELECT player1_id, id FROM matches WHERE status = 'active';
DROP INDEX matches_one_active_uq;

-- Per-player rewards (a match now has up to two human players).
CREATE TABLE match_rewards (
  match_id    uuid NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  coins       integer NOT NULL CHECK (coins >= 0),
  xp          integer NOT NULL CHECK (xp >= 0),
  capped      boolean NOT NULL,
  rewardable  boolean NOT NULL,      -- counts toward the daily rewarded-match cap
  level_up    integer,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, user_id)
);
CREATE INDEX match_rewards_user_day_idx ON match_rewards (user_id, created_at);
INSERT INTO match_rewards (match_id, user_id, coins, xp, capped, rewardable, level_up, created_at)
  SELECT id, player1_id, (rewards->>'coins')::int, (rewards->>'xp')::int, (rewards->>'capped')::boolean, true,
         (rewards->>'levelUp')::int, coalesce(finished_at, now())
  FROM matches WHERE rewards IS NOT NULL;
ALTER TABLE matches DROP COLUMN rewards;
