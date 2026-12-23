/**
 * The bloom pass's bright-pass filter, in exposed light (P88, docs/DESIGN.md
 * §8.3 "Postprocessing", docs/ART.md section 8 "Exposure").
 *
 * The chain blooms the HDR buffer before the output pass applies the
 * exposure, so three.js' stock `LuminosityHighPassShader` compares buffer
 * values against its threshold and passes every bright texel on whole. At
 * the grey box's exposure (about 1) that is fine; the art renderer runs the
 * laundry room at exposure 19, where the window (a 76× white sky card) and
 * the ceiling round the bulb reach the bright pass at 15 to 4000 times the
 * room's white. Their blur, scaled by 19 again at output, lifted a fifth of
 * the frame past white.
 *
 * This filter works in exposed units (the buffer × exposure, where 1 is the
 * reference white the tonemapper is set for):
 *
 * - `threshold`: luminance at which a texel starts to bloom, with a
 *   `knee`-wide smooth start;
 * - `clamp`: a texel's bloom luminance never exceeds this, so a clipped
 *   highlight blooms like a white one, however far past white it is.
 *
 * Its output goes back into buffer units (÷ exposure), so the pass's
 * additive composite and the output pass's exposure leave a halo of at most
 * `strength × Σ mip weights × clamp` around anything, at any exposure.
 */
export interface BloomFilterParams {
  /** Exposed luminance where bloom starts. */
  readonly threshold: number;
  /** Width of the smooth start above the threshold, exposed luminance. */
  readonly knee: number;
  /** Most bloom luminance one texel contributes, exposed. */
  readonly clamp: number;
}

/** Rec. 709 luminance, as three.js' `luminance()`. */
function luma(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * CPU reference of the shader: the bloom source for one linear buffer texel,
 * in buffer units.
 */
export function bloomSource(
  rgb: readonly [number, number, number],
  exposure: number,
  params: BloomFilterParams,
): [number, number, number] {
  const e = Math.max(1e-6, exposure);
  const [r, g, b] = rgb.map((c) => Math.max(0, c) * e) as [number, number, number];
  const l = luma(r, g, b);
  if (l <= 0) return [0, 0, 0];
  const weight = smoothstep(params.threshold, params.threshold + params.knee, l);
  const scale = (weight * Math.min(1, params.clamp / l)) / e;
  return [r * scale, g * scale, b * scale];
}

/** Uniform names follow the stock shader where `UnrealBloomPass` sets them. */
export const ExposedHighPassShader = {
  name: 'ExposedHighPassShader',
  uniforms: {
    tDiffuse: { value: null },
    luminosityThreshold: { value: 1 },
    knee: { value: 1 },
    clampLuminance: { value: 1 },
    exposure: { value: 1 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float luminosityThreshold;
    uniform float knee;
    uniform float clampLuminance;
    uniform float exposure;
    varying vec2 vUv;
    void main() {
      float e = max( exposure, 1e-6 );
      vec3 c = max( texture2D( tDiffuse, vUv ).rgb, vec3( 0.0 ) ) * e;
      float l = luminance( c );
      float weight = smoothstep( luminosityThreshold, luminosityThreshold + knee, l );
      float scale = l > 0.0 ? weight * min( 1.0, clampLuminance / l ) / e : 0.0;
      gl_FragColor = vec4( c * scale, 1.0 );
    }`,
};
