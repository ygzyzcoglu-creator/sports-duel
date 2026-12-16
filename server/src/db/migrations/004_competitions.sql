-- SPORTS DUEL — leagues, cups, ranked seasons (Aşama 4)

ALTER TABLE matches DROP CONSTRAINT matches_mode_check;
ALTER TABLE matches ADD CONSTRAINT matches_mode_check CHECK (mode IN ('bot', 'quick', 'ranked', 'friendly', 'private', 'league', 'cup'));

-- A competition is a user-run league or cup; it can run many seasons/editions.
CREATE TABLE competitions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind          text NOT NULL CHECK (kind IN ('league', 'cup')),
  name          text NOT NULL CHECK (char_length(name) BETWEEN 3 AND 40),
  sport         text NOT NULL CHECK (sport IN ('football', 'basketball')),
  emblem        jsonb NOT NULL,
  owner_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  capacity      integer NOT NULL CHECK (capacity BETWEEN 3 AND 16),
  is_public     boolean NOT NULL DEFAULT false,
  join_code     text NOT NULL UNIQUE CHECK (join_code ~ '^[A-Z2-9]{8}$'),
  double_round  boolean NOT NULL DEFAULT false,      -- leagues: home and away
  playoff_size  integer NOT NULL DEFAULT 0 CHECK (playoff_size IN (0, 2, 4)),
  round_days    integer NOT NULL DEFAULT 2 CHECK (round_days BETWEEN 1 AND 7),
  archived      boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX competitions_public_idx ON competitions (is_public, sport) WHERE NOT archived;
-- Fair-use: a user owns at most a handful of running competitions (checked in the service, indexed here).
CREATE INDEX competitions_owner_idx ON competitions (owner_id) WHERE NOT archived;

CREATE TABLE competition_members (
  competition_id uuid NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role           text NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
  joined_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (competition_id, user_id)
);
CREATE INDEX competition_members_user_idx ON competition_members (user_id);

CREATE TABLE competition_invites (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  competition_id uuid NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invited_by     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX competition_invites_pending_uq ON competition_invites (competition_id, user_id) WHERE status = 'pending';

CREATE TABLE competition_seasons (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  competition_id uuid NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
  number         integer NOT NULL,
  status         text NOT NULL DEFAULT 'registration' CHECK (status IN ('registration', 'regular', 'playoffs', 'finished')),
  participants   uuid[] NOT NULL DEFAULT '{}',        -- frozen at kick-off, seed order
  started_at     timestamptz,
  finished_at    timestamptz,
  champion_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  runner_up_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (competition_id, number)
);
-- At most one season that is not finished per competition.
CREATE UNIQUE INDEX competition_seasons_open_uq ON competition_seasons (competition_id) WHERE status <> 'finished';

CREATE TABLE fixtures (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id   uuid NOT NULL REFERENCES competition_seasons(id) ON DELETE CASCADE,
  stage       text NOT NULL,                         -- 'regular' | 'semi' | 'final' | 'cup'
  round       integer NOT NULL,
  slot        integer NOT NULL DEFAULT 0,            -- position within the round (bracket order)
  home_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  away_id     uuid REFERENCES users(id) ON DELETE SET NULL,   -- NULL = bye
  status      text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'playing', 'done', 'walkover', 'void')),
  match_id    uuid REFERENCES matches(id) ON DELETE SET NULL,
  home_score  integer,
  away_score  integer,
  winner_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_by  text,                                  -- 'match' | 'tiebreak' | 'admin' | 'auto' | 'bye' | 'left'
  deadline    timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fixtures_season_idx ON fixtures (season_id, stage, round, slot);
CREATE INDEX fixtures_match_idx ON fixtures (match_id) WHERE match_id IS NOT NULL;
CREATE INDEX fixtures_deadline_idx ON fixtures (deadline) WHERE status = 'scheduled';

-- Fixture challenges reuse the invite pipeline.
ALTER TABLE match_invites ADD COLUMN fixture_id uuid REFERENCES fixtures(id) ON DELETE CASCADE;

-- Trophies: competition titles and ranked season finishes (shown on public profiles).
CREATE TABLE user_trophies (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (kind IN ('league_champion', 'league_runner_up', 'cup_winner', 'cup_runner_up', 'ranked_season')),
  title          text NOT NULL,
  detail         text,
  competition_id uuid REFERENCES competitions(id) ON DELETE SET NULL,
  coins          integer NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX user_trophies_user_idx ON user_trophies (user_id, created_at DESC);

-- Global ranked seasons (both sports share the calendar).
CREATE TABLE ranked_seasons (
  id         serial PRIMARY KEY,
  name       text NOT NULL,
  starts_at  timestamptz NOT NULL,
  ends_at    timestamptz NOT NULL,
  status     text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed'))
);
CREATE UNIQUE INDEX ranked_seasons_active_uq ON ranked_seasons (status) WHERE status = 'active';

CREATE TABLE ranked_season_results (
  season_id  integer NOT NULL REFERENCES ranked_seasons(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sport      text NOT NULL,
  rank       integer NOT NULL,
  display    integer NOT NULL,
  tier       text NOT NULL,
  games      integer NOT NULL,
  wins       integer NOT NULL,
  coins      integer NOT NULL,
  PRIMARY KEY (season_id, user_id, sport)
);
CREATE INDEX ranked_season_results_board_idx ON ranked_season_results (season_id, sport, rank);
