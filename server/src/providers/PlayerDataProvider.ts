import type { PlayerCard, Sport } from '@sports-duel/shared';

/**
 * Contract for player data sources. The game ships with `SamplePlayerProvider` (fictional data).
 * A licensed provider (official league data partner) implements the same interface; its records are
 * written with `data_source = 'provider:<name>'` and existing card ids are versioned, never rewritten silently.
 */
export interface PlayerDataProvider {
  readonly name: string;
  /** True only when backed by a licensed source with a real update feed. */
  readonly isLicensed: boolean;
  /** When the data was last refreshed from the source; null = static data. */
  lastUpdatedAt(): Promise<Date | null>;
  listPlayers(sport: Sport): Promise<PlayerCard[]>;
}

export class SamplePlayerProvider implements PlayerDataProvider {
  readonly name = 'sample';
  readonly isLicensed = false;
  constructor(private players: PlayerCard[]) {}
  async lastUpdatedAt() { return null; }
  async listPlayers(sport: Sport) { return this.players.filter((p) => p.sport === sport); }
}
