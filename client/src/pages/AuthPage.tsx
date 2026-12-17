import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LegalFooter } from '../components/LegalFooter';
import type { AuthResponse } from '@sports-duel/shared';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';

export function AuthPage() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [form, setForm] = useState({ username: '', email: '', password: '', login: '' });
  const [consent, setConsent] = useState({ terms: false, age: false });
  const [error, setError] = useState<string | null>(null);
  // A suspension notice from the session that just ended stays until the next attempt.
  const notice = useAuth((s) => s.notice);
  const clearNotice = useAuth((s) => s.clearNotice);
  const [busy, setBusy] = useState(false);
  const setSession = useAuth((s) => s.setSession);
  const nav = useNavigate();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    clearNotice();
    try {
      const res = mode === 'login'
        ? await api<AuthResponse>('/api/auth/login', { method: 'POST', body: { login: form.login, password: form.password } })
        : await api<AuthResponse>('/api/auth/register', { method: 'POST', body: { username: form.username, email: form.email, password: form.password, acceptTerms: consent.terms, ageConfirmed: consent.age } });
      if (mode === 'register') sessionStorage.setItem('sd.welcome', '1');
      setSession(res.token, res.user);
      nav('/');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Beklenmeyen hata.');
    } finally {
      setBusy(false);
    }
  };

  const field = (k: keyof typeof form) => ({ value: form[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value }) });

  return (
    <div className="auth-page">
      <div className="auth-hero">
        <div className="logo big">SPORTS<span>DUEL</span></div>
        <p>Futbol ve basketbol yıldızlarından desteni kur. Taktiğini seç. Düelloyu kazan.</p>
        <div className="auth-sports"><span className="pill fb">Football 5v5</span><span className="pill bb">Basketball 3v3</span></div>
      </div>
      <form className="auth-card" onSubmit={submit}>
        <div className="tabs">
          <button type="button" className={mode === 'login' ? 'active' : ''} onClick={() => setMode('login')}>Giriş Yap</button>
          <button type="button" className={mode === 'register' ? 'active' : ''} onClick={() => setMode('register')}>Hesap Oluştur</button>
        </div>
        {mode === 'login' ? (
          <label>Kullanıcı adı veya e-posta<input autoComplete="username" required {...field('login')} /></label>
        ) : (
          <>
            <label>Kullanıcı adı<input autoComplete="username" required minLength={3} maxLength={20} pattern="[A-Za-z0-9_]+" title="Harf, rakam ve _" {...field('username')} /></label>
            <label>E-posta<input type="email" autoComplete="email" required {...field('email')} /></label>
          </>
        )}
        <label>Parola<input type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={mode === 'register' ? 8 : 1} {...field('password')} /></label>
        {mode === 'register' && (
          <div className="consent">
            <label className="check"><input type="checkbox" required checked={consent.age} onChange={(e) => setConsent({ ...consent, age: e.target.checked })} />
              <span>En az 13 yaşındayım. 18 yaşından küçüksem satın alım için velimin onayını alacağım.</span></label>
            <label className="check"><input type="checkbox" required checked={consent.terms} onChange={(e) => setConsent({ ...consent, terms: e.target.checked })} />
              <span><Link to="/legal/terms" target="_blank">Kullanım Koşulları</Link>'nı ve <Link to="/legal/privacy" target="_blank">Gizlilik Politikası / KVKK Aydınlatma Metni</Link>'ni okudum, kabul ediyorum.</span></label>
          </div>
        )}
        {(error ?? notice) && <div className="form-error" role="alert">{error ?? notice}</div>}
        <button className="btn primary big" disabled={busy}>{busy ? 'Lütfen bekleyin…' : mode === 'login' ? 'Giriş Yap' : 'Hesap Oluştur ve Başla'}</button>
        {mode === 'register' && <p className="muted small">Yeni hesaplara her iki spor için başlangıç destesi ve 500 coin verilir.</p>}
      </form>
      <LegalFooter />
    </div>
  );
}
