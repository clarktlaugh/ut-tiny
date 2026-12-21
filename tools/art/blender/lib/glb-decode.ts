/**
 * Strips EXT_meshopt_compression from a prop GLB so Blender's glTF importer can read it
 * (the importer has no meshopt decoder). Names, slots, TEXCOORD_1 and the material
 * extensions survive; only the compression goes. Used by the scene assembly
 * (`lib/scene.py`), which writes the plain copies under `.cache/`.
 *
 *   node tools/art/blender/lib/glb-decode.ts <in.glb> <out.glb> [<in.glb> <out.glb> ...]
 *
 * Resolves `@gltf-transform/*` from tools/art/node_modules and three's Meshopt decoder
 * from the root package, so run it from the repository.
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

declare const process: { argv: string[]; exitCode?: number };

const MESHOPT = 'EXT_meshopt_compression';

async function main(pairs: string[]): Promise<number> {
  if (pairs.length === 0 || pairs.length % 2 !== 0) {
    console.error('usage: glb-decode.ts <in.glb> <out.glb> [...]');
    return 2;
  }
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  for (let i = 0; i < pairs.length; i += 2) {
    const [input, output] = [pairs[i]!, pairs[i + 1]!];
    const document = await io.read(input);
    for (const ext of document.getRoot().listExtensionsUsed()) {
      if (ext.extensionName === MESHOPT) ext.dispose();
    }
    await io.write(output, document);
    console.log(`decoded ${input} -> ${output}`);
  }
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  },
);
