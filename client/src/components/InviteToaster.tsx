import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { SPORT_LABELS } from '@sports-duel/shared';
import { api, ApiError } from '../lib/api';
import { onPush, useRealtime } from '../lib/socket';
import { Icon } from './Icon';

/** Global: incoming match invites + jumping into a match the server just created for us. */
export function InviteToaster() {
  const invites = useRealtime((s) => s.invites);
  const dismiss = useRealtime((s) => s.dismissInvite);
  const nav = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => onPush('match:found', (d: { match: { id: string } }) => {
    if (!location.pathname.endsWith(d.match.id)) nav(`/match/${d.match.id}`);
  }), [nav]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const live = invites.filter((i) => new Date(i.expiresAt).getTime() > now);
  if (!live.length && !error) return null;

  const answer = async (id: string, accept: boolean) => {
    setBusy(id);
    setError(null);
    try {
      if (accept) {
        const r = await api<{ matchId: string }>(`/api/invites/${id}/accept`, { method: 'POST' });
        nav(`/match/${r.matchId}`);
      } else await api(`/api/invites/${id}/decline`, { method: 'POST' });
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      dismiss(id);
      setBusy(null);
    }
  };

  return (
    <div className="invite-stack" role="region" aria-label="Maç davetleri">
      {live.map((i) => (
        <div key={i.id} className="invite-card" role="alertdialog" aria-label={`${i.from.username} seni maça davet ediyor`}>
          <Icon name={i.sport} size={28} />
          <div className="invite-text">
            {i.fixture
              ? <><b>{i.from.username}</b> seni <b>{i.fixture.competitionName}</b> {i.fixture.kind === 'cup' ? 'kupa' : 'lig'} maçına çağırıyor</>
              : <><b>{i.from.username}</b> seni <span lang="en">{SPORT_LABELS[i.sport]}</span> dostluk maçına davet ediyor</>}
            <small>{Math.max(0, Math.ceil((new Date(i.expiresAt).getTime() - now) / 1000))} sn</small>
          </div>
          <div className="invite-actions">
            <button className="btn primary small" disabled={busy === i.id} onClick={() => answer(i.id, true)}>Kabul Et</button>
            <button className="btn ghost small" disabled={busy === i.id} onClick={() => answer(i.id, false)}>Reddet</button>
          </div>
        </div>
      ))}
      {error && <div className="invite-card err" onClick={() => setError(null)}>{error}</div>}
    </div>
  );
}
