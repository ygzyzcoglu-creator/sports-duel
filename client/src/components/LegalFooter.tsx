import { Link } from 'react-router-dom';

export function LegalFooter() {
  return (
    <footer className="legal-footer">
      <Link to="/legal/terms">Kullanım Koşulları</Link>
      <Link to="/legal/privacy">Gizlilik / KVKK</Link>
      <Link to="/legal/rules">Topluluk Kuralları</Link>
      <Link to="/legal/odds">Olasılıklar</Link>
      <span className="muted">Oyuncu, kulüp ve lig adları kurgusaldır.</span>
    </footer>
  );
}
