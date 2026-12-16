import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { SPORT_LABELS, type Sport } from '@sports-duel/shared';
import { friendsApi, onlineApi, type FriendDto, type UserHit } from '../lib/match';
import { useRealtime } from '../lib/socket';
import { ApiError } from '../lib/api';
import { Avatar } from '../components/Avatar';
import { Icon } from '../components/Icon';
import { Spinner } from '../components/Spinner';

export function FriendsPage() {
  const nav = useNavigate();
  const version = useRealtime((s) => s.friendsVersion);
  const presence = useRealtime((s) => s.presence);
  const [data, setData] = useState<{ friends: FriendDto[]; incoming: FriendDto[]; outgoing: FriendDto[] } | null>(null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<UserHit[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [inviting, setInviting] = useState<string | null>(null);

  const load = useCallback(() => friendsApi.list().then(setData).catch((e) => setMsg({ ok: false, text: e.message })), []);
  useEffect(() => { void load(); }, [load, version]);
  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return; }
    const t = setTimeout(() => friendsApi.search(q.trim()).then((r) => setHits(r.users)).catch(() => {}), 250);
    return () => clearTimeout(t);
  }, [q, version]);

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setMsg(null);
    try { await fn(); if (ok) setMsg({ ok: true, text: ok }); await load(); if (q.trim().length >= 2) setHits((await friendsApi.search(q.trim())).users); } catch (e) {
      const err = e as ApiError;
      const existing = err.code === 'active_match' ? err.issues?.find((i) => i.code === 'match_id')?.message : undefined;
      if (existing) return nav(`/match/${existing}`);
      setMsg({ ok: false, text: err.issues?.length && err.code === 'invalid_deck' ? `${err.message} ${err.issues[0]!.message}` : err.message });
    }
  };

  if (!data) return <Spinner />;
  const isOnline = (f: FriendDto) => presence[f.id] ?? f.online;

  return (
    <div className="friends-page">
      <div className="arena-header">
        <Icon name="friends" size={44} />
        <div><h1 lang="en">Friends</h1><p className="muted">Arkadaş ekle, kimin çevrimiçi olduğunu gör, dostluk maçına davet et.</p></div>
      </div>
      {msg && <p className={msg.ok ? 'form-ok' : 'form-error'} role="status">{msg.text}</p>}

      <div className="friends-grid">
        <section className="panel">
          <h2>Arkadaşlar <span className="muted small">({data.friends.length})</span></h2>
          {data.friends.length === 0 && <p className="muted">Henüz arkadaşın yok. Sağdan kullanıcı adıyla ara.</p>}
          <ul className="people">
            {data.friends.map((f) => {
              const on = isOnline(f);
              return (
                <li key={f.id} className={on ? 'online' : ''}>
                  <Avatar id={f.id} name={f.username} avatar={f.avatar} online={on} />
                  <div className="who"><b>{f.username}</b><small>Lv {f.level} · {f.inMatch ? 'Maçta' : on ? 'Çevrimiçi' : 'Çevrimdışı'}</small></div>
                  {inviting === f.id ? (
                    <div className="row-actions">
                      {(['football', 'basketball'] as Sport[]).map((s) => (
                        <button key={s} className="btn small primary" onClick={() => { setInviting(null); void act(() => onlineApi.invite(f.id, s), `${f.username} davet edildi (${SPORT_LABELS[s]}). Kabul ederse maç açılır; davet 60 sn geçerli.`); }}>
                          <Icon name={s} size={14} /> <span lang="en">{SPORT_LABELS[s]}</span>
                        </button>
                      ))}
                      <button className="btn small ghost" onClick={() => setInviting(null)}>Vazgeç</button>
                    </div>
                  ) : (
                    <div className="row-actions">
                      <button className="btn small primary" disabled={!on || f.inMatch} title={!on ? 'Yalnızca çevrimiçi arkadaşlar davet edilebilir' : undefined} onClick={() => setInviting(f.id)}>Maça Davet Et</button>
                      <button className="btn small ghost danger" onClick={() => confirm(`${f.username} arkadaş listenden çıkarılsın mı?`) && act(() => friendsApi.remove(f.id))}>Çıkar</button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        <div className="friends-side">
          <section className="panel">
            <h2>Oyuncu Ara</h2>
            <input className="input" placeholder="Kullanıcı adı (en az 2 harf)" aria-label="Kullanıcı ara" value={q} onChange={(e) => setQ(e.target.value)} />
            <ul className="people compact">
              {hits.map((u) => (
                <li key={u.id}>
                  <Avatar id={u.id} name={u.username} avatar={u.avatar} size="sm" />
                  <div className="who"><b>{u.username}</b><small>Lv {u.level}</small></div>
                  {u.relation === 'none' && <button className="btn small" onClick={() => act(() => friendsApi.request(u.username), `${u.username} kullanıcısına istek gönderildi.`)}>Ekle</button>}
                  {u.relation === 'outgoing' && <span className="muted small">İstek gönderildi</span>}
                  {u.relation === 'incoming' && <button className="btn small primary" onClick={() => act(() => friendsApi.accept(u.id))}>Kabul Et</button>}
                  {u.relation === 'friend' && <span className="muted small">Arkadaş</span>}
                </li>
              ))}
              {q.trim().length >= 2 && hits.length === 0 && <li className="muted small">Sonuç yok.</li>}
            </ul>
          </section>

          <section className="panel">
            <h2>İstekler</h2>
            {data.incoming.length + data.outgoing.length === 0 && <p className="muted small">Bekleyen istek yok.</p>}
            <ul className="people compact">
              {data.incoming.map((u) => (
                <li key={u.id}>
                  <Avatar id={u.id} name={u.username} avatar={u.avatar} size="sm" />
                  <div className="who"><b>{u.username}</b><small>seni eklemek istiyor</small></div>
                  <div className="row-actions">
                    <button className="btn small primary" onClick={() => act(() => friendsApi.accept(u.id))}>Kabul</button>
                    <button className="btn small ghost" onClick={() => act(() => friendsApi.remove(u.id))}>Reddet</button>
                  </div>
                </li>
              ))}
              {data.outgoing.map((u) => (
                <li key={u.id}>
                  <Avatar id={u.id} name={u.username} avatar={u.avatar} size="sm" />
                  <div className="who"><b>{u.username}</b><small>yanıt bekleniyor</small></div>
                  <button className="btn small ghost" onClick={() => act(() => friendsApi.remove(u.id))}>Geri al</button>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
