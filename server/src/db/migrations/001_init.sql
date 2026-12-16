-- SPORTS DUEL — initial schema (Aşama 1)
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username      text NOT NULL,
  email         text NOT NULL,
  password_hash text NOT NULL,
  avatar        text NOT NULL DEFAULT 'default',
  level         integer NOT NULL DEFAULT 1 CHECK (level >= 1),
  xp            integer NOT NULL DEFAULT 0 CHECK (xp >= 0),
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);
CREATE UNIQUE INDEX users_username_lower_uq ON users (lower(username));
CREATE UNIQUE INDEX users_email_lower_uq ON users (lower(email));

-- Two strictly separated economies. Negative balances are impossible at the DB level.
CREATE TABLE wallets (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  coins   bigint NOT NULL DEFAULT 0 CHECK (coins >= 0),
  gems    bigint NOT NULL DEFAULT 0 CHECK (gems >= 0)
);

-- Append-only audit trail of every balance change (written in the same transaction).
CREATE TABLE wallet_ledger (
  id         bigserial PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  currency   text NOT NULL CHECK (currency IN ('coins', 'gems')),
  delta      bigint NOT NULL,
  reason     text NOT NULL,
  ref        text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wallet_ledger_user_idx ON wallet_ledger (user_id, created_at DESC);

CREATE TABLE card_definitions (
  id               text PRIMARY KEY,
  sport            text NOT NULL CHECK (sport IN ('football', 'basketball')),
  kind             text NOT NULL CHECK (kind IN ('player', 'attack', 'defense', 'poison')),
  name             text NOT NULL,
  rarity           text NOT NULL CHECK (rarity IN ('common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic')),
  series           text NOT NULL,
  acquisition      text NOT NULL CHECK (acquisition IN ('starter', 'standard', 'premium', 'paid_only', 'reward')),
  data             jsonb NOT NULL,
  data_source      text NOT NULL DEFAULT 'sample',
  requires_license boolean NOT NULL DEFAULT false,
  active           boolean NOT NULL DEFAULT true,
  version          integer NOT NULL DEFAULT 1,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  -- legends can never be obtainable through free channels
  CONSTRAINT legends_paid_only CHECK (series <> 'legends' OR acquisition = 'paid_only')
);
CREATE INDEX card_definitions_sport_kind_idx ON card_definitions (sport, kind) WHERE active;

-- Each owned card is a unique instance (enables trading / market later).
CREATE TABLE user_cards (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_id     text NOT NULL REFERENCES card_definitions(id),
  source      text NOT NULL,
  acquired_at timestamptz NOT NULL DEFAULT now(),
  locked      boolean NOT NULL DEFAULT false
);
CREATE INDEX user_cards_user_idx ON user_cards (user_id);

CREATE TABLE decks (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sport      text NOT NULL CHECK (sport IN ('football', 'basketball')),
  name       text NOT NULL,
  formation  text,
  lineup     jsonb NOT NULL DEFAULT '[]',
  tactics    jsonb NOT NULL DEFAULT '[]',
  is_active  boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX decks_user_idx ON decks (user_id, sport);
-- At most one active deck per user and sport.
CREATE UNIQUE INDEX decks_one_active_uq ON decks (user_id, sport) WHERE is_active;
