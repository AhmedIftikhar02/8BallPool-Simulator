import * as THREE from 'three';

/**
 * Colour grading, done inside the tone-mapping step every material already
 * runs at the end of its fragment shader. There is no post-processing pass,
 * no extra render target and no full-screen draw, so it costs a handful of
 * shader instructions per pixel and nothing on the CPU: safe on any phone.
 *
 * Look: filmic ACES curve, slightly lifted (not crushed) blacks, a gentle
 * S-curve for contrast, a touch less saturation so the cloth reads as wool
 * instead of a bright mint plastic, and a warm-highlights / cool-shadows
 * split tone typical of a tungsten-lit hall.
 *
 * Call installGrading() once before the first frame renders.
 */
export const GRADE = {
  saturation: 0.9,
  contrast: 0.32, // 0 = none, 1 = full smoothstep S-curve
  lift: 0.012, // raises the black point (display space)
  shadowTint: [0.965, 1.0, 1.035],
  highlightTint: [1.035, 1.0, 0.95],
};

const f = (v) => (Number.isInteger(v) ? `${v}.0` : `${v}`);
const v3 = (a) => `vec3( ${a.map(f).join(', ')} )`;

let installed = false;

export function installGrading(g = GRADE) {
  const chunk = THREE.ShaderChunk.tonemapping_pars_fragment;
  const stub = 'vec3 CustomToneMapping( vec3 color ) { return color; }';
  if (installed || !chunk.includes(stub)) return installed;
  const graded = `
vec3 CustomToneMapping( vec3 color ) {
	vec3 c = ACESFilmicToneMapping( color );
	float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
	c = mix( vec3( l ), c, ${f(g.saturation)} );
	c *= mix( ${v3(g.shadowTint)}, ${v3(g.highlightTint)}, smoothstep( 0.02, 0.6, l ) );
	vec3 d = pow( clamp( c, 0.0, 1.0 ), vec3( 0.4545 ) );
	d = mix( d, d * d * ( 3.0 - 2.0 * d ), ${f(g.contrast)} );
	d = d * ( 1.0 - ${f(g.lift)} ) + ${f(g.lift)};
	return pow( d, vec3( 2.2 ) );
}`;
  THREE.ShaderChunk.tonemapping_pars_fragment = chunk.replace(stub, graded);
  installed = true;
  return true;
}
