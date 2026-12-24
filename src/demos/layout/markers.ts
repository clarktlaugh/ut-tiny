/**
 * Marker toggles for the layout demo (P99): the map view's debug markers
 * (`MapView.markers`) shown by kind. The map view names every marker
 * `<kind>:<index>…` (`spawn:0`, `pickup:3:health`, `jumpPad:1:launch`,
 * `volume:2:kill`, `navLink:0:jump`), so each kind is the set of children
 * with that prefix; movers get the same treatment once the map view draws
 * them as `mover:<index>`. DOM-free.
 */
import type { Object3D } from 'three';

export type MarkerKind = 'spawn' | 'pickup' | 'jumpPad' | 'volume' | 'mover' | 'navLink';

export const MARKER_KINDS: readonly { kind: MarkerKind; label: string }[] = [
  { kind: 'spawn', label: 'Spawns' },
  { kind: 'pickup', label: 'Pickups' },
  { kind: 'jumpPad', label: 'Jump pads' },
  { kind: 'volume', label: 'Volumes' },
  { kind: 'mover', label: 'Movers' },
  { kind: 'navLink', label: 'Nav links' },
];

export function markerKind(name: string): MarkerKind | null {
  const head = name.slice(0, name.indexOf(':'));
  return MARKER_KINDS.some((k) => k.kind === head) ? (head as MarkerKind) : null;
}

export interface MarkerToggles {
  /** Kinds the map has at least one marker of, in `MARKER_KINDS` order. */
  readonly present: readonly MarkerKind[];
  isOn(kind: MarkerKind): boolean;
  set(kind: MarkerKind, on: boolean): void;
  /** For Copy feedback: the kinds shown, or `none`. */
  describe(): string;
}

/**
 * Toggles over `group`'s children (the map view's marker group). The group
 * itself is made visible when any kind is on; every kind starts `initial`.
 */
export function createMarkerToggles(group: Object3D, initial = false): MarkerToggles {
  const byKind = new Map<MarkerKind, Object3D[]>();
  for (const child of group.children) {
    const kind = markerKind(child.name);
    if (!kind) continue;
    const list = byKind.get(kind) ?? [];
    list.push(child);
    byKind.set(kind, list);
  }
  const on = new Set<MarkerKind>();
  const present = MARKER_KINDS.map((k) => k.kind).filter((k) => byKind.has(k));
  const apply = (): void => {
    for (const [kind, list] of byKind) for (const o of list) o.visible = on.has(kind);
    group.visible = on.size > 0;
  };
  if (initial) for (const k of present) on.add(k);
  apply();
  return {
    present,
    isOn: (kind) => on.has(kind),
    set(kind, value) {
      if (value) on.add(kind);
      else on.delete(kind);
      apply();
    },
    describe() {
      const shown = present.filter((k) => on.has(k));
      return shown.length ? shown.join(', ') : 'none';
    },
  };
}
