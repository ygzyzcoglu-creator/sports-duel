import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { COMPETITION_RULES, SPORT_LABELS } from '@sports-duel/shared';
import { competitionApi, KIND_LABELS, STATUS_LABELS, type CompetitionDetail, type FixtureDto } from '../lib/competition';
import { friendsApi, type FriendDto } from '../lib/match';
import { useRealtime } from '../lib/socket';
import { useAuth } from '../lib/auth';
import { ApiError } from '../lib/api';
import { Emblem } from '../components/Emblem';
import { Avatar } from '../components/Avatar';
import { Icon } from '../components/Icon';
import { Spinner } from '../components/Spinner';

type Tab = 'table' | 'fixtures' | 'bracket' | 'members' | 'history';
const DECIDED: Record<string, string> = {
  bye: 'bay', forfeit: 'hükmen', forfeit_early: 'hükmen', admin: 'yönetici kararı', auto: 'süre doldu', left: 'ligden ayrıldı', tiebreak: 'pozisyon üstünlüğü',
};

export function LeagueDetailPage() {
  const { id } = useParams<{ id: string }>();
  const nav = useNavigate();
  const me = useAuth((s) => s.user);
  const version = useRealtime((s) => s.competitionVersion);
  const [d, setD] = useState<CompetitionDetail | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [tab, setTab] = useState<Tab | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => competitionApi.get(id!).then(setD).catch((e: ApiError) => (e.status === 404 ? setNotFound(true) : setMsg({ ok: false, text: e.message }))), [id]);
  useEffect(() => { void load(); }, [load, version]);

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setMsg(null); setBusy(true);
    try { await fn(); if (ok) setMsg({ ok: true, text: ok }); await load(); } catch (e) {
      const err = e as ApiError;
      const existing = err.code === 'active_match' ? err.issues?.find((i) => i.code === 'match_id')?.message : undefined;
      if (existing) return nav(`/match/${existing}`);
      setMsg({ ok: false, text: err.issues?.length && err.code === 'invalid_deck' ? `${err.message} ${err.issues[0]!.message}` : err.message });
    } finally { setBusy(false); }
  };

  if (notFound) return <div className="panel"><h2>Lig bulunamadı</h2><p className="muted">Lig kapatılmış ya da özel bir lig olabilir. <Link to="/leagues">Liglere dön</Link></p></div>;
  if (!d) return <Spinner />;
  const { competition: c, season, myRole } = d;
  const isAdmin = myRole === 'owner' || myRole === 'admin';
  const knockouts = season?.fixtures.filter((f) => f.stage !== 'regular') ?? [];
  const defaultTab: Tab = !season || season.status === 'registration' ? 'members' : c.kind === 'cup' ? 'bracket' : 'table';
  const current = tab ?? defaultTab;
  const tabs: [Tab, string][] = [
    ...(c.kind === 'league' ? [['table', 'Puan Tablosu'] as [Tab, string], ['fixtures', 'Fikstür'] as [Tab, string]] : []),
    ...(c.kind === 'cup' || knockouts.length ? [['bracket', c.kind === 'cup' ? 'Eleme Ağacı' : 'Playoff'] as [Tab, string]] : []),
    ['members', `Üyeler (${d.members.length})`], ['history', 'Geçmiş'],
  ];
  const myOpen = season?.fixtures.filter((f) => f.mine && f.status === 'scheduled' && f.away) ?? [];

  return (
    <div className="league-page">
      <section className="panel league-head">
        <Emblem emblem={c.emblem} size={84} title={`${c.name} logosu`} />
        <div className="league-title">
          <h1>{c.name}</h1>
          <p className="muted">
            <Icon name={c.sport} size={14} /> {SPORT_LABELS[c.sport]} · {KIND_LABELS[c.kind]} · {d.members.length}/{c.capacity} oyuncu
            {c.kind === 'league' && <> · {c.doubleRound ? 'Çift devre' : 'Tek devre'}{c.playoffSize ? ` · ilk ${c.playoffSize} playoff` : ''}</>}
            {' '}· tur süresi {c.roundDays} gün · {c.isPublic ? 'Herkese açık' : 'Davetle'}
          </p>
          {season && <span className={`status-pill s-${season.status}`}>Sezon {season.number} · {STATUS_LABELS[season.status]}</span>}
          {season?.champion && <p className="champion-line"><Icon name="trophy" size={16} /> Şampiyon: <b>{season.champion.username}</b>{season.runnerUp && <> · İkinci: {season.runnerUp.username}</>}</p>}
        </div>
        <div className="league-actions">
          {!myRole && d.myInvite && <button className="btn primary" disabled={busy} onClick={() => act(() => competitionApi.acceptInvite(d.myInvite!.id), 'Lige katıldın.')}>Daveti Kabul Et</button>}
          {!myRole && !d.myInvite && c.isPublic && season?.status === 'registration' && <button className="btn primary" disabled={busy || d.members.length >= c.capacity} onClick={() => act(() => competitionApi.join(c.id), 'Lige katıldın.')}>Katıl</button>}
          {isAdmin && season?.status === 'registration' && (
            <button className="btn primary" disabled={busy || d.members.length < COMPETITION_RULES.minPlayers}
              title={d.members.length < COMPETITION_RULES.minPlayers ? `En az ${COMPETITION_RULES.minPlayers} oyuncu gerekli` : undefined}
              onClick={() => confirm('Sezon başlatılsın mı? Katılımcılar dondurulur ve fikstür oluşturulur.') && act(() => competitionApi.start(c.id), 'Sezon başladı, fikstür hazır.')}>Sezonu Başlat</button>
          )}
          {isAdmin && season?.status === 'finished' && <button className="btn primary" disabled={busy} onClick={() => act(() => competitionApi.newSeason(c.id), 'Yeni sezon kayda açıldı.')}>Yeni Sezon Aç</button>}
          {myRole && myRole !== 'owner' && <button className="btn ghost danger small" disabled={busy}
            onClick={() => confirm(season && season.status !== 'registration' && season.status !== 'finished' ? 'Sezon sürüyor: kalan maçlarını hükmen kaybedersin. Ayrılmak istiyor musun?' : 'Ligden ayrılmak istiyor musun?') && act(async () => { await competitionApi.leave(c.id); nav('/leagues'); })}>Ligden Ayrıl</button>}
          {myRole === 'owner' && (!season || season.status === 'registration' || season.status === 'finished') && (
            <button className="btn ghost danger small" disabled={busy} onClick={() => confirm('Lig kapatılsın mı? Bu işlem geri alınamaz.') && act(async () => { await competitionApi.archive(c.id); nav('/leagues'); })}>Ligi Kapat</button>
          )}
        </div>
      </section>

      {msg && <p className={msg.ok ? 'form-ok' : 'form-error'} role="status">{msg.text}</p>}

      {c.joinCode && season?.status === 'registration' && (
        <section className="panel join-code-panel">
          <div><h2>Katılım Kodu</h2><p className="muted small">Bu kodu paylaş; kodu bilen herkes kayıt döneminde katılabilir.</p></div>
          <span className="room-code small-code">{c.joinCode}</span>
        </section>
      )}

      {myOpen.length > 0 && (
        <section className="panel my-fixtures">
          <h2>Sıradaki Maçların</h2>
          <div className="fixture-list">{myOpen.slice(0, 4).map((f) => <FixtureRow key={f.id} f={f} meId={me?.id} busy={busy} act={act} />)}</div>
          <p className="muted small">Maçı başlatınca rakibine 60 saniyelik davet gider; rakibin çevrimiçi olmalı. Son tarih geçerse yönetici sonucu belirleyebilir; {COMPETITION_RULES.autoSettleGraceHours} saat sonra maç otomatik sonuçlanır (ligde iki tarafa da puan yok, elemede üst seribaşı tur atlar).</p>
        </section>
      )}

      <div className="tabs-row" role="tablist">
        {tabs.map(([t, label]) => <button key={t} role="tab" aria-selected={current === t} className={`chip ${current === t ? 'active' : ''}`} onClick={() => setTab(t)}>{label}</button>)}
      </div>

      {current === 'table' && <StandingsPanel d={d} meId={me?.id} />}
      {current === 'fixtures' && <FixturesPanel d={d} meId={me?.id} busy={busy} act={act} stage="regular" />}
      {current === 'bracket' && <BracketPanel d={d} meId={me?.id} busy={busy} act={act} />}
      {current === 'members' && <MembersPanel d={d} meId={me?.id} busy={busy} act={act} />}
      {current === 'history' && (
        <section className="panel">
          <h2>Geçmiş Sezonlar</h2>
          {d.history.length === 0 ? <p className="muted">Henüz tamamlanmış sezon yok.</p> : (
            <table className="history"><thead><tr><th>Sezon</th><th>Şampiyon</th><th>İkinci</th><th>Bitiş</th></tr></thead>
              <tbody>{d.history.map((h) => (
                <tr key={h.number}><td>Sezon {h.number}</td><td>{h.champion ? <Link to={`/players/${h.champion.username}`}><Icon name="trophy" size={13} /> {h.champion.username}</Link> : '—'}</td>
                  <td>{h.runnerUp ? <Link to={`/players/${h.runnerUp.username}`}>{h.runnerUp.username}</Link> : '—'}</td>
                  <td className="muted">{h.finishedAt ? new Date(h.finishedAt).toLocaleDateString('tr-TR') : '—'}</td></tr>
              ))}</tbody></table>
          )}
        </section>
      )}
    </div>
  );
}

type Act = (fn: () => Promise<unknown>, ok?: string) => Promise<void>;

function StandingsPanel({ d, meId }: { d: CompetitionDetail; meId?: string }) {
  const s = d.season;
  if (!s || s.status === 'registration') return <section className="panel"><p className="muted">Puan tablosu sezon başlayınca oluşur.</p></section>;
  const cut = d.competition.playoffSize;
  return (
    <section className="panel">
      <div className="table-scroll">
        <table className="history standings">
          <thead><tr><th>#</th><th>Oyuncu</th><th title="Oynanan">O</th><th title="Galibiyet">G</th><th title="Beraberlik">B</th><th title="Mağlubiyet">M</th><th title="Atılan">A</th><th title="Yenen">Y</th><th title="Averaj">Av</th><th>P</th><th>Form</th></tr></thead>
          <tbody>
            {s.standings.map((r) => (
              <tr key={r.id} className={`${r.user?.id === meId ? 'me' : ''} ${cut && r.rank <= cut ? 'qualify' : ''}`}>
                <td>{r.rank}</td>
                <td>{r.user ? <Link to={`/players/${r.user.username}`}>{r.user.username}</Link> : '—'}{r.left && <small className="muted"> (ayrıldı)</small>}</td>
                <td>{r.played}</td><td>{r.won}</td><td>{r.drawn}</td><td>{r.lost}</td><td>{r.scoreFor}</td><td>{r.scoreAgainst}</td>
                <td>{r.diff > 0 ? `+${r.diff}` : r.diff}</td><td><b>{r.points}</b></td>
                <td className="form">{r.form.map((x, i) => <span key={i} className={`res res-${x === 'W' ? 'G' : x === 'L' ? 'M' : 'B'}`}>{x === 'W' ? 'G' : x === 'L' ? 'M' : 'B'}</span>)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">Galibiyet 3, beraberlik 1 puan. Eşitlikte averaj, atılan, galibiyet sayısı ve ikili maç sonucu. Hükmen galibiyet 3-0 sayılır; süre dolan maçlar iki tarafa da mağlubiyet yazılır.{cut ? ` İlk ${cut} playoff oynar.` : ''}</p>
    </section>
  );
}

function FixtureRow({ f, meId, busy, act }: { f: FixtureDto; meId?: string; busy: boolean; act: Act }) {
  const done = f.status === 'done' || f.status === 'walkover' || f.status === 'void';
  const overdue = f.status === 'scheduled' && new Date(f.deadline).getTime() < Date.now();
  const name = (u: FixtureDto['home']) => u ? <Link to={`/players/${u.username}`} className={f.winnerId === u.id ? 'winner' : ''}>{u.username}</Link> : <span className="muted">Bay</span>;
  return (
    <div className={`fixture ${f.mine ? 'mine' : ''} st-${f.status}`}>
      <div className="fx-side home">{name(f.home)}</div>
      <div className="fx-score">
        {f.status === 'done' || (f.status === 'walkover' && f.homeScore !== null) ? <b>{f.homeScore} – {f.awayScore}</b>
          : f.status === 'walkover' ? <b>H</b> : f.status === 'void' ? <span className="muted">—</span>
          : f.status === 'playing' ? <span className="live">CANLI</span> : <span className="muted">vs</span>}
        {f.decidedBy && DECIDED[f.decidedBy] && <small>{DECIDED[f.decidedBy]}</small>}
      </div>
      <div className="fx-side away">{f.away ? name(f.away) : <span className="muted">Bay</span>}</div>
      <div className="fx-meta">
        {!done && <small className={overdue ? 'down' : 'muted'}>Son: {new Date(f.deadline).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}</small>}
        {f.status === 'playing' && f.matchId && f.mine && <Link className="btn small primary" to={`/match/${f.matchId}`}>Maça Dön</Link>}
        {f.canChallenge && <button className="btn small primary" disabled={busy} onClick={() => act(() => competitionApi.challenge(f.id), `Davet gönderildi. ${f.home?.id === meId ? f.away?.username : f.home?.username} kabul ederse maç başlar.`)}>Maçı Başlat</button>}
        {f.canSettle && f.home && f.away && (
          <span className="row-actions">
            <button className="btn small ghost" disabled={busy} onClick={() => confirm(`${f.home!.username} hükmen kazansın mı?`) && act(() => competitionApi.settle(f.id, f.home!.id))}>{f.home.username} kazandı</button>
            <button className="btn small ghost" disabled={busy} onClick={() => confirm(`${f.away!.username} hükmen kazansın mı?`) && act(() => competitionApi.settle(f.id, f.away!.id))}>{f.away.username} kazandı</button>
            {f.stage === 'regular' && <button className="btn small ghost" disabled={busy} onClick={() => act(() => competitionApi.settle(f.id, null))}>İptal (puan yok)</button>}
          </span>
        )}
      </div>
    </div>
  );
}

function FixturesPanel({ d, meId, busy, act, stage }: { d: CompetitionDetail; meId?: string; busy: boolean; act: Act; stage: 'regular' }) {
  const [onlyMine, setOnlyMine] = useState(false);
  const rounds = useMemo(() => {
    const m = new Map<string, FixtureDto[]>();
    for (const f of d.season?.fixtures ?? []) {
      if (f.stage !== stage || (onlyMine && !f.mine)) continue;
      if (!m.has(f.label)) m.set(f.label, []);
      m.get(f.label)!.push(f);
    }
    return [...m.entries()];
  }, [d, stage, onlyMine]);
  if (!d.season || d.season.status === 'registration') return <section className="panel"><p className="muted">Fikstür sezon başlayınca oluşturulur.</p></section>;
  return (
    <section className="panel">
      <div className="panel-head"><h2>Fikstür</h2><label className="check"><input type="checkbox" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} /> Yalnızca maçlarım</label></div>
      {rounds.map(([label, list]) => (
        <div key={label} className="round"><h3>{label}</h3><div className="fixture-list">{list.map((f) => <FixtureRow key={f.id} f={f} meId={meId} busy={busy} act={act} />)}</div></div>
      ))}
    </section>
  );
}

function BracketPanel({ d, meId, busy, act }: { d: CompetitionDetail; meId?: string; busy: boolean; act: Act }) {
  const ko = (d.season?.fixtures ?? []).filter((f) => f.stage !== 'regular');
  if (!ko.length) return <section className="panel"><p className="muted">{d.competition.kind === 'cup' ? 'Eşleşmeler kupa başlayınca reyting sırasına göre oluşturulur; üst seribaşları bay geçebilir.' : 'Playoff normal sezon bitince oluşur.'}</p></section>;
  const cols = new Map<string, FixtureDto[]>();
  for (const f of [...ko].sort((a, b) => a.round - b.round || a.slot - b.slot)) {
    if (!cols.has(f.label)) cols.set(f.label, []);
    cols.get(f.label)!.push(f);
  }
  return (
    <section className="panel">
      <div className="bracket">
        {[...cols.entries()].map(([label, list]) => (
          <div key={label} className="bracket-col"><h3>{label}</h3>{list.map((f) => <FixtureRow key={f.id} f={f} meId={meId} busy={busy} act={act} />)}</div>
        ))}
      </div>
      <p className="muted small">Eleme maçında beraberlikte daha çok pozisyona giren, o da eşitse üst seribaşı tur atlar.</p>
    </section>
  );
}

function MembersPanel({ d, meId, busy, act }: { d: CompetitionDetail; meId?: string; busy: boolean; act: Act }) {
  const isOwner = d.myRole === 'owner';
  const isAdmin = isOwner || d.myRole === 'admin';
  const [friends, setFriends] = useState<FriendDto[] | null>(null);
  const registering = d.season?.status === 'registration';
  useEffect(() => { if (isAdmin && registering) friendsApi.list().then((r) => setFriends(r.friends)).catch(() => setFriends([])); }, [isAdmin, registering]);
  const memberIds = new Set(d.members.map((m) => m.id));
  const roleName = { owner: 'Kurucu', admin: 'Yönetici', member: 'Üye' };
  return (
    <div className="leagues-grid">
      <section className="panel">
        <h2>Üyeler</h2>
        <ul className="people">
          {d.members.map((m) => (
            <li key={m.id} className={m.online ? 'online' : ''}>
              <Avatar id={m.id} name={m.username} avatar={m.avatar} online={m.online} />
              <div className="who"><Link to={`/players/${m.username}`}><b>{m.username}</b></Link><small>Lv {m.level} · {roleName[m.role]}</small></div>
              {m.id !== meId && m.role !== 'owner' && (
                <div className="row-actions">
                  {isOwner && <button className="btn small ghost" disabled={busy} onClick={() => act(() => competitionApi.setRole(d.competition.id, m.id, m.role === 'admin' ? 'member' : 'admin'))}>{m.role === 'admin' ? 'Yöneticilikten al' : 'Yönetici yap'}</button>}
                  {isAdmin && (isOwner || m.role === 'member') && <button className="btn small ghost danger" disabled={busy} onClick={() => confirm(`${m.username} ligden çıkarılsın mı?${registering ? '' : ' Kalan maçları hükmen kaybedilir.'}`) && act(() => competitionApi.kick(d.competition.id, m.id))}>Çıkar</button>}
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>
      {isAdmin && registering && (
        <section className="panel">
          <h2>Arkadaşlarını Davet Et</h2>
          {!friends ? <p className="muted small">Yükleniyor…</p> : friends.filter((f) => !memberIds.has(f.id)).length === 0 ? <p className="muted small">Davet edilecek arkadaş yok. Katılım kodunu da paylaşabilirsin.</p> : (
            <ul className="people compact">
              {friends.filter((f) => !memberIds.has(f.id)).map((f) => (
                <li key={f.id}>
                  <Avatar id={f.id} name={f.username} avatar={f.avatar} size="sm" />
                  <div className="who"><b>{f.username}</b><small>Lv {f.level}</small></div>
                  <button className="btn small" disabled={busy || d.members.length >= d.competition.capacity} onClick={() => act(() => competitionApi.invite(d.competition.id, f.id), `${f.username} davet edildi.`)}>Davet Et</button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
