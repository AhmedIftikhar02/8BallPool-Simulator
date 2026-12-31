import * as THREE from 'three';

/**
 * Colour grading, done inside the tone-mapping step every material already
 * runs at the end of its fragment shader. There is no post-processing pass,
 * no extra render target and no full-screen draw, so it costs a handful of
 * shader instructions per pixel and nothing on the CPU: safe on any phone.
 *
 * Look: Khronos PBR Neutral tone curve, a gentle S-curve plus midtone
 * "clarity", a touch of saturation and a subtle warm-highlights /
 * cool-shadows split tone.
 *
 * Why Neutral and not ACES: ACES shifts the hue of bright saturated colours
 * (yellow drifts to orange, red to orange, maroon to red), which made the
 * balls hard to tell apart, worst on phone screens. PBR Neutral keeps hue and
 * saturation (it was made for showing product colours faithfully) and only
 * rolls off the very brightest highlights.
 *
 * Call installGrading() once before the first frame renders.
 */
export const GRADE = {
  saturation: 1.06,
  contrast: 0.3, // 0 = none, 1 = full smoothstep S-curve (more crushed dark balls to black)
  lift: 0.0, // raises the black point (display space): 0 keeps blacks deep
  shadowTint: [0.985, 1.0, 1.02],
  highlightTint: [1.02, 1.0, 0.975],
  clarity: 0.12, // midtone punch: extra contrast around mid-grey only
  gain: 1.0, // exposure into the Neutral curve (ACES carried a hidden 1/0.6 boost and darker mids)
};

const f = (v) => (Number.isInteger(v) ? `${v}.0` : `${v}`);
const v3 = (a) => `vec3( ${a.map(f).join(', ')} )`;

let installed = false;

export function installGrading(g = GRADE) {
  const chunk = THREE.ShaderChunk.tonemapping_pars_fragment;
  const stub = 'vec3 CustomToneMapping( vec3 color ) { return color; }';
  if (installed || !chunk.includes(stub)) return installed;
  const graded = `
// Khronos PBR Neutral tone mapping (KhronosGroup/ToneMapping, Apache-2.0)
vec3 PbrNeutral( vec3 color ) {
	const float startCompression = 0.76;
	const float desaturation = 0.15;
	float x = min( color.r, min( color.g, color.b ) );
	float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
	color -= offset;
	float peak = max( color.r, max( color.g, color.b ) );
	if ( peak < startCompression ) return color;
	const float d = 1.0 - startCompression;
	float newPeak = 1.0 - d * d / ( peak + d - startCompression );
	color *= newPeak / peak;
	float g = 1.0 - 1.0 / ( desaturation * ( peak - newPeak ) + 1.0 );
	return mix( color, vec3( newPeak ), g );
}

vec3 CustomToneMapping( vec3 color ) {
	vec3 c = PbrNeutral( color * toneMappingExposure * ${f(g.gain)} );
	float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
	c = mix( vec3( l ), c, ${f(g.saturation)} );
	c *= mix( ${v3(g.shadowTint)}, ${v3(g.highlightTint)}, smoothstep( 0.02, 0.6, l ) );
	vec3 d = pow( clamp( c, 0.0, 1.0 ), vec3( 0.4545 ) );
	d = mix( d, d * d * ( 3.0 - 2.0 * d ), ${f(g.contrast)} );
	// clarity: steepen the midtones (where detail lives) without clipping ends
	d += ${f(g.clarity)} * ( d - 0.5 ) * 4.0 * d * ( 1.0 - d ) * ( 1.0 - abs( 2.0 * d - 1.0 ) );
	d = clamp( d, 0.0, 1.0 );
	d = d * ( 1.0 - ${f(g.lift)} ) + ${f(g.lift)};
	return pow( d, vec3( 2.2 ) );
}`;
  THREE.ShaderChunk.tonemapping_pars_fragment = chunk.replace(stub, graded);
  installed = true;
  return true;
}
