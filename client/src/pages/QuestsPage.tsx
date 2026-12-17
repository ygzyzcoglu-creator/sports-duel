import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { useGame } from '../lib/game';
import { Icon } from '../components/Icon';
import { Spinner } from '../components/Spinner';

interface Quest { id: string; title: string; period: string; target: number; coins: number; progress: number; claimed: boolean }
interface Quests { daily: Quest[]; dailyResetsAt: string; season: { id: number; name: string; endsAt: string; quests: Quest[] } }
interface Achievement { id: string; title: string; description: string; target: number; coins: number; progress: number; claimed: boolean }

export function QuestsPage() {
  const [quests, setQuests] = useState<Quests | null>(null);
  const [ach, setAch] = useState<Achievement[] | null>(null);
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => {
    const [q, a] = await Promise.all([api<Quests>('/api/quests'), api<{ achievements: Achievement[] }>('/api/achievements')]);
    setQuests(q); setAch(a.achievements);
  }, []);
  useEffect(() => { load().catch((e) => setMsg(e.message)); }, [load]);

  async function claim(url: string) {
    setMsg('');
    try {
      const r = await api<{ coins: number }>(url, { method: 'POST' });
      setMsg(`+${r.coins} coin kazandın!`);
      await Promise.all([load(), useGame.getState().loadProfile()]);
    } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Ödül alınamadı.'); }
  }

  if (!quests || !ach) return <div className="page">{msg ? <p className="form-error">{msg}</p> : <Spinner />}</div>;
  const hours = Math.max(0, Math.round((new Date(quests.dailyResetsAt).getTime() - Date.now()) / 3_600_000));
  const row = (q: Quest | Achievement, url: string) => (
    <li key={q.id} className={`quest ${q.claimed ? 'claimed' : q.progress >= q.target ? 'ready' : ''}`} data-quest={q.id}>
      <div className="quest-main">
        <b>{q.title}</b>
        {'description' in q && <small className="muted">{q.description}</small>}
        <div className="quest-bar"><span style={{ width: `${(q.progress / q.target) * 100}%` }} /></div>
        <small className="muted">{q.progress}/{q.target}</small>
      </div>
      <div className="quest-reward">
        <span><Icon name="coin" size={14} /> {q.coins}</span>
        {q.claimed ? <span className="tag">Alındı</span>
          : <button className="btn small primary" disabled={q.progress < q.target} onClick={() => claim(url)}>Ödülü al</button>}
      </div>
    </li>
  );

  return (
    <div className="page quests-page">
      <div className="page-head">
        <div>
          <h1 lang="en">Quests</h1>
          <p className="muted">Görev ve başarım ödülleri ücretsiz coin'dir; ilerleme sunucuda maç sonuçlarından hesaplanır. Terk edilen ve erken teslim edilen maçlar sayılmaz.</p>
        </div>
      </div>
      {msg && <p className="notice" role="status">{msg}</p>}
      <section className="panel">
        <h2>Günlük görevler <small className="muted">· {hours} saat sonra yenilenir</small></h2>
        <ul className="quest-list">{quests.daily.map((q) => row(q, `/api/quests/${q.id}/claim`))}</ul>
      </section>
      <section className="panel">
        <h2>Sezon görevleri <small className="muted">· {quests.season.name}, bitiş {new Date(quests.season.endsAt).toLocaleDateString('tr-TR')}</small></h2>
        <ul className="quest-list">{quests.season.quests.map((q) => row(q, `/api/quests/${q.id}/claim`))}</ul>
      </section>
      <section className="panel">
        <h2>Başarımlar <small className="muted">· {ach.filter((a) => a.claimed).length}/{ach.length}</small></h2>
        <ul className="quest-list">{ach.map((a) => row(a, `/api/achievements/${a.id}/claim`))}</ul>
      </section>
    </div>
  );
}
