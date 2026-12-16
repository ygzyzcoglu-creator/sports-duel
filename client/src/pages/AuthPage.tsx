import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { AuthResponse } from '@sports-duel/shared';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';

export function AuthPage() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [form, setForm] = useState({ username: '', email: '', password: '', login: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const setSession = useAuth((s) => s.setSession);
  const nav = useNavigate();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = mode === 'login'
        ? await api<AuthResponse>('/api/auth/login', { method: 'POST', body: { login: form.login, password: form.password } })
        : await api<AuthResponse>('/api/auth/register', { method: 'POST', body: { username: form.username, email: form.email, password: form.password } });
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
        {error && <div className="form-error" role="alert">{error}</div>}
        <button className="btn primary big" disabled={busy}>{busy ? 'Lütfen bekleyin…' : mode === 'login' ? 'Giriş Yap' : 'Hesap Oluştur ve Başla'}</button>
        {mode === 'register' && <p className="muted small">Yeni hesaplara her iki spor için başlangıç destesi ve 500 coin verilir.</p>}
      </form>
    </div>
  );
}
