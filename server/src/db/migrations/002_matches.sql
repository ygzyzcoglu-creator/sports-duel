-- SPORTS DUEL — matches (Aşama 2)
CREATE TABLE matches (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sport                text NOT NULL CHECK (sport IN ('football', 'basketball')),
  mode                 text NOT NULL CHECK (mode IN ('bot', 'quick', 'ranked', 'friendly', 'private')),
  player1_id           uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  player2_id           uuid REFERENCES users(id) ON DELETE SET NULL,
  bot_level            text CHECK (bot_level IN ('easy', 'normal', 'hard')),
  status               text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'finished')),
  -- Full authoritative engine state (incl. RNG + hidden hands). Never sent to clients as-is.
  state                jsonb NOT NULL,
  turn_deadline        timestamptz,
  consecutive_timeouts integer NOT NULL DEFAULT 0,
  result               text CHECK (result IN ('p1', 'p2', 'draw')),
  forfeit              boolean NOT NULL DEFAULT false,
  score1               integer NOT NULL DEFAULT 0,
  score2               integer NOT NULL DEFAULT 0,
  rewards              jsonb,
  created_at           timestamptz NOT NULL DEFAULT now(),
  finished_at          timestamptz
);
CREATE INDEX matches_p1_idx ON matches (player1_id, created_at DESC);
-- One running match per user (bot matches for now; online modes join this rule in Aşama 3).
CREATE UNIQUE INDEX matches_one_active_uq ON matches (player1_id) WHERE status = 'active';
