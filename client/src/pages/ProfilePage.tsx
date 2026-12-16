import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { SPORT_LABELS } from '@sports-duel/shared';
import { matchApi, LEVEL_LABELS, type MatchHistoryItem } from '../lib/match';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useGame } from '../lib/game';
import { Icon } from '../components/Icon';
import { Spinner } from '../components/Spinner';

const XP_PER_LEVEL = 1000;

export function ProfilePage() {
  const { profile, loadProfile, reset } = useGame();
  const logout = useAuth((s) => s.logout);
  const nav = useNavigate();
  const [history, setHistory] = useState<MatchHistoryItem[] | null>(null);
  useEffect(() => { loadProfile().catch(() => {}); }, [loadProfile]);
  useEffect(() => { matchApi.history().then((r) => setHistory(r.matches)).catch(() => setHistory([])); }, []);
  if (!profile) return <Spinner />;
  const { user, wallet, stats } = profile;

  return (
    <div className="profile">
      <section className="panel profile-head">
        <div className="avatar xl">{user.username.slice(0, 2).toUpperCase()}</div>
        <div>
          <h1>{user.username}</h1>
          <p className="muted">Üyelik: {new Date(user.createdAt).toLocaleDateString('tr-TR')}</p>
          <div className="level">
            <b>Seviye {user.level}</b>
            <div className="bar"><i style={{ width: `${(user.xp % XP_PER_LEVEL) / 10}%` }} /></div>
            <small>{user.xp % XP_PER_LEVEL} / {XP_PER_LEVEL} XP</small>
          </div>
        </div>
        <button className="btn ghost" onClick={() => { logout(); reset(); nav('/login'); }}>Çıkış yap</button>
      </section>

      <section className="stat-tiles">
        <div className="tile"><Icon name="coin" /><b>{wallet.coins}</b><span>Coins (ücretsiz)</span></div>
        <div className="tile"><Icon name="gem" /><b>{wallet.gems}</b><span>Gems (premium · Aşama 5)</span></div>
        <div className="tile"><Icon name="cards" /><b>{stats.cardsOwned}</b><span>Toplam kart</span></div>
        <div className="tile"><Icon name="star" /><b>{stats.uniqueCards}</b><span>Farklı kart</span></div>
        <div className="tile"><Icon name="football" /><b>{stats.bySport.football}</b><span>Futbol kartı</span></div>
        <div className="tile"><Icon name="basketball" /><b>{stats.bySport.basketball}</b><span>Basketbol kartı</span></div>
        <div className="tile"><Icon name="versus" /><b>{stats.matchesPlayed}</b><span>Oynanan maç</span></div>
        <div className="tile"><Icon name="chart" /><b>{stats.matchesPlayed ? `${Math.round((stats.wins / stats.matchesPlayed) * 100)}%` : '—'}</b><span>Kazanma oranı</span></div>
      </section>

      <section className="panel">
        <h2>Maç Geçmişi</h2>
        {!history ? <p className="muted">Yükleniyor…</p> : history.length === 0 ? (
          <p className="muted">Henüz bitmiş maçın yok. <Link to="/arena/football">Arenaya git</Link> ve bota karşı oyna.</p>
        ) : (
          <table className="history">
            <thead><tr><th>Sonuç</th><th>Skor</th><th>Spor</th><th>Rakip</th><th>Ödül</th><th>Tarih</th></tr></thead>
            <tbody>
              {history.map((m) => {
                const res = m.result === 'p1' ? 'G' : m.result === 'p2' ? 'M' : 'B';
                return (
                  <tr key={m.id}>
                    <td><span className={`res res-${res}`}>{res}</span>{m.forfeit && <small className="muted"> hükmen</small>}</td>
                    <td><b>{m.score1}–{m.score2}</b></td>
                    <td lang="en">{SPORT_LABELS[m.sport]}</td>
                    <td>{m.opponent} <small className="muted">({LEVEL_LABELS[m.bot_level]})</small></td>
                    <td>{m.rewards ? `+${m.rewards.coins} coin · +${m.rewards.xp} XP` : '—'}</td>
                    <td className="muted">{new Date(m.finished_at).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <section className="panel">
        <h2>Henüz aktif olmayan profil alanları</h2>
        <ul className="muted">
          <li>Profil fotoğrafı yükleme — Aşama 3 (şu an baş harfli avatar)</li>
          <li>Çevrimiçi maç geçmişi (gerçek rakipler) — Aşama 3 (şu an yalnızca bot maçları)</li>
          <li>Lig derecesi ve sıralama — Aşama 4</li>
          <li>Başarımlar — Aşama 5</li>
        </ul>
      </section>
    </div>
  );
}
