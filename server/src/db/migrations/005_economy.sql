-- SPORTS DUEL — packs, premium currency, payments, quests, achievements, card market (Aşama 5)

-- Only cards obtained with free coins (or bought on the market) can be traded / quick-sold.
-- Gem-bought and starter cards are bound to the account: premium value never turns into free coins.
ALTER TABLE user_cards ADD COLUMN tradable boolean NOT NULL DEFAULT false;

-- Every pack opening is recorded with what it produced (audit trail and "recent pulls").
CREATE TABLE pack_openings (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pack_id    text NOT NULL,
  sport      text NOT NULL CHECK (sport IN ('football', 'basketball')),
  currency   text NOT NULL CHECK (currency IN ('coins', 'gems')),
  price      integer NOT NULL CHECK (price >= 0),
  cards      jsonb NOT NULL,             -- [{instanceId, cardId, rarity, slot}]
  pity_used  boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pack_openings_user_idx ON pack_openings (user_id, pack_id, created_at DESC);

-- Bad-luck protection counter per account and pack.
CREATE TABLE pack_pity (
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pack_id  text NOT NULL,
  misses   integer NOT NULL DEFAULT 0 CHECK (misses >= 0),
  PRIMARY KEY (user_id, pack_id)
);

-- Real-money gem purchases. Gems are credited only when the payment provider confirms (webhook).
CREATE TABLE purchases (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bundle_id    text NOT NULL,
  gems         integer NOT NULL CHECK (gems > 0),
  amount       integer NOT NULL CHECK (amount > 0),       -- minor units, incl. VAT
  currency     text NOT NULL,
  provider     text NOT NULL CHECK (provider IN ('stripe', 'sandbox')),
  provider_ref text UNIQUE,                               -- checkout session id
  payment_ref  text,                                      -- provider payment id (refund lookup)
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'expired', 'refunded')),
  gems_clawed  integer NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  paid_at      timestamptz,
  refunded_at  timestamptz
);
CREATE INDEX purchases_user_idx ON purchases (user_id, created_at DESC);

-- Webhook idempotency: each provider event is processed at most once.
CREATE TABLE payment_events (
  provider    text NOT NULL,
  event_id    text NOT NULL,
  type        text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, event_id)
);

-- Daily / season quest progress. period_key = 'YYYY-MM-DD' (daily, UTC) or 'season:<id>'.
CREATE TABLE user_quests (
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  quest_id     text NOT NULL,
  period_key   text NOT NULL,
  progress     integer NOT NULL DEFAULT 0,
  claimed_at   timestamptz,
  PRIMARY KEY (user_id, quest_id, period_key)
);

CREATE TABLE user_achievements (
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  achievement_id text NOT NULL,
  coins          integer NOT NULL,
  claimed_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, achievement_id)
);

-- Player-to-player market: coins only.
CREATE TABLE market_listings (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_card_id uuid REFERENCES user_cards(id) ON DELETE SET NULL,  -- history survives a later quick-sell
  card_id      text NOT NULL REFERENCES card_definitions(id),
  price        integer NOT NULL CHECK (price > 0),
  fee          integer NOT NULL CHECK (fee >= 0),
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'sold', 'cancelled', 'expired')),
  buyer_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  closed_at    timestamptz
);
CREATE UNIQUE INDEX market_one_active_per_card ON market_listings (user_card_id) WHERE status = 'active';
CREATE INDEX market_active_idx ON market_listings (card_id, price) WHERE status = 'active';
CREATE INDEX market_seller_idx ON market_listings (seller_id, status);
CREATE INDEX market_sold_idx ON market_listings (card_id, closed_at DESC) WHERE status = 'sold';
