/**
 * `SceneView` (docs/DESIGN.md §8.3): owns the Three.js scene for one map and
 * mirrors world entities into it through an id → object map.
 *
 * Usage per rendered frame:
 *   view.handleEvents(eventsSinceLastFrame); // optional: snaps teleports/respawns
 *   view.sync(previousTickState, currentTickState, alpha);
 *   renderer.render(view.scene, view.camera);
 *
 * Entities are created when they first appear in a state (or an
 * `entitySpawned` event) and removed when they disappear (or on
 * `entityDestroyed`). Positions are interpolated between the previous and
 * current tick with `alpha` from the game loop.
 *
 * Realistic art (P72, docs/ART.md section 7 "Loading semantics"):
 * `loadArt` fetches a map's bundle, dresses the static meshes with
 * lightmapped library materials, hides the brushes, reduces the lights to the
 * bulb and lights every entity view from the probe grid. A scene file without
 * a lightmap (P81's decals and scatter) is probe-lit detail. Any failure
 * keeps the grey box and logs one warning.
 */
import { Color, Fog, PerspectiveCamera, Scene, ShaderChunk, Vector3 } from 'three';
import type {
  EntityId,
  EntityState,
  MapDef,
  Pose,
  SimEvent,
  Vec3,
  WorldState,
} from '../../sim/types';
import {
  ArtLoadError,
  isAbort,
  loadArtBundle,
  type ArtAssetSource,
  type ArtBundle,
  type ArtProgress,
} from '../art/loader';
import { applyDetailScene } from '../art/detail';
import { mergeStaticMeshes } from '../art/merge';
import { applyArtScene, lightmapDecode, skyCardColor } from '../art/lightmapped';
import { ProbeLighting } from '../art/probes';
import { ArtMaterialLibrary } from '../materials/artMaterialLibrary';
import { fetchTextureIndex, type TextureIndex } from '../materials/textureIndex';
import { applyPoseToCamera, lookAtPose } from './debugCamera';
import {
  EntityAssets,
  createEntityView,
  isViewedKind,
  placeEntityView,
  type EntityView,
  type MoverViewSource,
} from './entityViews';
import { MapView } from './mapView';
import { MaterialLibrary } from './materials';

export interface SceneViewOptions {
  /** Vertical field of view in degrees (default 75). */
  fov?: number;
  /** Initial aspect ratio (default 16 / 9). */
  aspect?: number;
  /** Show map debug markers (default true). */
  showMarkers?: boolean;
  /** Background color (default dark blue-grey). */
  background?: number;
}

/** What `loadArt` needs. */
export interface SceneViewArtOptions {
  /** URL of `art.json` (normally `MapDef.art.manifest`). */
  manifestUrl: string;
  source: ArtAssetSource;
  /**
   * The shared texture index for the material library: a parsed index,
   * `null` to run the library on its procedural fallback, or omitted to fetch
   * `TEXTURE_INDEX_URL`.
   */
  textureIndex?: TextureIndex | null;
  onProgress?: (progress: ArtProgress) => void;
  signal?: AbortSignal;
  /** Receives the one failure line (default `console.warn`); never an error. */
  warn?: (message: string) => void;
  /** Luminous flux of the map's bulb for its real-time light. */
  bulbLumens?: number;
}

/** Outcome of `loadArt`. */
export type ArtLoadResult =
  { ok: true; bundle: ArtBundle; exposure: number } | { ok: false; error: Error; aborted: boolean };

/** The live art layer of a view while it is on. */
export interface ArtState {
  readonly bundle: ArtBundle;
  readonly materials: ArtMaterialLibrary;
  readonly probes: ProbeLighting;
  readonly exposure: number;
}

export class SceneView {
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly mapView: MapView;

  private readonly materials = new MaterialLibrary();
  private readonly assets = new EntityAssets();
  private readonly views = new Map<EntityId, EntityView>();
  /** Entities whose next sync must not interpolate (teleported, respawned). */
  private readonly snap = new Set<EntityId>();
  private readonly prevById = new Map<EntityId, EntityState>();
  private readonly seen = new Set<EntityId>();
  private readonly background: Color;
  private readonly placeholderFog: Fog;
  private artState: ArtState | null = null;
  /** Mover defs and brush materials for mover views (P97). */
  private readonly moverSource: MoverViewSource;
  private artLoading = false;
  private disposed = false;

  constructor(
    readonly map: MapDef,
    options: SceneViewOptions = {},
  ) {
    this.moverSource = {
      movers: map.movers ?? [],
      material: (id) => this.materials.get(id),
    };
    const background = options.background ?? 0x1a1f26;
    this.background = new Color(background);
    this.scene.background = this.background.clone();
    this.camera = new PerspectiveCamera(options.fov ?? 75, options.aspect ?? 16 / 9, 0.05, 2000);
    this.mapView = new MapView(map, {
      materials: this.materials,
      showMarkers: options.showMarkers ?? true,
    });
    this.scene.add(this.mapView.root);
    const size = this.mapView.bounds.isEmpty()
      ? 200
      : this.mapView.bounds.getSize(new Vector3()).length();
    this.placeholderFog = new Fog(this.background.clone(), size * 1.5, size * 4);
    this.scene.fog = this.placeholderFog;
    applyPoseToCamera(this.camera, this.defaultPose());
  }

  /** First named camera, else a three-quarter overview of the map bounds. */
  defaultPose(): Pose {
    const first = this.map.cameras[0];
    if (first) return first.pose;
    return this.overviewPose();
  }

  /** Three-quarter overview of the map from above one corner. */
  overviewPose(): Pose {
    const b = this.mapView.bounds;
    if (b.isEmpty()) return lookAtPose({ x: 0, y: 20, z: 40 }, { x: 0, y: 0, z: 0 });
    const center = b.getCenter(new Vector3());
    const size = b.getSize(new Vector3());
    const eye = {
      x: center.x + size.x * 0.45,
      y: b.max.y + size.y * 0.25,
      z: center.z + size.z * 0.75,
    };
    return lookAtPose(eye, { x: center.x, y: b.min.y, z: center.z });
  }

  setCameraPose(pose: Readonly<Pose>): void {
    applyPoseToCamera(this.camera, pose);
  }

  /** Place the camera at a named `MapDef` camera. Returns false if no such camera. */
  useNamedCamera(name: string): boolean {
    const cam = this.map.cameras.find((c) => c.name === name);
    if (!cam) return false;
    this.setCameraPose(cam.pose);
    return true;
  }

  resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  setMarkersVisible(visible: boolean): void {
    this.mapView.setMarkersVisible(visible);
  }

  /** Object for an entity, if it has a view. */
  objectFor(id: EntityId): EntityView['object'] | undefined {
    return this.views.get(id)?.object;
  }

  /** Number of live entity views. */
  get entityCount(): number {
    return this.views.size;
  }

  /** The art layer while it is on, else null. */
  get art(): ArtState | null {
    return this.artState;
  }

  /** True between `loadArt` starting and settling. */
  get artPending(): boolean {
    return this.artLoading;
  }

  /**
   * Load a map's art bundle and switch the view to it (docs/ART.md section 7
   * "Loading semantics"). Resolves `{ ok: false }` and leaves the grey box as
   * it was on any failure, after one `warn` line (nothing is logged for an
   * abort). Never rejects. One bundle per view: a second call while one is
   * on replaces it.
   */
  async loadArt(options: SceneViewArtOptions): Promise<ArtLoadResult> {
    const warn = options.warn ?? ((m: string) => console.warn(m));
    this.artLoading = true;
    let bundle: ArtBundle | null = null;
    try {
      const indexPromise =
        options.textureIndex === undefined
          ? fetchTextureIndex(undefined, warn)
          : Promise.resolve(options.textureIndex);
      bundle = await loadArtBundle(options.manifestUrl, options.source, {
        ...(options.onProgress ? { onProgress: options.onProgress } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
      });
      const index = await indexPromise;
      if (this.disposed || options.signal?.aborted) {
        bundle.dispose();
        return { ok: false, error: abortError(), aborted: true };
      }
      this.installArt(bundle, index, options, warn);
      // The shared texture sets stream in behind the bundle; report them as the last tenth.
      const library = this.artState!.materials;
      const total = Math.max(1, library.size);
      let settled = 0;
      const tick = (): void => {
        settled++;
        options.onProgress?.({
          stage: 'textures',
          loadedBytes: bundle!.bytes,
          totalBytes: bundle!.manifest.budget.bytes,
          fraction: 0.9 + 0.1 * Math.min(1, settled / total),
        });
      };
      await Promise.all(library.ids.map((id) => library.load(id).then(tick)));
      options.onProgress?.({
        stage: 'done',
        loadedBytes: bundle.bytes,
        totalBytes: bundle.manifest.budget.bytes,
        fraction: 1,
      });
      return { ok: true, bundle, exposure: bundle.manifest.exposure };
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      const aborted = isAbort(err);
      if (!aborted) {
        // ArtLoadError names the stage and file; prefix the manifest unless that is the file.
        const detail = error.message.replace(/^art: /, '');
        const what =
          error instanceof ArtLoadError && error.url === options.manifestUrl
            ? `art: ${detail}`
            : `art: ${options.manifestUrl}: ${detail}`;
        warn(`${what}; placeholder brushes stay`);
      }
      bundle?.dispose();
      return { ok: false, error, aborted };
    } finally {
      this.artLoading = false;
    }
  }

  /** Point the fallback light probe at a world position (the local pawn, each frame). */
  setProbeAnchor(position: Readonly<Vec3>): void {
    this.artState?.probes.setAnchor(position);
  }

  /** Take the art layer down and show the grey box again. */
  unloadArt(): void {
    const art = this.artState;
    if (!art) return;
    this.artState = null;
    for (const view of this.views.values()) art.probes.detach(view.object);
    art.probes.dispose();
    this.mapView.setArtVisible(false);
    for (const root of art.bundle.scenes) root.removeFromParent();
    art.bundle.dispose();
    art.materials.dispose();
    this.setArtLook(null);
  }

  /**
   * React to sim events: drop views on `entityDestroyed`, and skip
   * interpolation for entities that teleported or respawned.
   */
  handleEvents(events: readonly SimEvent[]): void {
    for (const e of events) {
      switch (e.type) {
        case 'entityDestroyed':
          this.removeView(e.id);
          this.snap.delete(e.id);
          break;
        case 'entitySpawned':
          this.snap.add(e.id);
          break;
        case 'respawn':
        case 'teleport':
          this.snap.add(e.pawn);
          break;
        default:
          break;
      }
    }
  }

  /**
   * Mirror `curr` into the scene, interpolating from `prev` by `alpha` in
   * [0, 1]. Pass `prev = null` (or the same state) to place without
   * interpolation.
   */
  sync(prev: Readonly<WorldState> | null, curr: Readonly<WorldState>, alpha: number): void {
    if (this.disposed) return;
    const t = Math.min(1, Math.max(0, alpha));
    this.prevById.clear();
    if (prev && prev !== curr) for (const e of prev.entities) this.prevById.set(e.id, e);
    this.seen.clear();
    const probes = this.artState?.probes;
    for (const entity of curr.entities) {
      if (!isViewedKind(entity.kind)) continue;
      this.seen.add(entity.id);
      let view = this.views.get(entity.id);
      if (view && view.kind !== entity.kind) {
        this.removeView(entity.id);
        view = undefined;
      }
      if (!view) {
        view = createEntityView(entity, this.assets, this.moverSource);
        if (!view) continue;
        this.views.set(entity.id, view);
        this.scene.add(view.object);
        probes?.attach(view.object);
      }
      const from = this.snap.has(entity.id) ? undefined : this.prevById.get(entity.id);
      placeEntityView(view, from, entity, t);
      probes?.update(view.object);
    }
    for (const id of [...this.views.keys()]) if (!this.seen.has(id)) this.removeView(id);
    this.snap.clear();
    this.mapView.syncMarkerStates(curr.entities);
  }

  /** Release every GPU resource this view created. The view is unusable afterwards. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unloadArt();
    for (const id of [...this.views.keys()]) this.removeView(id);
    this.mapView.dispose();
    this.assets.dispose();
    this.materials.dispose();
    this.scene.clear();
  }

  private removeView(id: EntityId): void {
    const view = this.views.get(id);
    if (!view) return;
    this.artState?.probes.detach(view.object);
    // Entity meshes share geometry and materials from `EntityAssets`; nothing to free here.
    view.object.removeFromParent();
    this.views.delete(id);
  }

  /** Dress the scene with a loaded bundle. */
  private installArt(
    bundle: ArtBundle,
    index: TextureIndex | null,
    options: SceneViewArtOptions,
    warn: (message: string) => void,
  ): void {
    this.unloadArt();
    const { manifest } = bundle;
    const materials = new ArtMaterialLibrary({
      textures: options.source,
      index,
      scale: this.map.scale,
      refs: manifest.materials,
      decals: bundle.decals?.byMaterial ?? null,
      warn,
    });
    const probes = new ProbeLighting(bundle.probes, ShaderChunk);
    manifest.scene.forEach((file, i) => {
      const root = bundle.scenes[i]!;
      if (file.lightmap === undefined) {
        // No baked lighting for this file (P81's decals and scatter): probe-lit detail.
        applyDetailScene(root, {
          materialFor: (slot) => materials.get(slot, 'probe'),
          grid: bundle.probes,
          envMap: bundle.envMap,
          chunks: ShaderChunk,
        });
        // One draw call per material (P92): the decal file has a mesh per placed decal.
        // The packer already writes `scene.glb` as one mesh per slot.
        mergeStaticMeshes(root);
      } else {
        applyArtScene(root, {
          materialFor: (slot) => materials.get(slot),
          lighting: {
            lightMap: bundle.lightmaps[file.lightmap] ?? null,
            decode: lightmapDecode(manifest.lightmaps[file.lightmap]!),
            envMap: bundle.envMap,
          },
          exposure: manifest.exposure,
          chunks: ShaderChunk,
        });
      }
      this.mapView.addArt(root);
    });
    this.mapView.setArtVisible(true, {
      hideBrushes: manifest.hideBrushes,
      ...(options.bulbLumens !== undefined ? { bulbLumens: options.bulbLumens } : {}),
    });
    this.scene.add(probes.probe);
    for (const view of this.views.values()) {
      probes.attach(view.object);
      probes.update(view.object);
    }
    this.artState = { bundle, materials, probes, exposure: manifest.exposure };
    this.setArtLook(manifest.exposure);
  }

  /**
   * With art, the clear color is the bake's sky card (what the window glass
   * shows) at the map's exposure and the placeholder fog is off: the room is
   * enclosed and the fog color was authored for the grey box. Without art
   * (`null`) the placeholder background and fog come back.
   */
  private setArtLook(exposure: number | null): void {
    if (exposure === null) {
      this.scene.background = this.background.clone();
      this.scene.fog = this.placeholderFog;
      return;
    }
    this.scene.background = skyCardColor(exposure);
    this.scene.fog = null;
  }
}

function abortError(): Error {
  const err = new Error('art: view disposed or load aborted');
  err.name = 'AbortError';
  return err;
}
