/**
 * The sun aperture (P160): the window mask every art shader multiplies the
 * directional term by, as GLSL, a chunk edit and one shared uniform set.
 * `sunlight.ts` explains why and drives it; this module has no imports from
 * the art layer so the static, detail and probe hooks can all use it.
 */
import { Vector2, Vector3, type IUniform } from 'three';

/** Width of the aperture's soft edge at the window, game meters (a sash and frame are not knife edges). */
export const SUN_APERTURE_SOFT = 0.6;

/** The window opening a sun enters by, game meters: a corner and two edges. */
export interface SunWindow {
  origin: Vector3;
  /** First edge (along the wall). */
  u: Vector3;
  /** Second edge (up the wall). */
  v: Vector3;
}

/** The shared aperture uniforms (`SUN_UNIFORMS`). */
export interface SunUniforms {
  /** 1 while a map's sun drives the aperture, 0 to leave every directional light alone. */
  utSunOn: IUniform<number>;
  /** Unit direction the light travels, world space. */
  utSunDir: IUniform<Vector3>;
  utSunWinO: IUniform<Vector3>;
  utSunWinU: IUniform<Vector3>;
  utSunWinV: IUniform<Vector3>;
  /** Soft edge as a fraction of each edge: (soft / |u|, soft / |v|). */
  utSunSoft: IUniform<Vector2>;
}

export const SUN_UNIFORMS: SunUniforms = {
  utSunOn: { value: 0 },
  utSunDir: { value: new Vector3(0, -1, 0) },
  utSunWinO: { value: new Vector3() },
  utSunWinU: { value: new Vector3(1, 0, 0) },
  utSunWinV: { value: new Vector3(0, 1, 0) },
  utSunSoft: { value: new Vector2() },
};

/**
 * Fragment declarations of the aperture. `cameraPosition` and `viewMatrix`
 * are three.js' own fragment uniforms; the view matrix is a rigid transform,
 * so `view * mat3(viewMatrix)` (the transposed rotation) plus the camera
 * position takes a view-space point back to world space.
 */
export const SUN_PARS = /* glsl */ `
// ut-tiny sun aperture (P160): the window the map's sun enters by
uniform float utSunOn;
uniform vec3 utSunDir;
uniform vec3 utSunWinO;
uniform vec3 utSunWinU;
uniform vec3 utSunWinV;
uniform vec2 utSunSoft;
float utSunAperture( const in vec3 viewPosition ) {
	if ( utSunOn < 0.5 ) return 1.0;
	vec3 world = cameraPosition + viewPosition * mat3( viewMatrix );
	vec3 n = cross( utSunWinU, utSunWinV );
	float along = dot( utSunDir, n );
	if ( abs( along ) < 1e-6 ) return 0.0;
	float s = dot( world - utSunWinO, n ) / along;
	if ( s <= 0.0 ) return 0.0;
	vec3 q = world - s * utSunDir - utSunWinO;
	vec2 ab = vec2( dot( q, utSunWinU ) / dot( utSunWinU, utSunWinU ), dot( q, utSunWinV ) / dot( utSunWinV, utSunWinV ) );
	vec2 soft = max( utSunSoft, vec2( 1e-4 ) );
	vec2 inside = smoothstep( vec2( 0.0 ), soft, ab ) * ( 1.0 - smoothstep( vec2( 1.0 ) - soft, vec2( 1.0 ), ab ) );
	return inside.x * inside.y;
}
`;

/** The marker in `lights_fragment_begin`'s directional loop the aperture follows. */
export const SUN_APERTURE_MARKER = 'getDirectionalLightInfo( directionalLight, directLight );';

/** The edit that masks each directional light by the aperture. */
export const SUN_APERTURE_EDIT = {
  what: 'sun aperture',
  find: SUN_APERTURE_MARKER,
  replace: `${SUN_APERTURE_MARKER}\n\t\tdirectLight.color *= utSunAperture( geometryPosition );`,
} as const;

/** Bind the shared aperture uniforms on a compiled shader. */
export function bindSunUniforms(uniforms: Record<string, IUniform>): void {
  Object.assign(uniforms, SUN_UNIFORMS);
}

/** Turn the aperture off: directional lights shine unmasked (the grey box, the laundry). */
export function clearSunAperture(): void {
  SUN_UNIFORMS.utSunOn.value = 0;
}

/** Point the aperture at `window` with the sun travelling along `direction`. */
export function setSunAperture(window: SunWindow, direction: Vector3): void {
  SUN_UNIFORMS.utSunOn.value = 1;
  SUN_UNIFORMS.utSunDir.value.copy(direction).normalize();
  SUN_UNIFORMS.utSunWinO.value.copy(window.origin);
  SUN_UNIFORMS.utSunWinU.value.copy(window.u);
  SUN_UNIFORMS.utSunWinV.value.copy(window.v);
  SUN_UNIFORMS.utSunSoft.value.set(
    SUN_APERTURE_SOFT / Math.max(1e-3, window.u.length()),
    SUN_APERTURE_SOFT / Math.max(1e-3, window.v.length()),
  );
}

/** CPU mirror of `utSunAperture` (hard-edged), for tests and the footprint. */
export function apertureAt(point: Vector3, window: SunWindow, direction: Vector3): boolean {
  const n = new Vector3().crossVectors(window.u, window.v);
  const along = direction.dot(n);
  if (Math.abs(along) < 1e-6) return false;
  const s = new Vector3().subVectors(point, window.origin).dot(n) / along;
  if (s <= 0) return false;
  const q = point.clone().addScaledVector(direction, -s).sub(window.origin);
  const a = q.dot(window.u) / window.u.lengthSq();
  const b = q.dot(window.v) / window.v.lengthSq();
  return a >= 0 && a <= 1 && b >= 0 && b <= 1;
}
