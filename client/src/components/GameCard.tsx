import { useRef, type CSSProperties } from 'react';
import {
  RARITY_INFO, KIND_LABELS, getAbility,
  type CardDefinition, type PlayerCard, type TacticCard,
} from '@sports-duel/shared';
import { Portrait } from './Portrait';
import { Icon } from './Icon';
import { keyStats, nameLang } from '../lib/cardStats';

const SERIES_TAG: Record<string, string> = { legends: 'LEGENDS', special: 'SPECIAL', limited: 'LIMITED' };

export type CardSize = 'xs' | 'sm' | 'md' | 'lg';

interface Props {
  card: CardDefinition;
  size?: CardSize;
  count?: number;
  owned?: boolean;
  selected?: boolean;
  badge?: string;
  onClick?: () => void;
  tilt?: boolean;
}

export function GameCard({ card, size = 'md', count, owned = true, selected, badge, onClick, tilt = true }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const legend = card.series === 'legends';

  // Lightweight 3D tilt following the pointer (disabled on xs cards and for touch).
  const onMove = (e: React.PointerEvent) => {
    if (!tilt || size === 'xs' || e.pointerType !== 'mouse' || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    ref.current.style.setProperty('--rx', `${(-y * 10).toFixed(2)}deg`);
    ref.current.style.setProperty('--ry', `${(x * 12).toFixed(2)}deg`);
    ref.current.style.setProperty('--mx', `${((x + 0.5) * 100).toFixed(1)}%`);
    ref.current.style.setProperty('--my', `${((y + 0.5) * 100).toFixed(1)}%`);
  };
  const onLeave = () => {
    ref.current?.style.setProperty('--rx', '0deg');
    ref.current?.style.setProperty('--ry', '0deg');
  };

  const classes = [
    'gcard', `size-${size}`, `rarity-${card.rarity}`, `kind-${card.kind}`, `sport-${card.sport}`,
    legend && 'legend', `series-${card.series}`, !owned && 'unowned', selected && 'selected', onClick && 'clickable',
  ].filter(Boolean).join(' ');

  return (
    <div
      ref={ref}
      className={classes}
      style={{ '--rarity': RARITY_INFO[card.rarity].color } as CSSProperties}
      onPointerMove={onMove}
      onPointerLeave={onLeave}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onClick()) : undefined}
      aria-label={`${card.name}, ${RARITY_INFO[card.rarity].label}`}
      data-card-id={card.id}
    >
      <div className="gcard-inner">
        {card.kind === 'player' ? <PlayerFace card={card} size={size} /> : <TacticFace card={card} size={size} />}
        <div className="gcard-shine" />
      </div>
      {count !== undefined && count > 1 && <div className="gcard-count">×{count}</div>}
      {badge && <div className="gcard-badge">{badge}</div>}
      {!owned && <div className="gcard-lock"><Icon name="lock" size={18} /></div>}
    </div>
  );
}

function PlayerFace({ card, size }: { card: PlayerCard; size: CardSize }) {
  const d = card.data;
  const stats = keyStats(card);
  return (
    <>
      <div className="pc-top">
        <div className="pc-ovr">
          <span className="pc-ovr-num">{d.overall}</span>
          <span className="pc-pos">{d.position}</span>
        </div>
        <div className="pc-rarity" lang="en" title={RARITY_INFO[card.rarity].label}>
          {SERIES_TAG[card.series] ?? RARITY_INFO[card.rarity].label.toUpperCase()}
        </div>
      </div>
      <div className="pc-art">
        <Portrait sport={card.sport} art={d.art} number={(d.art.seed % 98) + 1} legend={card.series === 'legends'} />
      </div>
      <div className="pc-name" lang={nameLang(card)}>{card.name}</div>
      {size !== 'xs' && (
        <>
          <div className="pc-meta">
            <span>{d.club}</span>
            <span className="dot">•</span>
            <span>{d.nation}</span>
          </div>
          <div className="pc-stats">
            {stats.map((s) => (
              <div key={s.key} className="pc-stat">
                <b>{s.value}</b>
                <span>{s.short}</span>
              </div>
            ))}
          </div>
          {d.abilities.length > 0 && size !== 'sm' && (
            <div className="pc-abilities">
              {d.abilities.map((a) => (
                <span key={a} className="pc-ability" title={getAbility(a)?.description}>
                  <Icon name="star" size={10} /> {getAbility(a)?.name ?? a}
                </span>
              ))}
            </div>
          )}
          {card.dataSource === 'sample' && <div className="pc-sample">ÖRNEK VERİ</div>}
        </>
      )}
    </>
  );
}

function TacticFace({ card, size }: { card: TacticCard; size: CardSize }) {
  const d = card.data;
  return (
    <>
      <div className="tc-top">
        <span className="tc-kind" lang="en"><Icon name={card.kind} size={14} /> {KIND_LABELS[card.kind].toUpperCase()}</span>
        <span className="tc-cost" title="Momentum maliyeti">
          {Array.from({ length: d.cost }, (_, i) => <i key={i} />)}
        </span>
      </div>
      <div className="tc-art">
        <Icon name={card.kind} size={size === 'xs' ? 34 : 64} />
      </div>
      <div className="tc-name" lang={nameLang(card)}>{card.name}</div>
      {size !== 'xs' && (
        <>
          {size !== 'sm' && <div className="tc-desc">{d.description}</div>}
          <div className="tc-mods">
            {Object.entries(d.modifiers).map(([k, v]) => (
              <span key={k} className={v! >= 0 ? 'up' : 'down'}>{v! > 0 ? '+' : ''}{v} {k}</span>
            ))}
          </div>
          <div className="tc-foot">
            <span>{d.durationTurns} tur</span>
            <span>{RARITY_INFO[card.rarity].label}</span>
          </div>
        </>
      )}
    </>
  );
}
