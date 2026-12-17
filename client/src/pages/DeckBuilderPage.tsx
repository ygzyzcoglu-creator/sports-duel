import { useEffect, useMemo, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import {
  DECK_RULES, FORMATIONS, FOOTBALL_LINE_LABELS, FOOTBALL_POSITION_LINE, BASKETBALL_STYLE_LABELS,
  basketballLineupStyle, footballPositionFit, getFormation, validateDeck,
  type CardDefinition, type DeckInput, type PlayerCard, type Sport, type TacticCard, type TacticKind, type FootballLine,
} from '@sports-duel/shared';
import { useGame, type DeckWithIssues } from '../lib/game';
import { api, ApiError } from '../lib/api';
import { GameCard } from '../components/GameCard';
import { CardDetail } from '../components/CardDetail';
import { Icon } from '../components/Icon';
import { Spinner, ErrorBox } from '../components/Spinner';

interface Draft {
  id: string | null;
  name: string;
  formation: string | null;
  lineup: (string | null)[];
  tactics: string[];
  isActive: boolean;
}

const emptyDraft = (sport: Sport): Draft => ({
  id: null, name: 'Yeni Deste', formation: sport === 'football' ? 'control' : null,
  lineup: Array(DECK_RULES.lineupSize[sport]).fill(null), tactics: [], isActive: false,
});

export function DeckBuilderPage() {
  const { sport } = useParams<{ sport: Sport }>();
  const { catalog, collection, loadCatalog, loadCollection, loadDecks } = useGame();
  const [decks, setDecks] = useState<DeckWithIssues[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [slot, setSlot] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<CardDefinition | null>(null);
  const [dirty, setDirty] = useState(false);

  const valid = sport === 'football' || sport === 'basketball';

  // instance id -> card definition, for everything the user owns in this sport
  const owned = useMemo(() => {
    const m = new Map<string, CardDefinition>();
    for (const c of collection) {
      if (c.locked) continue; // listed on the market
      const def = catalog.get(c.cardId);
      if (def && def.sport === sport) m.set(c.instanceId, def);
    }
    return m;
  }, [collection, catalog, sport]);

  const fromDeck = (d: DeckWithIssues): Draft => {
    const size = DECK_RULES.lineupSize[d.sport];
    let lineup: (string | null)[] = [...d.lineup, ...Array(Math.max(0, size - d.lineup.length)).fill(null)].slice(0, size);
    // Incomplete football drafts: place each player in the first free slot of their line.
    if (d.sport === 'football' && d.lineup.length < size && d.formation) {
      const slots = getFormation(d.formation)?.slots ?? [];
      lineup = Array(size).fill(null);
      for (const id of d.lineup) {
        const c = owned.get(id);
        const line = c?.sport === 'football' && c.kind === 'player' ? FOOTBALL_POSITION_LINE[c.data.position] : null;
        let i = slots.findIndex((s, k) => s === line && !lineup[k]);
        if (i < 0) i = lineup.findIndex((x, k) => !x && slots[k] !== 'GK');
        if (i >= 0) lineup[i] = id;
      }
    }
    return { id: d.id, name: d.name, formation: d.formation, lineup, tactics: [...d.tactics], isActive: d.isActive };
  };

  const load = async (selectId?: string) => {
    if (!valid) return;
    setError(null);
    try {
      await Promise.all([loadCatalog(), loadCollection()]);
      const list = await loadDecks(sport);
      setDecks(list);
      const pick = list.find((d) => d.id === selectId) ?? list.find((d) => d.isActive) ?? list[0];
      setDraft(pick ? fromDeck(pick) : emptyDraft(sport));
      setDirty(false);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => { load(); }, [sport]); // eslint-disable-line react-hooks/exhaustive-deps
  // re-place lineup once the collection is known
  useEffect(() => {
    if (decks && draft?.id && owned.size && !dirty) {
      const d = decks.find((x) => x.id === draft.id);
      if (d) setDraft(fromDeck(d));
    }
  }, [owned.size]); // eslint-disable-line react-hooks/exhaustive-deps

  const flash = (type: 'ok' | 'err', text: string) => { setToast({ type, text }); setTimeout(() => setToast(null), 3500); };
  const update = (patch: Partial<Draft>) => { setDraft((d) => (d ? { ...d, ...patch } : d)); setDirty(true); };

  if (!valid) return <Navigate to="/" />;
  if (error) return <ErrorBox error={error} retry={() => load()} />;
  if (!draft || !decks) return <Spinner />;

  const formation = draft.formation ? getFormation(draft.formation) : undefined;
  const slots: (FootballLine | 'ANY')[] = sport === 'football' ? [...(formation?.slots ?? [])] : ['ANY', 'ANY', 'ANY'];
  const input: DeckInput = {
    sport, name: draft.name, formation: draft.formation,
    lineup: draft.lineup.filter((x): x is string => !!x), tactics: draft.tactics,
  };
  const issues = validateDeck(input, (id) => owned.get(id));
  const lineupDefIds = new Set(draft.lineup.map((id) => (id ? owned.get(id)?.id : undefined)).filter(Boolean));

  const fitOf = (card: PlayerCard, s: FootballLine | 'ANY') =>
    card.sport === 'football' && s !== 'ANY' ? footballPositionFit(s, card.data.position, card.data.altPositions) : 1;

  const lineupCards = draft.lineup.map((id) => (id ? (owned.get(id) as PlayerCard | undefined) : undefined));
  const effective = lineupCards.reduce((sum, c, i) => sum + (c ? c.data.overall * fitOf(c, slots[i]!) : 0), 0) / slots.length;

  // Players available for the selected slot, best fit first
  const candidates = slot === null ? [] : [...owned.entries()]
    .filter(([, c]) => c.kind === 'player')
    .map(([id, c]) => ({ id, card: c as PlayerCard, fit: fitOf(c as PlayerCard, slots[slot]!) }))
    .filter((x) => !(slots[slot] === 'GK') || x.fit === 1)
    .filter((x) => slots[slot] === 'GK' || slots[slot] === 'ANY' || x.fit > 0.4)
    .filter((x, i, arr) => arr.findIndex((y) => y.card.id === x.card.id) === i)
    .sort((a, b) => b.card.data.overall * b.fit - a.card.data.overall * a.fit);

  const assign = (instanceId: string | null) => {
    if (slot === null) return;
    const lineup = [...draft.lineup];
    if (instanceId) {
      const defId = owned.get(instanceId)?.id;
      const prev = lineup.findIndex((x) => x && owned.get(x)?.id === defId);
      if (prev >= 0) lineup[prev] = null; // move instead of duplicating
    }
    lineup[slot] = instanceId;
    update({ lineup });
    setSlot(null);
  };

  const autoFill = () => {
    const lineup = [...draft.lineup];
    const used = new Set(lineup.filter(Boolean).map((id) => owned.get(id!)!.id));
    slots.forEach((s, i) => {
      if (lineup[i]) return;
      const best = [...owned.entries()]
        .filter(([, c]) => c.kind === 'player' && !used.has(c.id))
        .map(([id, c]) => ({ id, c: c as PlayerCard, fit: fitOf(c as PlayerCard, s) }))
        .filter((x) => (s === 'GK' ? x.fit === 1 : x.fit > 0.4))
        .sort((a, b) => b.c.data.overall * b.fit - a.c.data.overall * a.fit)[0];
      if (best) { lineup[i] = best.id; used.add(best.c.id); }
    });
    update({ lineup });
  };

  // Tactic cards grouped by definition
  const tacticGroups = new Map<string, { card: TacticCard; instances: string[] }>();
  for (const [id, c] of owned) {
    if (c.kind === 'player') continue;
    const g = tacticGroups.get(c.id) ?? { card: c, instances: [] };
    g.instances.push(id);
    tacticGroups.set(c.id, g);
  }
  const inDeck = (defId: string) => draft.tactics.filter((id) => owned.get(id)?.id === defId).length;
  const kindCount = (k: TacticKind) => draft.tactics.filter((id) => owned.get(id)?.kind === k).length;
  const addTactic = (defId: string) => {
    const g = tacticGroups.get(defId)!;
    const free = g.instances.find((id) => !draft.tactics.includes(id));
    if (free) update({ tactics: [...draft.tactics, free] });
  };
  const removeTactic = (defId: string) => {
    const idx = draft.tactics.findIndex((id) => owned.get(id)?.id === defId);
    if (idx >= 0) update({ tactics: draft.tactics.filter((_, i) => i !== idx) });
  };

  const save = async () => {
    setBusy(true);
    try {
      const res = draft.id
        ? await api<{ deck: DeckWithIssues }>(`/api/decks/${draft.id}`, { method: 'PUT', body: input })
        : await api<{ deck: DeckWithIssues }>('/api/decks', { method: 'POST', body: input });
      flash('ok', res.deck.valid ? 'Deste kaydedildi.' : 'Taslak kaydedildi (henüz geçerli değil).');
      await load(res.deck.id);
    } catch (e) {
      const err = e as ApiError;
      flash('err', err.issues?.length ? `${err.message} ${err.issues[0]!.message}` : err.message);
    } finally {
      setBusy(false);
    }
  };
  const activate = async () => {
    if (!draft.id) return;
    setBusy(true);
    try {
      await api(`/api/decks/${draft.id}/activate`, { method: 'POST' });
      flash('ok', 'Aktif deste güncellendi.');
      await load(draft.id);
    } catch (e) { flash('err', (e as Error).message); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!draft.id || !confirm(`"${draft.name}" silinsin mi?`)) return;
    setBusy(true);
    try {
      await api(`/api/decks/${draft.id}`, { method: 'DELETE' });
      flash('ok', 'Deste silindi.');
      await load();
    } catch (e) { flash('err', (e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className={`deck-builder ${sport}`}>
      <div className="page-head">
        <h1>{sport === 'football' ? 'Futbol' : 'Basketbol'} Desteleri</h1>
        <div className="deck-tabs">
          {decks.map((d) => (
            <button key={d.id} className={`deck-tab ${draft.id === d.id ? 'active' : ''}`}
              onClick={() => { if (!dirty || confirm('Kaydedilmemiş değişiklikler kaybolacak. Devam?')) { setDraft(fromDeck(d)); setDirty(false); setSlot(null); } }}>
              {d.isActive && <Icon name="star" size={12} />} {d.name} {!d.valid && <span className="warn-dot" title="Geçersiz" />}
            </button>
          ))}
          <button className="deck-tab new" onClick={() => {
            const active = decks.find((d) => d.isActive);
            setDraft(active ? { ...fromDeck(active), id: null, name: `${active.name} (kopya)`, isActive: false } : emptyDraft(sport));
            setDirty(true);
          }}><Icon name="plus" size={14} /> Yeni</button>
        </div>
      </div>

      <div className="builder-grid">
        <section className="panel">
          <div className="panel-head">
            <input className="deck-name" value={draft.name} maxLength={32} onChange={(e) => update({ name: e.target.value })} aria-label="Deste adı" />
            <div className="chips">
              {draft.isActive && <span className="chip active-chip">Aktif</span>}
              <span className="chip">Efektif güç {effective.toFixed(1)}</span>
              {sport === 'basketball' && lineupCards.every(Boolean) && (
                <span className="chip">{BASKETBALL_STYLE_LABELS[basketballLineupStyle(lineupCards.map((c) => c!.data) as never)]}</span>
              )}
            </div>
          </div>

          {sport === 'football' && (
            <div className="formations">
              {FORMATIONS.map((f) => (
                <button key={f.id} className={`formation ${draft.formation === f.id ? 'active' : ''}`} onClick={() => update({ formation: f.id })}>
                  <b>{f.code}</b><span>{f.name}</span>
                  <small>
                    {f.modifiers.attack !== 0 && `Hücum ${f.modifiers.attack > 0 ? '+' : ''}${f.modifiers.attack * 100}% `}
                    {f.modifiers.defense !== 0 && `Savunma ${f.modifiers.defense > 0 ? '+' : ''}${f.modifiers.defense * 100}% `}
                    {f.modifiers.control !== 0 && `Kontrol ${f.modifiers.control > 0 ? '+' : ''}${f.modifiers.control * 100}%`}
                  </small>
                </button>
              ))}
            </div>
          )}
          {formation && <p className="muted small">{formation.description} <b>Güçlü:</b> {formation.strengths.join(', ')}. <b>Zayıf:</b> {formation.weaknesses.join(', ')}.</p>}

          <div className={`field ${sport}`}>
            {sport === 'football' && <span className="attack-dir">Hücum yönü →</span>}
            {slots.map((s, i) => {
              const card = lineupCards[i];
              const fit = card ? fitOf(card, s) : 1;
              return (
                <div key={i} className={`slot line-${s} ${slot === i ? 'picking' : ''}`} style={slotPosition(sport, slots, i)}>
                  {card ? (
                    <div className="slot-card">
                      <GameCard card={card} size="xs" onClick={() => setSlot(i)} tilt={false} />
                      {fit < 1 && <span className={`fit ${fit < 0.8 ? 'bad' : 'ok'}`}>{Math.round(fit * 100)}%</span>}
                    </div>
                  ) : (
                    <button className="slot-empty" onClick={() => setSlot(i)}>
                      <Icon name="plus" />
                      <span>{s === 'ANY' ? `Oyuncu ${i + 1}` : FOOTBALL_LINE_LABELS[s]}</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          <div className="actions">
            <button className="btn" onClick={autoFill}>Boşlukları otomatik doldur</button>
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Taktik Destesi <span className="counter">{draft.tactics.length}/{DECK_RULES.tacticDeckSize}</span></h2>
            <div className="chips">
              {(['attack', 'defense', 'poison'] as const).map((k) => (
                <span key={k} className={`chip kind-${k} ${kindCount(k) > DECK_RULES.maxPerKind[k] ? 'over' : ''}`}>
                  <Icon name={k} size={12} /> {kindCount(k)}/{DECK_RULES.maxPerKind[k]}
                </span>
              ))}
            </div>
          </div>
          {(['attack', 'defense', 'poison'] as const).map((k) => (
            <div key={k} className="tactic-group">
              <h3 lang="en" className={`kind-${k}`}><Icon name={k} size={14} /> {k.toUpperCase()}</h3>
              <div className="tactic-list">
                {[...tacticGroups.values()].filter((g) => g.card.kind === k).map((g) => {
                  const n = inDeck(g.card.id);
                  const max = Math.min(g.instances.length, DECK_RULES.maxCopies[k]);
                  return (
                    <div key={g.card.id} className={`tactic-row ${n > 0 ? 'in' : ''}`}>
                      <button className="tactic-name" onClick={() => setDetail(g.card)}>
                        <span className={`cost`}>{g.card.data.cost}</span>{g.card.name}
                        <small>sahip: {g.instances.length}</small>
                      </button>
                      <div className="stepper">
                        <button onClick={() => removeTactic(g.card.id)} disabled={n === 0} aria-label="Çıkar">−</button>
                        <b>{n}</b>
                        <button onClick={() => addTactic(g.card.id)} disabled={n >= max || draft.tactics.length >= DECK_RULES.tacticDeckSize} aria-label="Ekle">+</button>
                      </div>
                    </div>
                  );
                })}
                {![...tacticGroups.values()].some((g) => g.card.kind === k) && <p className="muted small">Bu türde kartın yok.</p>}
              </div>
            </div>
          ))}
          <p className="muted small">Kurallar: tam {DECK_RULES.tacticDeckSize} kart · Attack ≤ 6 · Defense ≤ 6 · Poison ≤ 3 · aynı kart ≤ 2 (Poison ≤ 1).</p>
        </section>
      </div>

      <div className="builder-footer">
        <div className="issues">
          {issues.length === 0 ? <span className="ok"><Icon name="check" /> Deste geçerli ve maça hazır.</span> : (
            <ul>{[...new Set(issues.map((i) => i.message))].slice(0, 4).map((m) => <li key={m}>{m}</li>)}</ul>
          )}
        </div>
        <div className="actions">
          {draft.id && !draft.isActive && <button className="btn ghost danger" onClick={remove} disabled={busy}>Sil</button>}
          {draft.id && !draft.isActive && <button className="btn" onClick={activate} disabled={busy || dirty || issues.length > 0} title={dirty ? 'Önce kaydedin' : undefined}>Aktif yap</button>}
          <button className="btn primary" onClick={save} disabled={busy || (!dirty && !!draft.id)}>{busy ? 'Kaydediliyor…' : 'Kaydet'}</button>
        </div>
      </div>

      {slot !== null && (
        <div className="modal-backdrop" onClick={() => setSlot(null)}>
          <div className="modal picker" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal aria-label="Oyuncu seç">
            <div className="panel-head">
              <h2>{slots[slot] === 'ANY' ? `Oyuncu ${slot + 1}` : `${FOOTBALL_LINE_LABELS[slots[slot] as FootballLine]} slotu`} için oyuncu seç</h2>
              <button className="icon-btn" onClick={() => setSlot(null)} aria-label="Kapat"><Icon name="close" /></button>
            </div>
            {draft.lineup[slot] && <button className="btn ghost small" onClick={() => assign(null)}>Slotu boşalt</button>}
            <div className="card-grid small">
              {candidates.map((x) => (
                <GameCard key={x.id} card={x.card} size="sm" onClick={() => assign(x.id)}
                  selected={draft.lineup[slot] === x.id}
                  badge={lineupDefIds.has(x.card.id) && draft.lineup[slot] !== x.id ? 'Kadroda' : x.fit < 1 ? `Uyum ${Math.round(x.fit * 100)}%` : undefined} />
              ))}
              {candidates.length === 0 && <p className="muted">Bu slota uygun oyuncun yok.</p>}
            </div>
          </div>
        </div>
      )}
      {detail && <CardDetail card={detail} owned={tacticGroups.get(detail.id)?.instances.length ?? 0} onClose={() => setDetail(null)} />}
      {toast && <div className={`toast ${toast.type}`} role="status">{toast.text}</div>}
    </div>
  );
}

/** Positions slots on the pitch/court as percentages. */
function slotPosition(sport: Sport, slots: string[], i: number): React.CSSProperties {
  if (sport === 'basketball') {
    const pos = [{ left: '50%', top: '28%' }, { left: '22%', top: '66%' }, { left: '78%', top: '66%' }];
    return pos[i]!;
  }
  // Horizontal pitch: own goal on the left, attacking to the right.
  const cols: Record<string, number> = { GK: 9, DEF: 34, MID: 62, FWD: 89 };
  const line = slots[i]!;
  const same = slots.map((s, k) => [s, k] as const).filter(([s]) => s === line);
  const idx = same.findIndex(([, k]) => k === i);
  const top = same.length === 1 ? 50 : 25 + (50 * idx) / (same.length - 1);
  return { left: `${cols[line]}%`, top: `${top}%` };
}
