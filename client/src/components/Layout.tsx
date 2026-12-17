import { LegalFooter } from './LegalFooter';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useEffect } from 'react';
import { useAuth } from '../lib/auth';
import { useGame } from '../lib/game';
import { Icon } from './Icon';
import { ErrorBoundary } from './ErrorBoundary';
import { Avatar } from './Avatar';
import { InviteToaster } from './InviteToaster';
import { useRealtime } from '../lib/socket';

export function Layout() {
  const user = useAuth((s) => s.user);
  const profile = useGame((s) => s.profile);
  const loadProfile = useGame((s) => s.loadProfile);
  const loc = useLocation();
  const nav = useNavigate();
  const home = loc.pathname === '/';
  const connected = useRealtime((s) => s.connected);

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
          <Link to="/shop" className="currency gems" title="Gems — yalnızca gerçek parayla alınır. Mağazaya git"><Icon name="gem" size={16} />{profile?.wallet.gems ?? '—'}</Link>
          <Link to="/profile" className="avatar-chip">
            {user && <Avatar id={user.id} name={user.username} avatar={user.avatar} online={connected} />}
            <span className="avatar-meta"><b>{user?.username}</b><small>Lv {user?.level}</small></span>
          </Link>
        </div>
      </header>
      <main className="page" key={loc.pathname}><ErrorBoundary><Outlet /></ErrorBoundary></main>
      <LegalFooter />
      <InviteToaster />
    </div>
  );
}
