import { refreshSession, useAuth } from './auth';

const BASE = import.meta.env.VITE_API_URL ?? '';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public issues?: { code: string; message: string }[]) {
    super(message);
  }
}

async function send(path: string, opts: { method?: string; body?: unknown }, token: string | null) {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  try {
    return await fetch(BASE + path, { method: opts.method ?? 'GET', headers, credentials: 'include', body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  } catch {
    throw new ApiError(0, 'network', 'Sunucuya ulaşılamıyor. Bağlantınızı kontrol edin.');
  }
}

export async function api<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = useAuth.getState().token;
  let res = await send(path, opts, token);
  if (res.status === 401 && token) {
    // Access token expired: rotate once via the refresh cookie and retry.
    const fresh = await refreshSession();
    if (fresh) res = await send(path, opts, fresh);
    if (res.status === 401) useAuth.getState().logout();
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 403 && data.error === 'banned') {
    // Suspended account: end the session and show the reason on the login screen.
    useAuth.getState().logout(data.message ?? 'Hesabın askıya alındı.');
  }
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'error', data.message ?? 'Beklenmeyen hata.', data.issues);
  return data as T;
}

/** URL for a user's avatar image, or null when they use the initials avatar. */
export const avatarUrl = (userId: string, avatar: string | undefined) =>
  avatar?.startsWith('upload:') ? `${BASE}/api/users/${userId}/avatar?v=${avatar.slice(7)}` : null;
