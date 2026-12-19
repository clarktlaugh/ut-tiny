import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '../../app/settings';
import { parseParams, prefixedStorage } from './config';

describe('bot deathmatch page config', () => {
  it('reads autoplay, setup overrides and seed', () => {
    const p = parseParams('?autoplay=1&bots=2&skill=6&frags=3&time=90&seed=7');
    expect(p.autoplay).toBe(true);
    expect(p.seed).toBe(7);
    expect(p.setup).toEqual({ bots: 2, botSkill: 6, fragLimit: 3, timeLimit: 90 });
  });

  it('ignores missing values and clamps bad ones', () => {
    const p = parseParams('?bots=&skill=99&frags=abc');
    expect(p.autoplay).toBe(false);
    expect(p.setup).toEqual({ botSkill: 7 });
    expect(Number.isInteger(p.seed)).toBe(true);
  });

  it('keeps prefixed keys apart', () => {
    const inner = new MemoryStorage();
    const s = prefixedStorage(inner, 'x:');
    s.setItem('k', 'v');
    expect(inner.getItem('x:k')).toBe('v');
    expect(inner.getItem('k')).toBeNull();
    expect(s.getItem('k')).toBe('v');
    s.removeItem('k');
    expect(inner.getItem('x:k')).toBeNull();
  });
});
