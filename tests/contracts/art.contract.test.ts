/**
 * Art bundle loader contract (docs/DESIGN.md §8.3 "Realistic look pipeline",
 * `docs/ART.md` section 7 "Loading semantics"). Defined by P62; implemented
 * by the art renderer packet P72 (`src/render/art/`, `SceneView.loadArt`,
 * the client's `art` option), which turned the todos into these tests.
 *
 * The bundle is a render-only layer over the grey box: collision and the nav
 * bake stay on `MapDef.brushes`, so every behaviour here is about what the
 * player sees, never about what the sim does.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BoxGeometry,
  ClampToEdgeWrapping,
  InstancedMesh,
  Mesh,
  MeshStandardMaterial,
  PointLight,
  SRGBColorSpace,
} from 'three';
import { MemoryStorage, SettingsStore } from '../../src/app/settings';
import { createClient, type ClientRenderer, type ClientWindow } from '../../src/client/client';
import { LAUNDRY_ROOM } from '../../src/maps/laundry-room';
import { DETAIL_PROBE_ATTRIBUTE, isDetailLit } from '../../src/render/art/detail';
import { fakeArtSource, fakeManifest } from '../../src/render/art/fakeArtSource';
import { staticUniformsOf } from '../../src/render/art/lightmapped';
import { isDecalMaterial } from '../../src/render/materials/decalMaterial';
import { pbrDetailLayer } from '../../src/render/materials/createPbrMaterial';
import { PROBE_FLOATS } from '../../src/render/art/manifest';
import { probeUniformsOf, sampleProbes } from '../../src/render/art/probes';
import { LAUNDRY_SKETCH } from '../../src/render/scene/fixtures/laundrySketch';
import { SceneView } from '../../src/render/scene/sceneView';
import type { EntityState, MapDef, PawnState, WorldState } from '../../src/sim/types';

const MANIFEST_URL = '/maps/laundry/art.json';

/** The sketch map with a shadow-casting bulb, a daylight slit and an ambient, like the real room. */
const MAP: MapDef = {
  ...LAUNDRY_SKETCH,
  lights: [
    {
      kind: 'point',
      position: { x: 0, y: 90, z: 0 },
      temperatureK: 2700,
      intensity: 1.4,
      castShadow: true,
    },
    {
      kind: 'directional',
      direction: { x: 0.15, y: -0.55, z: 0.8 },
      temperatureK: 5500,
      intensity: 1.2,
    },
    { kind: 'ambient', temperatureK: 6500, intensity: 0.3 },
  ],
  art: { manifest: MANIFEST_URL },
};

function pawn(id: number, position: PawnState['position']): PawnState {
  return {
    id,
    kind: 'pawn',
    playerId: `p${id}`,
    position,
    velocity: { x: 0, y: 0, z: 0 },
    yaw: 0,
    pitch: 0,
    alive: true,
    health: 100,
    shield: 0,
    grounded: true,
    crouching: false,
    weapon: null,
    pendingWeapon: null,
    owned: [],
    ammo: {},
    spawnProtectedUntil: 0,
    respawnAt: 0,
    guiding: 0,
    disc: 0,
    viewingDisc: false,
    zoom: 1,
    udamageUntil: 0,
  };
}

function state(entities: EntityState[]): WorldState {
  return {
    tick: 0,
    time: 0,
    rngState: 0,
    entities,
    match: { phase: 'playing', fragLimit: 0, timeLimit: 0, elapsed: 0, scores: [], winner: null },
  };
}

function materialsUnder(root: {
  traverse(cb: (o: unknown) => void): void;
}): MeshStandardMaterial[] {
  const out: MeshStandardMaterial[] = [];
  root.traverse((o) => {
    if (o instanceof Mesh && !Array.isArray(o.material))
      out.push(o.material as MeshStandardMaterial);
  });
  return out;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('art bundle loader', () => {
  it('hides the placeholder brush meshes once the bundle has loaded when the manifest says hideBrushes (markers stay)', async () => {
    const view = new SceneView(MAP, { showMarkers: true });
    const brushCount = view.mapView.brushes.children.length;
    expect(brushCount).toBeGreaterThan(0);
    expect(view.mapView.art.visible).toBe(false);

    const result = await view.loadArt({
      manifestUrl: MANIFEST_URL,
      source: fakeArtSource(),
      textureIndex: null,
    });
    expect(result.ok).toBe(true);
    expect(view.mapView.brushes.visible).toBe(false);
    expect(view.mapView.brushes.children).toHaveLength(brushCount); // hidden, not destroyed
    expect(view.mapView.art.visible).toBe(true);
    expect(view.mapView.art.children).toHaveLength(1);
    expect(view.mapView.markers.visible).toBe(true);
    view.setMarkersVisible(false);
    expect(view.mapView.markers.visible).toBe(false);
    expect(view.mapView.brushes.visible).toBe(false);

    // The real-time light list is the bulb alone, in physical units.
    const lit = view.mapView.lights.children.filter((l) => l.visible);
    expect(lit).toHaveLength(1);
    expect(lit[0]).toBeInstanceOf(PointLight);
    expect((lit[0] as PointLight).castShadow).toBe(true);
    expect((lit[0] as PointLight).decay).toBe(2);
    expect(view.scene.getObjectByName('art:probe')).toBeDefined();

    // A manifest that keeps the brushes shows the art over the grey box.
    const over = new SceneView(MAP);
    const kept = await over.loadArt({
      manifestUrl: MANIFEST_URL,
      source: fakeArtSource({ manifest: fakeManifest({ hideBrushes: false }) }),
      textureIndex: null,
    });
    expect(kept.ok).toBe(true);
    expect(over.mapView.brushes.visible).toBe(true);
    expect(over.mapView.art.visible).toBe(true);

    // Going back restores every light and the brushes.
    view.unloadArt();
    expect(view.art).toBeNull();
    expect(view.mapView.brushes.visible).toBe(true);
    expect(view.mapView.lights.children.every((l) => l.visible)).toBe(true);
    expect((view.mapView.bulb as PointLight).decay).toBe(0);
    view.dispose();
    over.dispose();
  });

  it('keeps the placeholder brushes visible, logs one warning and no console error when the manifest is missing (404) or any file fails to load or parse', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const cases = [
      { name: 'manifest 404', source: fakeArtSource({ notFound: /art\.json/ }) },
      { name: 'scene fails', source: fakeArtSource({ fail: /scene\.glb/ }) },
      { name: 'atlas fails', source: fakeArtSource({ fail: /atlas/ }) },
      { name: 'environment 404', source: fakeArtSource({ notFound: /env\.ktx2/ }) },
      { name: 'probes fail', source: fakeArtSource({ fail: /probes\.bin/ }) },
      {
        name: 'manifest does not parse',
        source: fakeArtSource({ manifest: { version: 1, map: 'x' } }),
      },
    ];
    for (const c of cases) {
      consoleWarn.mockClear();
      const view = new SceneView(MAP);
      const result = await view.loadArt({
        manifestUrl: MANIFEST_URL,
        source: c.source,
        textureIndex: null,
      });
      expect(result.ok, c.name).toBe(false);
      expect(view.mapView.brushes.visible, c.name).toBe(true);
      expect(view.mapView.art.visible, c.name).toBe(false);
      expect(view.mapView.art.children, c.name).toHaveLength(0);
      expect(view.art, c.name).toBeNull();
      expect(
        view.mapView.lights.children.every((l) => l.visible),
        c.name,
      ).toBe(true);
      expect(consoleWarn, c.name).toHaveBeenCalledTimes(1);
      expect(String(consoleWarn.mock.calls[0]![0]), c.name).toContain(MANIFEST_URL);
      view.dispose();
    }
    expect(consoleError).not.toHaveBeenCalled();

    // A custom `warn` takes the line instead of the console.
    const lines: string[] = [];
    const view = new SceneView(MAP);
    await view.loadArt({
      manifestUrl: MANIFEST_URL,
      source: fakeArtSource({ notFound: /art\.json/ }),
      textureIndex: null,
      warn: (m) => lines.push(m),
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/HTTP 404/);
    expect(consoleWarn).toHaveBeenCalledTimes(1);
    view.dispose();
  });

  it('gives every static mesh of a scene file its atlas as lightMap through the Lightmap UV set (uv1), decoded by the manifest encoding and range', async () => {
    const view = new SceneView(MAP);
    const source = fakeArtSource({
      slots: ['wall-back', 'enamel-washer', 'wood-shelf', 'wall-back'],
    });
    const result = await view.loadArt({ manifestUrl: MANIFEST_URL, source, textureIndex: null });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const atlas = result.bundle.lightmaps[0]!;
    expect(atlas.channel).toBe(1);
    const meshes: Mesh[] = [];
    view.mapView.art.traverse((o) => {
      if (o instanceof Mesh) meshes.push(o);
    });
    expect(meshes).toHaveLength(4);
    for (const mesh of meshes) {
      const material = mesh.material as MeshStandardMaterial;
      expect(mesh.geometry.getAttribute('uv1'), mesh.name).toBeDefined();
      expect(material.lightMap, mesh.name).toBe(atlas);
      expect(material.lightMapIntensity, mesh.name).toBe(1);
      expect(material.envMap, mesh.name).toBe(result.bundle.envMap);
      const uniforms = staticUniformsOf(material)!;
      expect(uniforms.utLightmapRange.value, mesh.name).toBe(2.5); // the fake manifest's range
      expect(uniforms.utLightmapRgbm.value, mesh.name).toBe(1);
      expect(mesh.castShadow, mesh.name).toBe(false);
      expect(mesh.receiveShadow, mesh.name).toBe(true);
      // The material is the library's for the slot, not the GLB's own.
      expect(material.name, mesh.name).toBe(mesh.name.slice('mesh:'.length));
    }
    // One material per slot, shared by every mesh of that slot.
    expect(new Set(meshes.map((m) => m.material)).size).toBe(3);
    expect(view.art?.materials.ids.sort()).toEqual(['enamel-washer', 'wall-back', 'wood-shelf']);

    // An HDR atlas reads the texel as it is.
    const hdr = new SceneView(MAP);
    const hdrResult = await hdr.loadArt({
      manifestUrl: MANIFEST_URL,
      source: fakeArtSource({
        manifest: fakeManifest({
          lightmaps: [{ file: 'lightmaps/atlas-0.ktx2', encoding: 'hdr', size: 8 }],
        }),
      }),
      textureIndex: null,
    });
    expect(hdrResult.ok).toBe(true);
    const [first] = materialsUnder(hdr.mapView.art);
    expect(staticUniformsOf(first!)!.utLightmapRgbm.value).toBe(0);
    expect(staticUniformsOf(first!)!.utLightmapRange.value).toBe(1);
    view.dispose();
    hdr.dispose();
  });

  it('lights dynamic objects (pawns, projectiles, mines, pickups, the view model) from the SH9 probe grid sampled trilinearly at their position', async () => {
    const view = new SceneView(MAP);
    // A pawn that exists before the art arrives, and the rest after.
    view.sync(null, state([pawn(1, { x: 0, y: 0.9, z: 0 })]), 0);
    const result = await view.loadArt({
      manifestUrl: MANIFEST_URL,
      source: fakeArtSource(),
      textureIndex: null,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const grid = result.bundle.probes;

    const entities: EntityState[] = [
      pawn(1, { x: 3, y: 12, z: -4 }),
      pawn(2, { x: -7, y: 2, z: 8 }),
      {
        id: 3,
        kind: 'projectile',
        projectileType: 'rocket',
        owner: 1,
        position: { x: 1, y: 6, z: 1 },
        velocity: { x: 0, y: 0, z: -10 },
        orientation: { x: 0, y: 0, z: 0, w: 1 },
        spawnTime: 0,
      } as unknown as EntityState,
      {
        id: 4,
        kind: 'mine',
        owner: 1,
        position: { x: -2, y: 1, z: -2 },
        velocity: { x: 0, y: 0, z: 0 },
        armed: true,
        spawnTime: 0,
      } as unknown as EntityState,
      {
        id: 5,
        kind: 'pickup',
        type: 'healthPack',
        position: { x: 5, y: 17, z: 5 },
        available: true,
        respawnAt: 0,
      } as unknown as EntityState,
    ];
    view.sync(null, state(entities), 0);
    const probes = view.art!.probes;
    const expectedAt = (p: { x: number; y: number; z: number }): Float32Array =>
      sampleProbes(grid, p, new Float32Array(PROBE_FLOATS));
    for (const entity of entities) {
      const object = view.objectFor(entity.id)!;
      expect(probes.isAttached(object), `${entity.kind} ${entity.id}`).toBe(true);
      const uniforms = probes.uniformsOf(object);
      expect(uniforms.length, `${entity.kind} ${entity.id}`).toBeGreaterThan(0);
      // Sampled where the mesh is drawn (a mine's puck sits a little under its ball centre).
      const expected = expectedAt(object.position);
      for (const u of uniforms) {
        expect(u.utShOn.value).toBe(1);
        for (let i = 0; i < 9; i++) {
          expect(u.utSh.value[i]!.x, `${entity.kind} ${entity.id} c${i}`).toBeCloseTo(
            expected[i * 3]!,
            5,
          );
          expect(u.utSh.value[i]!.y).toBeCloseTo(expected[i * 3 + 1]!, 5);
          expect(u.utSh.value[i]!.z).toBeCloseTo(expected[i * 3 + 2]!, 5);
        }
      }
      // The probe-lit material is the object's own, not the shared asset.
      for (const material of materialsUnder(object))
        expect(probeUniformsOf(material)).toBeDefined();
    }
    // Two pawns at different heights sample different light (the fake grid brightens with y).
    const high = probes.uniformsOf(view.objectFor(1)!)[0]!.utSh.value[0]!.x;
    const low = probes.uniformsOf(view.objectFor(2)!)[0]!.utSh.value[0]!.x;
    expect(high).toBeGreaterThan(low);

    // The fallback scene probe follows the anchor (the local pawn).
    view.setProbeAnchor({ x: 0, y: 20, z: 0 });
    expect(probes.probe.sh.coefficients[0]!.x).toBeCloseTo(
      expectedAt({ x: 0, y: 20, z: 0 })[0]!,
      5,
    );

    // Moving an entity re-samples; removing it detaches and restores the shared material.
    view.sync(null, state([pawn(1, { x: -9, y: 1, z: -9 })]), 0);
    const moved = probes.uniformsOf(view.objectFor(1)!)[0]!.utSh.value[0]!.x;
    expect(moved).toBeCloseTo(expectedAt({ x: -9, y: 1, z: -9 })[0]!, 5);
    expect(probes.size).toBe(1);

    // The view model is lit the same way: an external object attached and updated by position.
    const weapon = new Mesh(new BoxGeometry(), new MeshStandardMaterial()); // stands in for the rig
    probes.attach(weapon);
    probes.update(weapon, { x: 2, y: 15, z: 2 });
    expect(probes.uniformsOf(weapon)[0]!.utSh.value[0]!.x).toBeCloseTo(
      expectedAt({ x: 2, y: 15, z: 2 })[0]!,
      5,
    );
    view.dispose();
    expect(probes.size).toBe(0);
  });

  it('draws decal-* slots from the decal index as alpha-blended, offset, probe-lit quads and lights the instanced scatter per instance in its tints (P81)', async () => {
    const view = new SceneView(MAP);
    const source = fakeArtSource({
      manifest: fakeManifest({
        scene: [
          { file: 'scene.glb', lightmap: 0 },
          { file: 'decals/decals.glb' },
          { file: 'decals/scatter.glb' },
        ],
        decals: { index: 'decals/index.json' },
      }),
      slots: ['wall-back', 'fabric-sock'],
      files: [
        {
          url: /decals\.glb/,
          slots: ['decal-label-detergent', 'decal-wear-scuffs', 'decal-wear-scuffs'],
        },
        {
          url: /scatter\.glb/,
          slots: ['fabric-lint', 'fabric-dust', 'plastic-granule', 'fabric-sock'],
          instances: 5,
        },
      ],
    });
    const warn = vi.fn();
    const result = await view.loadArt({
      manifestUrl: MANIFEST_URL,
      source,
      textureIndex: null,
      warn,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(source.calls).toContain('/maps/laundry/decals/index.json');
    expect(view.mapView.art.children).toHaveLength(3);

    // Decals: the index's texture (sRGB, clamped), transparent, no depth write, polygon offset,
    // the index roughness, probe-lit, received shadows only.
    const decalRoot = view.mapView.art.children[1]!;
    const quads: Mesh[] = [];
    decalRoot.traverse((o) => {
      if (o instanceof Mesh) quads.push(o);
    });
    // The two scuff quads share a material and merge into one mesh at load (P92).
    expect(quads).toHaveLength(2);
    expect(quads[1]!.userData.merged).toBe(2);
    const label = quads[0]!.material as MeshStandardMaterial;
    expect(isDecalMaterial(label)).toBe(true);
    expect(label.map?.name).toBe('/maps/laundry/decals/label-detergent.ktx2');
    expect(label.map?.colorSpace).toBe(SRGBColorSpace);
    expect(label.map?.wrapS).toBe(ClampToEdgeWrapping);
    expect(label.transparent).toBe(true);
    expect(label.depthWrite).toBe(false);
    expect(label.polygonOffset).toBe(true);
    expect(label.polygonOffsetFactor).toBe(-1);
    expect(label.polygonOffsetUnits).toBe(-4);
    expect(label.roughness).toBe(0.45);
    expect(label.visible).toBe(true);
    expect(label.lightMap).toBeNull();
    expect(label.envMap).toBe(result.bundle.envMap);
    expect(isDetailLit(label)).toBe(true);
    expect(probeUniformsOf(label)).toBeDefined();
    expect(staticUniformsOf(label)).toBeUndefined();
    const scuffs = quads[1]!.material as MeshStandardMaterial;
    expect(scuffs.roughness).toBe(0.7);
    for (const quad of quads) {
      expect(quad.castShadow).toBe(false);
      expect(quad.receiveShadow).toBe(true);
      const l0 = quad.geometry.getAttribute(DETAIL_PROBE_ATTRIBUTE)!;
      expect(l0.count).toBe(quad.geometry.getAttribute('position')!.count);
      // Band 0 at the vertex (the fake grid brightens with y): the quad's top is lighter than its bottom.
      const pos = quad.geometry.getAttribute('position')!;
      let top = -Infinity;
      let bottom = Infinity;
      for (let i = 0; i < pos.count; i++) {
        if (pos.getY(i) > 0) top = Math.max(top, l0.getX(i));
        else bottom = Math.min(bottom, l0.getX(i));
      }
      expect(top).toBeGreaterThan(bottom);
    }

    // Scatter: InstancedMesh per kind, one material per kind, the recolor tints, band 0 per instance.
    const scatterRoot = view.mapView.art.children[2]!;
    const kinds: InstancedMesh[] = [];
    scatterRoot.traverse((o) => {
      if (o instanceof InstancedMesh) kinds.push(o);
    });
    expect(kinds).toHaveLength(4);
    const tints: Record<string, number> = {
      'fabric-lint': 0xbdbfc6,
      'fabric-dust': 0x9a958c,
      'plastic-granule': 0xa9d6e8,
    };
    for (const kind of kinds) {
      const material = kind.material as MeshStandardMaterial;
      expect(isDetailLit(material), kind.name).toBe(true);
      expect(kind.castShadow).toBe(false);
      const l0 = kind.geometry.getAttribute(DETAIL_PROBE_ATTRIBUTE)!;
      expect(l0.count).toBe(5);
      const expected = sampleProbes(result.bundle.probes, {
        x: -6,
        y: 1 + kinds.indexOf(kind),
        z: 2,
      });
      expect(l0.getX(0), kind.name).toBeCloseTo(expected[0]!, 5);
      const tint = tints[material.name];
      if (tint !== undefined) {
        const t = pbrDetailLayer(material).uniforms.utTint.value;
        const c = new (await import('three')).Color(tint);
        expect(t.x, material.name).toBeCloseTo(c.r, 5);
        expect(t.y, material.name).toBeCloseTo(c.g, 5);
        expect(t.z, material.name).toBeCloseTo(c.b, 5);
        expect(pbrDetailLayer(material).uniforms.utRecolor.value).toBe(1);
      }
    }
    // The sock in the scatter is a second instance of the clothes pile's material, not the
    // lightmapped one: the static keeps its atlas, the probe-lit one has none.
    const staticSock = view.art!.materials.get('fabric-sock');
    const probeSock = view.art!.materials.get('fabric-sock', 'probe');
    expect(staticSock).not.toBe(probeSock);
    expect(staticSock.lightMap).toBe(result.bundle.lightmaps[0]);
    expect(probeSock.lightMap).toBeNull();
    expect(staticUniformsOf(probeSock)).toBeUndefined();
    expect(
      kinds.find((k) => (k.material as MeshStandardMaterial).name === 'fabric-sock')!.material,
    ).toBe(probeSock);
    expect(warn).not.toHaveBeenCalled();
    view.unloadArt();
    expect(view.mapView.art.children).toHaveLength(0);
    view.dispose();

    // A decal slot without an index entry renders nothing and says so once; the rest is unaffected.
    const partial = new SceneView(MAP);
    const lines: string[] = [];
    const partialResult = await partial.loadArt({
      manifestUrl: MANIFEST_URL,
      source: fakeArtSource({
        manifest: fakeManifest({
          scene: [{ file: 'scene.glb', lightmap: 0 }, { file: 'decals/decals.glb' }],
          decals: { index: 'decals/index.json' },
        }),
        files: [{ url: /decals\.glb/, slots: ['decal-print-outlet', 'decal-print-outlet'] }],
      }),
      textureIndex: null,
      warn: (m) => lines.push(m),
    });
    expect(partialResult.ok).toBe(true);
    expect(lines).toEqual(['materials: decal-print-outlet: not in the decal index; hidden']);
    expect(partial.art!.materials.get('decal-print-outlet', 'probe').visible).toBe(false);
    partial.dispose();
  });

  it('never fetches the bundle and renders the grey box when the page URL has ?art=0, even if MapDef.art is set', async () => {
    class FakeRenderer implements ClientRenderer {
      autoClear = true;
      setPixelRatio(): void {}
      setSize(): void {}
      clearDepth(): void {}
      render(): void {}
      dispose(): void {}
    }
    class FakeWindow extends EventTarget {
      innerWidth = 800;
      innerHeight = 400;
      devicePixelRatio = 1;
      location = { search: '?art=0' };
    }
    const map: MapDef = { ...LAUNDRY_ROOM, art: { manifest: MANIFEST_URL } };
    const make = async (search: string, art: boolean | undefined = undefined) => {
      const win = new FakeWindow();
      win.location.search = search;
      const source = fakeArtSource();
      const client = await createClient({
        canvas: {} as HTMLCanvasElement,
        map,
        touch: false,
        renderer: new FakeRenderer(),
        audio: false,
        window: win as unknown as ClientWindow,
        settings: new SettingsStore(new MemoryStorage()),
        scheduler: { request: () => 0, cancel: () => {} },
        pauseOnBlur: false,
        art: art === false ? false : { source, textureIndex: null },
      });
      return { client, source };
    };

    const off = await make('?art=0');
    expect(await off.client.artReady).toBeNull();
    expect(off.client.artStatus).toBe('off');
    expect(off.source.calls).toEqual([]);
    expect(off.client.view.mapView.brushes.visible).toBe(true);
    expect(off.client.view.art).toBeNull();
    off.client.dispose();

    // Without the flag the same map loads its bundle.
    const on = await make('?quality=low');
    const result = await on.client.artReady;
    expect(result?.ok).toBe(true);
    expect(on.client.artStatus).toBe('on');
    expect(on.source.calls[0]).toBe(MANIFEST_URL);
    expect(on.client.view.mapView.brushes.visible).toBe(false);
    on.client.dispose();

    // `art: false` keeps it off too.
    const optOut = await make('', false);
    expect(await optOut.client.artReady).toBeNull();
    expect(optOut.source.calls).toEqual([]);
    optOut.client.dispose();
  });
});
