/**
 * Materials bench, built as `/demos/materials.html` (P65, docs/ART.md
 * section 12). A wall of 1 m spheres and 1 m planes, one per laundry
 * material, drawn by `ArtMaterialLibrary` with the shared KTX2 sets and the
 * macro + detail layering, under a 2700 K point light and a 5500 K
 * directional light, over a floor and back wall at true game tiling.
 *
 * Query parameters: `camera=gallery|wall|macro|macro-sphere` starts at a
 * bench camera (and keeps the What-to-check card closed for screenshots),
 * `material=<id>` picks the swatch the macro cameras face, `detail=0` starts
 * with the detail layer off, `perf=1` opens the performance overlay.
 * `document.body.dataset.ready` is `"1"` once the first frame has rendered
 * and every texture has loaded or fallen back, so screenshots show the final
 * look. `window.__materialsBench` exposes the renderer and library to
 * `capture.ts`, which checks the compiled shaders and writes the screenshot set.
 */
import {
  ACESFilmicToneMapping,
  Color,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  PointLight,
  Raycaster,
  Scene,
  SphereGeometry,
  Vector2,
  WebGLRenderer,
  type BufferGeometry,
  type Material,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { LAUNDRY_ROOM } from '../../maps/laundry-room';
import {
  ArtMaterialLibrary,
  DETAIL_FADE,
  Ktx2TextureSource,
  fetchTextureIndex,
  type PbrMaterial,
  uvGameMeters,
} from '../../render/materials';
import { DebugCameraControls, applyPoseToCamera } from '../../render/scene/debugCamera';
import { kelvinToColor } from '../../render/scene/materials';
import type { MaterialId } from '../../sim/types';
import { createDemoShell } from '../shell';
import {
  BACKDROP,
  SWATCH,
  benchCameras,
  benchMaterialIds,
  layoutSwatches,
  nextMacro,
  pickMacro,
  uvRepeats,
  type Swatch,
} from './bench';

const canvas = document.querySelector<HTMLCanvasElement>('#scene');
const hud = document.querySelector<HTMLDivElement>('#hud');
const detailBtn = document.querySelector<HTMLButtonElement>('#detail');
const materialBtn = document.querySelector<HTMLButtonElement>('#material');
const cameraBtn = document.querySelector<HTMLButtonElement>('#camera');
if (!canvas || !hud || !detailBtn || !materialBtn || !cameraBtn) {
  throw new Error('materials.html is missing #scene, #hud or the panel buttons');
}

const params = new URLSearchParams(location.search);
const fixedCamera = params.get('camera');
let detailOn = params.get('detail') !== '0';

/** Filled once the awaited texture index is in; the shell's callbacks may run before that. */
const late: { library?: ArtMaterialLibrary; macro?: Swatch } = {};

/** Vertical FOV like the game and the Blender stills (docs/ART.md section 11). */
const FOV = 75;

const shell = createDemoShell({
  slug: 'materials',
  showCardOnLoad: !fixedCamera,
  onReset: () => {
    setDetail(true);
    selectCamera(0);
  },
  tuning: () => ({
    camera: cameraName,
    material: late.macro?.id,
    detail: detailOn ? 'on' : 'off',
    fade: `${DETAIL_FADE.near}-${DETAIL_FADE.far} m`,
  }),
  // The shell's perf overlay can tick before the library exists (the texture index is awaited).
  perfStats: () => ({
    materials: late.library?.size ?? 0,
    fallbacks: late.library?.ids.filter((id) => late.library!.isFallback(id)).length ?? 0,
    detail: detailOn ? 'on' : 'off',
  }),
});

// --- Renderer, scene, environment ----------------------------------------------

const renderer = new WebGLRenderer({ canvas, antialias: shell.quality.antialias });
renderer.toneMapping = ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.85;
renderer.shadowMap.enabled = shell.quality.shadows;
renderer.shadowMap.type = PCFShadowMap;
shell.trackRenderer(renderer);

const scene = new Scene();
scene.background = new Color(0x1d2126);
const pmrem = new PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.5;
pmrem.dispose();

const camera = new PerspectiveCamera(FOV, 1, 0.02, 200);

// Lights: the laundry room's two sources (docs/DESIGN.md §7.1), in game meters.
const bulb = new PointLight(kelvinToColor(2700), 40, 0, 2);
bulb.position.set(3.5, 5.5, 4.5);
const daylight = new DirectionalLight(kelvinToColor(5500), 1.2);
daylight.position.set(-8, 12, 10);
daylight.target.position.set(0, 2, 0);
daylight.castShadow = shell.quality.shadows;
daylight.shadow.mapSize.set(2048, 2048);
daylight.shadow.camera.left = -18;
daylight.shadow.camera.right = 18;
daylight.shadow.camera.top = 12;
daylight.shadow.camera.bottom = -6;
daylight.shadow.camera.near = 1;
daylight.shadow.camera.far = 40;
daylight.shadow.bias = -0.0005;
daylight.shadow.normalBias = 0.02;
const fill = new HemisphereLight(0x9fb4c8, 0x4a4038, 0.15);
scene.add(bulb, daylight, daylight.target, fill);

// --- Materials -------------------------------------------------------------------

const index = await fetchTextureIndex();
const library = new ArtMaterialLibrary({
  textures: new Ktx2TextureSource(renderer, {
    forceUncompressed: params.get('uncompressed') === '1',
  }),
  index,
  scale: LAUNDRY_ROOM.scale,
});
library.setDetailEnabled(detailOn);

const ids = benchMaterialIds(LAUNDRY_ROOM);
const swatches = layoutSwatches(ids);
let macro: Swatch = pickMacro(swatches, params.get('material'));
late.library = library;
late.macro = macro;

/**
 * Scale a geometry's UV0 to the art convention (P169, docs/ART.md section 3): one unit
 * per real meter, `uvGameMeters` game meters (a tile grid's cell for its floors); the
 * material repeats its macro and detail maps from there.
 */
function scaleUv(geometry: BufferGeometry, uScale: number, vScale: number): void {
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * uScale, uv.getY(i) * vScale);
  uv.needsUpdate = true;
}

const swatchMeshes = new Map<Mesh, Swatch>();
const materials: PbrMaterial[] = [];
for (const swatch of swatches) {
  const material = library.get(swatch.id);
  const uvMeters = uvGameMeters(library.resolve(swatch.id));
  materials.push(material);
  // The sphere's UV wraps its circumference (π·d) in u and half of it in v.
  const sphereGeo = new SphereGeometry(SWATCH / 2, 48, 32);
  scaleUv(
    sphereGeo,
    uvRepeats(Math.PI * SWATCH, uvMeters),
    uvRepeats((Math.PI * SWATCH) / 2, uvMeters),
  );
  const sphere = new Mesh(sphereGeo, material);
  sphere.position.set(swatch.sphere.x, swatch.sphere.y, swatch.sphere.z);
  sphere.castShadow = sphere.receiveShadow = true;
  const planeGeo = new PlaneGeometry(SWATCH, SWATCH);
  scaleUv(planeGeo, uvRepeats(SWATCH, uvMeters), uvRepeats(SWATCH, uvMeters));
  const plane = new Mesh(planeGeo, material);
  plane.position.set(swatch.plane.x, swatch.plane.y, swatch.plane.z);
  plane.receiveShadow = true;
  scene.add(sphere, plane);
  swatchMeshes.set(sphere, swatch);
  swatchMeshes.set(plane, swatch);
}

// Backdrop at true tiling: a floor and a back wall.
{
  const floorMat = library.get(BACKDROP.floorMaterial);
  const floorUvMeters = uvGameMeters(library.resolve(BACKDROP.floorMaterial));
  const floorGeo = new PlaneGeometry(BACKDROP.width, BACKDROP.floorDepth);
  scaleUv(
    floorGeo,
    uvRepeats(BACKDROP.width, floorUvMeters),
    uvRepeats(BACKDROP.floorDepth, floorUvMeters),
  );
  const floor = new Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0, BACKDROP.floorZ);
  floor.receiveShadow = true;
  const wallMat = library.get(BACKDROP.wallMaterial);
  const wallUvMeters = uvGameMeters(library.resolve(BACKDROP.wallMaterial));
  const wallGeo = new PlaneGeometry(BACKDROP.width, BACKDROP.wallHeight);
  scaleUv(
    wallGeo,
    uvRepeats(BACKDROP.width, wallUvMeters),
    uvRepeats(BACKDROP.wallHeight, wallUvMeters),
  );
  const wall = new Mesh(wallGeo, wallMat);
  wall.position.set(0, BACKDROP.wallHeight / 2, BACKDROP.wallZ);
  wall.receiveShadow = true;
  scene.add(floor, wall);
  materials.push(floorMat, wallMat);
}

// --- Cameras and controls ----------------------------------------------------------

let cameras = benchCameras(swatches, macro);
let cameraIndex = 0;
let cameraName = cameras[0]!.name;
const controls = new DebugCameraControls({
  element: canvas,
  cameras,
  initialPose: cameras[0]!.pose,
  settings: { speed: 3 },
  onSelectCamera: (cam) => {
    cameraName = cam.name;
  },
});

function selectCamera(i: number): void {
  cameraIndex = ((i % cameras.length) + cameras.length) % cameras.length;
  controls.selectCamera(cameraIndex);
}
function selectCameraNamed(name: string | null): void {
  const i = cameras.findIndex((c) => c.name === name);
  selectCamera(i >= 0 ? i : 0);
}
selectCameraNamed(fixedCamera);

function setMacro(next: Swatch): void {
  macro = next;
  late.macro = next;
  cameras = benchCameras(swatches, macro);
  // Re-aim if a macro camera is up; the controls hold a copy of the list.
  (controls as unknown as { options: { cameras: typeof cameras } }).options.cameras = cameras;
  if (cameraName.startsWith('macro')) selectCameraNamed(cameraName);
}

function setDetail(on: boolean): void {
  detailOn = on;
  library.setDetailEnabled(on);
  detailBtn!.textContent = `DETAIL ${on ? 'on' : 'off'}`;
  detailBtn!.classList.toggle('on', on);
  detailBtn!.setAttribute('aria-pressed', String(on));
}
setDetail(detailOn);

detailBtn.addEventListener('click', () => setDetail(!detailOn));
materialBtn.addEventListener('click', () => setMacro(nextMacro(swatches, macro)));
cameraBtn.addEventListener('click', () => selectCamera(cameraIndex + 1));
for (const btn of [detailBtn, materialBtn, cameraBtn]) {
  btn.addEventListener('pointerdown', (e) => e.stopPropagation());
}

// One-finger drag looks around on touch devices (the debug controls are mouse-only).
{
  let dragId: number | null = null;
  let lastX = 0;
  let lastY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch' || dragId !== null) return;
    dragId = e.pointerId;
    lastX = e.clientX;
    lastY = e.clientY;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== dragId) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    const p = controls.pose;
    controls.pose = {
      position: p.position,
      yaw: p.yaw - dx * 0.005,
      pitch: Math.max(-1.5, Math.min(1.5, p.pitch - dy * 0.005)),
    };
  });
  const end = (e: PointerEvent): void => {
    if (e.pointerId === dragId) dragId = null;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
}

// --- HUD -------------------------------------------------------------------------------

const raycaster = new Raycaster();
const center = new Vector2(0, 0);
const meshList = [...swatchMeshes.keys()];

function describeUnderCrosshair(): string {
  raycaster.setFromCamera(center, camera);
  const hit = raycaster.intersectObjects(meshList, false)[0];
  if (!hit) return 'aim at a swatch';
  const swatch = swatchMeshes.get(hit.object as Mesh)!;
  const def = library.resolve(swatch.id);
  const look = library.isFallback(swatch.id) ? 'placeholder (set missing)' : (def.set ?? 'no set');
  const detail = library.isDetailFallback(swatch.id) ? 'noise' : (def.detailSet ?? 'none');
  const material = hit.object instanceof Mesh ? (hit.object.material as PbrMaterial) : null;
  const format = material?.map ? `  format ${material.map.format}` : '';
  return (
    `${swatch.id}  ${hit.distance.toFixed(2)} m${format}\n` +
    `set ${look}  tiling ${def.tiling} m  detail ${detail} every ${def.detailTiling} m\n` +
    `rough ${def.roughness[0]}-${def.roughness[1]}  metal ${def.metalness[0]}-${def.metalness[1]}` +
    (def.clearcoat ? `  clearcoat ${def.clearcoat}` : '') +
    (def.sheen ? `  sheen ${def.sheen}` : '') +
    (def.transmission ? `  transmission ${def.transmission}` : '')
  );
}

// --- Frame loop -----------------------------------------------------------------------

function resize(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setPixelRatio(shell.pixelRatio());
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

let texturesSettled = false;
void Promise.race([
  library.ready(),
  new Promise<void>((r) => setTimeout(r, 45_000)), // never hold the smoke check hostage
]).then(() => {
  texturesSettled = true;
});

let last = performance.now();
let frames = 0;
function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  applyPoseToCamera(camera, controls.update(dt));
  renderer.render(scene, camera);
  frames++;
  const p = controls.pose.position;
  hud!.textContent =
    `materials  ${shell.fps.toFixed(0)} fps  draw calls ${renderer.info.render.calls}  ` +
    `textures ${renderer.info.memory.textures}  detail ${detailOn ? 'on' : 'off'} ` +
    `(fades ${DETAIL_FADE.near}-${DETAIL_FADE.far} m)\n` +
    `${describeUnderCrosshair()}\n` +
    `cam ${cameraName}  pos ${p.x.toFixed(2)} ${p.y.toFixed(2)} ${p.z.toFixed(2)}  ` +
    (shell.touch
      ? 'drag to look; CAM and MAT cycle'
      : 'WASD/QE move, right-drag look, [ ] cameras');
  if (texturesSettled && frames > 1) document.body.dataset.ready = '1';
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// --- Hooks for capture.ts --------------------------------------------------------------------

/** The parts of three's compiled program record the check reads. */
interface CompiledProgram {
  program: WebGLProgram;
  fragmentShader: WebGLShader;
}

interface ShaderReport {
  materials: number;
  /** Materials whose compiled fragment shader carries the detail hooks. */
  hooked: number;
  /** Materials whose program linked. */
  linked: number;
  /** Materials without a compiled program yet (never rendered). */
  uncompiled: number;
  fallbacks: string[];
  detailFallbacks: string[];
  programs: number;
}

function shaderReport(): ShaderReport {
  const gl = renderer.getContext();
  let hooked = 0;
  let linked = 0;
  let uncompiled = 0;
  for (const material of materials) {
    const props = renderer.properties.get(material as Material) as {
      currentProgram?: CompiledProgram;
    };
    const program = props.currentProgram;
    if (!program) {
      uncompiled++;
      continue;
    }
    if (gl.getProgramParameter(program.program, gl.LINK_STATUS)) linked++;
    const source = gl.getShaderSource(program.fragmentShader) ?? '';
    if (source.includes('utDetailNormalMap') && source.includes('utDetailFrame')) hooked++;
  }
  return {
    materials: materials.length,
    hooked,
    linked,
    uncompiled,
    fallbacks: library.ids.filter((id: MaterialId) => library.isFallback(id)),
    detailFallbacks: library.ids.filter((id: MaterialId) => library.isDetailFallback(id)),
    programs: renderer.info.programs?.length ?? 0,
  };
}

(window as unknown as { __materialsBench: unknown }).__materialsBench = {
  renderer,
  library,
  materials,
  swatches,
  shaderReport,
  setDetail,
  selectCameraNamed,
};
