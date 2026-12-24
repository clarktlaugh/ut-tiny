/**
 * Ground hazards a walking bot steers around: jump pad triggers it does not
 * mean to use. Pads are plain floor on the navmesh, and a pad entered at the
 * wrong edge launches a pawn into whatever it was meant to clear (the laundry
 * room's machine pads, entered from the side, throw a pawn into the machine's
 * front face and down 40 m). A hazard is an expanded horizontal box with the
 * height band it applies to.
 *
 * Movers (P97) are hazards too: boxes round everything a mover's brush sweeps
 * through in a cycle (one per segment of the train's track, the fan's disc),
 * over the feet heights at which a standing pawn would be in its way. Bots
 * do not ride movers in M6; routes pay the hazard penalty to cross a band and
 * the path follower walks round it, or straight across when there is no way
 * round (a track that loops round the room must not wall off its middle).
 *
 * Volume hazards (M6, P98) are **soft**: push volumes (the steam vent, the
 * running tap) and scheduled damage and kill volumes (the burners, the
 * disposal) add `HAZARD_PENALTY` to route-graph edges that cross them, so
 * bots route round them when there is another way and still cross when
 * there is none. A scheduled hazard is penalised whether or not it will be
 * active on arrival: simpler, deterministic, and a bot never times a burner
 * wrong. Soft hazards are invisible to `hazardAt` and to `firstHit` unless
 * asked (`soft = true`), so the path follower's pad steering (detours, the
 * brake before a trigger, "unreachable" for a goal inside a pad) is
 * unchanged and a bot is never stranded in front of the only way through.
 * Static damage volumes are not hazards: the navmesh already weights their
 * cells (P84), and the laundry room keeps its routes.
 */
import { MoverSystem } from '../../sim/movers';
import { PAWN_CAPSULE } from '../../sim/physics';
import type { JumpPadDef, MapDef, MoverDef, Vec3, VolumeDef } from '../../sim/types';

export interface Hazard {
  /**
   * `MapDef.jumpPads` index, so a link that uses the pad can exempt it;
   * −1 for a mover band or a volume hazard.
   */
  pad: number;
  /** `MapDef.movers` index for a mover's swept band (P97); absent otherwise. */
  mover?: number;
  /** `MapDef.volumes` index of a volume hazard (P98). */
  volume?: number;
  /** Route cost only (volume hazards, P98); see the file comment. */
  soft?: boolean;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Feet heights the hazard applies to. */
  minY: number;
  maxY: number;
  /**
   * Where to step onto the pad from when using it on purpose, best first.
   * For a launch with a horizontal part: just outside the trigger on the side
   * opposite the launch direction, so the launch happens as early along its
   * arc as possible. For a vertical launch: outside either end of the
   * trigger's long axis, so the pawn crosses the centre line (a pad against
   * a wall relies on that for the wall dodge at the apex). Callers skip
   * entries that are off the mesh.
   */
  entries: Vec3[];
}

/** Clearance added around a pad trigger beyond the capsule radius, m. */
export const HAZARD_MARGIN = 0.35;
/** Extra route cost (metres of walking) for an edge that crosses a hazard. */
export const HAZARD_PENALTY = 40;

/** How far outside the expanded trigger box the entry point sits, m. */
export const ENTRY_OFFSET = 0.6;

export function padHazard(pad: Readonly<JumpPadDef>, index: number): Hazard {
  const grow = PAWN_CAPSULE.radius + HAZARD_MARGIN;
  const h: Hazard = {
    pad: index,
    minX: pad.position.x - pad.size.x / 2 - grow,
    maxX: pad.position.x + pad.size.x / 2 + grow,
    minZ: pad.position.z - pad.size.z / 2 - grow,
    maxZ: pad.position.z + pad.size.z / 2 + grow,
    minY: pad.position.y - pad.size.y / 2 - 1.5,
    maxY: pad.position.y + pad.size.y / 2 + 1.5,
    entries: [],
  };
  const feetY = pad.position.y - pad.size.y / 2;
  const len = Math.hypot(pad.launch.x, pad.launch.z);
  if (len > 1e-3) {
    const dx = pad.launch.x / len;
    const dz = pad.launch.z / len;
    // Distance from the center to the expanded box edge along the launch direction.
    const half = Math.min(
      Math.abs(dx) > 1e-6 ? (pad.size.x / 2 + grow) / Math.abs(dx) : Infinity,
      Math.abs(dz) > 1e-6 ? (pad.size.z / 2 + grow) / Math.abs(dz) : Infinity,
    );
    const back = half + ENTRY_OFFSET;
    h.entries.push({ x: pad.position.x - dx * back, y: feetY, z: pad.position.z - dz * back });
  } else {
    const alongZ = pad.size.z >= pad.size.x;
    const back = (alongZ ? pad.size.z : pad.size.x) / 2 + grow + ENTRY_OFFSET;
    for (const sign of [1, -1]) {
      h.entries.push({
        x: pad.position.x + (alongZ ? 0 : sign * back),
        y: feetY,
        z: pad.position.z + (alongZ ? sign * back : 0),
      });
    }
  }
  return h;
}

/** The hazard whose box contains the feet position `p`, or null. */
export function hazardAt(p: Readonly<Vec3>, hazards: readonly Hazard[]): Hazard | null {
  return firstHit(p, p, hazards);
}

/** Pawn height for a mover band: a standing pawn's feet to the top of its head, m. */
const PAWN_HEIGHT = 2 * (PAWN_CAPSULE.radius + PAWN_CAPSULE.halfHeight);

/** Clearance above and below a mover's swept box for its band, m. */
export const MOVER_BAND_MARGIN = 0.2;

/**
 * The hazard bands of every mover of a map, in mover order: its swept boxes
 * (`MoverSystem.sweptBoxes`), grown by a capsule and a margin.
 */
export function moverHazards(movers: readonly MoverDef[]): Hazard[] {
  if (movers.length === 0) return [];
  const system = new MoverSystem(movers);
  const grow = PAWN_CAPSULE.radius + HAZARD_MARGIN;
  return movers.flatMap((_, i) =>
    system.sweptBoxes(i).map(({ min, max }) => ({
      pad: -1,
      mover: i,
      minX: min.x - grow,
      maxX: max.x + grow,
      minZ: min.z - grow,
      maxZ: max.z + grow,
      // Feet heights at which a standing pawn overlaps the swept box.
      minY: min.y - PAWN_HEIGHT - MOVER_BAND_MARGIN,
      maxY: max.y + MOVER_BAND_MARGIN,
      entries: [],
    })),
  );
}

/**
 * Hazards for every jump pad of a map, then one band per mover (P97). The
 * pads keep their indices, so `hazards[i].pad === i` for the first
 * `jumpPads.length` entries.
 */
export function padHazards(map: Readonly<Pick<MapDef, 'jumpPads' | 'movers'>>): Hazard[] {
  return [...map.jumpPads.map((pad, i) => padHazard(pad, i)), ...moverHazards(map.movers ?? [])];
}

/** True for the volumes bots treat as (soft) hazards: push, and scheduled damage or kill. */
export function isHazardVolume(vol: Readonly<VolumeDef>): boolean {
  if (vol.kind === 'push') return true;
  return vol.schedule !== undefined && (vol.kind === 'damage' || vol.kind === 'kill');
}

/**
 * Soft hazard for volume `index`: its box grown by the capsule radius, for
 * feet from a capsule height below the box (a head inside counts) to its top.
 */
export function volumeHazard(vol: Readonly<VolumeDef>, index: number): Hazard {
  const grow = PAWN_CAPSULE.radius;
  const height = 2 * (PAWN_CAPSULE.radius + PAWN_CAPSULE.halfHeight);
  const { min, max } = vol.box;
  return {
    pad: -1,
    volume: index,
    soft: true,
    minX: Math.min(min.x, max.x) - grow,
    maxX: Math.max(min.x, max.x) + grow,
    minZ: Math.min(min.z, max.z) - grow,
    maxZ: Math.max(min.z, max.z) + grow,
    minY: Math.min(min.y, max.y) - height,
    maxY: Math.max(min.y, max.y),
    entries: [],
  };
}

/** Soft hazards for a map's push volumes and scheduled damage and kill volumes. */
export function volumeHazards(map: Readonly<Pick<MapDef, 'volumes'>>): Hazard[] {
  const out: Hazard[] = [];
  map.volumes.forEach((vol, i) => {
    if (isHazardVolume(vol)) out.push(volumeHazard(vol, i));
  });
  return out;
}

/**
 * Every hazard of a map: its pads, then its hazard volumes. Equal to
 * `padHazards` for a map without push or scheduled volumes (the laundry room).
 */
export function mapHazards(
  map: Readonly<Pick<MapDef, 'jumpPads'> & Partial<Pick<MapDef, 'volumes'>>>,
): Hazard[] {
  return [...padHazards(map), ...volumeHazards({ volumes: map.volumes ?? [] })];
}

/** True when the horizontal segment a→b crosses the hazard at a height it applies to. */
export function segmentHits(a: Readonly<Vec3>, b: Readonly<Vec3>, h: Readonly<Hazard>): boolean {
  const y = Math.min(a.y, b.y);
  const y2 = Math.max(a.y, b.y);
  if (y2 < h.minY || y > h.maxY) return false;
  // Liang–Barsky clip of the 2D segment against the box.
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const checks: [number, number][] = [
    [-dx, a.x - h.minX],
    [dx, h.maxX - a.x],
    [-dz, a.z - h.minZ],
    [dz, h.maxZ - a.z],
  ];
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
  }
  return t0 <= t1;
}

/**
 * The first hazard the segment crosses, ignoring the pad `exempt` (−1: none),
 * or null. Soft hazards count only when `soft` is true.
 */
export function firstHit(
  a: Readonly<Vec3>,
  b: Readonly<Vec3>,
  hazards: readonly Hazard[],
  exempt = -1,
  soft = false,
): Hazard | null {
  for (const h of hazards) {
    if (exempt >= 0 && h.pad === exempt) continue;
    if (h.soft && !soft) continue;
    if (segmentHits(a, b, h)) return h;
  }
  return null;
}

/**
 * A point to walk to instead of straight at `goal` when that crosses `h`:
 * the first corner of a way round the expanded box, by one corner or two
 * adjacent ones, whose legs avoid every hazard and whose corners `onMesh`
 * accepts. Null when no such way exists (the goal is inside the box, or the
 * box is hemmed in), except for a mover band: there the answer is `goal`
 * itself, so the bot crosses rather than giving up.
 */
export function detourAround(
  from: Readonly<Vec3>,
  goal: Readonly<Vec3>,
  h: Readonly<Hazard>,
  hazards: readonly Hazard[],
  onMesh: (p: Readonly<Vec3>) => boolean,
): Vec3 | null {
  const step = 0.3;
  // Corners in order around the box, so neighbours in the list share a side.
  const corners: Vec3[] = [
    { x: h.minX - step, y: from.y, z: h.minZ - step },
    { x: h.maxX + step, y: from.y, z: h.minZ - step },
    { x: h.maxX + step, y: from.y, z: h.maxZ + step },
    { x: h.minX - step, y: from.y, z: h.maxZ + step },
  ];
  const ok = corners.map((c) => onMesh(c));
  const clear = (a: Readonly<Vec3>, b: Readonly<Vec3>): boolean => firstHit(a, b, hazards) === null;
  const len = (a: Readonly<Vec3>, b: Readonly<Vec3>): number => Math.hypot(b.x - a.x, b.z - a.z);
  let best: Vec3 | null = null;
  let bestLen = Infinity;
  for (let i = 0; i < 4; i++) {
    const c1 = corners[i]!;
    if (!ok[i] || !clear(from, c1)) continue;
    if (clear(c1, goal)) {
      const l = len(from, c1) + len(c1, goal);
      if (l < bestLen) {
        bestLen = l;
        best = c1;
      }
      continue;
    }
    for (const j of [(i + 1) % 4, (i + 3) % 4]) {
      const c2 = corners[j]!;
      if (!ok[j] || !clear(c1, c2) || !clear(c2, goal)) continue;
      const l = len(from, c1) + len(c1, c2) + len(c2, goal);
      if (l < bestLen) {
        bestLen = l;
        best = c1;
      }
    }
  }
  if (!best && h.mover !== undefined) return { ...goal };
  return best;
}
