import { existsSync } from 'node:fs';

/**
 * Finds a file shipped next to the server code. In development the sources run from src/**,
 * in production the bundle runs from dist/ — so the same relative resource sits at a different
 * depth. `from` is the caller's import.meta.url; candidates are tried in order.
 */
export function resource(from: string, ...candidates: string[]): URL {
  for (const c of candidates) {
    const url = new URL(c, from);
    if (existsSync(url)) return url;
  }
  throw new Error(`resource not found: ${candidates.join(', ')} (from ${from})`);
}
