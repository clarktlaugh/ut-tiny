/**
 * Browser side of the prop preview (see preview.html and preview.ts): loads
 * every prop GLB the map lists in `HIDES`, places it at the sidecar `placement`,
 * draws the rest of the map's grey box around it (the brushes the props replace
 * are hidden, as the art loader will do), frames a `MapDef` camera and reports
 * what loaded on `window.__props` before setting `data-ready`.
 *
 * `?camera=<name>` is a laundry camera; `?camera=<dir>.<name>` picks the map by
 * its art directory (P102: `node tools/art/blender/preview.ts --camera bedroom.bed`).
 * A prop whose sidecar has a `movers` table (the bedroom train, P103) gets each
 * named node moved from its rest pose to its mover's pose at tick 0, as the
 * renderer will parent them to `MoverState`.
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
import { mapByKey, mapEntry } from '../../../src/maps';
import { brushGeometry } from '../../../src/render/scene/brushGeometry';
import { applyPoseToCamera } from '../../../src/render/scene/debugCamera';
import { placeholderColor } from '../../../src/render/scene/materials';
import { MoverSystem } from '../../../src/sim/movers';
import type { Vec3 } from '../../../src/sim/types';

interface Hidden {
  material: string;
  position: Vec3;
}

/** Per map directory: the brush materials each prop replaces; the keys are the props loaded. */
const HIDES: Record<string, Record<string, string[]>> = {
  laundry: {
    washer: ['enamel-washer', 'enamel-lid'],
    dryer: ['enamel-dryer', 'enamel-door'],
    shelf: [
      'wood-shelf',
      'plastic-detergent',
      'cardboard-sheets',
      'plastic-bleach',
      'metal-bracket',
    ],
    table: ['wood-table', 'metal-leg'],
    basket: ['fabric-basket'],
    ironing_board: ['fabric-ironing-board', 'metal-iron'],
    sink: ['porcelain-sink', 'porcelain-rim', 'chrome-faucet', 'metal-pipe'],
    hose: ['metal-hose', 'metal-vent'],
    clothesline: ['rubber-clothesline', 'fabric-shirt', 'fabric-sock', 'fabric-towel'],
    clothes_pile: ['fabric-clothes'],
    floor_fixtures: ['steel-drain', 'wood-door'],
  },
  bedroom: {
    bed: [
      'fabric-mattress',
      'wood-bedleg',
      'wood-headboard',
      'fabric-duvet',
      'fabric-pillow',
      'fabric-dustbunny',
    ],
    toy_chest: ['wood-chest', 'wood-tray', 'wood-block', 'plastic-block'],
    bookshelf: ['laminate-shelf', 'paper-book', 'plastic-block', 'metal-trophy'],
    // P103; the train's cars are movers, drawn by the GLB alone.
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
  },
  kitchen: {
    // P110, batch 1: counters, sink and what stands on them.
    cabinets: ['wood-cabinet', 'stone-counter', 'tile-backsplash'],
    sink: ['steel-sink', 'steel-disposal', 'steel-faucet', 'foam-sponge', 'steel-rack'],
    counter_props: [
      'wood-board',
      'steel-knife',
      'wood-knifehandle',
      'porcelain-bowl',
      'food-orange',
      'plastic-toaster',
      'paper-flourbag',
    ],
    // P111; the back burners glow from `VolumeState.active` (the sidecar's `scheduled` table).
    stove: ['enamel-stove', 'steel-burner', 'steel-pot', 'steel-lid', 'steel-hood', 'fabric-towel'],
    fridge: [
      'steel-fridge',
      'plastic-fridgeliner',
      'steel-fridgedoor',
      'glass-shelf',
      'plastic-jug',
      'plastic-crisper',
      'plastic-eggtray',
      'food-egg',
      'plastic-magnet',
      'paper-notepad',
      'paper-drawing',
      'cardboard-cereal',
    ],
    // P112, batch 3: the table and its chairs, and the floor props by it.
    table: ['wood-table', 'wood-chair', 'fabric-cushion', 'plastic-booster'],
    floor_props: ['paper-kibblebag', 'steel-dogbowl', 'food-kibble', 'food-juice'],
    // P163, batch 4: the spoon on the toaster, the cookbook on the stub, the broom on the west run.
    leaners: ['wood-spoon', 'paper-cookbook', 'wood-broom'],
  },
  theater: {
    // P119, batch 1: the couch (the remote and the couch's throw with it) and the coffee table.
    couch: ['leather-couch', 'leather-cushion', 'fabric-pillow', 'plastic-remote', 'fabric-throw'],
    coffee_table: [
      'wood-table',
      'porcelain-bowl',
      'food-popcorn',
      'plastic-chipbag',
      'glass-cup',
      'food-soda',
    ],
    // P120, batch 2: the screen wall. The sub cones pulse from `JumpPadState.active` (the
    // sidecar's `scheduled` table).
    screen: ['plastic-bezel', 'emissive-screen', 'plastic-cable'],
    speakers: ['wood-speaker', 'wood-subwoofer', 'fabric-grille'],
    console: [
      'wood-console',
      'metal-receiver',
      'emissive-display',
      'plastic-cablebox',
      'fabric-speaker',
      'glass-candle',
    ],
  },
};

/** Brushes a shared material leaves in place (no prop replaces them yet), per map directory. */
const KEEP: Record<string, (b: Hidden) => boolean> = {
  /** `metal-bracket` is also the right-wall catch ledges (P51). */
  laundry: (b) => b.material === 'metal-bracket' && Math.abs(b.position.x) > 21,
  /** `fabric-throw` is also the bench's fleece blanket (z < −30), which the couch does not model. */
  theater: (b) => b.material === 'fabric-throw' && b.position.z < -30,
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
const cameraParam = params.get('camera') ?? 'machines';
const dot = cameraParam.indexOf('.');
const dir = dot === -1 ? 'laundry' : cameraParam.slice(0, dot);
const cameraName = dot === -1 ? cameraParam : cameraParam.slice(dot + 1);
const entry = mapEntry(dir);
const map = entry && mapByKey(entry.key);
const mapHides = HIDES[dir];
if (!map || !mapHides) throw new Error(`no map or props for ${dir}`);
// Batches of one map land in parallel: a prop whose GLB is not committed yet keeps its brushes.
const present = await Promise.all(
  Object.keys(mapHides).map(async (name) => {
    const res = await fetch(`/maps/${dir}/props/${name}.bounds.json`);
    const json = res.ok && (res.headers.get('content-type') ?? '').includes('json');
    return json ? name : null;
  }),
);
const PROPS = present.filter((n): n is string => n !== null);
const hidden = new Set(PROPS.flatMap((name) => mapHides[name] ?? []));
const isHidden = (b: Hidden): boolean => hidden.has(b.material) && !KEEP[dir]?.(b);
const camDef = map.cameras?.find((c) => c.name === cameraName);
if (!camDef) throw new Error(`no camera ${cameraName} in ${map.name}`);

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

// Grey box without the props' brushes, at placeholder colors, and without the ceiling.
for (const brush of map.brushes) {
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

const movers = new MoverSystem(map.movers ?? []);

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
