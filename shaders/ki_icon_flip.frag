#version 300 es
// WebGL2 port of ki_icon_flip.glsl (TouchDesigner GLSL TOP). Changes from the TD original:
// TD inputs/outputs swapped for uRes, uAtlasTex and uAtlasH; everything else is unchanged.
precision highp float;
precision highp int;
uniform vec2 uRes;            // canvas size in pixels
uniform sampler2D uAtlasTex;  // icon atlas, premultiplied, flipped on upload
uniform float uAtlasH;        // atlas height in pixels

// ki_icon_flip.glsl -- Ki.OS icon wall: a grid of extruded icons flipping like coins
// Built on the ki_icon_rain voxel tracer: every icon is the real 64 px atlas
// cell extruded pixel by pixel (2D DDA inside the slab), lit with the same
// room lamp, studio env, back light and layer-line texture.
//
// Layout: an endless wall on the world XY plane (faces toward +z). Rows of
// icons scroll sideways (whole cells per loop, alternate directions), odd
// rows staggered. Each icon is a coin that flips 180 deg about its own x or
// y axis; it swaps to the next icon when edge-on, mirrored so it reads right
// once it lands face up.
//
// Tracing: the ray is clipped to the slab the coins can reach, then walked
// row band by row band and, inside a band, cell by cell in ray order. Coins
// only rotate about in-plane x/y axes and spacing >= size + depth, so each
// coin stays inside its own cell column: the first hit in walk order is the
// nearest. A few icon tests per pixel, whatever the grid size.
//
// Exact loop: time is a phase in [0, loop). Scroll is whole cells per loop
// and the per-icon content repeats every |scroll| cells along a row, flips
// are whole counts per loop, and the lamp makes whole orbits per loop.
//
// Input 0: icon atlas (cols x rows cells of uAtlas.y px, read with texelFetch).
// Every look value is a uniform -> a par on the ki_icon_flip COMP.

uniform vec4 uA;      // time phase (0..loop), loop seconds, pattern (0 wave,1 random,2 rows), flips per loop
uniform vec4 uB;      // spacing (world), icon size (world), extrusion depth (px), alpha cut
uniform vec4 uC;      // flip duration (s), overshoot, lift (x icon size), flip axis (0 auto,1 y,2 x,3 mixed)
uniform vec4 uD;      // wave angle deg, wave shape (0 linear, 1 radial), wave speed (cells/s), row delay (s/row)
uniform vec4 uE;      // scroll cells/loop, scroll variation (cells), alternate rows (0/1), row stagger (cells)
uniform vec4 uF;      // random extra flips (0..n), seed, icon offset, row ripple (s/cell)
uniform vec4 uCam;    // pitch deg, yaw deg, distance, fov deg
uniform vec4 uCam2;   // roll deg, target x, target y, lens shift (frame heights, + = frame slides up)
uniform vec4 uLamp;   // height, radius, orbits per loop, power
uniform vec4 uLamp2;  // lamp distance in front of the wall, unused x3
uniform vec4 uLook;   // ambient, exposure, vignette, grain
uniform vec4 uLook2;  // specular, gloss, side shade, pixel seams
uniform vec4 uBg;     // background rgb, alpha
uniform vec4 uRim;    // rim rgb, rim amount
uniform vec4 uAtlas;  // cols, cell px, icon count, unused
uniform vec4 uFog;    // depth fade amount, env strength, fade start, fade range
uniform vec4 uTex;    // layers per px, layer bump, tone jitter, edge wear
uniform vec4 uCore;   // core rgb, colour skin depth (px; 0 = colour all the way through)
uniform vec4 uBack;   // back light dir xyz (world), unused
uniform vec4 uKey;    // key rig (0 = lamp in the room, 1 = rigged to each icon), unused x3
uniform vec4 uLight;  // light model (0 classic = v1 look, 1 balanced), coat F0, wrap, tonemap (0 ACES, 1 hue-preserving)

out vec4 fragColor;

#define PI  3.14159265359
#define TAU 6.28318530718
#define MAXSTEP 140
#define MAXROWS 40
#define MAXTEST 96

float hash11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash12(vec2 p){
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

// ---- atlas ----
int gIcon;            // icon being traced
ivec2 gMirror;        // 1 = sample mirrored on that axis (the back of a landed coin)
vec4 iconTexel(ivec2 c){
    int cols = int(uAtlas.x);
    int cell = int(uAtlas.y);
    int H = int(uAtlasH);
    if (gMirror.x == 1) c.x = cell - 1 - c.x;
    if (gMirror.y == 1) c.y = cell - 1 - c.y;
    int row = gIcon / cols, col = gIcon - row * cols;
    // atlas file rows run top-down; the texture is uploaded flipped (bottom-up, as in TD)
    ivec2 tc = ivec2(col * cell + c.x, H - cell - row * cell + c.y);
    return texelFetch(uAtlasTex, tc, 0);
}
bool solid(ivec2 c){
    int cell = int(uAtlas.y);
    if (c.x < 0 || c.y < 0 || c.x >= cell || c.y >= cell) return false;
    return iconTexel(c).a > uB.w;
}

// ---- grid ----
// row scroll: whole cells per loop, so the wall is back where it started
float rowScroll(float r){
    float n = floor(uE.x + 0.5) + floor(hash11(r * 3.17 + uF.y * 0.37 + 0.5) * (floor(uE.y + 0.5) + 1.0));
    if (uE.z > 0.5 && mod(r, 2.0) > 0.5) n = -n;
    return n;
}
float rowOffset(float r, float t){
    float sp = uB.x;
    return (rowScroll(r) * t / uA.y + mod(r, 2.0) * uE.w) * sp;
}

float easeFlip(float u){
    // ease-in, then ease-out-back: a coin flicked over that settles
    u = clamp(u, 0.0, 1.0);
    float v = u * u * (3.0 - 2.0 * u);
    v = mix(u, v, 0.55);
    float o = uC.y * 2.2;
    float w = v - 1.0;
    return 1.0 + (o + 1.0) * w * w * w + o * w * w;
}

// State of the coin in row r, column c at time t.
// pos = world centre, M = local->world rotation, icon, mirror for the back.
void coinAt(float r, float c, float t, out vec3 pos, out mat3 M, out float icon, out ivec2 mir){
    float sp = uB.x, L = uA.y;
    float off = rowOffset(r, t);
    vec2 X = vec2(c * sp + off, r * sp);

    // content repeats every |scroll| cells along a scrolling row (keeps the loop exact)
    float n = abs(rowScroll(r));
    float cm = (n > 0.5) ? mod(c, n) : c;
    float hr = hash12(vec2(r * 1.37 + uF.y, cm * 0.71 + 3.1));

    float pattern = uA.z;
    float W = max(floor(uA.w + 0.5), 1.0);
    float D = max(uC.x, 0.02);
    float k, s, P;
    if (pattern < 0.5){
        // travelling wave, fixed on screen; the coins scroll through it
        float vw = max(uD.z, 0.05) * sp;
        float delay;
        if (uD.y < 0.5){
            float a = radians(uD.x);
            delay = dot(X, vec2(cos(a), sin(a))) / vw;
        } else {
            delay = length(X - uCam2.yz) / vw;
        }
        P = L / W;
        float tt = t - delay;
        k = floor(tt / P);
        s = tt - k * P;
    } else if (pattern < 1.5){
        // coin tosses: whole flips per loop per coin, random phase
        W = W + floor(hr * (floor(uF.x + 0.5) + 1.0));
        P = L / W;
        float ph = hash12(vec2(cm * 1.91 + 7.0, r * 2.33 + uF.y));
        float tt = t + ph * L;
        k = floor(tt / P);
        s = tt - k * P;
    } else {
        // rows flip one after another, with a small ripple along the row
        P = L / W;
        float tt = t - r * uD.w - X.x / sp * uF.w;
        k = floor(tt / P);
        s = tt - k * P;
    }
    float u = s / D;
    float e = easeFlip(u);
    float kk = mod(k, W);

    // axis: 0 auto (per pattern), 1 y, 2 x, 3 mixed
    float am = uC.w;
    float axisX;   // 1 = flip over the x axis (top over bottom), 0 = about y
    if (am < 0.5){
        if (pattern < 0.5) axisX = (uD.y > 0.5) ? step(0.5, hr) : step(0.7071, abs(sin(radians(uD.x))));
        else if (pattern < 1.5) axisX = step(0.5, fract(hr * 7.13));
        else axisX = 1.0;
    } else if (am < 1.5) axisX = 0.0;
    else if (am < 2.5) axisX = 1.0;
    else axisX = step(0.5, fract(hr * 7.13));
    float sgn = (pattern > 0.5 && pattern < 1.5 && fract(hr * 3.7) > 0.5) ? -1.0 : 1.0;

    float ang = PI * e * sgn;
    float ca = cos(ang), sa = sin(ang);
    if (axisX > 0.5) M = mat3(vec3(1.0, 0.0, 0.0), vec3(0.0, ca, sa), vec3(0.0, -sa, ca));
    else             M = mat3(vec3(ca, 0.0, -sa), vec3(0.0, 1.0, 0.0), vec3(sa, 0.0, ca));

    // past edge-on it is the next icon, mirrored so it lands the right way round
    bool back = e > 0.5;
    float N = max(uAtlas.z, 1.0);
    float kshow = back ? mod(kk + 1.0, W) : kk;
    icon = mod(floor(hash12(vec2(cm * 0.917 + r * 13.1 + uF.y, kshow * 5.3 + 1.7)) * N) + uF.z, N);
    mir = back ? (axisX > 0.5 ? ivec2(0, 1) : ivec2(1, 0)) : ivec2(0);

    float lift = uC.z * uB.y * sin(PI * clamp(u, 0.0, 1.0));
    pos = vec3(X, lift);
}

// ---- slab box ----
vec2 boxHit(vec3 ro, vec3 rd, vec3 bmin, vec3 bmax, out vec3 nIn){
    vec3 iv = 1.0 / (rd + vec3(1e-7));
    vec3 ta = (bmin - ro) * iv, tb = (bmax - ro) * iv;
    vec3 tsm = min(ta, tb), tbg = max(ta, tb);
    float tin = max(max(tsm.x, tsm.y), tsm.z);
    float tout = min(min(tbg.x, tbg.y), tbg.z);
    nIn = (tin == tsm.x) ? vec3(-sign(rd.x), 0, 0)
        : (tin == tsm.y) ? vec3(0, -sign(rd.y), 0)
        :                  vec3(0, 0, -sign(rd.z));
    return vec2(tin, tout);
}

// Trace the extruded icon in pixel space: x,y in [0,cell], z in [-hd,hd].
float traceIcon(vec3 ro, vec3 rd, float hd, out vec3 n, out ivec2 c){
    float cell = uAtlas.y;
    vec3 nIn;
    vec2 tt = boxHit(ro, rd, vec3(0.0, 0.0, -hd), vec3(cell, cell, hd), nIn);
    if (tt.y < max(tt.x, 0.0)) return -1.0;
    float t = max(tt.x, 0.0);
    vec3 p = ro + rd * (t + 1e-4);
    c = ivec2(clamp(floor(p.xy), vec2(0.0), vec2(cell - 1.0)));
    n = nIn;
    if (solid(c)) return t;

    ivec2 stp = ivec2(sign(rd.xy));
    vec2 inv = 1.0 / max(abs(rd.xy), vec2(1e-6));
    vec2 nxt = vec2(c) + max(vec2(stp), vec2(0.0));
    vec2 tMax = vec2(t) + abs(nxt - (ro.xy + rd.xy * t)) * inv;
    if (abs(rd.x) < 1e-6) tMax.x = 1e9;
    if (abs(rd.y) < 1e-6) tMax.y = 1e9;
    for (int i = 0; i < MAXSTEP; i++){
        if (tMax.x < tMax.y){
            t = tMax.x; tMax.x += inv.x; c.x += stp.x; n = vec3(-float(stp.x), 0.0, 0.0);
        } else {
            t = tMax.y; tMax.y += inv.y; c.y += stp.y; n = vec3(0.0, -float(stp.y), 0.0);
        }
        if (t > tt.y) return -1.0;
        if (c.x < 0 || c.y < 0 || c.x >= int(cell) || c.y >= int(cell)) return -1.0;
        if (solid(c)) return t;
    }
    return -1.0;
}

// ---- the room the icons reflect (from ki_icon_rain) ----
float ceilingStrips(vec3 d){
    if (d.y < 0.05) return 0.0;
    vec3 dn = d / max(d.y, 0.05);
    float u = (dn.x + dn.z) * 0.7071;
    float v = (dn.x - dn.z) * 0.7071;
    float g = 0.0;
    for (int i = 0; i < 5; i++){ float q = u - (float(i) - 2.0) * 0.30; g += exp(-q * q / 0.0060); }
    return g * smoothstep(2.6, 1.1, abs(v)) * smoothstep(0.05, 0.26, d.y);
}
vec3 studioEnv(vec3 d){
    float h = clamp(d.y * 0.8 + 0.5, 0.0, 1.0);
    vec3 c = mix(vec3(0.006, 0.006, 0.009), vec3(0.026, 0.028, 0.038), h * h);
    c += vec3(1.00, 0.98, 0.94) * ceilingStrips(d) * 0.34;
    c += uRim.rgb * uRim.a * 0.8 * pow(max(dot(d, normalize(uBack.xyz)), 0.0), 24.0);
    return c * uFog.y;
}

vec3 lampPos(float t){
    float a = t / uA.y * floor(uLamp.z + 0.5) * TAU + 2.35;
    return vec3(cos(a) * uLamp.y, uLamp.x, uLamp2.x + sin(a) * uLamp.y * 0.5);
}

vec3 tonemap(vec3 x){
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
// same curve on the brightest channel only: colours keep their hue and
// saturation as they brighten instead of bleaching toward white
vec3 tonemapHue(vec3 x){
    float m = max(max(x.r, x.g), x.b);
    if (m < 1e-5) return x;
    return x * (tonemap(vec3(m)).r / m);
}

void main(){
    vec2 R = uRes;
    vec2 fragCoord = gl_FragCoord.xy;
    vec2 uv = (fragCoord - 0.5 * R) / R.y;
    float t = uA.x;

    // camera orbits the target on the wall; yaw 0 pitch 0 = straight on
    float pit = radians(uCam.x), yaw = radians(uCam.y);
    vec3 tgt = vec3(uCam2.y, uCam2.z, 0.0);
    vec3 ro = tgt + vec3(sin(yaw) * cos(pit), sin(pit), cos(yaw) * cos(pit)) * uCam.z;
    vec3 ww = normalize(tgt - ro);
    vec3 uu = normalize(cross(ww, vec3(0.0, 1.0, 0.0)));
    vec3 vv = cross(uu, ww);
    float rl = radians(uCam2.x);
    vec3 uu2 = uu * cos(rl) + vv * sin(rl);
    vec3 vv2 = vv * cos(rl) - uu * sin(rl);
    float f = 0.5 / tan(radians(uCam.w) * 0.5);
    // lens shift: slide the frame on the sensor (off-axis frustum), like an
    // architectural shift lens or a window seen from below; verticals stay vertical
    vec3 rd = normalize(uv.x * uu2 + (uv.y + uCam2.w) * vv2 + f * ww);

    float cell = uAtlas.y;
    float sp = uB.x;
    float vox = uB.y / cell;                 // world size of one icon pixel
    float hd = uB.z * 0.5;                   // half depth, pixel units
    // how far a coin can reach off the wall: half its size when edge-on, plus depth and lift
    float Z = uB.y * 0.5 + hd * vox + max(uC.z, 0.0) * uB.y + 1.0;

    float bestT = 1e9;
    vec3 bN = vec3(0.0); ivec2 bC = ivec2(0); mat3 bM = mat3(1.0); int bIcon = 0;
    ivec2 bMir = ivec2(0);
    vec3 bLocal = vec3(0.0), bPos = vec3(0.0);

    // clip to the slab |z| <= Z
    float t0 = 0.0, t1 = -1.0;
    if (abs(rd.z) > 1e-5){
        float ta = (Z - ro.z) / rd.z, tb = (-Z - ro.z) / rd.z;
        t0 = max(min(ta, tb), 0.0); t1 = max(ta, tb);
    } else if (abs(ro.z) <= Z){
        t0 = 0.0; t1 = 1e5;
    }
    t1 = min(t1, uCam.z * 40.0);

    if (t1 > t0){
        float tc = t0;
        vec3 p0 = ro + rd * tc;
        float r = floor(p0.y / sp + 0.5);
        float ry = rd.y >= 0.0 ? 1.0 : -1.0;
        int tests = 0;
        bool done = false;
        for (int ir = 0; ir < MAXROWS; ir++){
            // part of the ray inside this row band
            float yEdge = (r + 0.5 * ry) * sp;
            float tExit = (abs(rd.y) > 1e-6) ? (yEdge - ro.y) / rd.y : 1e9;
            float tb = min(max(tExit, tc), t1);
            float off = rowOffset(r, t);
            float xa = ro.x + rd.x * tc - off, xb = ro.x + rd.x * tb - off;
            float ca = floor(xa / sp + 0.5), cb = floor(xb / sp + 0.5);
            float cs = cb >= ca ? 1.0 : -1.0;
            int nc = int(abs(cb - ca)) + 1;
            for (int ic = 0; ic < 24; ic++){
                if (ic >= nc || tests >= MAXTEST) break;
                tests++;
                float c = ca + cs * float(ic);
                vec3 pos; mat3 M; float icon; ivec2 mir;
                coinAt(r, c, t, pos, M, icon, mir);
                vec3 oc = ro - pos;
                vec3 roL = (oc * M) / vox + vec3(cell * 0.5, cell * 0.5, 0.0);
                vec3 rdL = (rd * M) / vox;   // t stays in world units
                gIcon = int(icon); gMirror = mir;
                vec3 n; ivec2 cc;
                float th = traceIcon(roL, rdL, hd, n, cc);
                if (th > 0.0){
                    bestT = th; bN = n; bC = cc; bM = M; bIcon = gIcon; bMir = mir;
                    bLocal = roL + rdL * th; bPos = pos;
                    done = true; break;
                }
            }
            if (done || tests >= MAXTEST || tb >= t1) break;
            tc = tb; r += ry;
        }
    }

    vec3 col;
    float alpha;
    if (bestT > 1e8){
        col = uBg.rgb * uBg.a;   // premultiplied
        alpha = uBg.a;
    } else {
        gIcon = bIcon; gMirror = bMir;
        vec4 tx = iconTexel(bC);
        vec3 alb = tx.rgb / max(tx.a, 1e-3);     // TD premultiplies on load
        alb = pow(clamp(alb, 0.0, 1.0), vec3(2.2));

        bool face = abs(bN.z) > 0.5;
        vec3 nL = bN;
        vec3 p = ro + rd * bestT;
        float wear = 0.0;
        float iconSeed = float(bIcon) * 1.618;

        if (!face){
            // ---- the extrusion: printed in layers along the depth ----
            float dist = hd - abs(bLocal.z);
            float zL = (bLocal.z + hd) * uTex.x;
            float lid = floor(zL), fz = fract(zL);
            nL = normalize(bN + vec3(0.0, 0.0, uTex.y * sin(fz * TAU)));
            float j = hash11(lid * 7.31 + iconSeed) * 0.7
                    + hash12(vec2(bC) + lid * 3.7) * 0.3;
            alb *= 1.0 + uTex.z * (j - 0.5) * 2.0;
            if (uCore.a > 0.0)
                alb = mix(alb, pow(uCore.rgb, vec3(2.2)), smoothstep(uCore.a, uCore.a + 0.35, dist));
            float dz = clamp(abs(bLocal.z) / max(hd, 1e-3), 0.0, 1.0);
            alb *= mix(1.0, uLook2.z, 0.55 + 0.45 * (1.0 - dz));
            float chip = step(0.45, hash12(vec2(bC) * 1.3 + floor(zL * 0.5) + 11.0));
            wear = smoothstep(0.35, 0.0, dist) * mix(0.55, 1.0, chip);
        } else {
            vec2 fr = fract(bLocal.xy);
            if (uLook2.w > 0.0){
                float e = min(min(fr.x, 1.0 - fr.x), min(fr.y, 1.0 - fr.y));
                alb *= 1.0 - uLook2.w * smoothstep(0.12, 0.0, e);
            }
            float ex = 1e3, ey = 1e3;
            if (!solid(bC + ivec2(-1, 0))) ex = min(ex, fr.x);
            if (!solid(bC + ivec2( 1, 0))) ex = min(ex, 1.0 - fr.x);
            if (!solid(bC + ivec2(0, -1))) ey = min(ey, fr.y);
            if (!solid(bC + ivec2(0,  1))) ey = min(ey, 1.0 - fr.y);
            float chip = step(0.45, hash12(vec2(bC) * 1.3 + 11.0));
            wear = smoothstep(0.30, 0.0, min(ex, ey)) * mix(0.55, 1.0, chip);
        }
        wear *= uTex.w;
        alb = mix(alb, vec3(0.72, 0.70, 0.66), wear * 0.55);

        vec3 Nw = normalize(bM * nL);
        vec3 lp = mix(lampPos(t), bPos + lampPos(t), uKey.x);
        vec3 L = normalize(lp - p);
        vec3 V = -rd;
        float ndl = max(dot(Nw, L), 0.0);
        float wrap = 0.5 + 0.5 * dot(Nw, L);
        vec3 Hh = normalize(L + V);
        float gl = mix(8.0, 160.0, uLook2.y);
        float spec = pow(max(dot(Nw, Hh), 0.0), gl) * (gl + 8.0) / 25.0;
        float fres = 0.04 + 0.96 * pow(1.0 - max(dot(Nw, V), 0.0), 5.0);
        vec3 env = studioEnv(reflect(rd, Nw));
        vec3 Lb = normalize(uBack.xyz);
        float rim = max(dot(Nw, Lb), 0.0) * pow(1.0 - max(dot(Nw, V), 0.0), 2.0);

        if (uLight.x < 0.5){
            // classic (v1): every term added on top of the print
            col = alb * (ndl * uLamp.w + wrap * 0.25 * uLamp.w + uLook.x)
                + vec3(1.0, 0.98, 0.95) * spec * uLook2.x * ndl * uLamp.w * (1.0 + wear * 2.0)
                + env * (0.15 + fres) * mix(0.4, 1.4, uLook2.y)
                + uRim.rgb * rim * uRim.a;
        } else {
            // balanced: a thin clear coat over a matte print. Reflection is
            // weighted by Fresnel (coat F0 head-on, ~1 at grazing) and the print
            // gets what the coat lets through, so faces turned to camera show
            // their own colour and glare lives on edges and mid-flip coins.
            float f0 = clamp(uLight.y, 0.0, 1.0);
            float NoV = max(dot(Nw, V), 0.0);
            float Fv = f0 + (1.0 - f0) * pow(1.0 - NoV, 5.0);
            float Fl = f0 + (1.0 - f0) * pow(1.0 - max(dot(L, Hh), 0.0), 5.0);
            // worn plastic loses its coat: rougher, less mirror
            float coat = 1.0 - wear * 0.6;
            vec3 diff = alb * (ndl * uLamp.w + uLight.z * wrap * uLamp.w + uLook.x);
            col = diff * (1.0 - Fv * coat)
                + vec3(1.0, 0.98, 0.95) * spec * Fl * coat * uLook2.x * ndl * uLamp.w
                + env * Fv * coat * mix(0.4, 1.4, uLook2.y)
                + uRim.rgb * rim * uRim.a;
        }

        // depth fade into the background
        float dd = clamp((bestT - uFog.z) / max(uFog.w, 1.0), 0.0, 1.0);
        col = mix(col, pow(uBg.rgb, vec3(2.2)), dd * uFog.x);
        alpha = 1.0;
        col *= uLook.y;
        col = (uLight.w > 0.5) ? tonemapHue(col) : tonemap(col);
        col = pow(max(col, 0.0), vec3(0.4545));
    }

    col *= 1.0 - uLook.z * 0.65 * dot(uv, uv);
    col += (hash12(fragCoord + fract(t) * 71.0) - 0.5) * uLook.w;
    fragColor = vec4(clamp(col, 0.0, 1.0), alpha);
}
