import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { SPORT_LABELS, type Sport } from '@sports-duel/shared';
import { matchApi, onlineApi, MODE_LABELS, type MatchDto, type QueueStatus, type RoomDto } from '../lib/match';
import { useGame } from '../lib/game';
import { onPush, useRealtime } from '../lib/socket';
import { ApiError } from '../lib/api';
import { Icon } from '../components/Icon';
import { Spinner } from '../components/Spinner';

export function OnlinePage() {
  const [params, setParams] = useSearchParams();
  const sport: Sport = params.get('sport') === 'basketball' ? 'basketball' : 'football';
  const nav = useNavigate();
  const { profile, loadProfile } = useGame();
  const connected = useRealtime((s) => s.connected);
  const [queue, setQueue] = useState<QueueStatus | null>(null);
  const [room, setRoom] = useState<RoomDto | null>(null);
  const [active, setActive] = useState<MatchDto | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [now, setNow] = useState(Date.now());

  const refresh = useCallback(async () => {
    const [q, r, a] = await Promise.all([onlineApi.status(), onlineApi.myRoom(), matchApi.active()]);
    if (!q.queued && q.matchId) return nav(`/match/${q.matchId}`);
    setQueue(q.queued ? q : null);
    setRoom(r.room);
    setActive(a.match?.status === 'active' ? a.match : null);
    setLoaded(true);
  }, [nav]);

  useEffect(() => { void refresh().catch((e) => setError(e.message)); loadProfile().catch(() => {}); }, [refresh, loadProfile]);
  useEffect(() => onPush('queue:update', (d: { reason?: string }) => { setQueue(null); if (d.reason) setError(`Kuyruktan çıkarıldın: ${d.reason}`); }), []);
  // Fallback poll while waiting, in case a push was missed (e.g. during a reconnect).
  useEffect(() => {
    if (!queue && !room) return;
    const t = setInterval(() => { setNow(Date.now()); }, 1000);
    const p = setInterval(() => { void refresh().catch(() => {}); }, 5000);
    return () => { clearInterval(t); clearInterval(p); };
  }, [queue, room, refresh]);

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try { await fn(); } catch (e) {
      const err = e as ApiError;
      const existing = err.code === 'active_match' ? err.issues?.find((i) => i.code === 'match_id')?.message : undefined;
      if (existing) return nav(`/match/${existing}`);
      setError(err.issues?.length && err.code === 'invalid_deck' ? `${err.message} ${err.issues[0]!.message}` : err.message);
    } finally { setBusy(null); }
  };

  const join = (mode: 'quick' | 'ranked') => run(mode, async () => {
    const r = await onlineApi.join(sport, mode);
    if (r.status === 'matched' && r.matchId) return nav(`/match/${r.matchId}`);
    await refresh();
  });

  if (!loaded && !error) return <Spinner />;
  const rating = profile?.ratings?.[sport];
  const waitedSec = queue?.enqueuedAt ? Math.max(0, Math.floor((now - new Date(queue.enqueuedAt).getTime()) / 1000)) : 0;

  return (
    <div className="online-page">
      <div className="arena-header">
        <Icon name="versus" size={44} />
        <div>
          <h1 lang="en">Online Battle</h1>
          <p className="muted">Gerçek oyunculara karşı · maçlar sunucuda hesaplanır · aktif desten kullanılır</p>
        </div>
        <span className={`conn ${connected ? 'on' : ''}`}>{connected ? 'Bağlı' : 'Bağlanıyor…'}</span>
      </div>

      <div className="sport-switch" role="tablist">
        {(['football', 'basketball'] as Sport[]).map((s) => (
          <button key={s} role="tab" aria-selected={s === sport} className={`chip ${s === sport ? 'active' : ''}`}
            disabled={!!queue || !!room} onClick={() => setParams({ sport: s })}>
            <Icon name={s} size={14} /> <span lang="en">{SPORT_LABELS[s]}</span>
          </button>
        ))}
        <Link className="chip" to={`/decks/${sport}`}>Desteyi düzenle</Link>
      </div>

      {error && <p className="form-error" role="alert">{error}</p>}

      {active && (
        <section className="panel resume-banner">
          <div><b>Devam eden bir maçın var</b><p className="muted small">{MODE_LABELS[active.mode]} · {SPORT_LABELS[active.sport]} · Tur {active.view.turn}/{active.view.maxTurns}</p></div>
          <Link className="btn primary" to={`/match/${active.id}`}>Maça Dön</Link>
        </section>
      )}

      {queue ? (
        <section className="panel queue-panel" aria-live="polite">
          <div className="radar" aria-hidden><i /><i /><i /></div>
          <h2>Rakip aranıyor…</h2>
          <p><b>{MODE_LABELS[queue.mode!]}</b> · <span lang="en">{SPORT_LABELS[queue.sport!]}</span> · {Math.floor(waitedSec / 60)}:{String(waitedSec % 60).padStart(2, '0')}</p>
          <p className="muted small">
            Bu havuzda bekleyen: {queue.waiting} oyuncu.{' '}
            {queue.mode === 'ranked' ? 'Ranked aramada önce derecesi yakın rakipler aranır; bekledikçe aralık genişler.' : 'Quick Match ilk uygun rakiple eşleşir.'}
            {' '}Bot yedeği yok: yalnızca gerçek bir oyuncu bulunduğunda maç başlar.
          </p>
          <button className="btn" onClick={() => run('leave', async () => { await onlineApi.leave(); setQueue(null); })} disabled={busy === 'leave'}>Aramayı İptal Et</button>
        </section>
      ) : room ? (
        <section className="panel queue-panel">
          <h2>Özel Oda</h2>
          <div className="room-code" aria-label="Oda kodu">{room.code}</div>
          <p className="muted">Bu kodu arkadaşınla paylaş. Kod girildiğinde maç başlar. <span lang="en">{SPORT_LABELS[room.sport]}</span> · {Math.max(0, Math.ceil((new Date(room.expiresAt).getTime() - now) / 60000))} dk geçerli</p>
          <div className="actions center">
            <button className="btn" onClick={() => navigator.clipboard?.writeText(room.code)}>Kodu Kopyala</button>
            <button className="btn ghost danger" onClick={() => run('close', async () => { await onlineApi.closeRoom(room.code); setRoom(null); })}>Odayı Kapat</button>
          </div>
        </section>
      ) : (
        <section className="mode-grid online-modes">
          <div className="mode-tile live">
            <h3 lang="en">Quick Match</h3>
            <p>Dereceyi etkilemez. Galibiyet 40 coin.</p>
            <button className="btn primary" disabled={!!busy || !!active} onClick={() => join('quick')}>{busy === 'quick' ? 'Katılıyor…' : 'Rakip Ara'}</button>
          </div>
          <div className="mode-tile live ranked">
            <h3 lang="en">Ranked Match</h3>
            <p>{rating ? <>Derecen: <b className={`tier tier-${rating.tier}`}>{rating.placement ? rating.tierName : `${rating.tierName} · ${rating.display}`}</b> ({rating.wins}G {rating.draws}B {rating.losses}M)</> : 'Henüz derecen yok. İlk maçlar derecenini belirler (Glicko-2).'} Galibiyet 50 coin.</p>
            <button className="btn primary" disabled={!!busy || !!active} onClick={() => join('ranked')}>{busy === 'ranked' ? 'Katılıyor…' : 'Dereceli Ara'}</button>
          </div>
          <div className="mode-tile live">
            <h3 lang="en">Private Room</h3>
            <p>Kod ile özel maç. Coin vermez (dostluk maçı).</p>
            <button className="btn" disabled={!!busy || !!active} onClick={() => run('room', async () => setRoom((await onlineApi.createRoom(sport)).room))}>Oda Oluştur</button>
            <form className="code-form" onSubmit={(e) => { e.preventDefault(); void run('code', async () => nav(`/match/${(await onlineApi.joinRoom(code.trim())).matchId}`)); }}>
              <input aria-label="Oda kodu" placeholder="KOD" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
              <button className="btn" disabled={code.trim().length !== 6 || !!busy || !!active}>Katıl</button>
            </form>
          </div>
          <div className="mode-tile live">
            <h3 lang="en">Friendly Match</h3>
            <p>Çevrimiçi bir arkadaşını davet et. Coin vermez.</p>
            <Link className="btn" to="/friends">Arkadaşlar</Link>
          </div>
        </section>
      )}
      <p className="muted small">Hamle süresi {45} sn. Süreyi kaçırırsan otomatik hamle yapılır; üst üste 3 kez kaçırmak maçı hükmen kaybettirir. Bağlantın koparsa maç sunucuda devam eder; geri döndüğünde kaldığın yerden oynarsın.</p>
    </div>
  );
}
