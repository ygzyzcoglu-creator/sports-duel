import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { Spinner } from '../components/Spinner';

interface Report {
  id: string; reporter: string | null; target: string; targetId: string; reason: string; detail: string | null; matchId: string | null;
  status: string; resolution: string | null; targetReports: number; targetBannedUntil: string | null; createdAt: string;
}
interface Flag { id: number; username: string; other: string | null; kind: string; detail: Record<string, unknown>; createdAt: string }

const REASON: Record<string, string> = { cheating: 'Hile', boosting: 'Kasma', offensive_name: 'Uygunsuz ad', harassment: 'Taciz', other: 'Diğer' };
const FLAG: Record<string, string> = { ranked_pair_limit: 'Aynı rakiple fazla dereceli maç', market_pair_limit: 'Aynı satıcıdan fazla alım' };

/** Moderation queue. Visible only to accounts with the moderator/admin role (granted from the server command line). */
export function AdminPage() {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [reports, setReports] = useState<Report[]>([]);
  const [flags, setFlags] = useState<Flag[]>([]);
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => {
    const [r, f] = await Promise.all([api<{ reports: Report[] }>('/api/admin/reports'), api<{ flags: Flag[] }>('/api/admin/flags')]);
    setReports(r.reports); setFlags(f.flags);
  }, []);
  useEffect(() => {
    api<{ moderator: boolean }>('/api/admin/me')
      .then((r) => { setAllowed(r.moderator); if (r.moderator) return load(); })
      .catch(() => setAllowed(false));
  }, [load]);

  async function resolve(r: Report, action: 'dismiss' | 'warn' | 'ban', days?: number) {
    const note = action === 'dismiss' ? undefined : window.prompt('Not (oyuncuya ve kayda):', REASON[r.reason]) ?? undefined;
    try {
      await api(`/api/admin/reports/${r.id}/resolve`, { method: 'POST', body: { action, days, note } });
      setMsg(`${r.target}: ${action === 'dismiss' ? 'reddedildi' : action === 'warn' ? 'uyarıldı' : days ? `${days} gün askıya alındı` : 'kalıcı askıya alındı'}`);
      await load();
    } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Hata'); }
  }
  async function review(id: number) { await api(`/api/admin/flags/${id}/review`, { method: 'POST' }); await load(); }

  if (allowed === null) return <Spinner />;
  if (!allowed) return <div className="page"><p className="form-error">Bu sayfa yalnızca moderatörler içindir.</p><Link to="/">Ana sayfa</Link></div>;
  return (
    <div className="page admin-page">
      <div className="page-head"><h1>Moderasyon</h1></div>
      {msg && <p className="notice" role="status">{msg}</p>}
      <section className="panel">
        <h2>Açık şikâyetler ({reports.length})</h2>
        {reports.length === 0 ? <p className="muted">Açık şikâyet yok.</p> : (
          <div className="table-wrap">
            <table className="history">
              <thead><tr><th>Tarih</th><th>Hedef</th><th>Sebep</th><th>Açıklama</th><th>Bildiren</th><th>İşlem</th></tr></thead>
              <tbody>
                {reports.map((r) => (
                  <tr key={r.id} data-report={r.id}>
                    <td>{new Date(r.createdAt).toLocaleString('tr-TR')}</td>
                    <td><Link to={`/players/${r.target}`}>{r.target}</Link> <small className="muted">({r.targetReports} şikâyet)</small></td>
                    <td>{REASON[r.reason]}</td>
                    <td className="small">{r.detail ?? '—'}{r.matchId && <><br /><small className="muted">maç {r.matchId.slice(0, 8)}</small></>}</td>
                    <td>{r.reporter ?? 'silinmiş'}</td>
                    <td>
                      <div className="row-actions">
                        <button className="btn small ghost" onClick={() => resolve(r, 'dismiss')}>Reddet</button>
                        <button className="btn small" onClick={() => resolve(r, 'warn')}>Uyar</button>
                        <button className="btn small danger" onClick={() => resolve(r, 'ban', 7)}>7 gün</button>
                        <button className="btn small danger" onClick={() => window.confirm(`${r.target} kalıcı olarak askıya alınsın mı?`) && resolve(r, 'ban')}>Kalıcı</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="panel">
        <h2>Otomatik sinyaller ({flags.length})</h2>
        <p className="muted small">Sistem sınırları aşıldığında oluşur; tek başına yaptırım sebebi değildir, inceleme içindir.</p>
        {flags.length === 0 ? <p className="muted">İncelenecek sinyal yok.</p> : (
          <ul className="flag-list">
            {flags.map((f) => (
              <li key={f.id}>
                <span><b>{f.username}</b>{f.other && <> ↔ <b>{f.other}</b></>} · {FLAG[f.kind] ?? f.kind} · <small className="muted">{new Date(f.createdAt).toLocaleString('tr-TR')}</small></span>
                <button className="btn small ghost" onClick={() => review(f.id)}>İncelendi</button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
