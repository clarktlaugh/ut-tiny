/**
 * Browser side of the detail preview (preview.html, preview.ts): loads the shell and every
 * prop GLB at its sidecar placement, then `decals/scatter.glb` and `decals/decals.glb` with
 * GLTFLoader + MeshoptDecoder, textures each `decal-<name>` slot from the decal index's KTX2
 * (alpha-blended, polygon offset, as the renderer will), and reports on `window.__detail`.
 */
import {
  AmbientLight,
  Color,
  DirectionalLight,
  Group,
  InstancedMesh,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PointLight,
  Scene,
  SRGBColorSpace,
  WebGLRenderer,
  type BufferGeometry,
  type Material,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { LAUNDRY_ROOM } from '../../../../src/maps/laundry-room';
import { applyPoseToCamera } from '../../../../src/render/scene/debugCamera';
import { placeholderColor } from '../../../../src/render/scene/materials';
import type { Vec3 } from '../../../../src/sim/types';

const PROPS = [
  'washer',
  'dryer',
  'shelf',
  'table',
  'basket',
  'ironing_board',
  'sink',
  'hose',
  'clothesline',
  'clothes_pile',
  'floor_fixtures',
  'ledges',
];

interface DetailReport {
  instanced: { name: string; count: number; material: string }[];
  decals: { name: string; material: string; uv1: boolean; textured: boolean }[];
  textures: number;
  drawCalls: number;
}

declare global {
  interface Window {
    __detail?: DetailReport;
  }
}

const params = new URLSearchParams(location.search);
const renderer = new WebGLRenderer({ antialias: true });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);

const scene = new Scene();
scene.background = new Color(0x303438);
const camera = new PerspectiveCamera(75, innerWidth / innerHeight, 0.05, 2000);
const look = params.get('look');
if (look) {
  const [eye, target] = look.split(':').map((p) => p.split(',').map(Number)) as [
    number[],
    number[],
  ];
  camera.position.set(eye[0]!, eye[1]!, eye[2]!);
  camera.lookAt(target[0]!, target[1]!, target[2]!);
} else {
  const name = params.get('camera') ?? 'machines';
  const def = LAUNDRY_ROOM.cameras?.find((c) => c.name === name);
  if (!def) throw new Error(`no camera ${name}`);
  applyPoseToCamera(camera, def.pose);
}

scene.add(new AmbientLight(0xffffff, 0.7));
const sun = new DirectionalLight(0xfff1e0, 1.6);
sun.position.set(-30, 90, 60);
scene.add(sun);
const bulb = new PointLight(0xffd7a8, 4000, 0, 2);
bulb.position.set(0, 90, 0);
scene.add(bulb);

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
const ktx2 = new KTX2Loader().setTranscoderPath('/basis/').detectSupport(renderer);

/** Placeholder colours by slot name, so the props read as the grey box does. */
function recolor(root: Group | Mesh): void {
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const next = mats.map(
      (m: Material) =>
        new MeshStandardMaterial({ name: m.name, color: placeholderColor(m.name), roughness: 0.8 }),
    );
    o.material = Array.isArray(o.material) ? next : next[0]!;
  });
}

async function place(url: string, placement: Vec3): Promise<Group> {
  const gltf = await loader.loadAsync(url);
  const group = new Group();
  group.add(gltf.scene);
  group.position.set(placement.x, placement.y, placement.z);
  recolor(gltf.scene);
  scene.add(group);
  return group;
}

for (const name of PROPS) {
  const side = (await (await fetch(`/maps/laundry/props/${name}.bounds.json`)).json()) as {
    placement: Vec3;
  };
  await place(`/maps/laundry/props/${name}.glb`, side.placement);
}
await place('/maps/laundry/room/shell.glb', { x: 0, y: 0, z: 0 });

const report: DetailReport = { instanced: [], decals: [], textures: 0, drawCalls: 0 };

const scatter = await loader.loadAsync('/maps/laundry/decals/scatter.glb');
recolor(scatter.scene);
scatter.scene.traverse((o) => {
  if (o instanceof InstancedMesh) {
    const m = o.material as MeshStandardMaterial;
    report.instanced.push({ name: o.name, count: o.count, material: m.name });
  }
});
scene.add(scatter.scene);

const index = (await (await fetch('/maps/laundry/decals/index.json')).json()) as {
  decals: { name: string; material: string; file: string; roughness: number }[];
};
const decalMats = new Map<string, MeshStandardMaterial>();
for (const d of index.decals) {
  const tex = await ktx2.loadAsync(`/maps/laundry/decals/${d.file}`);
  tex.colorSpace = SRGBColorSpace;
  report.textures++;
  decalMats.set(
    d.material,
    new MeshStandardMaterial({
      name: d.material,
      map: tex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -4,
      roughness: d.roughness,
    }),
  );
}
const decals = await loader.loadAsync('/maps/laundry/decals/decals.glb');
decals.scene.traverse((o) => {
  if (!(o instanceof Mesh)) return;
  const name = (o.material as Material).name;
  const mat = decalMats.get(name);
  if (mat) o.material = mat;
  report.decals.push({
    name: o.name,
    material: name,
    uv1: !!(o.geometry as BufferGeometry).getAttribute('uv1'),
    textured: !!mat,
  });
});
scene.add(decals.scene);

renderer.render(scene, camera);
requestAnimationFrame(() => {
  renderer.info.reset();
  renderer.render(scene, camera);
  report.drawCalls = renderer.info.render.calls;
  window.__detail = report;
  document.body.dataset.ready = '1';
});
