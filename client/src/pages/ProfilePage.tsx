import { AccountPanel } from '../components/SafetyActions';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { SPORT_LABELS, type Sport } from '@sports-duel/shared';
import { matchApi, LEVEL_LABELS, MODE_LABELS, type MatchHistoryItem } from '../lib/match';
import { signOut, useAuth } from '../lib/auth';
import { api } from '../lib/api';
import { useGame } from '../lib/game';
import { disconnectRealtime } from '../lib/socket';
import { Avatar } from '../components/Avatar';
import { Icon } from '../components/Icon';
import { Spinner } from '../components/Spinner';

const XP_PER_LEVEL = 1000;

/** Center-crops and re-encodes an image to 256×256 in the browser (strips metadata, keeps uploads small). */
async function toAvatarDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const side = Math.min(bitmap.width, bitmap.height);
  canvas.getContext('2d')!.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
  const webp = canvas.toDataURL('image/webp', 0.85);
  return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', 0.85);
}

export function ProfilePage() {
  const { profile, loadProfile, reset } = useGame();
  const { user: me, setUser } = useAuth();
  const nav = useNavigate();
  const [history, setHistory] = useState<MatchHistoryItem[] | null>(null);
  const [avatarMsg, setAvatarMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => { loadProfile().catch(() => {}); }, [loadProfile]);
  useEffect(() => { matchApi.history().then((r) => setHistory(r.matches)).catch(() => setHistory([])); }, []);
  if (!profile) return <Spinner />;
  const { user, wallet, stats, ratings } = profile;

  const setAvatar = async (avatar: string) => {
    if (me) setUser({ ...me, avatar });
    await loadProfile().catch(() => {});
  };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setAvatarMsg(null);
    try {
      const image = await toAvatarDataUrl(file);
      const r = await api<{ avatar: string }>('/api/profile/avatar', { method: 'PUT', body: { image } });
      await setAvatar(r.avatar);
    } catch (e) {
      setAvatarMsg((e as Error).message || 'Görsel okunamadı.');
    }
  };

  return (
    <div className="profile">
      <section className="panel profile-head">
        <div className="avatar-edit">
          <Avatar id={user.id} name={user.username} avatar={user.avatar} size="xl" />
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => void upload(e.target.files?.[0])} aria-label="Profil fotoğrafı seç" />
          <div className="avatar-buttons">
            <button className="btn small" onClick={() => fileRef.current?.click()}>Fotoğraf Yükle</button>
            {user.avatar.startsWith('upload:') && <button className="btn small ghost" onClick={async () => setAvatar((await api<{ avatar: string }>('/api/profile/avatar', { method: 'DELETE' })).avatar)}>Kaldır</button>}
          </div>
          {avatarMsg && <small className="err">{avatarMsg}</small>}
        </div>
        <div>
          <h1 className="username-title">{user.username}</h1>
          <p className="muted">Üyelik: {new Date(user.createdAt).toLocaleDateString('tr-TR')} · <Link to={`/players/${user.username}`}>Herkese açık profilim ve trofelerim</Link> · <Link to="/rankings">Sıralama</Link></p>
          <div className="level">
            <b>Seviye {user.level}</b>
            <div className="bar"><i style={{ width: `${(user.xp % XP_PER_LEVEL) / 10}%` }} /></div>
            <small>{user.xp % XP_PER_LEVEL} / {XP_PER_LEVEL} XP</small>
          </div>
        </div>
        <button className="btn ghost" onClick={async () => { disconnectRealtime(); await signOut(); reset(); nav('/login'); }}>Çıkış yap</button>
      </section>

      <section className="stat-tiles">
        <div className="tile"><Icon name="coin" /><b>{wallet.coins}</b><span>Coins (ücretsiz)</span></div>
        <div className="tile"><Icon name="gem" /><b>{wallet.gems}</b><span>Gems (premium · Aşama 5)</span></div>
        <div className="tile"><Icon name="cards" /><b>{stats.cardsOwned}</b><span>Toplam kart</span></div>
        <div className="tile"><Icon name="star" /><b>{stats.uniqueCards}</b><span>Farklı kart</span></div>
        <div className="tile"><Icon name="versus" /><b>{stats.matchesPlayed}</b><span>Oynanan maç</span></div>
        <div className="tile"><Icon name="chart" /><b>{stats.matchesPlayed ? `${Math.round((stats.wins / stats.matchesPlayed) * 100)}%` : '—'}</b><span>Kazanma oranı</span></div>
        {(['football', 'basketball'] as Sport[]).map((s) => {
          const r = ratings[s];
          return (
            <div key={s} className="tile rating-tile">
              <Icon name={s} />
              {r ? <b className={`tier tier-${r.tier}`}>{r.placement ? r.tierName : `${r.tierName} · ${r.display}`}</b> : <b className="muted">Derecesiz</b>}
              <span><span lang="en">{SPORT_LABELS[s]}</span> Ranked{r ? ` · ${r.wins}G ${r.draws}B ${r.losses}M` : ''}</span>
            </div>
          );
        })}
      </section>

      <section className="panel">
        <h2>Maç Geçmişi</h2>
        {!history ? <p className="muted">Yükleniyor…</p> : history.length === 0 ? (
          <p className="muted">Henüz bitmiş maçın yok. <Link to="/online">Çevrimiçi oyna</Link> ya da <Link to="/arena/football">bota karşı</Link> başla.</p>
        ) : (
          <table className="history">
            <thead><tr><th>Sonuç</th><th>Skor</th><th>Mod</th><th>Rakip</th><th>Ödül</th><th>Tarih</th></tr></thead>
            <tbody>
              {history.map((m) => {
                const res = m.outcome === 'win' ? 'G' : m.outcome === 'loss' ? 'M' : 'B';
                const delta = m.ratingChange ? m.ratingChange.after - m.ratingChange.before : null;
                return (
                  <tr key={m.id}>
                    <td><span className={`res res-${res}`}>{res}</span>{m.forfeit && <small className="muted"> hükmen</small>}</td>
                    <td><b>{m.myScore}–{m.oppScore}</b></td>
                    <td><Icon name={m.sport} size={14} /> {MODE_LABELS[m.mode]}{delta !== null && <small className={delta >= 0 ? 'up' : 'down'}> {delta >= 0 ? '+' : ''}{delta}</small>}</td>
                    <td>{m.opponent}{m.botLevel && <small className="muted"> ({LEVEL_LABELS[m.botLevel]})</small>}</td>
                    <td>{m.rewards ? `+${m.rewards.coins} coin · +${m.rewards.xp} XP` : '—'}</td>
                    <td className="muted">{new Date(m.finishedAt).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <section className="panel">
        <h2>Başarımlar</h2>
        <p className="muted">Başarımların ve görevlerin <Link to="/quests">Quests</Link> sayfasında.</p>
      </section>

      <AccountPanel />
    </div>
  );
}
