// Ki.OS icon wall background: runs shaders/ki_icon_flip.frag (WebGL2 port of the
// TouchDesigner ki_icon_flip GLSL TOP) on a full-screen canvas.
// startKiFlip(canvas) resolves to a stop() function, or null if WebGL2 isn't available,
// in which case the page keeps its plain CSS background. stop.setView(v) picks what the wall does:
//   'boot' one still frame while the boot screen runs (setup happens then, the animation waits)
//   'open' behind Links.exe: a tiny render scaled up smooth, which reads as a blur, 12fps
//   'min'  Links.exe minimized, the wall is the whole view: sharp pixels, 30fps
// Other full-screen shaders run through the same loader: pass shaderUrl, atlasUrls: null,
// uniforms, loop and soft/sharp profile overrides (see BACKDROP in index.html).

// Uniform values from ki_icon_flip_preset_horizontal.json (uA.x, the time phase, is set per frame).
const LOOP = 10;
const PRESET = {
  uA: [0, LOOP, 0, 2],             // time, loop s, pattern wave, flips per loop
  uB: [84, 64, 8, 0.5],            // spacing, icon size, depth px, alpha cut
  uC: [0.7, 0.35, 0.35, 0],        // flip dur, overshoot, lift, axis auto
  uD: [30, 0, 7, 0.12],            // wave angle, linear, wave speed, row delay
  uE: [12, 8, 1, 0.5],             // scroll, scroll var, alternate, stagger
  uF: [2, 0, 0, 0.02],             // rand flips, seed, icon offset, ripple
  uCam: [20.4, 0, 876, 45],        // pitch, yaw, distance, fov
  uCam2: [0, 0, 0, 0],             // roll, target x/y, lens shift
  uLamp: [220, 260, 1, 0.88],      // height, radius, orbits, power
  uLamp2: [340, 0, 0, 0],          // lamp distance
  uLook: [0.628, 0.75, 0.4, 0.04], // ambient, exposure, vignette, grain
  uLook2: [0.6, 0.6, 0.45, 0.25],  // specular, gloss, side shade, seams
  uBg: [0, 0, 0, 1],
  uRim: [0.898, 0.408, 0.149, 0.35], // Ki orange rim
  uAtlas: [16, 64, 126, 0],
  uFog: [0.8, 0.6, 400, 900],
  uTex: [2, 0.35, 0.12, 0.659],
  uCore: [0.82, 0.8, 0.75, 0.55],
  uBack: [-0.25, 0.45, -1, 0],
  uKey: [0, 0, 0, 0],
  uLight: [1, 0.05, 0.1, 1],       // balanced, coat, wrap, hue tonemap
};

const VERT = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`;

// soft view: one cheap blur pass over the tiny render (13 bilinear taps ~ a 5px-radius blur)
const BLUR = `#version 300 es
precision mediump float;
uniform sampler2D uSrc; uniform vec2 uPx; out vec4 o;
void main(){
  vec2 uv = gl_FragCoord.xy * uPx;
  vec4 c = texture(uSrc, uv) * 0.2;
  for (int i = 0; i < 6; i++) {
    float a = float(i) * 1.0472 + 0.5236;
    vec2 d = vec2(cos(a), sin(a)) * uPx;
    c += (texture(uSrc, uv + d * 1.3) + texture(uSrc, uv + d * 2.6)) * (0.8 / 12.0);
  }
  o = c;
}`;

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}

export async function startKiFlip(canvas, {
  shaderUrl = 'shaders/ki_icon_flip.frag',
  atlasUrls = ['img/icon_atlas.webp', 'img/icon_atlas.png'], // lossless WebP, PNG for old browsers
  still = false,        // prefers-reduced-motion: draw one frame per view, never animate
  view = 'open',
  onLost = () => {},    // WebGL context lost (GPU reset): page falls back to CSS
  uniforms = PRESET,    // vec4 uniforms to set once; uA.x is overwritten with the time each frame
  loop = LOOP,          // time wraps at this many seconds
  soft = {}, sharp = {}, // per-shader overrides for the SOFT / SHARP render profiles
} = {}) {
  const P = Object.fromEntries(Object.entries(uniforms).map(([k, v]) => [k, v.slice()]));
  if (!P.uA) P.uA = [0, 0, 0, 0];
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'low-power', preserveDrawingBuffer: false });
  if (!gl) return null;

  const loadImg = (url) => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
  const [fsrc, img] = await Promise.all([
    fetch(shaderUrl).then((r) => { if (!r.ok) throw new Error('shader ' + r.status); return r.text(); }),
    atlasUrls ? atlasUrls.slice(1).reduce((p, u) => p.catch(() => loadImg(u)), loadImg(atlasUrls[0])) : null,
  ]);

  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, fsrc));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);

  // one triangle covering the screen
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

  // atlas: flipped bottom-up and premultiplied, matching how TouchDesigner loads it
  if (img) {
  const tex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  const U = (n) => gl.getUniformLocation(prog, n);
  for (const [k, v] of Object.entries(P)) gl.uniform4fv(U(k), v);
  if (img) { gl.uniform1i(U('uAtlasTex'), 0); gl.uniform1f(U('uAtlasH'), img.naturalHeight); }
  const uA = U('uA'), uRes = U('uRes');

  // blur program + offscreen target for the soft view
  const blur = gl.createProgram();
  gl.attachShader(blur, compile(gl, gl.VERTEX_SHADER, VERT));
  gl.attachShader(blur, compile(gl, gl.FRAGMENT_SHADER, BLUR));
  gl.bindAttribLocation(blur, loc, 'p');
  gl.linkProgram(blur);
  if (!gl.getProgramParameter(blur, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(blur));
  gl.useProgram(blur);
  gl.uniform1i(gl.getUniformLocation(blur, 'uSrc'), 1);
  const uPx = gl.getUniformLocation(blur, 'uPx');
  gl.useProgram(prog);
  const rtTex = gl.createTexture(), fbo = gl.createFramebuffer();
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, rtTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.activeTexture(gl.TEXTURE0);
  let rtW = 0, rtH = 0;

  // Render below screen resolution and scale the canvas up. Scales are in CSS px.
  // soft: behind Links.exe a ~1/5 size render, blurred in one tiny extra pass and smoothed
  //       on the way up: stands in for a CSS blur, which costs a full-screen filter every frame.
  // sharp: the wall on its own, hard pixel edges. Drops resolution if frames run slow.
  const dpr = window.devicePixelRatio || 1;
  const SOFT = { fps: 12, scale: 0.2, maxPixels: 90000, minScale: 0.1, smooth: true, ...soft };
  const SHARP = { fps: 30, scale: Math.min(1, 0.6 * dpr), maxPixels: 700000, minScale: 0.2, smooth: false, ...sharp };
  let mode = view === 'open' ? SOFT : SHARP;
  const resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    let s = mode.scale;
    if (w * h * s * s > mode.maxPixels) s = Math.sqrt(mode.maxPixels / (w * h));
    const W = Math.max(1, Math.round(w * s)), H = Math.max(1, Math.round(h * s));
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    canvas.style.imageRendering = mode.smooth ? 'auto' : 'pixelated';
    gl.viewport(0, 0, W, H);
    gl.uniform2f(uRes, W, H);
  };

  let raf = 0, last = 0, slow = 0, frames = 0, stopped = false;
  let playing = false, clock = 2.6, prev = 0; // wall time only advances while animating
  canvas.addEventListener('webglcontextlost', () => { stopped = true; cancelAnimationFrame(raf); onLost(); }, { once: true });

  const draw = () => {
    resize();
    P.uA[0] = clock % loop;
    gl.uniform4fv(uA, P.uA);
    if (!(mode.blur ?? mode.smooth)) { gl.drawArrays(gl.TRIANGLES, 0, 3); return; }  // blur defaults to the soft view
    const W = canvas.width, H = canvas.height;
    gl.activeTexture(gl.TEXTURE1);
    if (rtW !== W || rtH !== H) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, rtTex, 0);
      rtW = W; rtH = H;
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.drawArrays(gl.TRIANGLES, 0, 3);           // scene -> tiny texture
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(blur);
    gl.uniform2f(uPx, 1 / W, 1 / H);
    gl.drawArrays(gl.TRIANGLES, 0, 3);           // blurred -> canvas
    gl.useProgram(prog);
  };

  const frame = (now) => {
    if (stopped || !playing) { raf = 0; return; }
    raf = requestAnimationFrame(frame);
    const dt = now - last;
    const maxFps = mode.fps;
    if (dt < 1000 / maxFps - 2) return;
    if (prev) clock += Math.min(0.25, (now - prev) / 1000);
    prev = now; last = now;
    draw();
    // adaptive quality: if we can't hold the frame cap, render fewer pixels
    if (dt > 1000 / maxFps * 1.6 && dt < 500) slow++; else slow = Math.max(0, slow - 1);
    if (++frames > 20 && slow > 12 && mode.scale > mode.minScale) { mode.scale *= 0.8; slow = 0; }
  };
  const kick = () => { if (!raf && playing && !stopped && !document.hidden) { last = 0; prev = 0; raf = requestAnimationFrame(frame); } };
  const onVis = () => { if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else kick(); };
  document.addEventListener('visibilitychange', onVis);

  const stop = () => {
    stopped = true;
    cancelAnimationFrame(raf);
    document.removeEventListener('visibilitychange', onVis);
  };
  stop.setView = (v) => {
    const next = v === 'open' ? SOFT : SHARP;
    if (next !== mode) { mode = next; slow = 0; frames = 0; }
    playing = !still && v !== 'boot';
    if (playing) { cancelAnimationFrame(raf); raf = 0; kick(); } else if (!stopped) { cancelAnimationFrame(raf); raf = 0; draw(); }
  };
  stop.setView(view);
  return stop;
}
