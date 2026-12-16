import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useEffect } from 'react';
import { useAuth } from '../lib/auth';
import { useGame } from '../lib/game';
import { Icon } from './Icon';
import { ErrorBoundary } from './ErrorBoundary';

export function Layout() {
  const user = useAuth((s) => s.user);
  const profile = useGame((s) => s.profile);
  const loadProfile = useGame((s) => s.loadProfile);
  const loc = useLocation();
  const nav = useNavigate();
  const home = loc.pathname === '/';

  useEffect(() => { loadProfile().catch(() => {}); }, [loadProfile, loc.pathname]);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          {!home && <button className="icon-btn" onClick={() => nav(-1)} aria-label="Geri"><Icon name="back" /></button>}
          <Link to="/" className="logo">SPORTS<span>DUEL</span></Link>
        </div>
        <div className="topbar-right">
          <div className="currency coins" title="Coins — oynayarak kazanılır"><Icon name="coin" size={16} />{profile?.wallet.coins ?? '—'}</div>
          <div className="currency gems" title="Gems — premium para birimi (Aşama 5)"><Icon name="gem" size={16} />{profile?.wallet.gems ?? '—'}</div>
          <Link to="/profile" className="avatar-chip">
            <span className="avatar">{user?.username.slice(0, 2).toUpperCase()}</span>
            <span className="avatar-meta"><b>{user?.username}</b><small>Lv {user?.level}</small></span>
          </Link>
        </div>
      </header>
      <main className="page" key={loc.pathname}><ErrorBoundary><Outlet /></ErrorBoundary></main>
    </div>
  );
}
