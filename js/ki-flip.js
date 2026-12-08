// Ki.OS icon wall background: runs shaders/ki_icon_flip.frag (WebGL2 port of the
// TouchDesigner ki_icon_flip GLSL TOP) on a full-screen canvas.
// startKiFlip(canvas) resolves to a stop() function, or null if WebGL2 isn't available,
// in which case the page keeps its plain CSS background.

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

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}

export async function startKiFlip(canvas, {
  shaderUrl = 'shaders/ki_icon_flip.frag',
  atlasUrl = 'img/icon_atlas.png',
  still = false,        // prefers-reduced-motion: draw one frame and stop
  maxFps = 20,
  onLost = () => {},    // WebGL context lost (GPU reset): page falls back to CSS
} = {}) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'low-power', preserveDrawingBuffer: false });
  if (!gl) return null;

  const [fsrc, img] = await Promise.all([
    fetch(shaderUrl).then((r) => { if (!r.ok) throw new Error('shader ' + r.status); return r.text(); }),
    new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = atlasUrl; }),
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

  const U = (n) => gl.getUniformLocation(prog, n);
  for (const [k, v] of Object.entries(PRESET)) gl.uniform4fv(U(k), v);
  gl.uniform1i(U('uAtlasTex'), 0);
  gl.uniform1f(U('uAtlasH'), img.naturalHeight);
  const uA = U('uA'), uRes = U('uRes');

  // Render below screen resolution (the canvas is scaled up with hard pixel edges)
  // and drop the scale if frames run slow, so phones stay smooth and cool.
  let scale = Math.min(0.6, 0.35 * (window.devicePixelRatio || 1));
  const MAX_PIXELS = 250000;
  const resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    let s = scale;
    if (w * h * s * s > MAX_PIXELS) s = Math.sqrt(MAX_PIXELS / (w * h));
    const W = Math.max(1, Math.round(w * s)), H = Math.max(1, Math.round(h * s));
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    gl.viewport(0, 0, W, H);
    gl.uniform2f(uRes, W, H);
  };

  let raf = 0, last = 0, slow = 0, frames = 0, stopped = false;
  canvas.addEventListener('webglcontextlost', () => { stopped = true; cancelAnimationFrame(raf); onLost(); }, { once: true });

  const draw = (sec) => {
    resize();
    PRESET.uA[0] = sec % LOOP;
    gl.uniform4fv(uA, PRESET.uA);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  if (still) { draw(2.6); return () => {}; }

  const t0 = performance.now();
  const frame = (now) => {
    if (stopped) return;
    raf = requestAnimationFrame(frame);
    const dt = now - last;
    if (dt < 1000 / maxFps - 2) return;
    last = now;
    draw((now - t0) / 1000);
    // adaptive quality: if we can't hold the frame cap, render fewer pixels
    if (dt > 1000 / maxFps * 1.6 && dt < 500) slow++; else slow = Math.max(0, slow - 1);
    if (++frames > 20 && slow > 12 && scale > 0.15) { scale *= 0.8; slow = 0; }
  };
  const onVis = () => {
    if (document.hidden) { cancelAnimationFrame(raf); raf = 0; }
    else if (!raf && !stopped) { last = 0; raf = requestAnimationFrame(frame); }
  };
  document.addEventListener('visibilitychange', onVis);
  raf = requestAnimationFrame(frame);

  return () => {
    stopped = true;
    cancelAnimationFrame(raf);
    document.removeEventListener('visibilitychange', onVis);
  };
}

