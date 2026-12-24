/**
 * The tour's URL state (P76). Everything a reviewer can toggle is in the
 * query, so a reload (Art ↔ Grey box needs one, since the client decides at
 * start whether to fetch the bundle) comes back to the same view, and a
 * screenshot run can freeze the demo at any stop.
 *
 * `camera=<name>` or `tour=<index>` picks the stop and closes the
 * What-to-check card; `art=0` keeps the grey box (read by the client);
 * `quality=low|medium|high` is the shell's; `detail=0`, `ambience=0` and
 * `markers=1` set the other toggles; `mode=free|macro` starts outside the
 * fixed tour camera.
 */
import type { QualityPreset } from '../../render/post';
import { parseQualityPreset } from '../../render/post';

export type TourMode = 'tour' | 'free' | 'macro';

export interface TourQuery {
  /** `camera=` name or `tour=` index, as written; null when neither is set. */
  readonly stop: string | null;
  readonly art: boolean;
  readonly quality: QualityPreset | null;
  readonly detail: boolean;
  readonly ambience: boolean;
  readonly markers: boolean;
  readonly mode: TourMode;
  /** True when `camera=` or `tour=` froze the demo at a stop (card closed, no hint). */
  readonly frozen: boolean;
}

export function parseTourQuery(search: string): TourQuery {
  const p = new URLSearchParams(search);
  const stop = p.get('camera') ?? p.get('tour');
  const modeRaw = p.get('mode');
  const mode: TourMode = modeRaw === 'free' || modeRaw === 'macro' ? modeRaw : 'tour';
  return {
    stop,
    art: p.get('art') !== '0',
    quality: parseQualityPreset(p.get('quality')),
    detail: p.get('detail') !== '0',
    ambience: p.get('ambience') !== '0',
    markers: p.get('markers') === '1',
    mode,
    frozen: stop !== null,
  };
}

/** The toggles as they stand, for the reload URL. */
export interface TourState {
  readonly stop: string;
  readonly art: boolean;
  readonly quality: QualityPreset;
  readonly detail: boolean;
  readonly ambience: boolean;
  readonly markers: boolean;
}

/**
 * A query string for `state`, keeping only what differs from the defaults
 * (art on, detail on, ambience on, markers off) plus the stop, the quality
 * and `card=0` so the reload does not reopen the card. Other parameters of
 * `current` (`perf=1`, `touch=1`) are carried over.
 */
export function tourQueryString(state: TourState, current = ''): string {
  const p = new URLSearchParams(current);
  for (const key of ['camera', 'tour', 'art', 'quality', 'detail', 'ambience', 'markers', 'mode']) {
    p.delete(key);
  }
  p.set('camera', state.stop);
  p.set('quality', state.quality);
  if (!state.art) p.set('art', '0');
  if (!state.detail) p.set('detail', '0');
  if (!state.ambience) p.set('ambience', '0');
  if (state.markers) p.set('markers', '1');
  p.set('card', '0');
  return `?${p.toString()}`;
}
