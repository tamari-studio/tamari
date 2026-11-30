// The landing page's glass (glass.js on the Tamari site), held still: the same fragment shader,
// drawn once on the main thread behind the sign-in and waiting screens. No drift, no scroll, no
// worker. Keep FRAG in step with the page's copy when the page's glass changes.

export const VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}'

export const FRAG = `
precision highp float;
uniform vec2 u_size;    // canvas, CSS px
uniform float u_px;     // device px per CSS px
uniform vec4 u_view;    // where the art's origin sits (CSS px), its scale, and 1 or -1 to mirror it
uniform vec4 u_look;    // seam strength, 1 = hero field / 0 = floating on the page, tilt (radians), depth of colour
uniform float u_time;
uniform float u_part;   // 0 = the forms rest in the fold, 1 = drawn apart (the scroll, see below)
uniform vec3 c_ground, c_mist, c_sky, c_core, c_deep;
uniform vec3 u_prism[6];

// A box with four corner radii: bottom right, top right, bottom left, top left (y points down).
float box(vec2 p, vec2 b, vec4 r) {
  r.xy = p.x > 0. ? r.xy : r.zw;
  r.x = p.y > 0. ? r.x : r.y;
  vec2 q = abs(p) - b + r.x;
  return min(max(q.x, q.y), 0.) + length(max(q, 0.)) - r.x;
}
vec2 turn(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x + s * p.y, c * p.y - s * p.x); }

// The three forms, in art units (CSS px at scale 1). A hangs from above, B is
// the body with the saturated shoulder, C leans across B from below. Each
// drifts a few px on its own slow clock, and the scroll draws the three apart
// (A up and out, B down and in, C down and out), so the seam goes out as they part.
vec2 sway(float k) { return vec2(sin(u_time * .11 + k * 2.1), cos(u_time * .083 + k * 1.3)) * 5.; }
float formA(vec2 p) { p -= sway(1.) + u_part * vec2(-60., -110.); return box(p - vec2(-140., -420.), vec2(470., 380.), vec4(96., 96., 96., 96.)); }
float formB(vec2 p) { p -= sway(2.) + u_part * vec2(50., 70.); return box(p - vec2(84., 420.), vec2(250., 452.), vec4(60., 96., 60., 150.)); }
float smax(float a, float b, float k) { float h = max(k - abs(a - b), 0.) / k; return max(a, b) + h * h * k * .25; }
float formC(vec2 p) {
  p -= sway(3.) + u_part * vec2(-110., 90.);
  float top = dot(p - vec2(-60., 470.), vec2(.60, -.80)); // the long edge, falling to the right
  return smax(smax(-210. - p.x, top, 190.), p.x - 430., 260.);
}

float e;        // half a device pixel, in art units
vec2 light;     // points at the lit side (down and right)
vec2 at;        // where we are looking, bent by each form on the way down
vec3 mul, add;  // what is behind comes out as behind * mul + add
float shade;    // how much the forms above darken the next one

float line(float d, float w) { float x = d / (w + e); return exp(-x * x); }

// One form: d is its distance field at 'at', n the outward normal, pres how
// present it is here (forms dissolve into the light where they leave the fold),
// and depth how near its dark shoulder we are (smooth, so no crease shows
// where the normal turns over inside the form).
void form(float d, vec2 n, float pres, float body, float depth) {
  float cov = pres * smoothstep(e, -e, d);
  float inside = max(-d, 0.);
  float lit = dot(n, light);
  float dark = smoothstep(-.15, .9, -lit); // edges that face away from the light
  float bright = smoothstep(-.1, .95, lit);

  // The fold: a form lying under another is deepest where they meet.
  mul *= mix(vec3(1.), mix(c_core, c_deep, .28), shade * cov * u_look.w);
  // Thickness: saturated just inside a dark edge, draining away inward.
  float band = .5 * dark * exp(-inside / 30.) + .78 * depth;
  vec3 tint = mix(vec3(1.), mix(c_core, c_sky, .25), body * cov * band * u_look.w);
  // A veil of white further in, so the far side of a form goes to light.
  float veil = cov * (mix(.3, .08, body) + .42 * (1. - exp(-inside / 240.)) + (1. - body) * .45 * exp(-inside / 40.)) * (1. - .6 * min(band, 1.));

  // Rims. The outer one is hair-thin in the dark and flares toward the light;
  // the inner one (the far wall of the glass) drifts away from it and back.
  float w1 = mix(.45, 1.5, bright);
  float gap = 5. + 13. * (.5 + .5 * sin(atan(n.y, n.x) * 2. + 1.1)) * (.35 + .65 * bright);
  float rim = (.3 + .7 * bright) * line(d, w1)
            + (.1 + .5 * bright) * line(d + gap, w1 * .8) * step(d, 0.)
            + .28 * bright * bright * exp(-abs(d) / 4.)
            + .22 * dark * exp(-abs(d + 1.5) / 2.2) * step(d, 0.);
  rim *= pres;

  add += mul * (veil + rim * (1. - veil));
  mul *= tint * (1. - veil) * (1. - rim);
  // What this form does to the one below it, just outside its edge.
  shade = max(shade * (1. - cov), pres * step(0., d) * exp(-d / 46.) * (.35 + .65 * bright));
  // Refraction: a steep bend at the bevel, a shallow one across the body.
  at -= n * cov * (26. * exp(-inside / 14.) + 20. * exp(-inside / 42.) * (1. - exp(-inside / 24.)));
}

vec3 prism(float t) {
  t = clamp(t, 0., 1.) * 5.;
  vec3 c = u_prism[0];
  c = mix(c, u_prism[1], clamp(t, 0., 1.));
  c = mix(c, u_prism[2], clamp(t - 1., 0., 1.));
  c = mix(c, u_prism[3], clamp(t - 2., 0., 1.));
  c = mix(c, u_prism[4], clamp(t - 3., 0., 1.));
  c = mix(c, u_prism[5], clamp(t - 4., 0., 1.));
  return c;
}

// The light behind the glass. In the hero it fills the canvas: periwinkle from
// the upper right, draining to the page colour lower left and at the foot.
vec3 field(vec2 p, vec2 q) {
  if (u_look.y > .5) {
    vec2 uv = p / u_size;
    float t = smoothstep(.1, 1.15, .62 * uv.x + .52 * (1. - uv.y));
    vec3 c = mix(mix(c_ground, c_mist, smoothstep(0., .5, t)), mix(c_sky, c_mist, .3), smoothstep(.45, 1., t));
    c = mix(c, c_sky, .5 * exp(-dot(q - vec2(140., 60.), q - vec2(140., 60.)) / 2.2e5));
    return mix(c, c_ground, smoothstep(.62, .98, uv.y));
  }
  float haze = exp(-dot(q - vec2(60., 140.), q - vec2(60., 140.)) / 7e4);
  return mix(c_ground, mix(c_sky, c_mist, .5), .55 * haze * u_look.w);
}

#define NORMAL(f, p) normalize(vec2(f(p + vec2(1., 0.)) - f(p - vec2(1., 0.)), f(p + vec2(0., 1.)) - f(p - vec2(0., 1.))) + 1e-5)

void main() {
  vec2 p = vec2(gl_FragCoord.x, u_size.y * u_px - gl_FragCoord.y) / u_px;
  vec2 q = turn((p - u_view.xy) / u_view.z * vec2(u_view.w, 1.), u_look.z);
  e = .5 / (u_px * u_view.z);
  float wob = .12 * sin(u_time * .06);
  light = normalize(vec2(.62 + wob, .78 - wob));
  at = q; mul = vec3(1.); add = vec3(0.); shade = 0.;

  // Where each form is present. A dissolves to the left of the fold and B to
  // its right, so no form closes into a tile; all of them leave at the foot of
  // the hero and at the edge of a floating canvas.
  vec2 uv = p / u_size;
  float here = u_look.y > .5 ? smoothstep(.98, .7, uv.y)
    : smoothstep(0., .25, uv.x) * smoothstep(1., .75, uv.x) * smoothstep(0., .25, uv.y) * smoothstep(1., .65, uv.y);
  float presA = here * smoothstep(-270., -40., q.x) * smoothstep(-640., -260., q.y);
  float presC = here;
  float presB = here * (1. - .8 * smoothstep(120., 330., q.x));
  float dA = formA(at); form(dA, NORMAL(formA, at), presA, .5, 0.);
  float dC = formC(at); form(dC, NORMAL(formC, at), presC, .25, exp(-max(dot(at - vec2(-210., 440.), light), 0.) / 200.));
  float dB = formB(at); form(dB, NORMAL(formB, at), presB, 1., exp(-max(dot(at - vec2(-166., -32.), light), 0.) / 310.));

  // Back to canvas px for the field.
  vec2 back = turn(at, -u_look.z) * vec2(u_view.w, 1.) * u_view.z + u_view.xy;
  vec3 c = field(back, at) * mul + add;

  // The seam: where A lies on B's shoulder the gap between them splits the
  // light. A wedge in the gap, thinning to a line along B's edge.
  if (u_look.x > 0.) {
    float a0 = formA(q), b0 = formB(q);
    vec2 f = q - vec2(-70., -6.);
    float along = clamp(.5 + (f.x * .8 - f.y * .6) / 520., 0., 1.);
    float reach = exp(-dot(f, f) / 5.2e4);
    float wedge = smoothstep(-1., 1.5, a0) * smoothstep(-1., 1.5, b0) * exp(-(a0 + b0) / 9.);
    float thread = line(b0 - 1., 1.1) + .35 * exp(-abs(b0) / 9.);
    float k = u_look.x * reach * clamp(wedge + thread * smoothstep(.0, .25, along) * smoothstep(1., .6, along), 0., 1.);
    float across = clamp(a0 / (a0 + b0 + 1e-3), 0., 1.);
    c = mix(c, prism((along - .22) * 1.2 + across * .15), k * .9);
  }

  // Floating canvases fade to nothing at their own edge.
  float alpha = u_look.y > .5 ? 1. : smoothstep(0., .5, here);
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 255.;
  gl_FragColor = vec4(c * alpha, alpha);
}`

// The page's four prism colours (brand.js), the one rainbow accent: the seam where two forms meet.
export const PRISM = ['#e5484d', '#f2c230', '#4f7df0', '#8b5cf6']

// The moment the page opens on (glass.js `clock`), so the still matches its first frame.
export const STILL_TIME = 40

export function rgb(hex: string): [number, number, number] {
  const h = hex.trim().replace('#', '')
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number]
}

// The four prism colours with orange and green put back between them, as the page does (a straight
// mix of yellow and blue would pass through grey). Six colours for u_prism[6].
export function spectrum(prism: string[] = PRISM): number[] {
  const [a, b, c, d] = prism.map(rgb)
  const orange = a.map((v, i) => (v + b[i]) / 2)
  const green = [Math.min(b[0], c[0]) * 0.9, Math.max(b[1], c[1]) * 0.98, (b[2] + c[2]) / 2]
  return [a, orange, b, green, c, d].flat()
}

export type Rect = { left: number; top: number; width: number; height: number }

// Where the art's origin (the corner of the fold) sits in the canvas, and its scale. The page hangs
// it on the demo window; here it hangs on the card, so the card rests in the fold at any width and
// the seam lights its top left corner. Same numbers as the page's hero placement.
export function placeGlass(canvas: Rect, card: Rect, viewportWidth: number) {
  const x = card.left - canvas.left
  const y = card.top - canvas.top
  return viewportWidth > 900 ? { x: x + 12, y, scale: 1 } : { x: x + 20 + 166 * 0.7, y: y - 44 + 32 * 0.7, scale: 0.7 }
}

// Device pixels per CSS pixel: capped at 2, and lower on very large canvases (the page's limits).
export function pixelRatio(width: number, height: number, dpr: number) {
  return Math.max(0.5, Math.min(dpr || 1, 2, Math.sqrt(2.6e6 / Math.max(1, width * height))))
}
