/**
 * One draw call per weapon pickup (P92; docs/DESIGN.md §12 draw-call budget).
 *
 * A weapon pickup is the view model at pickup scale (`WorldModelLibrary`):
 * seven to thirteen boxes and cylinders with flat-colored standard materials
 * (body, accent, glow, dark, metal), so nine pickups were 78 draw calls in the
 * main pass, as many again in GTAO's normal pass and up to six times that in
 * the bulb's cube shadow map. `bakeFlatModel` merges a model's visible parts
 * into one geometry that carries each part's material as vertex attributes
 * (`color`, `utPbr` = roughness and metalness, `utEmissive` = emissive
 * radiance), and `FlatPbrMaterial` reads them back, so the merged mesh shades
 * exactly as the parts did.
 */
import {
  BufferAttribute,
  Color,
  FrontSide,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  type BufferGeometry,
  type Object3D,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Per-vertex roughness (x) and metalness (y). */
export const FLAT_PBR_ATTRIBUTE = 'utPbr';
/** Per-vertex emissive radiance (emissive × emissiveIntensity, linear). */
export const FLAT_EMISSIVE_ATTRIBUTE = 'utEmissive';

/**
 * A standard material whose base color, roughness, metalness and emissive come
 * from vertex attributes. The factors stay at 1 (white, 1, 1, white) so the
 * attribute is the value. A subclass, not an `onBeforeCompile` assigned to an
 * instance, so `clone()` (the probe-lit copies, `ProbeLighting.attach`) keeps
 * the hook and can chain its own.
 */
export class FlatPbrMaterial extends MeshStandardMaterial {
  readonly isFlatPbrMaterial = true;

  constructor() {
    super({ color: 0xffffff, roughness: 1, metalness: 1, emissive: 0xffffff, vertexColors: true });
    this.name = 'flat-pbr';
  }

  override onBeforeCompile(shader: WebGLProgramParametersWithUniforms): void {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nattribute vec2 ${FLAT_PBR_ATTRIBUTE};\nattribute vec3 ${FLAT_EMISSIVE_ATTRIBUTE};\nvarying vec2 vUtPbr;\nvarying vec3 vUtEmissive;`,
      )
      .replace(
        '#include <color_vertex>',
        `#include <color_vertex>\nvUtPbr = ${FLAT_PBR_ATTRIBUTE};\nvUtEmissive = ${FLAT_EMISSIVE_ATTRIBUTE};`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec2 vUtPbr;\nvarying vec3 vUtEmissive;',
      )
      .replace(
        'vec3 totalEmissiveRadiance = emissive;',
        'vec3 totalEmissiveRadiance = emissive * vUtEmissive;',
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor *= vUtPbr.x;',
      )
      .replace(
        '#include <metalnessmap_fragment>',
        '#include <metalnessmap_fragment>\nmetalnessFactor *= vUtPbr.y;',
      );
  }

  override customProgramCacheKey(): string {
    return 'flat-pbr';
  }
}

function isStandard(m: unknown): m is MeshStandardMaterial {
  return (m as MeshStandardMaterial | null)?.isMeshStandardMaterial === true;
}

/** A material the flat attributes can stand in for: standard, opaque, no textures. */
export function isFlatMaterial(m: unknown): m is MeshStandardMaterial {
  if (!isStandard(m)) return false;
  return (
    !m.transparent &&
    m.side === FrontSide &&
    !m.flatShading &&
    !m.wireframe &&
    !m.map &&
    !m.roughnessMap &&
    !m.metalnessMap &&
    !m.emissiveMap &&
    !m.normalMap &&
    !m.aoMap &&
    !m.vertexColors
  );
}

function filled(count: number, values: readonly number[]): BufferAttribute {
  const n = values.length;
  const a = new Float32Array(count * n);
  for (let i = 0; i < count; i++) for (let j = 0; j < n; j++) a[i * n + j] = values[j]!;
  return new BufferAttribute(a, n);
}

const scratch = new Color();

/**
 * Merge the visible meshes under `root` into one geometry in `root`'s space,
 * with the flat material attributes. Returns null when a visible part cannot
 * be expressed that way (a texture, transparency, a material array) or there
 * is nothing to merge; the caller keeps the original model then.
 */
export function bakeFlatModel(root: Object3D): BufferGeometry | null {
  root.updateMatrixWorld(true);
  const toRoot = new Matrix4().copy(root.matrixWorld).invert();
  const parts: BufferGeometry[] = [];
  let ok = true;
  root.traverseVisible((o) => {
    if (!ok || !(o instanceof Mesh)) return;
    const material = o.material as unknown;
    if (Array.isArray(material) || !isFlatMaterial(material)) {
      ok = false;
      return;
    }
    const src = o.geometry;
    const g = (src.index ? src.toNonIndexed() : src.clone()) as BufferGeometry;
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    }
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const m = new Matrix4().multiplyMatrices(toRoot, o.matrixWorld);
    g.applyMatrix4(m);
    const count = g.getAttribute('position').count;
    if (m.determinant() < 0) {
      // Mirrored part: swap two corners of every triangle to keep the front face.
      for (const name of ['position', 'normal']) {
        const a = g.getAttribute(name);
        for (let t = 0; t + 2 < count; t += 3) {
          for (let k = 0; k < 3; k++) {
            const v = a.getComponent(t + 1, k);
            a.setComponent(t + 1, k, a.getComponent(t + 2, k));
            a.setComponent(t + 2, k, v);
          }
        }
      }
    }
    const c = material.color;
    g.setAttribute('color', filled(count, [c.r, c.g, c.b]));
    g.setAttribute(FLAT_PBR_ATTRIBUTE, filled(count, [material.roughness, material.metalness]));
    scratch.copy(material.emissive).multiplyScalar(material.emissiveIntensity);
    g.setAttribute(FLAT_EMISSIVE_ATTRIBUTE, filled(count, [scratch.r, scratch.g, scratch.b]));
    g.clearGroups();
    parts.push(g);
  });
  if (!ok || parts.length === 0) {
    for (const g of parts) g.dispose();
    return null;
  }
  const merged = mergeGeometries(parts, false);
  for (const g of parts) g.dispose();
  if (!merged) return null;
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}
