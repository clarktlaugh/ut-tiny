/**
 * Placeholder world meshes for weapons (docs/DESIGN.md §5, §8.3): weapon
 * pickups built from the same part lists as the first-person models, and the
 * M4 weapons' world objects: the planted proximity mine, the translocator disc
 * and the Redeemer warhead.
 *
 * The scene's entity views (`src/render/scene/entityViews.ts`) still draw
 * generic markers; they can swap in these meshes without other changes. All
 * meshes from one library share its geometry and materials, so `pickup()` and
 * friends are cheap to call per entity; `dispose()` frees everything.
 *
 * Units are meters. Pickup groups are centered on their bounds with the barrel
 * along −Z, ready to spin about +Y (`pickupMotion`). The mine sits on its base
 * at the origin with +Y as the surface normal. The disc is centered, flat in
 * the XZ plane. The warhead flies along −Z with its center of mass at the origin.
 */
import {
  Box3,
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Vector3,
  type BufferGeometry,
} from 'three';
import type { WeaponId } from '../../sim/types';
import { WEAPON_MODELS, WeaponModelLibrary } from './weaponModels';

/** Pickup meshes are the view-model parts scaled up so they read at range. */
export const PICKUP_SCALE = 1.6;
/** Pickup spin, radians per second. */
export const PICKUP_SPIN_RATE = 1.6;
/** Pickup bob amplitude (meters) and frequency (Hz). */
export const PICKUP_BOB = Object.freeze({ amplitude: 0.08, hz: 0.6 });
/** Height of the pickup's center above its base marker. */
export const PICKUP_HOVER = 0.55;

/** Overall sizes of the M4 world objects, meters (match the sim's rough scale). */
export const WORLD_SIZES = Object.freeze({
  mineDiameter: 0.32,
  mineHeight: 0.1,
  discDiameter: 0.26,
  discThickness: 0.05,
  warheadLength: 1.1,
  warheadDiameter: 0.22,
});

/**
 * Spin and bob for a pickup at render time `t` (seconds). `phase` (radians)
 * keeps neighbouring pickups out of step. Pure, so it is testable.
 */
export function pickupMotion(t: number, phase = 0): { yaw: number; y: number } {
  const yaw = (((t * PICKUP_SPIN_RATE + phase) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const y = PICKUP_HOVER + PICKUP_BOB.amplitude * Math.sin(t * PICKUP_BOB.hz * Math.PI * 2 + phase);
  return { yaw, y };
}

export type WorldObjectKind = 'mine' | 'disc' | 'warhead';

export class WorldModelLibrary {
  private readonly weapons = new WeaponModelLibrary();
  private readonly geometries: BufferGeometry[] = [];
  private readonly materials: MeshStandardMaterial[] = [];
  private readonly pickupTemplates = new Map<WeaponId, Group>();
  private readonly objectTemplates = new Map<WorldObjectKind, Group>();

  /**
   * A new pickup group for weapon `id`: the view-model parts at
   * `PICKUP_SCALE`, centered on their bounds. Translocator pickups show the
   * disc; the link light is off.
   */
  pickup(id: WeaponId): Group {
    let template = this.pickupTemplates.get(id);
    if (!template) {
      template = this.buildPickup(id);
      this.pickupTemplates.set(id, template);
    }
    return template.clone();
  }

  /** A new mesh group for a world object. */
  object(kind: WorldObjectKind): Group {
    let template = this.objectTemplates.get(kind);
    if (!template) {
      template =
        kind === 'mine'
          ? this.buildMine()
          : kind === 'disc'
            ? this.buildDisc()
            : this.buildWarhead();
      template.name = `world:${kind}`;
      this.objectTemplates.set(kind, template);
    }
    return template.clone();
  }

  dispose(): void {
    this.weapons.dispose();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.geometries.length = 0;
    this.materials.length = 0;
    this.pickupTemplates.clear();
    this.objectTemplates.clear();
  }

  private buildPickup(id: WeaponId): Group {
    const model = this.weapons.get(id);
    const inner = model.root.clone();
    // The muzzle socket only matters in first person.
    inner.getObjectByName('muzzle')?.removeFromParent();
    inner.traverse((o) => {
      if (o instanceof Mesh) {
        // World meshes are culled normally (view-model parts are not).
        o.frustumCulled = true;
        o.castShadow = true;
        if (o.name === 'part:link') o.visible = false;
        if (o.name === 'part:disc') o.visible = true;
      }
    });
    inner.scale.setScalar(PICKUP_SCALE);
    inner.updateMatrixWorld(true);
    const center = new Box3().setFromObject(inner, true).getCenter(new Vector3());
    inner.position.sub(center);
    const group = new Group();
    group.name = `pickup:${id}`;
    group.add(inner);
    return group;
  }

  private material(
    color: number,
    emissive = 0,
    roughness = 0.5,
    metalness = 0.4,
  ): MeshStandardMaterial {
    const m = new MeshStandardMaterial({
      color,
      roughness,
      metalness,
      emissive,
      emissiveIntensity: emissive ? 1.6 : 0,
    });
    this.materials.push(m);
    return m;
  }

  private mesh(geometry: BufferGeometry, material: MeshStandardMaterial, name?: string): Mesh {
    this.geometries.push(geometry);
    const m = new Mesh(geometry, material);
    m.castShadow = true;
    if (name) m.name = name;
    return m;
  }

  /** Planted proximity mine: squat puck, three prongs and a red sensor eye. */
  private buildMine(): Group {
    const S = WORLD_SIZES;
    const accent = WEAPON_MODELS.mines.accentColor;
    const shell = this.material(WEAPON_MODELS.mines.bodyColor, 0, 0.6, 0.3);
    const dark = this.material(0x24262a, 0, 0.75, 0.2);
    const eye = this.material(accent, accent);
    const g = new Group();
    const r = S.mineDiameter / 2;
    const body = this.mesh(new CylinderGeometry(r * 0.8, r, S.mineHeight, 20), shell, 'body');
    body.position.y = S.mineHeight / 2;
    g.add(body);
    const cap = this.mesh(new CylinderGeometry(r * 0.45, r * 0.55, 0.03, 16), dark, 'cap');
    cap.position.y = S.mineHeight + 0.015;
    g.add(cap);
    const sensor = this.mesh(new CylinderGeometry(0.03, 0.03, 0.02, 12), eye, 'sensor');
    sensor.position.y = S.mineHeight + 0.04;
    g.add(sensor);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const prong = this.mesh(new BoxGeometry(0.02, 0.03, 0.09), dark, 'prong');
      prong.position.set(Math.sin(a) * (r + 0.02), 0.015, Math.cos(a) * (r + 0.02));
      prong.rotation.y = a;
      g.add(prong);
    }
    return g;
  }

  /** Translocator disc: flat puck with a glowing rim and core. */
  private buildDisc(): Group {
    const S = WORLD_SIZES;
    const def = WEAPON_MODELS.teleporter;
    const shell = this.material(def.accentColor, 0, 0.4, 0.5);
    const glow = this.material(def.accentColor, def.accentColor, 0.3, 0);
    const dark = this.material(0x24262a, 0, 0.75, 0.2);
    const r = S.discDiameter / 2;
    const g = new Group();
    g.add(this.mesh(new CylinderGeometry(r, r, S.discThickness * 0.6, 24), shell, 'body'));
    const rim = this.mesh(
      new CylinderGeometry(r * 1.02, r * 1.02, S.discThickness * 0.25, 24),
      glow,
      'rim',
    );
    g.add(rim);
    const core = this.mesh(
      new CylinderGeometry(r * 0.35, r * 0.35, S.discThickness, 16),
      glow,
      'core',
    );
    g.add(core);
    const ring = this.mesh(
      new CylinderGeometry(r * 0.6, r * 0.6, S.discThickness * 0.8, 20),
      dark,
      'ring',
    );
    g.add(ring);
    return g;
  }

  /** Redeemer warhead: fat body with hazard bands, a nose cone, four fins and an exhaust. */
  private buildWarhead(): Group {
    const S = WORLD_SIZES;
    const def = WEAPON_MODELS.redeemer;
    const body = this.material(def.bodyColor, 0, 0.55, 0.3);
    const band = this.material(def.accentColor, 0, 0.45, 0.3);
    const metal = this.material(0x8c9198, 0, 0.35, 0.85);
    const exhaust = this.material(0xffb347, 0xff8a24, 0.3, 0);
    const r = S.warheadDiameter / 2;
    const L = S.warheadLength;
    const g = new Group();
    const along = (geometry: BufferGeometry): BufferGeometry => geometry.rotateX(-Math.PI / 2);
    const tube = this.mesh(along(new CylinderGeometry(r, r, L * 0.6, 20)), body, 'body');
    g.add(tube);
    for (const z of [-L * 0.22, L * 0.18]) {
      const b = this.mesh(along(new CylinderGeometry(r * 1.03, r * 1.03, 0.05, 20)), band, 'band');
      b.position.z = z;
      g.add(b);
    }
    const nose = this.mesh(along(new ConeGeometry(r, L * 0.3, 20)), band, 'nose');
    nose.position.z = -L * 0.4;
    g.add(nose);
    const tail = this.mesh(
      along(new CylinderGeometry(r * 0.7, r * 0.9, L * 0.1, 16)),
      metal,
      'tail',
    );
    tail.position.z = L * 0.35;
    g.add(tail);
    const flame = this.mesh(along(new ConeGeometry(r * 0.55, L * 0.12, 12)), exhaust, 'exhaust');
    flame.rotation.y = Math.PI;
    flame.position.z = L * 0.44;
    g.add(flame);
    for (let i = 0; i < 4; i++) {
      const fin = this.mesh(new BoxGeometry(0.012, r * 1.4, L * 0.16), metal, 'fin');
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      fin.position.set(Math.cos(a) * r * 1.1, Math.sin(a) * r * 1.1, L * 0.25);
      fin.rotation.z = a - Math.PI / 2;
      g.add(fin);
    }
    return g;
  }
}
