import { Link, useParams } from 'react-router-dom';
import { SECTIONS } from '../lib/features';
import { Icon } from '../components/Icon';

export function ComingSoonPage() {
  const { section } = useParams();
  const s = SECTIONS.find((x) => x.id === section);
  if (!s) return <p>Bölüm bulunamadı.</p>;
  return (
    <div className="soon">
      <Icon name={s.icon} size={56} />
      <h1 lang="en">{s.title}</h1>
      <span className="phase-badge big"><Icon name="lock" size={14} /> Henüz kullanılamıyor · Aşama {s.phase}'te geliştirilecek</span>
      <p className="muted">Bu bölüm henüz geliştirilmedi. Çalışıyormuş gibi gösterilmemesi için bilinçli olarak kilitli tutuluyor. Planlanan kapsam:</p>
      <ul>{s.plan.map((p) => <li key={p}>{p}</li>)}</ul>
      <Link to="/" className="btn">Ana menüye dön</Link>
    </div>
  );
}
