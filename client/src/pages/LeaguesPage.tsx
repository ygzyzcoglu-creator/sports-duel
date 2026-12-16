import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { COMPETITION_RULES, DEFAULT_EMBLEM, EMBLEM_ICONS, EMBLEM_SHAPES, SPORT_LABELS, competitionReward, type Emblem as EmblemData, type Sport } from '@sports-duel/shared';
import { competitionApi, KIND_LABELS, STATUS_LABELS, type CompetitionKind, type CompetitionListItem, type CreateCompetition } from '../lib/competition';
import { useRealtime } from '../lib/socket';
import { ApiError } from '../lib/api';
import { Emblem } from '../components/Emblem';
import { Icon } from '../components/Icon';
import { Spinner } from '../components/Spinner';

type ListData = Awaited<ReturnType<typeof competitionApi.list>>;
const COLORS = ['#22d3ee', '#f5c451', '#f472b6', '#34d399', '#a78bfa', '#fb923c', '#f87171', '#e2e8f0', '#0f172a', '#1e3a8a', '#14532d', '#7f1d1d'];
const SHAPE_LABELS: Record<string, string> = { shield: 'Kalkan', circle: 'Daire', hexagon: 'Altıgen', diamond: 'Elmas', star: 'Yıldız' };
const ICON_LABELS: Record<string, string> = { ball: 'Top', hoop: 'Basket', crown: 'Taç', bolt: 'Şimşek', flame: 'Alev', wing: 'Kanat', star: 'Yıldız', none: 'Yok' };

export function LeaguesPage() {
  const nav = useNavigate();
  const version = useRealtime((s) => s.competitionVersion);
  const [data, setData] = useState<ListData | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [creating, setCreating] = useState(false);
  const [code, setCode] = useState('');

  const load = useCallback(() => competitionApi.list().then(setData).catch((e) => setMsg({ ok: false, text: e.message })), []);
  useEffect(() => { void load(); }, [load, version]);

  const act = async (fn: () => Promise<unknown>, after?: () => void) => {
    setMsg(null);
    try { await fn(); after?.(); await load(); } catch (e) { setMsg({ ok: false, text: (e as ApiError).message }); }
  };

  if (!data) return <Spinner />;
  return (
    <div className="leagues-page">
      <div className="arena-header">
        <Icon name="trophy" size={44} />
        <div><h1 lang="en">Leagues</h1><p className="muted">Arkadaşlarınla lig ya da kupa kur: fikstür, puan tablosu, playoff ve sezonlar.</p></div>
      </div>
      {msg && <p className={msg.ok ? 'form-ok' : 'form-error'} role="status">{msg.text}</p>}

      {data.invites.length > 0 && (
        <section className="panel">
          <h2>Davetler</h2>
          <ul className="people">
            {data.invites.map((i) => (
              <li key={i.id}>
                <Emblem emblem={i.competition.emblem} size={34} />
                <div className="who"><b>{i.competition.name}</b><small>{i.invitedBy} davet etti · {KIND_LABELS[i.competition.kind]} · {SPORT_LABELS[i.competition.sport]} · {i.competition.memberCount}/{i.competition.capacity}</small></div>
                <div className="row-actions">
                  <button className="btn small primary" onClick={() => act(() => competitionApi.acceptInvite(i.id), () => nav(`/leagues/${i.competition.id}`))}>Katıl</button>
                  <Link className="btn small ghost" to={`/leagues/${i.competition.id}`}>İncele</Link>
                  <button className="btn small ghost" onClick={() => act(() => competitionApi.declineInvite(i.id))}>Reddet</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="leagues-grid">
        <section className="panel">
          <div className="panel-head">
            <h2>Liglerim <span className="muted small">({data.mine.length})</span></h2>
            <button className="btn small primary" onClick={() => setCreating((v) => !v)}><Icon name="plus" size={14} /> Yeni Lig / Kupa</button>
          </div>
          {creating && <CreateForm onCancel={() => setCreating(false)} onCreated={(id) => nav(`/leagues/${id}`)} />}
          {data.mine.length === 0 && !creating && <p className="muted">Henüz bir lige katılmadın. Yeni bir lig kur ya da katılım koduyla katıl.</p>}
          <div className="league-cards">{data.mine.map((c) => <LeagueCard key={c.id} c={c} />)}</div>
        </section>

        <div className="friends-side">
          <section className="panel">
            <h2>Kodla Katıl</h2>
            <form className="code-form" onSubmit={(e) => { e.preventDefault(); void act(async () => { const r = await competitionApi.joinByCode(code); nav(`/leagues/${r.id}`); }); }}>
              <input aria-label="Lig katılım kodu" maxLength={8} placeholder="ABCD2345" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
              <button className="btn primary" disabled={code.trim().length !== 8}>Katıl</button>
            </form>
          </section>
          <section className="panel">
            <h2>Herkese Açık Ligler</h2>
            {data.public.length === 0 && <p className="muted small">Şu an kayıt alan açık lig yok.</p>}
            <ul className="people compact">
              {data.public.map((c) => (
                <li key={c.id}>
                  <Emblem emblem={c.emblem} size={28} />
                  <div className="who"><Link to={`/leagues/${c.id}`}><b>{c.name}</b></Link><small>{KIND_LABELS[c.kind]} · {SPORT_LABELS[c.sport]} · {c.memberCount}/{c.capacity} · {c.owner.username}</small></div>
                  <button className="btn small" disabled={c.memberCount >= c.capacity} onClick={() => act(() => competitionApi.join(c.id), () => nav(`/leagues/${c.id}`))}>Katıl</button>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}

function LeagueCard({ c }: { c: CompetitionListItem }) {
  return (
    <Link to={`/leagues/${c.id}`} className="league-card">
      <Emblem emblem={c.emblem} size={52} />
      <div>
        <h3>{c.name}</h3>
        <p className="muted small"><Icon name={c.sport} size={12} /> {SPORT_LABELS[c.sport]} · {KIND_LABELS[c.kind]} · {c.memberCount}/{c.capacity} oyuncu</p>
        {c.season && <span className={`status-pill s-${c.season.status}`}>Sezon {c.season.number} · {STATUS_LABELS[c.season.status]}</span>}
        {c.myRole && c.myRole !== 'member' && <span className="role-pill">{c.myRole === 'owner' ? 'Kurucu' : 'Yönetici'}</span>}
      </div>
    </Link>
  );
}

function CreateForm({ onCancel, onCreated }: { onCancel: () => void; onCreated: (id: string) => void }) {
  const [f, setF] = useState<CreateCompetition>({
    kind: 'league', name: '', sport: 'football', emblem: DEFAULT_EMBLEM, capacity: 6, isPublic: false, doubleRound: false, playoffSize: 2, roundDays: 2,
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof CreateCompetition>(k: K, v: CreateCompetition[K]) => setF((x) => ({ ...x, [k]: v }));
  const setEmblem = (e: Partial<EmblemData>) => setF((x) => ({ ...x, emblem: { ...x.emblem, ...e } }));
  const caps: readonly number[] = f.kind === 'cup' ? COMPETITION_RULES.cupCapacities : COMPETITION_RULES.capacities;
  const setKind = (kind: CompetitionKind) => setF((x) => ({ ...x, kind, capacity: kind === 'cup' ? 8 : 6, playoffSize: kind === 'cup' ? 0 : x.playoffSize }));
  const reward = competitionReward(f.capacity, 1);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try { onCreated((await competitionApi.create(f)).id); } catch (ex) {
      const a = ex as ApiError;
      setErr(a.issues?.length ? a.issues.map((i) => i.message).join(' ') : a.message);
    } finally { setBusy(false); }
  };

  return (
    <form className="create-form" onSubmit={submit}>
      <div className="create-preview"><Emblem emblem={f.emblem} size={72} /><b>{f.name || 'Lig adı'}</b></div>
      <div className="form-field" role="group" aria-label="Tür"><span>Tür</span>
        <div className="chips">{(['league', 'cup'] as CompetitionKind[]).map((k) => <button type="button" key={k} className={`chip ${f.kind === k ? 'active' : ''}`} onClick={() => setKind(k)}>{KIND_LABELS[k]}</button>)}</div>
      </div>
      <label>İsim<input className="input" required minLength={3} maxLength={40} value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="ör. Cuma Akşamı Ligi" /></label>
      <div className="form-field" role="group" aria-label="Spor"><span>Spor</span>
        <div className="chips">{(['football', 'basketball'] as Sport[]).map((s) => <button type="button" key={s} className={`chip ${f.sport === s ? 'active' : ''}`} onClick={() => set('sport', s)}><Icon name={s} size={12} /> {SPORT_LABELS[s]}</button>)}</div>
      </div>
      <div className="form-field" role="group" aria-label="Katılımcı sayısı"><span>Katılımcı sayısı</span>
        <div className="chips">{caps.map((n) => <button type="button" key={n} className={`chip ${f.capacity === n ? 'active' : ''}`} onClick={() => set('capacity', n)}>{n}</button>)}</div>
      </div>
      {f.kind === 'league' && (
        <>
          <div className="form-field" role="group" aria-label="Playoff"><span>Playoff</span>
            <div className="chips">{COMPETITION_RULES.playoffSizes.map((n) => <button type="button" key={n} className={`chip ${f.playoffSize === n ? 'active' : ''}`} onClick={() => set('playoffSize', n)}>{n === 0 ? 'Yok' : n === 2 ? 'Final (ilk 2)' : 'Yarı final (ilk 4)'}</button>)}</div>
          </div>
          <label className="check"><input type="checkbox" checked={f.doubleRound} onChange={(e) => set('doubleRound', e.target.checked)} /> Çift devre (rövanşlı)</label>
        </>
      )}
      <div className="form-field" role="group" aria-label="Tur süresi"><span>Tur süresi</span>
        <div className="chips">{COMPETITION_RULES.roundDays.map((n) => <button type="button" key={n} className={`chip ${f.roundDays === n ? 'active' : ''}`} onClick={() => set('roundDays', n)}>{n} gün</button>)}</div>
      </div>
      <fieldset className="emblem-editor">
        <legend>Logo</legend>
        <div className="chips">{EMBLEM_SHAPES.map((s) => <button type="button" key={s} className={`chip ${f.emblem.shape === s ? 'active' : ''}`} onClick={() => setEmblem({ shape: s })}>{SHAPE_LABELS[s]}</button>)}</div>
        <div className="chips">{EMBLEM_ICONS.map((s) => <button type="button" key={s} className={`chip ${f.emblem.icon === s ? 'active' : ''}`} onClick={() => setEmblem({ icon: s })}>{ICON_LABELS[s]}</button>)}</div>
        <div className="swatches" aria-label="Ana renk">{COLORS.map((c) => <button type="button" key={c} aria-label={`Ana renk ${c}`} className={f.emblem.primary === c ? 'on' : ''} style={{ background: c }} onClick={() => setEmblem({ primary: c })} />)}</div>
        <div className="swatches" aria-label="İkinci renk">{COLORS.map((c) => <button type="button" key={c} aria-label={`İkinci renk ${c}`} className={f.emblem.secondary === c ? 'on' : ''} style={{ background: c }} onClick={() => setEmblem({ secondary: c })} />)}</div>
      </fieldset>
      <label className="check"><input type="checkbox" checked={f.isPublic} onChange={(e) => set('isPublic', e.target.checked)} /> Herkese açık (listede görünür, herkes katılabilir)</label>
      <p className="muted small">
        Ödül: şampiyona trofe{reward > 0 ? ` + ${reward} coin, ikinciye ${competitionReward(f.capacity, 2)} coin` : ''}. Coin için en az {COMPETITION_RULES.minParticipantsForCoins} oyuncu ve maçların en az yarısının gerçekten oynanması gerekir;
        bir oyuncu 7 günde en fazla {COMPETITION_RULES.coinRewardsPerWeek} lig/kupa coin ödülü alabilir. Lig maçları tek tek coin vermez.
      </p>
      {err && <p className="form-error">{err}</p>}
      <div className="row-actions"><button className="btn primary" disabled={busy}>Oluştur</button><button type="button" className="btn ghost" onClick={onCancel}>Vazgeç</button></div>
    </form>
  );
}
