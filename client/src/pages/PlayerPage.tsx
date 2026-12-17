import { SafetyActions } from '../components/SafetyActions';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { SPORT_LABELS, type Sport } from '@sports-duel/shared';
import { rankingApi, TROPHY_LABELS, type PlayerProfile } from '../lib/competition';
import { friendsApi, MODE_LABELS, type MatchMode } from '../lib/match';
import { ApiError } from '../lib/api';
import { Avatar } from '../components/Avatar';
import { Icon } from '../components/Icon';
import { Spinner } from '../components/Spinner';

export function PlayerPage() {
  const { username } = useParams<{ username: string }>();
  const [p, setP] = useState<PlayerProfile | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => rankingApi.player(username!).then(setP).catch((e: ApiError) => setErr(e.status === 404 ? 'Oyuncu bulunamadı.' : e.message));
  useEffect(() => { setP(null); setErr(null); void load(); }, [username]); // eslint-disable-line react-hooks/exhaustive-deps

  if (err) return <div className="panel"><p className="form-error">{err}</p><Link to="/rankings">Sıralamaya dön</Link></div>;
  if (!p) return <Spinner />;
  const addFriend = async () => {
    try { await friendsApi.request(p.user.username); setMsg(null); await load(); } catch (e) { setMsg((e as ApiError).message); }
  };
  const winRate = p.stats.played ? Math.round((p.stats.wins / p.stats.played) * 100) : 0;
  return (
    <div className="player-page">
      <section className="panel profile-head">
        <Avatar id={p.user.id} name={p.user.username} avatar={p.user.avatar} size="xl" online={p.online ?? undefined} />
        <div>
          <h1 className="username-title">{p.user.username}</h1>
          <p className="muted">Seviye {p.user.level} · {new Date(p.user.createdAt).toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' })} tarihinden beri
            {p.online !== null && <> · {p.online ? 'Çevrimiçi' : 'Çevrimdışı'}</>}</p>
          {p.relation === 'self' && <Link className="btn small" to="/profile">Profilimi düzenle</Link>}
          {p.relation === 'none' && <button className="btn small primary" onClick={addFriend}>Arkadaş Ekle</button>}
          {p.relation === 'outgoing' && <span className="role-pill">Arkadaşlık isteği gönderildi</span>}
          {p.relation === 'incoming' && <Link className="btn small primary" to="/friends">İsteği yanıtla</Link>}
          {p.relation === 'friend' && <span className="role-pill">Arkadaş</span>}
          {msg && <p className="muted small">{msg}</p>}
          {p.relation !== 'self' && <SafetyActions username={p.user.username} onBlocked={() => void load()} />}
        </div>
      </section>

      <section className="stat-tiles">
        <div className="tile"><Icon name="versus" /><b>{p.stats.played}</b><span>Çevrimiçi maç</span></div>
        <div className="tile"><Icon name="star" /><b>%{winRate}</b><span>Kazanma oranı</span></div>
        {(['football', 'basketball'] as Sport[]).map((s) => {
          const r = p.ratings[s];
          return (
            <div key={s} className="tile rating-tile"><Icon name={s} />
              {r ? <><b className={`tier tier-${r.tier}`}>{r.placement ? '—' : r.display}</b><span>{SPORT_LABELS[s]} · {r.tierName}</span></> : <><b className="muted">—</b><span>{SPORT_LABELS[s]} · Ranked yok</span></>}
            </div>
          );
        })}
      </section>

      <div className="leagues-grid">
        <section className="panel">
          <h2>Son Çevrimiçi Maçlar</h2>
          {p.recent.length === 0 ? <p className="muted">Gösterilecek çevrimiçi maç yok. (Bot maçları herkese açık profilde görünmez.)</p> : (
            <table className="history">
              <thead><tr><th>Sonuç</th><th>Skor</th><th>Mod</th><th>Rakip</th><th>Tarih</th></tr></thead>
              <tbody>{p.recent.map((m) => {
                const res = m.outcome === 'win' ? 'G' : m.outcome === 'loss' ? 'M' : 'B';
                return (
                  <tr key={m.id}>
                    <td><span className={`res res-${res}`}>{res}</span>{m.forfeit && <small className="muted"> hükmen</small>}</td>
                    <td><b>{m.myScore}–{m.oppScore}</b></td>
                    <td><Icon name={m.sport} size={14} /> {MODE_LABELS[m.mode as MatchMode] ?? m.mode}</td>
                    <td><Link to={`/players/${m.opponent}`}>{m.opponent}</Link></td>
                    <td className="muted">{new Date(m.finishedAt).toLocaleDateString('tr-TR')}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          )}
        </section>
        <div className="friends-side">
          <section className="panel">
            <h2>Trofeler</h2>
            {p.trophies.length === 0 ? <p className="muted small">Henüz trofe yok.</p> : (
              <ul className="trophy-list">{p.trophies.map((t, i) => (
                <li key={i} className={`trophy t-${t.kind}`}>
                  <Icon name="trophy" size={22} />
                  <div><b>{TROPHY_LABELS[t.kind]}</b> · {t.competitionId ? <Link to={`/leagues/${t.competitionId}`}>{t.title}</Link> : t.title}<small>{t.detail}</small></div>
                </li>
              ))}</ul>
            )}
          </section>
          {p.seasons.length > 0 && (
            <section className="panel">
              <h2>Dereceli Sezonlar</h2>
              <ul className="reward-list">{p.seasons.map((s, i) => <li key={i}><span>{s.name} · {SPORT_LABELS[s.sport]}</span><span>{s.rank}. · <span className={`tier tier-${s.tier}`}>{s.display}</span></span></li>)}</ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
