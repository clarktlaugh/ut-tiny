import { describe, expect, it } from 'vitest';
import { MatchFlow } from '../app/matchFlow';
import { MemoryStorage, SettingsStore } from '../app/settings';
import type { UiDocument, UiNode } from '../app/ui/dom';
import { MenuUi } from '../app/ui/menus';
import { DEFAULT_MAPS } from '../app/ui/model';
import { MATCH_MAPS, mapFor } from '../demos/bot-deathmatch/match';
import { DEFAULT_MAP_KEY, MAP_LIST, MAPS, mapByKey, mapEntry, mapsWithArt } from './index';
import { LAUNDRY_ROOM } from './laundry-room';

/** Just enough DOM for `MenuUi` to render its setup screen. */
class Node implements UiNode {
  className = '';
  textContent: string | null = '';
  hidden = false;
  disabled = false;
  checked = false;
  value = '';
  type = '';
  attrs = new Map<string, string>();
  children: Node[] = [];
  listeners = new Map<string, (() => void)[]>();
  appendChild(c: UiNode) {
    this.children.push(c as Node);
  }
  replaceChildren(...c: UiNode[]) {
    this.children = c as Node[];
  }
  setAttribute(n: string, v: string) {
    this.attrs.set(n, v);
  }
  addEventListener(t: string, l: () => void) {
    this.listeners.set(t, [...(this.listeners.get(t) ?? []), l]);
  }
  all(): Node[] {
    return [this, ...this.children.flatMap((c) => c.all())];
  }
  find(attr: string, id: string): Node {
    const n = this.all().find((x) => x.attrs.get(attr) === id);
    if (!n) throw new Error(`no ${attr}=${id}`);
    return n;
  }
}

describe('map registry (P96)', () => {
  it('lists every registered map once, in MAP_LIST and MAPS alike', () => {
    const keys = MAP_LIST.map((m) => m.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(Object.keys(MAPS).sort()).toEqual([...keys].sort());
    const dirs = MAP_LIST.map((m) => m.dir);
    expect(new Set(dirs).size).toBe(dirs.length);
    for (const m of MAP_LIST) {
      expect(m.key).toMatch(/^[a-z][a-z0-9-]*$/);
      expect(m.dir).toMatch(/^[a-z][a-z0-9]*$/);
      expect(m.name.trim().length, m.key).toBeGreaterThan(0);
    }
  });

  it.each(MAP_LIST.map((m) => [m.key, m] as const))(
    '%s: MapDef name equals its key, with spawns, pickups and cameras',
    (key, entry) => {
      const map = mapByKey(key)!;
      expect(map).toBeDefined();
      expect(map.name).toBe(key);
      expect(map.spawns.length).toBeGreaterThan(0);
      expect(map.pickups.length).toBeGreaterThan(0);
      expect(map.cameras.length).toBeGreaterThan(0);
      const cams = map.cameras.map((c) => c.name);
      expect(new Set(cams).size).toBe(cams.length);
      // A map's art bundle lives in its own directory (docs/ART.md §5).
      if (map.art) expect(map.art.manifest).toBe(`/maps/${entry.dir}/art.json`);
    },
  );

  it('starts with the laundry room (§7 build order)', () => {
    expect(DEFAULT_MAP_KEY).toBe('laundry-room');
    expect(MAP_LIST[0]).toEqual({ key: 'laundry-room', name: 'Laundry Room', dir: 'laundry' });
    expect(mapByKey('laundry-room')).toBe(LAUNDRY_ROOM);
    expect(mapEntry('laundry')?.key).toBe('laundry-room');
    expect(mapEntry('laundry-room')?.dir).toBe('laundry');
  });

  it('answers undefined for unknown keys, including Object prototype names', () => {
    expect(mapByKey('nowhere')).toBeUndefined();
    expect(mapByKey('toString')).toBeUndefined();
    expect(mapEntry('nowhere')).toBeUndefined();
  });

  it('lists the maps with an art bundle', () => {
    const withArt = mapsWithArt();
    expect(withArt.map((m) => m.entry.key)).toEqual(
      MAP_LIST.filter((m) => MAPS[m.key]!.art).map((m) => m.key),
    );
    expect(withArt.find((m) => m.entry.key === 'laundry-room')?.manifest).toBe(
      '/maps/laundry/art.json',
    );
  });

  it('feeds the menu and the bot deathmatch', () => {
    expect(DEFAULT_MAPS).toEqual(MAP_LIST.map(({ key, name }) => ({ key, name })));
    expect(MATCH_MAPS).toBe(MAPS);
    for (const { key } of MAP_LIST) expect(mapFor(key)).toBe(MAPS[key]);
    expect(mapFor('nowhere')).toBe(MAPS[DEFAULT_MAP_KEY]);
  });

  it('the match setup menu lists MAP_LIST by display name', () => {
    const root = new Node();
    const doc: UiDocument = { createElement: () => new Node() };
    const flow = new MatchFlow();
    new MenuUi(root, doc, {
      flow,
      settings: new SettingsStore(new MemoryStorage()),
      localPlayer: 'local',
    });
    for (const l of root.find('data-action', 'setup').listeners.get('click') ?? []) l();
    const options = root
      .find('data-field', 'map')
      .all()
      .filter((n) => n.children.length === 0 && n.value);
    expect(options.map((o) => [o.value, o.textContent])).toEqual(
      MAP_LIST.map((m) => [m.key, m.name]),
    );
  });
});
