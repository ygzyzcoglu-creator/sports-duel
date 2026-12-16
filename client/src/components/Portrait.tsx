import { memo } from 'react';
import type { Sport } from '@sports-duel/shared';

const SKIN = ['#f5d0b5', '#e8b896', '#c98e68', '#a46a46', '#7a4a2e', '#563321'];
const HAIR = ['#1b1b1b', '#3b2416', '#6b4423', '#b07a3c', '#d9c27a', '#8a8a8a'];

/**
 * Procedural placeholder portrait. No real likenesses are used: every card gets a generated
 * silhouette until licensed imagery is available.
 */
export const Portrait = memo(function Portrait({ sport, art, number, legend }: {
  sport: Sport;
  art: { seed: number; skin: number; hair: number; kit: string };
  number: number;
  legend?: boolean;
}) {
  const skin = SKIN[art.skin % SKIN.length];
  const hair = HAIR[art.hair % HAIR.length];
  const style = art.seed % 4;
  const id = `p${art.seed}`;
  const kit = art.kit;
  return (
    <svg viewBox="0 0 100 100" className="portrait" aria-hidden>
      <defs>
        <linearGradient id={`${id}k`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={kit} />
          <stop offset="1" stopColor={kit} stopOpacity="0.55" />
        </linearGradient>
        <radialGradient id={`${id}g`} cx="0.5" cy="0.35" r="0.6">
          <stop offset="0" stopColor="#fff" stopOpacity="0.25" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="50" cy="40" r="42" fill={`url(#${id}g)`} />
      {/* body / kit */}
      {sport === 'football' ? (
        <path d="M14 100 C16 78 28 70 40 67 L50 74 L60 67 C72 70 84 78 86 100 Z" fill={`url(#${id}k)`} />
      ) : (
        <path d="M18 100 C20 80 30 72 36 70 L38 70 C40 78 60 78 62 70 L64 70 C70 72 80 80 82 100 Z" fill={`url(#${id}k)`} />
      )}
      {sport === 'basketball' && (
        <>
          <path d="M18 100 C20 82 26 74 34 71 L36 82 L30 100 Z" fill={skin} />
          <path d="M82 100 C80 82 74 74 66 71 L64 82 L70 100 Z" fill={skin} />
        </>
      )}
      {sport === 'football' && <path d="M42 67 L50 76 L58 67" fill="none" stroke="#fff" strokeOpacity="0.6" strokeWidth="2" />}
      <text x="50" y="94" textAnchor="middle" fontSize="15" fontWeight="800" fill="#fff" fillOpacity="0.85" fontFamily="Rajdhani, sans-serif">{number}</text>
      {/* neck + head */}
      <rect x="44" y="56" width="12" height="12" rx="4" fill={skin} />
      <ellipse cx="50" cy="42" rx="15" ry="17" fill={skin} />
      {/* hair styles */}
      {style === 0 && <path d="M35 40 C34 26 42 21 50 21 C59 21 66 26 65 40 C62 32 56 29 50 29 C44 29 38 32 35 40 Z" fill={hair} />}
      {style === 1 && <path d="M35 38 C33 22 67 22 65 38 L64 33 C58 27 42 27 36 33 Z" fill={hair} />}
      {style === 2 && <path d="M34 44 C30 20 70 20 66 44 C66 36 62 30 50 30 C38 30 34 36 34 44 Z M33 42 C32 50 34 54 36 56 L36 44 Z M67 42 C68 50 66 54 64 56 L64 44 Z" fill={hair} />}
      {style === 3 && <ellipse cx="50" cy="28" rx="13" ry="5" fill={hair} opacity="0.7" />}
      {legend && <path d="M38 18 L42 10 L46 16 L50 8 L54 16 L58 10 L62 18 Z" fill="#f5d27a" stroke="#a87b1a" strokeWidth="1" />}
    </svg>
  );
});
