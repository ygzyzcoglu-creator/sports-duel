import { avatarUrl } from '../lib/api';

/** Uploaded profile photo, or the initials avatar. */
export function Avatar({ id, name, avatar, size = 'md', online }: { id: string; name: string; avatar?: string; size?: 'sm' | 'md' | 'xl'; online?: boolean }) {
  const url = avatarUrl(id, avatar);
  return (
    <span className={`avatar ${size}`} aria-hidden>
      {url ? <img src={url} alt="" /> : name.slice(0, 2).toUpperCase()}
      {online !== undefined && <i className={`dot ${online ? 'on' : ''}`} />}
    </span>
  );
}
