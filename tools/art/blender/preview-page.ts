/**
 * Browser side of the prop preview (see preview.html and preview.ts): loads
 * every prop GLB its map lists in `PREVIEWS`, places it at the sidecar `placement`,
 * draws the rest of the grey box around it (the brushes the props replace are
 * hidden, as the art loader will do), frames a `MapDef` camera and reports what
 * loaded on `window.__props` before setting `data-ready`.
 *
 * The map is `?map=<dir>`, or a camera named `<dir>-<camera>` (so
 * `preview.ts --camera bedroom-desk` writes `three-bedroom-desk.jpg`), else the
 * laundry room. A prop whose sidecar has a `movers` table (the bedroom train)
 * gets each named node moved from its rest pose to its mover's pose at tick 0,
 * as the renderer will parent them to `MoverState`.
 */
import {
  AmbientLight,
  Color,
  DirectionalLight,
  Group,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
  type BufferGeometry,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { KIDS_BEDROOM } from '../../../src/maps/kids-bedroom';
import { LAUNDRY_ROOM } from '../../../src/maps/laundry-room';
import { brushGeometry } from '../../../src/render/scene/brushGeometry';
import { applyPoseToCamera } from '../../../src/render/scene/debugCamera';
import { placeholderColor } from '../../../src/render/scene/materials';
import { MoverSystem } from '../../../src/sim/movers';
import type { MapDef, Vec3 } from '../../../src/sim/types';

/** Brush materials each laundry prop replaces (hidden once its GLB is up); the keys are the props loaded. */
const LAUNDRY_HIDES: Record<string, string[]> = {
  washer: ['enamel-washer', 'enamel-lid'],
  dryer: ['enamel-dryer', 'enamel-door'],
  shelf: ['wood-shelf', 'plastic-detergent', 'cardboard-sheets', 'plastic-bleach', 'metal-bracket'],
  table: ['wood-table', 'metal-leg'],
  basket: ['fabric-basket'],
  ironing_board: ['fabric-ironing-board', 'metal-iron'],
  sink: ['porcelain-sink', 'porcelain-rim', 'chrome-faucet', 'metal-pipe'],
  hose: ['metal-hose', 'metal-vent'],
  clothesline: ['rubber-clothesline', 'fabric-shirt', 'fabric-sock', 'fabric-towel'],
  clothes_pile: ['fabric-clothes'],
  floor_fixtures: ['steel-drain', 'wood-door'],
};
/** Kid's Bedroom props (P102, P103); the train's cars are movers, drawn by the GLB alone. */
const BEDROOM_HIDES: Record<string, string[]> = {
  desk: [
    'laminate-desk',
    'plastic-laptop',
    'emissive-screen',
    'plastic-cup',
    'metal-lampbase',
    'metal-lamp',
    'cardboard-box',
  ],
  chair: ['plastic-chairbase', 'metal-column', 'fabric-seat', 'plastic-chair', 'fabric-backpack'],
  train: ['wood-track'],
  pads: ['foam-block'],
  night_light: ['emissive-nightlight'],
};

interface MapPreview {
  map: MapDef;
  camera: string;
  hides: Record<string, string[]>;
  /** Brushes that keep a hidden material (shared with brushes no prop replaces yet). */
  keep?: (b: { material: string; position: Vec3 }) => boolean;
}

const PREVIEWS: Record<string, MapPreview> = {
  laundry: {
    map: LAUNDRY_ROOM,
    camera: 'machines',
    hides: LAUNDRY_HIDES,
    // `metal-bracket` is also the right-wall catch ledges (P51), which no prop replaces yet.
    keep: (b) => b.material === 'metal-bracket' && Math.abs(b.position.x) > 21,
  },
  bedroom: { map: KIDS_BEDROOM, camera: 'desk', hides: BEDROOM_HIDES },
};

interface PropReport {
  nodes: string[];
  triangles: number;
  materials: string[];
  uv1: boolean;
}

declare global {
  interface Window {
    __props?: Record<string, PropReport>;
  }
}

const params = new URLSearchParams(location.search);
let dir = params.get('map') ?? 'laundry';
let cameraName = params.get('camera');
const prefixed = cameraName?.match(/^([a-z]+)-(.+)$/);
if (!params.get('map') && prefixed && PREVIEWS[prefixed[1]!]) {
  dir = prefixed[1]!;
  cameraName = prefixed[2]!;
}
const preview = PREVIEWS[dir];
if (!preview) throw new Error(`no preview for map ${dir}`);
const MAP = preview.map;
cameraName ??= preview.camera;
const camDef = MAP.cameras?.find((c) => c.name === cameraName);
if (!camDef) throw new Error(`no camera ${cameraName} in ${MAP.name}`);
const PROPS = Object.keys(preview.hides);
const hidden = new Set(Object.values(preview.hides).flat());
const isHidden = (b: { material: string; position: Vec3 }): boolean =>
  hidden.has(b.material) && !preview.keep?.(b);

const renderer = new WebGLRenderer({ antialias: true });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);

const scene = new Scene();
scene.background = new Color(0x303438);
const camera = new PerspectiveCamera(75, innerWidth / innerHeight, 0.05, 2000);
applyPoseToCamera(camera, camDef.pose);

scene.add(new AmbientLight(0xffffff, 0.6));
const sun = new DirectionalLight(0xfff1e0, 2.2);
sun.position.set(-30, 90, 60);
scene.add(sun);
const fill = new DirectionalLight(0xdbe8ff, 0.8);
fill.position.set(60, 40, -80);
scene.add(fill);

// Grey box without the replaced brushes, at placeholder colors, and without the ceiling.
for (const brush of MAP.brushes) {
  if (isHidden(brush) || brush.material === 'ceiling-drywall') continue;
  const mesh = new Mesh(
    brushGeometry(brush),
    new MeshStandardMaterial({ color: placeholderColor(brush.material), roughness: 0.9 }),
  );
  mesh.position.set(brush.position.x, brush.position.y, brush.position.z);
  mesh.rotation.y = brush.yaw ?? 0;
  scene.add(mesh);
}

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);

const movers = new MoverSystem(MAP.movers ?? []);

async function loadProp(name: string): Promise<PropReport> {
  const side = (await (await fetch(`/maps/${dir}/props/${name}.bounds.json`)).json()) as {
    placement: Vec3;
    movers?: Record<string, { index: number; rest: Vec3 }>;
  };
  const gltf = await loader.loadAsync(`/maps/${dir}/props/${name}.glb`);
  const group = new Group();
  group.add(gltf.scene);
  // Mover nodes are modelled at their rest pose; put each where its mover is at tick 0.
  for (const [node, m] of Object.entries(side.movers ?? {})) {
    const obj = gltf.scene.getObjectByName(node);
    if (!obj) throw new Error(`${name}: no node ${node} for mover ${m.index}`);
    const pose = movers.poseAt(m.index, 0);
    obj.position.x += pose.position.x - m.rest.x;
    obj.position.y += pose.position.y - m.rest.y;
    obj.position.z += pose.position.z - m.rest.z;
  }
  group.position.set(side.placement.x, side.placement.y, side.placement.z);
  scene.add(group);
  const report: PropReport = { nodes: [], triangles: 0, materials: [], uv1: true };
  const mats = new Set<string>();
  gltf.scene.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    report.nodes.push(o.name);
    const geo = o.geometry as BufferGeometry;
    const index = geo.getIndex();
    report.triangles += Math.floor((index ? index.count : geo.getAttribute('position').count) / 3);
    if (!geo.getAttribute('uv1')) report.uv1 = false;
    const m = o.material as MeshStandardMaterial | MeshStandardMaterial[];
    for (const mm of Array.isArray(m) ? m : [m]) mats.add(mm.name);
  });
  report.materials = [...mats].sort();
  return report;
}

const reports: Record<string, PropReport> = {};
for (const name of PROPS) reports[name] = await loadProp(name);
window.__props = reports;
renderer.render(scene, camera);
requestAnimationFrame(() => {
  renderer.render(scene, camera);
  document.body.dataset.ready = '1';
});
