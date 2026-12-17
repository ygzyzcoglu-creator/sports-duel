import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Icon } from './Icon';

const REASONS: { id: string; label: string }[] = [
  { id: 'cheating', label: 'Hile / hata istismarı' },
  { id: 'boosting', label: 'Anlaşmalı maç (derece/coin kasma)' },
  { id: 'offensive_name', label: 'Uygunsuz kullanıcı adı veya fotoğraf' },
  { id: 'harassment', label: 'Hakaret / taciz' },
  { id: 'other', label: 'Diğer' },
];

/** Report and block buttons for another player's profile. */
export function SafetyActions({ username, onBlocked }: { username: string; onBlocked?: () => void }) {
  const [reporting, setReporting] = useState(false);
  const [msg, setMsg] = useState('');
  async function block() {
    if (!window.confirm(`${username} engellensin mi? Arkadaşlığınız biter; sana istek ve davet gönderemez, eşleştirmede karşına çıkmaz.`)) return;
    try {
      await api('/api/blocks', { method: 'POST', body: { username } });
      setMsg(`${username} engellendi. Engeli Profil sayfandan kaldırabilirsin.`);
      onBlocked?.();
    } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Engellenemedi.'); }
  }
  return (
    <div className="safety-actions">
      <button className="btn small ghost" onClick={() => setReporting(true)}><Icon name="lock" size={14} /> Şikâyet et</button>
      <button className="btn small ghost danger" onClick={block}>Engelle</button>
      {msg && <p className="muted small" role="status">{msg}</p>}
      {reporting && <ReportDialog username={username} onClose={(sent) => { setReporting(false); if (sent) setMsg('Şikâyetin moderatörlere iletildi. Teşekkürler.'); }} />}
    </div>
  );
}

function ReportDialog({ username, onClose }: { username: string; onClose: (sent: boolean) => void }) {
  const [reason, setReason] = useState('cheating');
  const [detail, setDetail] = useState('');
  const [err, setErr] = useState('');
  async function send() {
    try {
      await api('/api/reports', { method: 'POST', body: { username, reason, detail: detail.trim() || undefined } });
      onClose(true);
    } catch (e) { setErr(e instanceof ApiError ? e.message : 'Gönderilemedi.'); }
  }
  return (
    <div className="modal-backdrop" onClick={() => onClose(false)}>
      <div className="modal report-modal" role="dialog" aria-modal aria-label="Oyuncuyu şikâyet et" onClick={(e) => e.stopPropagation()}>
        <h2>{username} adlı oyuncuyu şikâyet et</h2>
        <div className="report-reasons" role="radiogroup" aria-label="Sebep">
          {REASONS.map((r) => (
            <label key={r.id} className="check"><input type="radio" name="reason" checked={reason === r.id} onChange={() => setReason(r.id)} /> <span>{r.label}</span></label>
          ))}
        </div>
        <label className="form-field"><span>Açıklama (isteğe bağlı)</span>
          <textarea maxLength={500} rows={3} value={detail} onChange={(e) => setDetail(e.target.value)} /></label>
        {err && <p className="form-error">{err}</p>}
        <div className="row-actions">
          <button className="btn primary" onClick={send}>Gönder</button>
          <button className="btn ghost" onClick={() => onClose(false)}>Vazgeç</button>
        </div>
        <p className="muted small">Kötüye kullanılan şikâyetler de yaptırıma tabidir.</p>
      </div>
    </div>
  );
}

/** Own-account privacy controls: blocks, data export, account deletion. */
export function AccountPanel() {
  const [blocks, setBlocks] = useState<{ id: string; username: string; since: string }[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [err, setErr] = useState('');
  const logout = useAuth((s) => s.logout);
  const nav = useNavigate();
  const load = () => api<{ blocks: typeof blocks }>('/api/blocks').then((r) => setBlocks(r.blocks));
  const [moderator, setModerator] = useState(false);
  useEffect(() => { void load(); api<{ moderator: boolean }>('/api/admin/me').then((r) => setModerator(r.moderator)).catch(() => {}); }, []);

  async function unblock(id: string) { await api(`/api/blocks/${id}`, { method: 'DELETE' }); await load(); }

  async function exportData() {
    const data = await api<object>('/api/profile/export');
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'sports-duel-verilerim.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function del() {
    setErr('');
    try {
      await api('/api/profile/delete', { method: 'POST', body: { password: pw, confirm } });
      logout();
      nav('/login', { replace: true });
    } catch (e) { setErr(e instanceof ApiError ? e.message : 'Silinemedi.'); }
  }

  return (
    <section className="panel account-panel">
      <h2>Hesap ve gizlilik</h2>
      {moderator && <p><Link className="btn small primary" to="/admin">Moderasyon paneli</Link></p>}
      <h3>Engellediklerin</h3>
      {!blocks ? null : blocks.length === 0 ? <p className="muted small">Kimseyi engellemedin.</p> : (
        <ul className="block-list">
          {blocks.map((b) => <li key={b.id}><span>{b.username}</span><button className="btn small ghost" onClick={() => unblock(b.id)}>Engeli kaldır</button></li>)}
        </ul>
      )}
      <h3>Verilerin</h3>
      <div className="row-actions">
        <button className="btn small" onClick={exportData}>Verilerimi indir (JSON)</button>
        <button className="btn small danger" onClick={() => setDeleting((d) => !d)}>Hesabı sil</button>
      </div>
      {deleting && (
        <div className="delete-box">
          <p><b>Bu işlem geri alınamaz.</b> Kartların, desteler, coin ve Gems bakiyen, arkadaşlıkların silinir. Satın alma kayıtları yasal süre boyunca
            kimliksiz olarak saklanır. Kalan Gems iade edilmez.</p>
          <label className="form-field"><span>Parola</span><input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
          <label className="form-field"><span>Onay için <b>HESABIMI SIL</b> yaz</span><input value={confirm} onChange={(e) => setConfirm(e.target.value)} /></label>
          {err && <p className="form-error">{err}</p>}
          <button className="btn danger" disabled={!pw || confirm !== 'HESABIMI SIL'} onClick={del}>Hesabımı kalıcı olarak sil</button>
        </div>
      )}
    </section>
  );
}
