/**
 * Mild vignette and film grain in one full-screen pass (docs/DESIGN.md §8.3).
 * Runs on the display-referred image after tonemapping and antialiasing.
 */
export interface GradeUniforms {
  [name: string]: { value: unknown };
  tDiffuse: { value: unknown };
  /** Darkening at the corners, 0..1. */
  vignette: { value: number };
  /** Where the vignette starts, as a fraction of the half diagonal. */
  vignetteStart: { value: number };
  /** Grain amplitude in display units (0.02 is about 5 of 255). */
  grain: { value: number };
  /** Changes every frame so the grain moves. */
  seed: { value: number };
  aspect: { value: number };
}

export const GradeShader = {
  name: 'GradeShader',
  uniforms: {
    tDiffuse: { value: null },
    vignette: { value: 0.22 },
    vignetteStart: { value: 0.45 },
    grain: { value: 0.018 },
    seed: { value: 0 },
    aspect: { value: 16 / 9 },
  } satisfies GradeUniforms,
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float vignette;
    uniform float vignetteStart;
    uniform float grain;
    uniform float seed;
    uniform float aspect;
    varying vec2 vUv;

    float hash(vec2 p) {
      p = fract(p * vec2(443.897, 441.423) + seed);
      p += dot(p, p.yx + 19.19);
      return fract((p.x + p.y) * p.x);
    }

    void main() {
      vec4 color = texture2D(tDiffuse, vUv);
      vec2 d = (vUv - 0.5) * vec2(aspect, 1.0);
      float r = length(d) / length(vec2(aspect, 1.0) * 0.5);
      float v = smoothstep(vignetteStart, 1.0, r);
      color.rgb *= 1.0 - vignette * v * v;
      // Grain is strongest in the mid-tones, like film.
      float luma = dot(color.rgb, vec3(0.2126, 0.7152, 0.0722));
      float n = hash(gl_FragCoord.xy) - 0.5;
      color.rgb += n * grain * (1.0 - abs(luma * 2.0 - 1.0) * 0.6);
      gl_FragColor = color;
    }
  `,
};
