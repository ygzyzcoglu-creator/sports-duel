import { useAuth } from './auth';

const BASE = import.meta.env.VITE_API_URL ?? '';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public issues?: { code: string; message: string }[]) {
    super(message);
  }
}

export async function api<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = useAuth.getState().token;
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(BASE + path, { method: opts.method ?? 'GET', headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  } catch {
    throw new ApiError(0, 'network', 'Sunucuya ulaşılamıyor. Bağlantınızı kontrol edin.');
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && token) useAuth.getState().logout();
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'error', data.message ?? 'Beklenmeyen hata.', data.issues);
  return data as T;
}
