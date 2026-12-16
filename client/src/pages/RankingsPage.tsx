import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PLACEMENT_GAMES, RANK_TIERS, RANKED_SEASON, SPORT_LABELS, type Sport } from '@sports-duel/shared';
import { rankingApi, type PastSeason, type RankingEntry, type RankingsResponse } from '../lib/competition';
import { useAuth } from '../lib/auth';
import { Avatar } from '../components/Avatar';
import { Icon } from '../components/Icon';
import { Spinner } from '../components/Spinner';

export function RankingsPage() {
  const me = useAuth((s) => s.user);
  const [sport, setSport] = useState<Sport>('football');
  const [scope, setScope] = useState<'global' | 'friends'>('global');
  const [data, setData] = useState<RankingsResponse | null>(null);
  const [past, setPast] = useState<PastSeason[]>([]);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    rankingApi.get(sport, scope).then(setData).catch((e) => setErr(e.message));
    rankingApi.history(sport).then((r) => setPast(r.seasons)).catch(() => setPast([]));
  }, [sport, scope]);

  const daysLeft = data ? Math.max(0, Math.ceil((new Date(data.season.endsAt).getTime() - Date.now()) / 86_400_000)) : 0;
  const row = (e: RankingEntry) => (
    <tr key={e.user.id} className={e.user.id === me?.id ? 'me' : ''}>
      <td className={`rank r${e.rank}`}>{e.rank}</td>
      <td><Link className="player-link" to={`/players/${e.user.username}`}><Avatar id={e.user.id} name={e.user.username} avatar={e.user.avatar} size="sm" /> {e.user.username}</Link></td>
      <td><span className={`tier tier-${e.tier}`}>{e.tierName}</span></td>
      <td><b>{e.display}</b></td>
      <td>{e.wins}-{e.draws}-{e.losses}</td>
      <td className="muted">{e.games}</td>
    </tr>
  );

  return (
    <div className="rankings-page">
      <div className="arena-header">
        <Icon name="chart" size={44} />
        <div><h1 lang="en">Rankings</h1><p className="muted">Ranked maçların Glicko-2 derecesine göre sezon sıralaması.</p></div>
      </div>
      {err && <p className="form-error">{err}</p>}
      <div className="rank-controls">
        <div className="chips">{(['football', 'basketball'] as Sport[]).map((s) => <button key={s} className={`chip ${sport === s ? 'active' : ''}`} onClick={() => setSport(s)}><Icon name={s} size={12} /> {SPORT_LABELS[s]}</button>)}</div>
        <div className="chips">{(['global', 'friends'] as const).map((s) => <button key={s} className={`chip ${scope === s ? 'active' : ''}`} onClick={() => setScope(s)}>{s === 'global' ? 'Genel' : 'Arkadaşlar'}</button>)}</div>
      </div>
      {!data ? <Spinner /> : (
        <div className="leagues-grid">
          <section className="panel">
            <div className="panel-head">
              <h2>{data.season.name}</h2>
              <span className="status-pill s-regular">{daysLeft} gün kaldı · {data.rankedPlayers} sıralı oyuncu</span>
            </div>
            {data.placement && <p className="form-ok">Yerleştirme maçları: {data.placement.games}/{data.placement.needed}. {data.placement.needed - data.placement.games} Ranked maç daha oynayınca sıralamaya girersin.</p>}
            {data.entries.length === 0 ? (
              <p className="muted">Bu sezon henüz kimse {PLACEMENT_GAMES} yerleştirme maçını tamamlamadı. <Link to={`/online?sport=${sport}`}>Ranked oyna</Link></p>
            ) : (
              <div className="table-scroll">
                <table className="history rank-table">
                  <thead><tr><th>#</th><th>Oyuncu</th><th>Lig</th><th>Puan</th><th title="Galibiyet-Beraberlik-Mağlubiyet">G-B-M</th><th>Maç</th></tr></thead>
                  <tbody>
                    {data.entries.map(row)}
                    {data.me && !data.entries.some((e) => e.user.id === data.me!.user.id) && <><tr className="gap"><td colSpan={6}>…</td></tr>{row(data.me)}</>}
                  </tbody>
                </table>
              </div>
            )}
            <p className="muted small">Görünen puan temkinli derecedir (derece − 2×belirsizlik): az maç oynayan biri şanslı birkaç galibiyetle zirveye çıkamaz. Sezon {RANKED_SEASON.lengthDays} gün sürer; sonunda dereceler 1500'e doğru yarı yarıya yaklaştırılır ve yerleştirme yeniden başlar.</p>
          </section>
          <div className="friends-side">
            <section className="panel">
              <h2>Sezon Sonu Ödülleri</h2>
              <ul className="reward-list">
                {[...RANK_TIERS].reverse().map((t) => <li key={t.id}><span className={`tier tier-${t.id}`}>{t.name}</span><span>{data.rewards.byTier[t.id] ?? 0} coin</span></li>)}
              </ul>
              <p className="muted small">İlk üçe ek olarak {data.rewards.topThreeBonus.join(' / ')} coin ve trofe. Ödüller yalnızca ücretsiz coin'dir; derece satın alınamaz.</p>
            </section>
            <section className="panel">
              <h2>Geçmiş Sezonlar</h2>
              {past.length === 0 ? <p className="muted small">Henüz kapanmış sezon yok.</p> : past.map((s) => (
                <div key={s.id} className="podium">
                  <b>{s.name}</b>
                  <ol>{s.podium.map((p) => <li key={p.rank}><Link to={`/players/${p.user.username}`}>{p.user.username}</Link> <span className={`tier tier-${p.tier}`}>{p.display}</span></li>)}</ol>
                </div>
              ))}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
