/**
 * Every playable map (P96, docs/DESIGN.md §7, docs/ART.md §5).
 *
 * A map is registered here once: its `MapDef` under its key in `MAPS` and a row
 * in `MAP_LIST` (§7 build order). The menus (`DEFAULT_MAPS`), the bot
 * deathmatch (`MATCH_MAPS`), the scene demo (`?map=<key>`), the screenshot and
 * preview-smoke scripts, the art budget tests and the art tools
 * (`npm run art:mapdef` writes `.cache/maps.json` from this file) all read it,
 * so a registered map is playable from the menu at once, grey box or art.
 *
 * Keys are the `MapDef.name` (`laundry-room`); `dir` is the short art directory
 * under `public/maps/` and the tool folder name (`laundry`), from the table in
 * docs/ART.md §5. A map with `art` set must point its manifest into that
 * directory (`/maps/<dir>/art.json`).
 */
import type { MapDef } from '../sim/types';
import { BATHROOM } from './bathroom';
import { HOME_THEATER } from './home-theater';
import { KIDS_BEDROOM } from './kids-bedroom';
import { KITCHEN } from './kitchen';
import { LAUNDRY_ROOM } from './laundry-room';

/** One registered map, as the menus and the art tools see it. */
export interface MapListEntry {
  /** `MapDef.name` and the key in `MAPS`, such as `laundry-room`. */
  readonly key: string;
  /** Display name for menus, such as `Laundry Room`. */
  readonly name: string;
  /** Art directory under `public/maps/` and the map's tool folder, such as `laundry`. */
  readonly dir: string;
}

/** Registered maps in §7 build order (the laundry room first). */
export const MAP_LIST: readonly MapListEntry[] = Object.freeze([
  { key: 'laundry-room', name: 'Laundry Room', dir: 'laundry' },
  { key: 'kids-bedroom', name: "Kid's Bedroom", dir: 'bedroom' },
  { key: 'kitchen', name: 'Kitchen', dir: 'kitchen' },
  { key: 'home-theater', name: 'Home Theater', dir: 'theater' },
  { key: 'bathroom', name: 'Bathroom', dir: 'bathroom' },
]);

/** Map key → `MapDef`. */
export const MAPS: Readonly<Record<string, MapDef>> = Object.freeze({
  'laundry-room': LAUNDRY_ROOM,
  'kids-bedroom': KIDS_BEDROOM,
  kitchen: KITCHEN,
  'home-theater': HOME_THEATER,
  bathroom: BATHROOM,
});

/** The first map in build order: the fallback for unknown keys. */
export const DEFAULT_MAP_KEY = MAP_LIST[0]!.key;

/** The registered map with this key, or undefined. */
export function mapByKey(key: string): MapDef | undefined {
  return Object.hasOwn(MAPS, key) ? MAPS[key] : undefined;
}

/** The registry row for a key or an art directory, or undefined. */
export function mapEntry(keyOrDir: string): MapListEntry | undefined {
  return MAP_LIST.find((m) => m.key === keyOrDir || m.dir === keyOrDir);
}

/** Registered maps that ship an art bundle (`MapDef.art` set), in build order. */
export function mapsWithArt(): { entry: MapListEntry; map: MapDef; manifest: string }[] {
  return MAP_LIST.flatMap((entry) => {
    const map = MAPS[entry.key];
    return map?.art ? [{ entry, map, manifest: map.art.manifest }] : [];
  });
}
