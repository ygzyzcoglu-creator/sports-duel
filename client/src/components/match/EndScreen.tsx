import { Link } from 'react-router-dom';
import type { SideStats } from '@sports-duel/shared';
import type { MatchDto } from '../../lib/match';
import { Icon } from '../Icon';

const ROWS: [keyof SideStats | 'cards', string][] = [
  ['attacks', 'Hücum'], ['chances', 'Pozisyon'], ['shots', 'Şut'], ['scores', 'Skor'], ['stops', 'Durdurulan hücum'],
  ['saves', 'Kurtarış'], ['rebounds', 'Ribaund'], ['turnovers', 'Top kaybı'], ['cards', 'Oynanan kart'], ['momentumSpent', 'Harcanan momentum'],
];

export function EndScreen({ match, onRematch, busy, rematchLabel = 'Tekrar Oyna' }: { match: MatchDto; onRematch: () => void; busy: boolean; rematchLabel?: string }) {
  const v = match.view;
  const me = v.me;
  const res = v.result;
  const outcome = res === 'draw' ? 'draw' : res === me ? 'win' : 'loss';
  const title = { win: 'GALİBİYET', draw: 'BERABERLİK', loss: 'MAĞLUBİYET' }[outcome];
  const val = (side: 0 | 1, key: (typeof ROWS)[number][0]) => {
    const s = v.sides[side].stats;
    if (key === 'cards') return s.cardsPlayed.attack + s.cardsPlayed.defense + s.cardsPlayed.poison;
    return s[key] as number;
  };
  const mvp = match.summary?.mvp;
  return (
    <div className="modal-backdrop end-backdrop">
      <div className={`modal end-screen ${outcome}`} role="dialog" aria-modal aria-label="Maç sonucu">
        <div className="end-title">{title}</div>
        {v.forfeit !== null && <p className="muted center">{v.forfeit === me ? 'Hükmen / teslim olarak kaybedildi.' : 'Rakip çekildi.'}</p>}
        <div className="end-score">
          <span>{v.sides[0].name}</span>
          <b>{v.sides[0].score} – {v.sides[1].score}</b>
          <span>{v.sides[1].name}</span>
        </div>
        {mvp && <p className="center mvp"><Icon name="star" size={16} /> Maçın oyuncusu: <b lang="en">{mvp.name}</b> ({mvp.scores} skor, {mvp.stops} savunma)</p>}
        <table className="end-stats">
          <thead><tr><th>{v.sides[0].name}</th><th /><th>{v.sides[1].name}</th></tr></thead>
          <tbody>
            {ROWS.filter(([k]) => v.sport === 'basketball' || k !== 'rebounds').filter(([k]) => v.sport === 'football' || k !== 'saves').map(([k, label]) => {
              const a = val(0, k);
              const b = val(1, k);
              // fewer turnovers is better; card/momentum usage is informational only
              const better = (x: number, y: number) => (k === 'cards' || k === 'momentumSpent' ? false : k === 'turnovers' ? x < y : x > y);
              return <tr key={k}><td className={better(a, b) ? 'lead' : ''}>{a}</td><th>{label}</th><td className={better(b, a) ? 'lead' : ''}>{b}</td></tr>;
            })}
          </tbody>
        </table>
        {match.rewards && (
          <div className="end-rewards">
            <span><Icon name="coin" size={18} /> +{match.rewards.coins} coin</span>
            <span><Icon name="star" size={18} /> +{match.rewards.xp} XP</span>
            {match.rewards.levelUp && <span className="levelup">Seviye {match.rewards.levelUp}!</span>}
          </div>
        )}
        {match.ratingChange && (
          <p className="center rating-change">
            Derece: {match.ratingChange.before} → <b>{match.ratingChange.after}</b>{' '}
            <span className={match.ratingChange.after >= match.ratingChange.before ? 'up' : 'down'}>
              ({match.ratingChange.after >= match.ratingChange.before ? '+' : ''}{match.ratingChange.after - match.ratingChange.before})
            </span>
          </p>
        )}
        {match.unratedReason && <p className="muted small center unrated">{match.unratedReason}</p>}
        {match.mode === 'ranked' && !match.ratingChange && !match.unratedReason && match.view.forfeit !== null && match.view.forfeit !== match.view.me && (
          <p className="muted small center unrated">Rakip maçın başında teslim oldu: bu galibiyet derecene işlenmedi, yalnızca teslim olanın derecesi düştü.</p>
        )}
        {match.mode !== 'bot' && match.rewards && match.rewards.coins === 0 && !match.rewards.capped && (match.mode === 'friendly' || match.mode === 'private') && (
          <p className="muted small center">Dostluk ve özel oda maçları coin vermez.</p>
        )}
        {match.competition && (
          <p className="muted small center">Sonuç <b>{match.competition.name}</b> fikstürüne işlendi. Lig ve kupa maçları coin vermez; ödül sezon sonunda ilk iki sıraya verilir.</p>
        )}
        {match.rewards?.capped && <p className="muted small center">Günlük ödüllü bot maçı sınırına ulaştın; bugün coin verilmiyor.</p>}
        <div className="actions center">
          <button className="btn primary" onClick={onRematch} disabled={busy}>{rematchLabel}</button>
          <Link className="btn" to={`/arena/${match.sport}`}>Arenaya Dön</Link>
        </div>
      </div>
    </div>
  );
}
