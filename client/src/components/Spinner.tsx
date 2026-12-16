export function Spinner({ label = 'Yükleniyor…' }: { label?: string }) {
  return <div className="spinner-wrap"><div className="spinner" /><span>{label}</span></div>;
}
export function ErrorBox({ error, retry }: { error: string; retry?: () => void }) {
  return <div className="error-box"><p>{error}</p>{retry && <button className="btn" onClick={retry}>Tekrar dene</button>}</div>;
}
