import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { SECTIONS } from '../lib/features';
import { Icon } from '../components/Icon';
import { useAuth } from '../lib/auth';

export function MainMenu() {
  const user = useAuth((s) => s.user);
  // One-time welcome banner after registration.
  const [welcome] = useState(() => sessionStorage.getItem('sd.welcome') === '1');
  useEffect(() => sessionStorage.removeItem('sd.welcome'), []);
  const arenas = SECTIONS.filter((s) => s.id === 'football' || s.id === 'basketball');
  const rest = SECTIONS.filter((s) => s.id !== 'football' && s.id !== 'basketball');
  return (
    <div className="menu">
      {welcome && (
        <div className="welcome">
          <Icon name="check" /> Hoş geldin <b>{user?.username}</b>! Başlangıç destelerin ve 500 coin hesabına eklendi.
        </div>
      )}
      <section className="arena-tiles">
        {arenas.map((a) => (
          <Link key={a.id} to={a.path} className={`arena-tile ${a.id}`}>
            <div className="arena-bg" />
            <Icon name={a.icon} size={64} className="arena-icon" />
            <div className="arena-text">
              <h2 lang="en">{a.title}</h2>
              <p>{a.subtitle}</p>
            </div>
            <span className="arena-cta">Arenaya Gir →</span>
          </Link>
        ))}
      </section>
      <section className="menu-grid">
        {rest.map((s) => (
          <Link key={s.id} to={s.path} className={`menu-tile ${s.ready ? '' : 'locked'}`}>
            <Icon name={s.icon} size={28} />
            <div>
              <h3 lang="en">{s.title}</h3>
              <p>{s.subtitle}</p>
              {!s.ready && <span className="phase-badge"><Icon name="lock" size={12} /> Aşama {s.phase}</span>}
            </div>
          </Link>
        ))}
      </section>
    </div>
  );
}
