import { RARITY_INFO, FOOTBALL_LINE_LABELS, type ActiveEffect, type MatchPlayer } from '@sports-duel/shared';
import { Icon } from '../Icon';

interface Props {
  player: MatchPlayer;
  effects: ActiveEffect[];
  side: 0 | 1;
  selected?: boolean;
  marked?: boolean;
  targetable?: boolean;
  highlight?: boolean;
  dim?: boolean;
  onClick?: () => void;
  label?: string;
}

/** Compact in-match player piece: overall, position, energy, active effects. */
export function PlayerToken({ player, effects, side, selected, marked, targetable, highlight, dim, onClick, label }: Props) {
  const mine = effects.filter((e) => e.targetSide === side && (e.targetPlayer === null || e.targetPlayer === player.uid));
  const energyColor = player.energy > 66 ? '#34d399' : player.energy > 33 ? '#fbbf24' : '#f87171';
  const cls = ['token', selected && 'selected', marked && 'marked', targetable && 'targetable', highlight && 'highlight', dim && 'dim', onClick && 'clickable']
    .filter(Boolean).join(' ');
  return (
    <button type="button" className={cls} onClick={onClick} disabled={!onClick} style={{ '--rarity': RARITY_INFO[player.rarity].color } as React.CSSProperties}
      aria-label={`${player.name}, ${player.position}, overall ${player.overall}`} data-uid={player.uid}>
      <div className="token-top">
        <b className="token-ovr">{player.overall}</b>
        <span className="token-pos">{player.position}</span>
        {player.fit < 1 && <span className={`token-fit ${player.fit < 0.8 ? 'bad' : ''}`} title="Pozisyon uyumu">{Math.round(player.fit * 100)}%</span>}
      </div>
      <div className="token-name" lang="en">{player.name}</div>
      <div className="token-slot">{player.slot === 'ANY' ? '' : FOOTBALL_LINE_LABELS[player.slot]}</div>
      <div className="energy" title={`Enerji ${Math.round(player.energy)}`}><i style={{ width: `${player.energy}%`, background: energyColor }} /></div>
      {mine.length > 0 && (
        <div className="token-effects">
          {mine.map((e) => {
            const positive = Object.values(e.modifiers).some((v) => v > 0);
            return (
              <span key={e.eid} className={`fx ${e.poison ? 'poison' : positive ? 'buff' : 'debuff'}`} title={`${e.name} (${e.turnsLeft} tur): ${Object.entries(e.modifiers).map(([k, v]) => `${v > 0 ? '+' : ''}${v} ${k}`).join(', ')}`}>
                <Icon name={e.poison ? 'poison' : positive ? 'attack' : 'defense'} size={10} />
              </span>
            );
          })}
        </div>
      )}
      {label && <span className="token-label">{label}</span>}
    </button>
  );
}
