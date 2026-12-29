import { describe, expect, it } from 'vitest';
import { PLACEHOLDER_COLORS } from '../scene/materials';
import {
  ART_BUDGET,
  ART_MANIFEST_VERSION,
  ArtManifestError,
  LIGHTMAP_UV_SET,
  MATERIAL_FAMILIES,
  PROBE_BYTES,
  isMaterialId,
  materialFamily,
  parseArtManifest,
  probeByteLength,
  resolveArtUrl,
} from './manifest';

/** A complete laundry-room manifest as the P70 packer would write it. */
function fixture(): Record<string, unknown> {
  return {
    version: 1,
    map: 'laundry-room',
    scene: [{ file: 'scene.glb', lightmap: 0 }, { file: 'scene-unlit.glb' }],
    lightmaps: [
      { file: 'lightmaps/atlas-0.ktx2', encoding: 'rgbm16', range: 16, size: 2048 },
      { file: 'lightmaps/atlas-1.ktx2', encoding: 'hdr', size: 1024 },
    ],
    probes: {
      file: 'probes.bin',
      bounds: { min: { x: -60, y: 0, z: -50 }, max: { x: 60, y: 96, z: 50 } },
      dims: { x: 8, y: 5, z: 7 },
      bytes: 8 * 5 * 7 * 27 * 4,
    },
    environment: { file: 'env.ktx2' },
    exposure: 1.2,
    materials: {
      'floor-concrete': {
        set: 'concrete-floor-01',
        tiling: 80,
        detail: { set: 'detail/concrete', tiling: 4 },
      },
      'enamel-washer': { set: 'enamel-white-01', tiling: 40 },
      'glass-window': { set: 'glass-clear-01', tiling: 40 },
    },
    hideBrushes: true,
    budget: { bytes: 31_457_280, triangles: 612_000, drawCalls: 214 },
  };
}

/** Deep clone, then let `edit` mutate the copy. */
function withEdit(edit: (m: Record<string, unknown>) => void): unknown {
  const m = structuredClone(fixture());
  edit(m);
  return m;
}

/** The thrown `ArtManifestError`, for asserting on its `path`. */
function errorFor(json: unknown): ArtManifestError {
  try {
    parseArtManifest(json);
  } catch (e) {
    expect(e).toBeInstanceOf(ArtManifestError);
    return e as ArtManifestError;
  }
  throw new Error('expected parseArtManifest to throw');
}

describe('parseArtManifest', () => {
  it('accepts a complete fixture and returns the same data', () => {
    const parsed = parseArtManifest(fixture());
    expect(parsed).toEqual(fixture());
    expect(parsed.version).toBe(ART_MANIFEST_VERSION);
    expect(parsed.scene[0]?.lightmap).toBe(0);
    expect(parsed.scene[1]?.lightmap).toBeUndefined();
    expect(parsed.lightmaps[0]?.range).toBe(16);
    expect(parsed.materials['floor-concrete']?.detail?.tiling).toBe(4);
  });

  it('returns a fresh object that ignores unknown keys at every level', () => {
    const json = withEdit((m) => {
      m.generator = 'tools/art/pack';
      (m.probes as Record<string, unknown>).comment = 'dense near the shelf';
      (m.scene as Record<string, unknown>[])[0]!.extra = 1;
      (m.lightmaps as Record<string, unknown>[])[1]!.note = 'x';
      (m.environment as Record<string, unknown>).size = 256;
      (m.budget as Record<string, unknown>).memo = 'y';
      const mats = m.materials as Record<string, Record<string, unknown>>;
      mats['enamel-washer']!.roughness = 0.2;
    });
    const parsed = parseArtManifest(json);
    expect(parsed).toEqual(fixture());
    expect(parsed).not.toBe(json);
  });

  it('rejects anything that is not an object', () => {
    for (const bad of [null, undefined, 1, 'x', [], true]) {
      expect(errorFor(bad).path).toBe('manifest');
    }
  });

  it('rejects a wrong or missing version', () => {
    expect(errorFor(withEdit((m) => (m.version = 2))).path).toBe('version');
    expect(errorFor(withEdit((m) => delete m.version)).path).toBe('version');
    expect(errorFor(withEdit((m) => (m.version = '1'))).path).toBe('version');
  });

  it('rejects a missing or empty scene', () => {
    expect(errorFor(withEdit((m) => delete m.scene)).path).toBe('scene');
    expect(errorFor(withEdit((m) => (m.scene = []))).path).toBe('scene');
    expect(errorFor(withEdit((m) => (m.scene = { file: 'scene.glb' }))).path).toBe('scene');
    const noFile = errorFor(withEdit((m) => ((m.scene as unknown[])[0] = { lightmap: 0 })));
    expect(noFile.path).toBe('scene[0].file');
  });

  it('rejects a scene lightmap index that names no atlas', () => {
    const err = errorFor(
      withEdit((m) => ((m.scene as Record<string, unknown>[])[0]!.lightmap = 2)),
    );
    expect(err.path).toBe('scene[0].lightmap');
    expect(err.message).toContain('only 2 lightmap(s)');
    const frac = errorFor(
      withEdit((m) => ((m.scene as Record<string, unknown>[])[0]!.lightmap = 0.5)),
    );
    expect(frac.path).toBe('scene[0].lightmap');
  });

  it('rejects a bad lightmap encoding', () => {
    const err = errorFor(
      withEdit((m) => ((m.lightmaps as Record<string, unknown>[])[0]!.encoding = 'png')),
    );
    expect(err.path).toBe('lightmaps[0].encoding');
    expect(err.message).toBe(
      'art manifest: lightmaps[0].encoding: expected "rgbm16" or "hdr", got "png"',
    );
    expect(
      errorFor(withEdit((m) => delete (m.lightmaps as Record<string, unknown>[])[1]!.encoding))
        .path,
    ).toBe('lightmaps[1].encoding');
  });

  it('requires a positive range for rgbm16 atlases and a positive integer size', () => {
    const lm = (m: Record<string, unknown>): Record<string, unknown> =>
      (m.lightmaps as Record<string, unknown>[])[0]!;
    expect(errorFor(withEdit((m) => delete lm(m).range)).path).toBe('lightmaps[0].range');
    expect(errorFor(withEdit((m) => (lm(m).range = 0))).path).toBe('lightmaps[0].range');
    expect(errorFor(withEdit((m) => (lm(m).size = 2048.5))).path).toBe('lightmaps[0].size');
    expect(errorFor(withEdit((m) => (lm(m).size = 0))).path).toBe('lightmaps[0].size');
    // hdr atlases carry no range; one given is ignored.
    const parsed = parseArtManifest(
      withEdit((m) => ((m.lightmaps as Record<string, unknown>[])[1]!.range = 5)),
    );
    expect(parsed.lightmaps[1]?.range).toBeUndefined();
  });

  it('accepts an empty lightmap list when no scene file asks for one', () => {
    const parsed = parseArtManifest(
      withEdit((m) => {
        m.lightmaps = [];
        m.scene = [{ file: 'scene.glb' }];
      }),
    );
    expect(parsed.lightmaps).toEqual([]);
  });

  it('rejects a probe grid whose dims do not match the file length', () => {
    const err = errorFor(
      withEdit((m) => ((m.probes as Record<string, unknown>).dims = { x: 9, y: 5, z: 7 })),
    );
    expect(err.path).toBe('probes.bytes');
    expect(err.message).toContain(`expected ${9 * 5 * 7 * PROBE_BYTES}`);
    expect(err.message).toContain(`got ${8 * 5 * 7 * PROBE_BYTES}`);
    expect(errorFor(withEdit((m) => ((m.probes as Record<string, unknown>).bytes = 1))).path).toBe(
      'probes.bytes',
    );
  });

  it('rejects degenerate probe grids and bounds', () => {
    const probes = (m: Record<string, unknown>): Record<string, unknown> =>
      m.probes as Record<string, unknown>;
    expect(
      errorFor(
        withEdit((m) => {
          probes(m).dims = { x: 0, y: 5, z: 7 };
          probes(m).bytes = 0;
        }),
      ).path,
    ).toBe('probes.dims.x');
    expect(
      errorFor(
        withEdit((m) => {
          probes(m).dims = { x: 2.5, y: 5, z: 7 };
        }),
      ).path,
    ).toBe('probes.dims.x');
    expect(
      errorFor(
        withEdit((m) => {
          probes(m).bounds = { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 0, z: 10 } };
        }),
      ).path,
    ).toBe('probes.bounds.max.y');
    expect(errorFor(withEdit((m) => delete m.probes)).path).toBe('probes');
    expect(errorFor(withEdit((m) => delete probes(m).file)).path).toBe('probes.file');
  });

  it('requires an environment file, a positive exposure and a boolean hideBrushes', () => {
    expect(errorFor(withEdit((m) => delete m.environment)).path).toBe('environment');
    expect(errorFor(withEdit((m) => (m.environment = {}))).path).toBe('environment.file');
    expect(errorFor(withEdit((m) => (m.exposure = 0))).path).toBe('exposure');
    expect(errorFor(withEdit((m) => (m.exposure = -1))).path).toBe('exposure');
    expect(errorFor(withEdit((m) => (m.exposure = Number.NaN))).path).toBe('exposure');
    expect(errorFor(withEdit((m) => (m.hideBrushes = 'yes'))).path).toBe('hideBrushes');
    expect(errorFor(withEdit((m) => delete m.hideBrushes)).path).toBe('hideBrushes');
    expect(errorFor(withEdit((m) => (m.map = ''))).path).toBe('map');
  });

  it('rejects material ids outside the family-variant convention', () => {
    const mats = (m: Record<string, unknown>): Record<string, unknown> =>
      m.materials as Record<string, unknown>;
    for (const id of ['enamel', 'Enamel-washer', 'velvet-sofa', 'enamel_washer', '-x', 'a-']) {
      const err = errorFor(withEdit((m) => (mats(m)[id] = { set: 's', tiling: 1 })));
      expect(err.path).toBe(`materials["${id}"]`);
    }
    expect(errorFor(withEdit((m) => delete m.materials)).path).toBe('materials');
    expect(errorFor(withEdit((m) => (m.materials = []))).path).toBe('materials');
    expect(parseArtManifest(withEdit((m) => (m.materials = {}))).materials).toEqual({});
  });

  it('validates each material reference', () => {
    const mat = (m: Record<string, unknown>): Record<string, unknown> =>
      (m.materials as Record<string, Record<string, unknown>>)['floor-concrete']!;
    const path = 'materials["floor-concrete"]';
    expect(errorFor(withEdit((m) => delete mat(m).set)).path).toBe(`${path}.set`);
    expect(errorFor(withEdit((m) => (mat(m).tiling = 0))).path).toBe(`${path}.tiling`);
    expect(errorFor(withEdit((m) => (mat(m).detail = 'detail/concrete'))).path).toBe(
      `${path}.detail`,
    );
    expect(errorFor(withEdit((m) => (mat(m).detail = { set: 'detail/concrete' }))).path).toBe(
      `${path}.detail.tiling`,
    );
    expect(errorFor(withEdit((m) => (mat(m).detail = { tiling: 4 }))).path).toBe(
      `${path}.detail.set`,
    );
  });

  it('requires non-negative integer budget numbers', () => {
    const b = (m: Record<string, unknown>): Record<string, unknown> =>
      m.budget as Record<string, unknown>;
    expect(errorFor(withEdit((m) => delete m.budget)).path).toBe('budget');
    expect(errorFor(withEdit((m) => (b(m).bytes = -1))).path).toBe('budget.bytes');
    expect(errorFor(withEdit((m) => (b(m).triangles = 1.5))).path).toBe('budget.triangles');
    expect(errorFor(withEdit((m) => delete b(m).drawCalls)).path).toBe('budget.drawCalls');
    const zero = parseArtManifest(
      withEdit((m) => (m.budget = { bytes: 0, triangles: 0, drawCalls: 0 })),
    );
    expect(zero.budget).toEqual({ bytes: 0, triangles: 0, drawCalls: 0 });
  });

  it('takes an optional decals section naming the index (P81)', () => {
    expect(parseArtManifest(fixture()).decals).toBeUndefined();
    const parsed = parseArtManifest(withEdit((m) => (m.decals = { index: 'decals/index.json' })));
    expect(parsed.decals).toEqual({ index: 'decals/index.json' });
    expect(errorFor(withEdit((m) => (m.decals = 'decals/index.json'))).path).toBe('decals');
    expect(errorFor(withEdit((m) => (m.decals = {}))).path).toBe('decals.index');
    expect(errorFor(withEdit((m) => (m.decals = { index: '' }))).path).toBe('decals.index');
    // A decal slot is a material id (the family is in the list), so `materials` may name one.
    const mats = (m: Record<string, unknown>): Record<string, unknown> =>
      m.materials as Record<string, unknown>;
    const decal = parseArtManifest(
      withEdit((m) => (mats(m)['decal-label-detergent'] = { set: 'fabric-087', tiling: 12 })),
    );
    expect(decal.materials['decal-label-detergent']).toEqual({ set: 'fabric-087', tiling: 12 });
  });

  it('round-trips through JSON', () => {
    const text = JSON.stringify(fixture());
    expect(parseArtManifest(JSON.parse(text))).toEqual(fixture());
  });
});

describe('material ids', () => {
  it('lists the same families the placeholder library colors', () => {
    expect([...MATERIAL_FAMILIES].sort()).toEqual(Object.keys(PLACEHOLDER_COLORS).sort());
  });

  it('accepts every id the laundry room already uses', () => {
    const laundry = [
      'cardboard-sheets',
      'ceiling-drywall',
      'chrome-faucet',
      'enamel-door',
      'enamel-dryer',
      'enamel-lid',
      'enamel-washer',
      'fabric-basket',
      'fabric-clothes',
      'fabric-shirt',
      'fabric-sock',
      'fabric-towel',
      'floor-concrete',
      'metal-bracket',
      'metal-hose',
      'metal-iron',
      'metal-leg',
      'metal-pipe',
      'metal-vent',
      'plastic-bleach',
      'plastic-detergent',
      'porcelain-rim',
      'porcelain-sink',
      'rubber-clothesline',
      'steel-drain',
      'wall-back',
      'wall-front',
      'wall-left',
      'wall-right',
      'wood-door',
      'wood-shelf',
      'wood-table',
    ];
    for (const id of laundry) expect(isMaterialId(id), id).toBe(true);
    expect(materialFamily('enamel-washer')).toBe('enamel');
    expect(materialFamily('tile-6x6-white')).toBe('tile');
    expect(isMaterialId('tile-6x6-white')).toBe(true);
  });

  it('rejects ids without a variant, with capitals or with an unknown family', () => {
    for (const id of ['enamel', 'Enamel-washer', 'marble-top', 'enamel washer', '', 'enamel-']) {
      expect(isMaterialId(id), id).toBe(false);
    }
  });
});

describe('helpers', () => {
  it('computes the probe file length as dims × 27 float32', () => {
    expect(probeByteLength({ x: 1, y: 1, z: 1 })).toBe(108);
    expect(probeByteLength({ x: 8, y: 5, z: 7 })).toBe(8 * 5 * 7 * 108);
  });

  it('resolves bundle files against the manifest and leaves root-relative files alone', () => {
    expect(resolveArtUrl('/maps/laundry/art.json', 'scene.glb')).toBe('/maps/laundry/scene.glb');
    expect(resolveArtUrl('/maps/laundry/art.json', 'lightmaps/atlas-0.ktx2')).toBe(
      '/maps/laundry/lightmaps/atlas-0.ktx2',
    );
    expect(resolveArtUrl('/maps/laundry/art.json', '/maps/shared/textures/x/albedo.ktx2')).toBe(
      '/maps/shared/textures/x/albedo.ktx2',
    );
    expect(resolveArtUrl('art.json', 'scene.glb')).toBe('scene.glb');
    expect(resolveArtUrl('https://h/maps/l/art.json', 'env.ktx2')).toBe(
      'https://h/maps/l/env.ktx2',
    );
  });

  it('publishes the budget numbers and UV set name from docs/ART.md', () => {
    expect(ART_BUDGET.bundleBytes).toBe(40_000_000);
    expect(ART_BUDGET.sharedTextureBytes).toBe(24_000_000); // 8 MB until P95 (M6: seven maps share it)
    expect(ART_BUDGET.drawCalls).toBe(300);
    expect(ART_BUDGET.trianglesLow).toBe(400_000);
    expect(ART_BUDGET.trianglesHigh).toBe(1_000_000);
    expect(ART_BUDGET.lightmapAtlas).toBe(2048);
    expect(LIGHTMAP_UV_SET).toBe('Lightmap');
  });
});
