/**
 * Browser-free helpers for the bot deathmatch page (P33): query parameters
 * and the demo's own settings storage.
 */
import type { StorageLike } from '../../app/settings';
import { sanitizeSetup, type MatchSetup } from '../../app/matchFlow';

/** Query parameters the page reads (besides the shell's `card`, `quality`, `perf` and the client's `touch`). */
export interface PageParams {
  /** Skip the menu and start a match right away (`autoplay=1`), for headless checks. */
  autoplay: boolean;
  /** Overrides for the match setup (`bots=`, `skill=`, `frags=`, `time=` in seconds). */
  setup: Partial<MatchSetup>;
  /** World seed (`seed=`). */
  seed: number;
}

export function parseParams(search: string): PageParams {
  const q = new URLSearchParams(search);
  const num = (key: string): number | undefined => {
    const raw = q.get(key);
    if (raw === null || raw.trim() === '') return undefined;
    const v = Number(raw);
    return Number.isFinite(v) ? v : undefined;
  };
  const setup: Partial<MatchSetup> = {};
  const bots = num('bots');
  const skill = num('skill');
  const frags = num('frags');
  const time = num('time');
  if (bots !== undefined) setup.bots = bots;
  if (skill !== undefined) setup.botSkill = skill;
  if (frags !== undefined) setup.fragLimit = frags;
  if (time !== undefined) setup.timeLimit = time;
  // Keep only what survives sanitising, so a bad value cannot reach the world.
  const clean = sanitizeSetup(setup);
  const kept: Partial<MatchSetup> = {};
  for (const k of Object.keys(setup) as (keyof MatchSetup)[]) {
    (kept as Record<string, unknown>)[k] = clean[k];
  }
  const seed = num('seed');
  return {
    autoplay: q.get('autoplay') === '1',
    setup: kept,
    seed: seed === undefined ? Math.floor(Math.random() * 1e6) : Math.floor(seed),
  };
}

/** Storage under a key prefix, so the demo's remembered match setup stays apart from the game's. */
export function prefixedStorage(inner: StorageLike, prefix: string): StorageLike {
  return {
    getItem: (key) => inner.getItem(prefix + key),
    setItem: (key, value) => inner.setItem(prefix + key, value),
    removeItem: (key) => inner.removeItem(prefix + key),
  };
}

export const STORAGE_PREFIX = 'bot-deathmatch:';
