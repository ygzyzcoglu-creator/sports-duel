import type { Emblem as EmblemData } from '@sports-duel/shared';

/** League emblems are drawn from a fixed set of shapes/icons and two colours: no uploads, so no unlicensed logos. */
const SHAPES: Record<EmblemData['shape'], string> = {
  shield: 'M32 3l25 8v19c0 15-10.5 26-25 31C17.5 56 7 45 7 30V11l25-8z',
  circle: 'M32 4a28 28 0 110 56 28 28 0 010-56z',
  hexagon: 'M32 3l25 14.5v29L32 61 7 46.5v-29L32 3z',
  diamond: 'M32 2l30 30-30 30L2 32 32 2z',
  star: 'M32 3l8.5 17.5 19.3 2.8-14 13.6 3.3 19.2L32 47l-17.2 9.1 3.3-19.2-14-13.6 19.3-2.8L32 3z',
};
const ICONS: Record<EmblemData['icon'], string> = {
  ball: 'M32 20a12 12 0 100 24 12 12 0 000-24zm0 4l3.4 2.5-1.3 4h-4.2l-1.3-4L32 24zm-7.7 5.4l2.8.2 1.3 4-2.7 3-2.2-1a8.3 8.3 0 01.8-6.2zm15.4 0a8.3 8.3 0 01.8 6.2l-2.2 1-2.7-3 1.3-4 2.8-.2z',
  hoop: 'M32 20a12 12 0 100 24 12 12 0 000-24zm1 2.6a9.5 9.5 0 018.4 8.4H33v-8.4zm-2 0V31h-8.4a9.5 9.5 0 018.4-8.4zM22.6 33H31v8.4a9.5 9.5 0 01-8.4-8.4zm10.4 8.4V33h8.4a9.5 9.5 0 01-8.4 8.4z',
  crown: 'M20 40l-3-16 9 7 6-11 6 11 9-7-3 16H20zm0 3h24v3H20v-3z',
  bolt: 'M35 16L22 35h9l-3 13 14-20h-9l2-12z',
  flame: 'M32 16s10 8 10 18a10 10 0 01-20 0c0-5 3-8 3-8s1 5 4 5c0-7 3-15 3-15z',
  wing: 'M18 38c6-12 16-18 28-20-3 4-5 7-6 10 2-1 4-1 6-1-4 3-6 6-8 8 1 0 3 0 4 1-6 4-16 5-24 2z',
  star: 'M32 18l4 8.5 9.3 1.3-6.7 6.6 1.6 9.2L32 39.2l-8.2 4.4 1.6-9.2-6.7-6.6 9.3-1.3L32 18z',
  none: '',
};

export function Emblem({ emblem, size = 48, title }: { emblem: EmblemData; size?: number; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true} className="emblem">
      <path d={SHAPES[emblem.shape]} fill={emblem.primary} stroke={emblem.secondary} strokeWidth="3" strokeLinejoin="round" />
      {emblem.icon !== 'none' && <path d={ICONS[emblem.icon]} fill={emblem.secondary} />}
    </svg>
  );
}
