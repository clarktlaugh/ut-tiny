import {
  BoxGeometry,
  Color,
  Group,
  Mesh,
  MeshStandardMaterial,
  ShaderChunk,
  ShaderLib,
  Texture,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { describe, expect, it } from 'vitest';
import { WeaponIds } from '../../sim/types';
import { ProbeLighting, probeUniformsOf } from '../art/probes';
import { EntityAssets, createEntityView } from './entityViews';
import {
  FLAT_EMISSIVE_ATTRIBUTE,
  FLAT_PBR_ATTRIBUTE,
  FlatPbrMaterial,
  bakeFlatModel,
  isFlatMaterial,
} from './flatModel';

function shader(): WebGLProgramParametersWithUniforms {
  return {
    vertexShader: ShaderLib.physical.vertexShader,
    fragmentShader: ShaderLib.physical.fragmentShader,
    uniforms: {},
  } as unknown as WebGLProgramParametersWithUniforms;
}

function meshCount(o: { traverse(cb: (c: unknown) => void): void }): number {
  let n = 0;
  o.traverse((c) => {
    if (c instanceof Mesh) n++;
  });
  return n;
}

describe('bakeFlatModel (P92)', () => {
  it('merges flat parts into one geometry carrying each part material', () => {
    const root = new Group();
    const red = new MeshStandardMaterial({ color: 0xff0000, roughness: 0.2, metalness: 0.7 });
    const glow = new MeshStandardMaterial({
      color: 0x00ff00,
      emissive: 0x00ff00,
      emissiveIntensity: 1.6,
      roughness: 0.3,
    });
    const a = new Mesh(new BoxGeometry(1, 1, 1), red);
    const b = new Mesh(new BoxGeometry(1, 1, 1), glow);
    b.position.set(2, 0, 0);
    const hidden = new Mesh(new BoxGeometry(1, 1, 1), red);
    hidden.visible = false;
    root.add(a, b, hidden);
    root.scale.setScalar(0.5);

    const g = bakeFlatModel(root)!;
    expect(g).not.toBeNull();
    // Two boxes, non-indexed: 2 × 36 vertices; the hidden part is left out.
    expect(g.getAttribute('position').count).toBe(72);
    const color = g.getAttribute('color');
    const pbr = g.getAttribute(FLAT_PBR_ATTRIBUTE);
    const emissive = g.getAttribute(FLAT_EMISSIVE_ATTRIBUTE);
    const expected = new Color(0xff0000);
    expect(color.getX(0)).toBeCloseTo(expected.r);
    expect(pbr.getX(0)).toBeCloseTo(0.2);
    expect(pbr.getY(0)).toBeCloseTo(0.7);
    expect(emissive.getY(0)).toBe(0);
    const green = new Color(0x00ff00);
    expect(emissive.getY(36)).toBeCloseTo(green.g * 1.6);
    // Baked in the root's own space: the root's scale is not applied twice.
    g.computeBoundingBox();
    expect(g.boundingBox!.max.x).toBeCloseTo(2.5);
  });

  it('refuses models it cannot express: textures, transparency', () => {
    const textured = new Group();
    textured.add(new Mesh(new BoxGeometry(), new MeshStandardMaterial({ map: new Texture() })));
    expect(bakeFlatModel(textured)).toBeNull();
    expect(isFlatMaterial(new MeshStandardMaterial({ transparent: true }))).toBe(false);
    expect(isFlatMaterial(new MeshStandardMaterial())).toBe(true);
  });

  it('every weapon pickup is one mesh with the shared flat material', () => {
    const assets = new EntityAssets();
    for (const weapon of WeaponIds) {
      const parts = meshCount(assets.world.pickup(weapon));
      const view = createEntityView(
        {
          id: 1,
          kind: 'pickup',
          type: 'weapon',
          weapon,
          available: true,
          position: { x: 0, y: 0, z: 0 },
        } as never,
        assets,
      )!;
      expect(meshCount(view.object), weapon).toBe(1);
      expect(parts, weapon).toBeGreaterThan(1);
      let mesh: Mesh | null = null;
      view.object.traverse((o) => {
        if (o instanceof Mesh) mesh = o;
      });
      expect(mesh!.material).toBe(assets.flatMaterial);
      expect(mesh!.castShadow).toBe(true);
    }
    assets.dispose();
  });

  it('patches the standard shader to read the attributes', () => {
    const m = new FlatPbrMaterial();
    const s = shader();
    m.onBeforeCompile(s);
    expect(s.vertexShader).toContain(`attribute vec2 ${FLAT_PBR_ATTRIBUTE};`);
    expect(s.vertexShader).toContain(`vUtEmissive = ${FLAT_EMISSIVE_ATTRIBUTE};`);
    expect(s.fragmentShader).toContain('roughnessFactor *= vUtPbr.x;');
    expect(s.fragmentShader).toContain('metalnessFactor *= vUtPbr.y;');
    expect(s.fragmentShader).toContain('emissive * vUtEmissive');
    expect(m.vertexColors).toBe(true);
  });

  it('keeps the hook through the probe-lit clone', () => {
    const grid = {
      bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } },
      dims: { x: 1, y: 1, z: 1 },
      data: new Float32Array(27),
    };
    const probes = new ProbeLighting(grid, ShaderChunk);
    const root = new Group();
    const mesh = new Mesh(new BoxGeometry(), new FlatPbrMaterial());
    root.add(mesh);
    probes.attach(root);
    const clone = mesh.material;
    expect(clone).toBeInstanceOf(FlatPbrMaterial);
    expect(probeUniformsOf(clone)).toBeDefined();
    const s = shader();
    clone.onBeforeCompile(s);
    expect(s.fragmentShader).toContain('roughnessFactor *= vUtPbr.x;');
    expect(clone.customProgramCacheKey()).toContain('flat-pbr');
  });
});
