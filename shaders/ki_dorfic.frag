#version 300 es
// Ki.OS DORFic: a remix of "Aero" by ksin (https://glslop.com/shader/ouvhejvw, CC0-1.0 / public domain).
// Kept from the original: the whole glass tangle (rings, crumpled sheets, needles, shards, band),
// the refract-through-the-body optics, dispersion, the wrinkle, thin-film bubbles and the lens.
// Remixed toward DORFic (white space, grey infrastructure, hard daylight, orange accents, rigid geometry):
//   - world: the meadow and blue sky become a white concrete plane with a technical grid, an
//     orange route line to the vanishing point (a pulse runs along it) and orange side rails,
//     a grey skyline of slabs on the horizon, and a pale warm daylight sky with a hard white sun
//   - glass: Beer's law flipped to amber, so thin shards stay clear and thick lenses go Ki orange
//   - band: anodised Ki-orange metal instead of glass
//   - motion: on top of the original drift, the tangle snaps a step round every 6 s (rigid,
//     on a beat), and every 10 s it bursts apart and snaps back together (the original's shatter)
//   - lens and motes: white daylight flare, white and orange sparks instead of pollen
// Ported from ISF (GLSL ES 1.00) to WebGL2; the ISF sliders are constants below.
precision highp float;
uniform vec2 uRes;   // canvas size in pixels
uniform vec4 uA;     // x = time in seconds
out vec4 fragColor;

const vec3 KI = vec3(0.898, 0.408, 0.149);   // Ki.OS orange #E56826
const float uSpeed = 1.0, uSpin = 1.0, uTwist = 1.0, uBlades = 1.0, uSpikes = 1.0, uBand = 1.0;
const float uMirror = 1.0, uIOR = 1.45, uChroma = 1.2, uGloss = 1.0, uTint = 1.0, uThick = 1.0;
const float uRipple = 1.0, uBubbles = 0.8, uBubSize = 1.0, uFilm = 1.0, uSun = 1.0, uFlare = 0.7;
const float uRays = 0.35, uDust = 0.8, uClouds = 1.0, uBillow = 1.0, uGrass = 1.0, uWind = 1.0;
const float uHaze = 1.0, uOrbit = 0.0, uZoom = 1.0, uBloom = 0.7, uHue = 0.0, uSat = 1.08;
const float uContrast = 1.1, uExposure = 1.0, uVignette = 0.22;
const float uPixel = 0.0, uBits = 0.0, uDither = 0.0, uScan = 0.0, uCurve = 0.0, uGrain = 0.0;
float uShatter;   // driven by the burst in main()

#define TAU 6.28318530718

float gMat;              // band blend weight, set inside map()
vec3  gSun;              // sun direction, built from a SCREEN position in mainImage
float T;                 // uA.x * uSpeed: the only clock anything below reads

vec3 hueSat(vec3 c, float s){
    return mix(vec3(dot(c, vec3(0.299, 0.587, 0.114))), c, s);
}

// Rodrigues rotation about the grey axis — a hue spin that leaves
// luminance alone, so the whole palette can slide to teal/violet/sunset
// without the image getting darker or lighter.
vec3 hueRot(vec3 c, float a){
    vec3 k = vec3(0.57735027);
    float ca = cos(a), sa = sin(a);
    return c * ca + cross(k, c) * sa + k * dot(k, c) * (1.0 - ca);
}

float hash11(float n){ return fract(sin(n * 127.1) * 43758.5453); }

float hash21(vec2 p){
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
}

float noise2(vec2 p){
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i),              hash21(i + vec2(1.0, 0.0)), f.x),
               mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}

// env() is the hottest function in the shader — a single glass hit calls
// it five times — and fbm2 is most of env. Three octaves rather than
// four: the fourth carried 1/8 amplitude at a frequency the haze and
// blur swallow anyway. Renormalised to the old 0.9375 sum so every
// threshold tuned against it still lands in the same place.
float fbm2(vec2 p){
    float a = 0.5, s = 0.0;
    for (int i = 0; i < 3; i++){
        s += a * noise2(p);
        p = p * 2.07 + vec2(1.7, 9.2);
        a *= 0.5;
    }
    return s * 1.0714;
}

// broad, low-frequency terms don't need the full stack
float fbm2lo(vec2 p){
    return (noise2(p) * 0.5 + noise2(p * 2.07 + vec2(1.7, 9.2)) * 0.25) * 1.25;
}

mat2 rot(float a){ float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

// Recursive Bayer threshold. GLSL ES 1.00 has no bitwise ops and no
// array literals, so the usual bit-interleave table is out — this builds
// the 8x8 matrix from the 2x2 base by the same recursion, using nothing
// but floor and fract. Returns [0,1).
float bayer2(vec2 a){ a = floor(a); return fract(a.x * 0.5 + a.y * a.y * 0.75); }
float bayer4(vec2 a){ return bayer2(a * 0.5) * 0.25 + bayer2(a); }
float bayer8(vec2 a){ return bayer4(a * 0.5) * 0.25 + bayer2(a); }

float smin(float a, float b, float k){
    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
}

// ---- the environment ---------------------------------------------
// Everything the glass reflects and refracts is this function, and a
// single glass hit calls it five times, so it stays cheap: one fbm
// for cloud, two for the field.
// the floor's paint: white concrete slabs, a fine grey grid, steel seams, an orange
// route down the middle with a pulse travelling along it, and orange side rails
vec3 floorPaint(vec2 g, float lod){
    vec3 c = vec3(0.95, 0.945, 0.93);
    vec2 slab = floor(g / 2.0);
    c *= 0.97 + 0.03 * mod(slab.x + slab.y, 2.0);
    vec2 f1 = abs(fract(g * 2.0) - 0.5);
    c = mix(c, vec3(0.74, 0.76, 0.79), max(smoothstep(0.035, 0.0, f1.x), smoothstep(0.035, 0.0, f1.y)) * lod * 0.5);
    vec2 f2 = abs(fract(g / 2.0) - 0.5);
    c = mix(c, vec3(0.50, 0.53, 0.57), max(smoothstep(0.014, 0.0, f2.x), smoothstep(0.014, 0.0, f2.y)) * lod * 0.6);
    float ph = fract(g.y * 0.08 + T * 0.35);
    float pulse = smoothstep(0.0, 0.06, ph) * smoothstep(0.3, 0.08, ph);
    c = mix(c, KI * (1.0 + 0.5 * pulse), smoothstep(0.10, 0.075, abs(g.x - 0.3)));
    c = mix(c, KI, smoothstep(0.025, 0.0, abs(abs(g.x - 0.3) - 1.9)) * lod);
    return c;
}

vec3 env(vec3 rd){
    vec3 c;
    if (rd.y > 0.0){
        // daylight: warm white at the horizon, a clean pale grey-blue overhead
        float h = pow(clamp(rd.y, 0.0, 1.0), 0.5);
        c = mix(vec3(0.98, 0.965, 0.94), vec3(0.74, 0.80, 0.88), h);

        // the original's billowing cumulus, kept, shaded grey in the bellies so they read on white
        vec2 sp = rd.xz / max(rd.y, 0.05) * 0.40 + vec2(T * 0.028, T * 0.011);
        sp += uBillow * 0.30 * vec2(sin(sp.y * 0.68 + T * 0.17), cos(sp.x * 0.61 - T * 0.13));
        float cl = fbm2(sp * 1.10);
        float edge = smoothstep(0.45, 0.61, cl) * smoothstep(0.015, 0.13, rd.y);
        c = mix(c, mix(vec3(0.84, 0.86, 0.90), vec3(1.0), smoothstep(0.55, 0.85, cl)), edge * 0.85 * uClouds);

        // skyline: grey slabs of mixed heights, two lit faces each, thin window bands,
        // the odd orange stripe
        float az = atan(rd.x, rd.z);
        float cell = floor(az * 10.0);
        float bh = 0.02 + 0.10 * hash11(cell * 1.7 + 0.3) * hash11(cell + 3.1);
        if (hash11(cell + 7.7) > 0.2 && rd.y < bh){
            float face = step(0.45 + 0.25 * hash11(cell + 1.3), fract(az * 10.0));
            vec3 b = mix(vec3(0.80, 0.82, 0.85), vec3(0.90, 0.91, 0.93), face);
            b *= 1.0 - 0.07 * step(0.42, abs(fract(rd.y * 110.0) - 0.5));
            if (hash11(cell + 9.1) > 0.75 && abs(rd.y - bh * 0.72) < 0.0035) b = KI;
            c = mix(c, b, smoothstep(0.0, 0.004, rd.y) * 0.95 + 0.05);
        }

        // the sun: hard and white
        float sd = max(dot(rd, gSun), 0.0);
        c += vec3(1.00, 0.99, 0.96) * pow(sd, 900.0) * 30.0 * uSun;
        c += vec3(1.00, 0.97, 0.92) * pow(sd, 110.0) * 1.6 * uSun;
        c += vec3(1.00, 0.96, 0.90) * pow(sd, 34.0)  * 0.12 * uSun;
    } else {
        // the white concrete plane
        float t = -0.95 / min(rd.y, -0.004);
        vec2 g = rd.xz * t;
        float lod = exp(-t * 0.045);
        vec3 fl = floorPaint(g, lod);
        // polished: a streak of sun on the floor
        float sheen = pow(max(dot(normalize(rd * vec3(1.0, -1.0, 1.0)), gSun), 0.0), 18.0);
        fl += vec3(1.0, 0.97, 0.92) * sheen * 0.25 * uSun;
        float fog = 1.0 - exp(-pow(max(-rd.y, 0.001), 0.80) * 8.0);
        c = mix(vec3(0.93, 0.93, 0.92), fl, mix(1.0, fog, clamp(uHaze, 0.0, 2.0)));
    }
    return c;
}

// ---- the glass tangle --------------------------------------------
float sdTorus(vec3 p, float R, float r){
    return length(vec2(length(p.xz) - R, p.y)) - r;
}

float sdSheet(vec3 p, vec3 b){
    vec3 q = abs(p) - b;
    return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
}

// A tapered needle from the origin along +x: radius falls to nothing at
// the tip, so it comes to a real point instead of the blunt end a box
// gives. Scaled down by 0.8 to stay a safe under-estimate of distance.
float sdSpike(vec3 p, float len, float r0){
    float h = clamp(p.x / len, 0.0, 1.0);
    vec3 q = p - vec3(h * len, 0.0, 0.0);
    return (length(q) - r0 * (1.0 - h) * (1.0 - h)) * 0.8;
}

// NOTE on the rotations below, since they look like obvious hoisting
// candidates: they depend only on time and the loop index, and map()
// runs ~100x per pixel. Both ways of lifting them out were tried and
// both were rejected.
//   - Hoisting into global mat2 ARRAYS indexed by the loop variable
//     measured 27% SLOWER: such an array stops being register-allocated
//     and lowers to indexed scratch memory.
//   - Replacing them with a recurrence (start at the phase, multiply by
//     a constant rot() each step) trades ~64 transcendentals for ~384
//     ALU ops per call. That wins on SwiftShader's CPU path, but a GPU
//     runs sin/cos on the special-function unit at roughly a quarter of
//     the FP32 rate, which makes the trade a net loss on the hardware
//     this actually ships to.
// Left as-is deliberately.
float map(vec3 p){
    float sf = fract(T / 6.0);
    float spin = (T * 0.07 + (floor(T / 6.0) + smoothstep(0.0, 0.2, sf)) * 0.9) * uSpin;   // drift + a rigid step every 6 s
    vec3 q = p;
    q.xz = rot(spin) * q.xz;
    q.xy = rot(spin * 0.63 + 0.4) * q.xy;

    // a slow twist along the vertical, so the ribbons writhe
    float tw = sin(T * 0.19) * 0.42 * uTwist;
    q.xz = rot(q.y * tw) * q.xz;

    float d = 1e9;
    gMat = 0.0;
    float ex = uShatter;              // blows the pieces apart from the core

    // three interlocking rings at different attitudes, blended so the
    // crossings fuse into thick lenses of glass
    for (int i = 0; i < 3; i++){
        float fi = float(i);
        vec3 r = q;
        r.yz = rot(1.05 * fi + 0.5) * r.yz;
        r.xy = rot(2.10 * fi + spin * 0.5) * r.xy;
        float t = sdTorus(r, (0.88 + 0.13 * fi) * (1.0 + 0.55 * ex), 0.042 + 0.014 * fi);
        d = smin(d, t, 0.16 / (1.0 + 2.0 * ex));
    }

    // long bent sheets shooting out past the frame — these are what
    // give the shattered, radiating look
    if (uBlades > 0.01){
        for (int i = 0; i < 5; i++){
            float fi = float(i);
            vec3 r = q;
            r.xz = rot(1.24 * fi + spin * 0.8) * r.xz;
            r.xy = rot(0.62 * fi - 0.35) * r.xy;
            // bend them so they read as warped ribbons, not flat slabs,
            // then crumple them at a higher frequency like blown foil.
            // Every one of these displacements inflates the gradient, so
            // the march step below is held well under 1.
            r.y += sin(r.x * 0.62 + T * 0.26 + fi * 1.7) * 0.16;
            r.z += sin(r.x * 0.41 - T * 0.19 + fi) * 0.22;
            r.y += sin(r.x * 2.60 + T * 0.42 + fi * 2.1) * 0.045;
            r.z += sin(r.x * 5.20 - T * 0.31 + fi) * 0.022;
            r.z += (fi - 2.0) * 0.34 * ex;          // fan them apart
            float b = sdSheet(r, vec3(3.6, 0.006 + 0.004 * fi, 0.10 + 0.05 * fi));
            d = smin(d, b, 0.085);
        }

        // a fan of short shards packed around the core, which is where
        // the reference gets its busy splintered centre
        for (int i = 0; i < 3; i++){
            float fi = float(i);
            vec3 r = q;
            r.xy = rot(0.95 * fi + spin * 1.3) * r.xy;
            r.yz = rot(1.40 * fi + 0.7) * r.yz;
            float s = sdSheet(r - vec3(0.70 + 1.1 * ex, 0.0, 0.0), vec3(0.80, 0.009, 0.20));
            d = smin(d, s, 0.06);
        }
    }

    // Sharp tapered needles firing out between the broad sheets. The
    // blend radius here is tiny (0.03) on purpose — a wide smin would
    // round the tips back off and they would read as more tubes.
    if (uSpikes > 0.01){
        float wob = sin(T * 0.23) * 0.12;
        for (int i = 0; i < 5; i++){
            float fi = float(i);
            vec3 r = q;
            r.xz = rot(2.31 * fi + 0.6 + spin * 1.1) * r.xz;
            r.xy = rot(1.07 * fi - 0.5 + wob) * r.xy;
            float sp2 = sdSpike(r, (1.9 + 0.55 * fi) * (1.0 + 0.5 * ex),
                                0.085 + 0.022 * fi);
            d = smin(d, sp2, 0.03);
        }
    }

    // The wide band sweeping under the knot. It lives in the same
    // twisted space `q` as everything else and is smin-blended in, not
    // min'd — as a hard-edged object in world space it read as a
    // separate prop sitting behind the tangle rather than part of it.
    if (uBand > 0.01){
        vec3 r = q;
        r -= vec3(0.03, -0.40, 0.08);
        r.yz = rot(1.22) * r.yz;
        float ring = sdTorus(r, 0.78 * (1.0 + 0.55 * ex), 0.052);
        // gMat is the band's blend WEIGHT, not a hard id — a hard id
        // would put a visible seam wherever the band fuses into a ring
        const float K = 0.16;
        float h = clamp(0.5 + 0.5 * (ring - d) / K, 0.0, 1.0);
        gMat = max(gMat, 1.0 - h);
        d = smin(d, ring, K);
    }
    return d;
}

// Takes the distance at p rather than re-deriving it — the caller has
// just computed it to decide it was standing on the surface.
vec3 mapN(vec3 p, float d){
    vec2 e = vec2(0.0015, 0.0);
    return normalize(vec3(map(p + e.xyy) - d, map(p + e.yxy) - d, map(p + e.yyx) - d));
}

// A cheap crumple on the normal only — the SDF stays Lipschitz, but
// the surface picks up the rippled, blown-glass detail of the look.
vec3 wrinkle(vec3 p, vec3 n, float amt){
    if (amt < 0.0005) return n;
    float w = T * 0.30;
    vec3 q = p * 6.5;
    vec3 g = vec3(sin(q.y + w)          * cos(q.z * 1.13),
                  sin(q.z * 1.07 + w * 1.3) * cos(q.x * 0.93),
                  sin(q.x * 0.97)       * cos(q.y * 1.11 + w));
    g += 0.45 * vec3(sin(q.y * 2.7 - w), sin(q.z * 2.3 + w), sin(q.x * 2.9));
    g += 0.20 * vec3(sin(q.z * 5.7 + w), sin(q.x * 6.1 - w), sin(q.y * 5.3));
    g -= n * dot(g, n);                  // keep it tangential
    return normalize(n + g * amt);
}

// ---- bubbles ------------------------------------------------------
// Thin soap spheres drifting through, done analytically so their
// silhouettes stay crisp without costing march steps.
//
// These are ADDITIVE, not composited. A soap bubble is a film a few
// hundred nanometres thick: it transmits nearly everything and adds a
// coloured reflection on top. Mixing the scene toward a bubble colour
// (the obvious approach) darkens whatever is behind it, which is what
// made these read as grey shells instead of bubbles.
//
// The colour is real thin-film interference: the optical path through
// the film is `thickness / cos(incidence)`, so it stretches toward the
// rim and the fringes ring the bubble in order after order. Dividing
// that path by per-channel wavelengths gives the soap-film spectrum for
// free — no palette needed.
vec3 bubbles(vec3 ro, vec3 rd, float tMax, inout float cover){
    vec3 acc = vec3(0.0);
    for (int i = 0; i < 12; i++){
        if (cover > 0.97) break;          // nothing behind will show through
        float fi = float(i);
        float h1 = hash11(fi * 3.17 + 1.3);
        float h2 = hash11(fi * 7.71 + 5.9);
        float h3 = hash11(fi * 11.3 + 2.2);
        // Each bubble runs a 0..1 life. It swells from nothing, holds,
        // and shrinks away again — recycling it at full size made them
        // pop into frame out of nowhere. Rates differ per bubble, so
        // they don't breathe in sync.
        float life = fract(h2 + T * (0.02 + 0.04 * h1));
        float grow = smoothstep(0.0, 0.34, life) * smoothstep(1.0, 0.90, life);
        float rad = (0.06 + 0.20 * h3) * max(uBubSize, 0.05) * grow;
        vec3 c = vec3((h1 - 0.5) * 5.6, -0.7 + life * 3.0,
                      (h2 - 0.5) * 3.6 - 0.4);
        c.x += sin(T * 0.4 + h1 * TAU) * 0.22;

        vec3 oc = ro - c;
        float b = dot(oc, rd);
        float disc = b * b - (dot(oc, oc) - rad * rad);
        if (disc > 0.0 && rad > 0.002){   // rad guard: n divides by it below
            float tb = -b - sqrt(disc);
            if (tb > 0.05 && tb < tMax){
                vec3 hp = ro + rd * tb;
                vec3 n = (hp - c) / rad;
                float cosI = max(dot(n, -rd), 0.0);
                float fres = pow(1.0 - cosI, 4.0);

                // film thickness: drains toward the top under gravity,
                // and breathes as the bubble wobbles
                float th = (0.60 + 1.05 * h2) * max(uFilm, 0.0);
                th *= 1.0 - 0.38 * n.y;
                th += 0.22 * sin(T * 0.6 + h1 * TAU + hp.y * 6.0);
                float opd = max(th, 0.05) / max(cosI, 0.18);
                vec3 iri = 0.55 + 0.45 * cos(TAU * (opd / vec3(0.66, 0.55, 0.46) + h1));
                // high-order fringes crowd together at the rim and alias
                // into a jagged target pattern — real ones desaturate to
                // white there anyway, so wash them out
                iri = mix(iri, vec3(0.98), smoothstep(7.0, 18.0, opd / 0.55));
                iri = mix(iri, iri * vec3(1.15, 0.85, 0.6), 0.5);

                // a film reflects a little face-on and nearly everything
                // at the rim
                float k = 0.20 + 0.80 * fres;
                vec3 refl = env(reflect(rd, n));
                vec3 glow = refl * iri * k * 2.4;
                // A pure reflection term leaves the middle of a big
                // bubble showing only dim reflected grass. The film has
                // to carry its own colour so the whole disc stays lit.
                glow += iri * (0.16 + 0.55 * fres);
                glow += iri * pow(fres, 1.5) * 0.60;                 // coloured rim
                glow += vec3(1.0) * pow(max(dot(reflect(rd, n), gSun), 0.0), 300.0) * 7.0;

                acc += glow * uBubbles * (1.0 - cover);
                // barely occludes — just enough to feel like a surface
                cover = clamp(cover + k * 0.14 * uBubbles, 0.0, 1.0);
            }
        }
    }
    return acc;
}

// ---- floating pollen ----------------------------------------------
// Layered screen-space motes with parallax — the drifting specks that
// every Frutiger Aero wallpaper had. Cheap: a jittered lattice per layer.
float pollen(vec2 uv, float tm){
    float s = 0.0;
    for (int i = 0; i < 3; i++){
        float fi = float(i);
        float sc = 7.0 + fi * 6.5;
        vec2 q = uv * sc + vec2(tm * (0.05 + 0.03 * fi), -tm * (0.09 + 0.05 * fi)) + fi * 13.7;
        vec2 cell = floor(q);
        vec2 f = fract(q) - 0.5;
        float h = hash21(cell + fi * 31.0);
        if (h > 0.84){
            vec2 o = (vec2(hash21(cell + 1.7), hash21(cell + 7.3)) - 0.5) * 0.62;
            float d = length(f - o) * sc;
            // twinkle stays strictly positive — a term that dips negative
            // would stamp black dots instead of sparkles
            float tw = 0.45 + 0.55 * (0.5 + 0.5 * sin(tm * 2.2 + h * 40.0));
            s += smoothstep(0.42, 0.0, d) * tw / (1.0 + fi);
        }
    }
    return s;
}

void main(){
    vec2 res = uRes;
    vec2 fragCoord = gl_FragCoord.xy;
    T = uA.x * uSpeed;
    // burst: every 10 s the tangle blows apart (the original shatter) and snaps back together
    float bt = mod(T, 10.0);
    uShatter = 0.55 * smoothstep(0.0, 0.25, bt) * (1.0 - smoothstep(1.1, 1.8, bt));

    // ---- retro screen geometry, applied BEFORE the ray is built -----
    // Curvature and pixelation have to bend/quantise the sampling
    // coordinate, not the finished image — done as a post pass they
    // would just smear an already-rendered frame.
    vec2 scr = (fragCoord / res - 0.5) * 2.0;      // -1..1, kept for the bezel mask
    vec2 fc = fragCoord;
    if (uCurve > 0.001){
        vec2 w = scr * (1.0 + uCurve * 0.30 * dot(scr, scr));
        fc = (w * 0.5 + 0.5) * res;
    }
    if (uPixel > 0.001){
        float px = mix(1.0, 16.0, clamp(uPixel, 0.0, 1.0));
        fc = (floor(fc / px) + 0.5) * px;
    }

    vec2 uv = (fc - 0.5 * res) / res.y;

    // ---- camera: wide and close, so the shards run off every edge --
    float portrait = clamp(res.y / res.x - 1.0, 0.0, 1.2);
    vec3 ro = vec3(0.55, 0.38, 2.80 + 0.5 * portrait);   // reads in both 16:9 and the square poster
    vec3 ta = vec3(0.22, 0.15, 0.0);
    const float FOV = 0.95;                    // smaller = wider

    // The sun is authored as a SCREEN position in the HOME camera, then
    // frozen into a world direction. That gets the composition right
    // without hand-guessing a world vector (the camera basis mirrors
    // world -x, so hand-authoring puts the sun on the wrong side), and
    // it stays put in the world once the camera starts orbiting.
    {
        vec3 f0 = normalize(ta - ro);
        vec3 r0 = normalize(cross(vec3(0.0, 1.0, 0.0), f0));
        vec3 u0 = cross(f0, r0);
        vec2 sunUV = vec2(-0.46, 0.130);
        gSun = normalize(sunUV.x * r0 + sunUV.y * u0 + FOV * f0);
    }

    // orbit and dolly
    float orb = T * 0.09 * uOrbit;
    ro.xz = rot(orb) * ro.xz;
    ta.xz = rot(orb) * ta.xz;
    ro = ta + (ro - ta) / max(uZoom, 0.15);

    vec3 fw = normalize(ta - ro);
    vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), fw));
    vec3 up = cross(fw, rt);
    vec3 rd = normalize(uv.x * rt + uv.y * up + FOV * fw);

    // where the sun lands on screen for THIS camera — the flare has to
    // track it, not the authored home position
    float sunZ = dot(gSun, fw);
    vec2 sunUV = vec2(dot(gSun, rt), dot(gSun, up)) * (FOV / max(sunZ, 0.05));
    float sunOn = smoothstep(0.02, 0.18, sunZ);

    vec3 col = env(rd);

    // ---- march the tangle ----
    // Everything lives inside a sphere at the origin, so the far cutoff
    // is where the ray leaves that sphere rather than a fixed 13 units.
    // The camera sits inside it, so this culls no rays outright — what
    // it buys is that rays which miss the geometry stop roughly half as
    // far out, and those are most of the frame.
    float bR = 4.4 + 2.4 * uShatter;
    float bProj = -dot(ro, rd);
    float bDisc = bProj * bProj - (dot(ro, ro) - bR * bR);
    float tExit = bDisc > 0.0 ? min(bProj + sqrt(bDisc), 13.0) : 0.0;

    float t = 0.02;
    float hit = 0.0;
    float mat = 0.0;
    float dHit = 0.0;
    for (int i = 0; i < 110; i++){
        vec3 p = ro + rd * t;
        float d = map(p);
        if (d < 0.0010 + 0.0008 * t){ hit = 1.0; mat = gMat; dHit = d; break; }
        t += d * 0.68;                    // the sheet crumple inflates the gradient
        if (t > tExit) break;
    }

    if (hit > 0.5){
        vec3 p = ro + rd * t;
        vec3 n = mapN(p, dHit);
        n = wrinkle(p, n, 0.085 * uRipple);
        float fres = 0.03 + 0.97 * pow(1.0 - max(dot(n, -rd), 0.0), 5.0);
        vec3 refl = env(reflect(rd, n));

        {
            // The camera looks slightly down, so most of what refracts
            // through is field. Keeping a real floor under the
            // reflection is what stops the glass reading as green jelly.
            float rw = clamp(fres + 0.42 * uGloss, 0.0, 1.0);
            col = refl;

            // Once that floor plus fresnel saturates the mix, the
            // transmitted colour contributes literally nothing — so skip
            // the whole interior march for those pixels. It is the most
            // expensive branch in the shader and at grazing angles it is
            // pure waste.
            if (rw < 0.998){
            // ---- real glass: in, through, and back out -------------
            float ior = max(uIOR, 1.02);
            vec3 rin = refract(rd, n, 1.0 / ior);

            // march the inside of the body to find where we come out
            float ti = 0.010;
            for (int i = 0; i < 24; i++){
                float d = -map(p + rin * ti);   // negative outside -> we're in
                if (d < 0.0020) break;
                ti += max(d * 0.68, 0.006);
                if (ti > 3.2) break;
            }
            vec3 p2 = p + rin * ti;
            vec3 n2 = -mapN(p2, map(p2));
            n2 = wrinkle(p2, n2, 0.075 * uRipple);

            // exit, split per channel so thick parts fringe like real
            // dispersion; total internal reflection folds back to the
            // mirror direction, which is where the busy interior detail
            // in this look actually comes from
            float cd = 0.030 * uChroma;
            vec3 oG = refract(rin, n2, ior);
            if (dot(oG, oG) < 0.0001) oG = reflect(rin, n2);

            vec3 refr;
            if (cd > 0.0005){
                vec3 oR = refract(rin, n2, ior - cd);
                vec3 oB = refract(rin, n2, ior + cd);
                if (dot(oR, oR) < 0.0001) oR = reflect(rin, n2);
                if (dot(oB, oB) < 0.0001) oB = reflect(rin, n2);
                refr = vec3(env(oR).r, env(oG).g, env(oB).b);
            } else {
                refr = env(oG);          // no dispersion -> one lookup, not three
            }

            // Beer's law through the body: red goes first and green
            // follows, so thin shards stay water-clear while thick
            // lenses drive down to that deep aqua-blue
            vec3 absorb = vec3(0.03, 0.42, 1.15) * uThick * uTint;   // blue goes first: thick lenses turn Ki orange
            refr *= exp(-absorb * ti * 3.2);
            // Beer alone leaves the razor-thin sheets colourless, so
            // they transmit raw field and read as olive plastic. A flat
            // surface cast on top is what keeps every shard in the blue.
            // Kill red, keep green, lift blue. Scaling green down too
            // (the obvious "make it blue" move) just turns transmitted
            // field into khaki instead of clean green.
            refr *= mix(vec3(1.0), vec3(1.10, 0.86, 0.66), 0.55 * clamp(uTint, 0.0, 2.0));

            col = mix(refr, refl, rw);
            }

            // the hot clip of sun off the surface
            float spec = pow(max(dot(reflect(rd, n), gSun), 0.0), 320.0);
            col += vec3(1.0, 0.98, 0.93) * spec * 15.0 * uGloss * uSun;
            float spec2 = pow(max(dot(reflect(rd, n), gSun), 0.0), 26.0);
            col += vec3(1.0, 0.96, 0.9) * spec2 * 0.45 * uGloss;
            // a cool sheen along the grazing edges
            // on white, a bright rim vanishes: grazing edges go a little darker and warmer, which draws the shapes
            col = mix(col, vec3(0.52, 0.36, 0.26), pow(fres, 1.5) * 0.35 * uGloss);
        }

        // The band can be dialled back toward chrome. Everything is
        // shaded as glass first and then lerped, using `mat` as a smooth
        // weight, so there is no material seam where it fuses in.
        float mm = clamp(mat * uMirror, 0.0, 1.0);
        if (mm > 0.001){
            vec3 chrome = mix(refl, vec3(1.0), 0.25) * KI * 1.15;
            chrome += vec3(1.0, 0.95, 0.85) *
                      pow(max(dot(reflect(rd, n), gSun), 0.0), 500.0) * 9.0 * uSun;
            chrome *= 0.75 + 0.45 * fres;
            col = mix(col, chrome, mm);
        }
    }

    // ---- bubbles in front of everything solid ----
    // additive: the film barely dims what is behind it and lays its own
    // interference colour on top
    float cover = 0.0;
    vec3 bub = bubbles(ro, rd, hit > 0.5 ? t : 9.0, cover);
    col = col * (1.0 - 0.12 * cover) + bub;

    // ---- lens: anamorphic streak and ghosts, over the whole frame --
    float sd = max(dot(rd, gSun), 0.0);
    col += vec3(1.0, 0.95, 0.80) * pow(sd, 3.0) * 0.30 * uBloom * uSun;
    col += vec3(1.0, 0.97, 0.92) * pow(sd, 1.1) * 0.05 * uBloom * uSun;

    // The sun disc itself is often behind a shard, so the flare gets its
    // own screen-space core — without it the streak reads as a stray
    // orange bar instead of light blowing past the lens.
    vec2 fv = uv - sunUV;
    float fv2 = dot(fv, fv);
    float fl = uFlare * uSun * sunOn;
    col += vec3(1.0, 0.99, 0.96) * exp(-fv2 * 900.0) * 2.60 * fl;
    col += vec3(1.0, 0.97, 0.90) * exp(-fv2 *  45.0) * 0.45 * fl;

    float streak = pow(max(1.0 - abs(fv.y) * 30.0, 0.0), 2.0) * exp(-abs(fv.x) * 2.0);
    col += vec3(1.0, 0.98, 0.93) * streak * 1.30 * fl;
    float streak2 = pow(max(1.0 - abs(fv.y) * 8.0, 0.0), 3.0) * exp(-abs(fv.x) * 2.6);
    col += vec3(0.90, 0.95, 1.00) * streak2 * 0.16 * fl;

    for (int i = 0; i < 3; i++){
        float k = 0.42 + 0.55 * float(i);
        vec2 gp = mix(sunUV, -sunUV * 0.85, k);
        float gr = 0.055 + 0.045 * float(i);
        float gv = smoothstep(gr, gr * 0.25, length(uv - gp));
        col += vec3(0.55 + 0.45 * hash11(float(i) + 0.3),
                    0.80, 1.05 - 0.30 * hash11(float(i) + 7.1)) * gv * 0.10 * fl;
    }

    // ---- crepuscular rays fanning off the sun ----
    if (uRays > 0.001){
        float ra = atan(fv.y, fv.x);
        float rr = length(fv);
        float ray = (0.5 + 0.5 * sin(ra * 13.0 + T * 0.13)) *
                    (0.5 + 0.5 * sin(ra * 23.0 - T * 0.09 + 1.7));
        ray *= exp(-rr * 1.9) * smoothstep(0.015, 0.30, rr);
        col += vec3(1.0, 0.98, 0.94) * ray * 0.55 * uRays * uSun * sunOn;
    }

    // ---- pollen drifting in front of the lens ----
    if (uDust > 0.001){
        float pd = pollen(uv, T);
        // motes near the sun catch far more light
        float lit = 0.45 + 1.55 * exp(-fv2 * 3.0);
        col += mix(vec3(1.0), KI, step(0.5, fract(pd * 7.0))) * pd * lit * 0.30 * uDust;
    }

    // ---- finish: clean, bright, saturated ----
    col *= uExposure;
    col = col / (1.0 + col * 0.22);
    col = hueRot(col, uHue * TAU);
    col = hueSat(col, uSat);
    col = (col - 0.5) * uContrast + 0.5;
    vec2 vc = (fc / res - 0.5) * vec2(res.x / res.y, 1.0);
    col *= 1.0 - uVignette * dot(vc, vc) * 0.8;
    col = pow(max(col, vec3(0.0)), vec3(0.90));

    // ================= retro post — all off by default ==============

    // CRT scanlines + aperture grille. Tied to a fixed line count
    // rather than to pixels, or the spacing changes with resolution and
    // moires against the pixel grid.
    if (uScan > 0.001){
        float sy = fc.y / res.y * 280.0;
        float line = 0.55 + 0.45 * cos(sy * TAU);
        col *= mix(1.0, line, clamp(uScan, 0.0, 1.0));
        float grille = 0.86 + 0.14 * cos(fc.x * TAU / 3.0);
        col *= mix(1.0, grille, clamp(uScan, 0.0, 1.0) * 0.6);
        col *= 1.0 + 0.35 * uScan;              // give back the lost light
    }

    if (uGrain > 0.001){
        float g = hash21(fc + fract(T * 7.0) * 431.0) - 0.5;
        col += g * 0.13 * uGrain;
    }

    // Ordered dither into a reduced palette. The dither offset is
    // applied in LEVEL units before the floor, which is what makes it
    // trade spatial resolution for tonal resolution instead of just
    // laying noise on top.
    if (uDither > 0.001 || uBits > 0.001){
        float lv = mix(48.0, 3.0, clamp(uBits, 0.0, 1.0));
        float b = bayer8(fc) - 0.5;
        col = floor(clamp(col, 0.0, 1.0) * lv + b * uDither + 0.5) / lv;
    }

    // the bezel, masked against the ORIGINAL screen position
    if (uCurve > 0.001){
        vec2 e = abs(scr);
        float m = (1.0 - smoothstep(0.985, 1.015, e.x)) *
                  (1.0 - smoothstep(0.985, 1.015, e.y));
        col *= mix(1.0, m, clamp(uCurve, 0.0, 1.0));
    }

    fragColor = vec4(col, 1.0);
}
