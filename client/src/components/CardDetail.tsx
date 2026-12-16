import { useEffect } from 'react';
import {
  BASKETBALL_POSITION_LABELS, FOOTBALL_POSITION_LABELS, KIND_LABELS, RARITY_INFO, SPORT_LABELS, getAbility,
  type CardDefinition,
} from '@sports-duel/shared';
import { GameCard } from './GameCard';
import { Icon } from './Icon';
import { allStats, nameLang, statColor } from '../lib/cardStats';

const TARGET: Record<string, string> = { own_player: 'Kendi oyuncun', own_team: 'Kendi takımın', opponent_player: 'Rakip oyuncu', opponent_team: 'Rakip takım' };
const PHASE: Record<string, string> = { attack: 'Hücumda', defense: 'Savunmada', any: 'Her an' };
const ACQ: Record<string, string> = {
  starter: 'Başlangıç destesi', standard: 'Standart paketler (Aşama 5)', premium: 'Premium paketler (Aşama 5)',
  paid_only: 'Yalnızca ücretli Legends paketleri (Aşama 5)', reward: 'Ödül',
};

export function CardDetail({ card, owned, onClose }: { card: CardDefinition; owned: number; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const posLabel = (p: string) =>
    card.sport === 'football' ? FOOTBALL_POSITION_LABELS[p as keyof typeof FOOTBALL_POSITION_LABELS] : BASKETBALL_POSITION_LABELS[p as keyof typeof BASKETBALL_POSITION_LABELS];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal card-detail" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal aria-label={card.name}>
        <button className="icon-btn modal-close" onClick={onClose} aria-label="Kapat"><Icon name="close" /></button>
        <div className="cd-card"><GameCard card={card} size="lg" owned={owned > 0} /></div>
        <div className="cd-info">
          <div className="cd-tags">
            <span className="tag" style={{ color: RARITY_INFO[card.rarity].color }}>{RARITY_INFO[card.rarity].label}</span>
            <span className="tag">{SPORT_LABELS[card.sport]}</span>
            <span className="tag">{KIND_LABELS[card.kind]}</span>
            {card.series === 'legends' && <span className="tag gold">Legends Series</span>}
          </div>
          <h2 lang={nameLang(card)}>{card.name}</h2>
          <p className="muted">{owned > 0 ? `Koleksiyonunda ${owned} adet` : 'Koleksiyonunda yok'} · Kaynak: {ACQ[card.acquisition]}</p>

          {card.kind === 'player' ? (
            <>
              <div className="cd-grid">
                <div><small>Ana pozisyon</small><b>{card.data.position} · {posLabel(card.data.position)}</b></div>
                <div><small>Alternatif</small><b>{card.data.altPositions.length ? card.data.altPositions.join(', ') : '—'}</b></div>
                <div><small>Kulüp</small><b>{card.data.club}</b></div>
                <div><small>Lig</small><b>{card.data.league}</b></div>
                <div><small>Ülke</small><b>{card.data.nation}</b></div>
                <div><small>Overall</small><b>{card.data.overall}</b></div>
              </div>
              <h3>İstatistikler</h3>
              <div className="stat-bars">
                {allStats(card).map((s) => (
                  <div key={s.key} className="stat-bar">
                    <span>{s.label}</span>
                    <div className="bar"><i style={{ width: `${s.value}%`, background: statColor(s.value) }} /></div>
                    <b>{s.value}</b>
                  </div>
                ))}
              </div>
              <h3>Özel yetenekler</h3>
              {card.data.abilities.length === 0 ? <p className="muted">Bu nadirlikte yetenek slotu yok.</p> : (
                <ul className="abilities">
                  {card.data.abilities.map((a) => {
                    const ab = getAbility(a);
                    return <li key={a}><Icon name="star" size={14} /> <b>{ab?.name}</b> — {ab?.description}</li>;
                  })}
                </ul>
              )}
            </>
          ) : (
            <>
              <p className="cd-desc">{card.data.description}</p>
              <div className="cd-grid">
                <div><small>Momentum maliyeti</small><b>{card.data.cost}</b></div>
                <div><small>Ne zaman</small><b>{PHASE[card.data.phase]}</b></div>
                <div><small>Hedef</small><b>{TARGET[card.data.target]}</b></div>
                <div><small>Süre</small><b>{card.data.durationTurns} tur</b></div>
              </div>
              {card.kind === 'poison' && <p className="note">Poison sınırları: destede en fazla 3 Poison ve her birinden 1 kopya; tek istatistikte en fazla −15, en fazla 2 tur.</p>}
              <p className="note">Maçta oynamak için momentum harcanır; bir turda en fazla 2 kart. Etkiler sunucudaki maç motoru tarafından uygulanır.</p>
            </>
          )}
          {card.series === 'legends' && <p className="note">Efsane Arketip: kurgusal yer tutucu. Gerçek efsane sporcular isim/görüntü hakları lisanslandıktan sonra eklenecek. Bu seri yalnızca ücretli Legends paketlerinden çıkar.</p>}
          {card.dataSource === 'sample' && <p className="note">Bu kart kurgusal örnek veridir; gerçek bir sporcuyu temsil etmez.</p>}
        </div>
      </div>
    </div>
  );
}
