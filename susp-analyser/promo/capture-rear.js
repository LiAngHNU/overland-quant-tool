/* Portrait promo capture for the rear five-link live axle: drives app.html through its real drag
   paths (a mouse drag on the left rail for the single-wheel pass, the page's wheel handler for the
   two-wheel heave pass) and screenshots one frame at a time over CDP, so 后视 and 俯视 can be cut
   into 9:18.7 clips that stay inside 3.9 s for 抖音/小红书.
   Run: node capture-rear.js [views] [fps]     e.g. node capture-rear.js front,top 30
   KEEP=1 node capture-rear.js ... leaves the PNG frames next to the clips. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');

const DIR = __dirname;
const VIEWER = path.join(DIR, '..');
const APP_URL = pathToFileURL(path.join(VIEWER, 'viewer', 'app.html')).href;
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9335;
const W = 360, H = 748, DSF = 3;                 /* 1080 x 2244 = 9 : 18.7 */
const FPS = Number(process.argv[3] || 30);
const VIEWS = (process.argv[2] || 'front,top').split(',');
const KEEP = !!process.env.KEEP;

/* Wheel-travel choreography in millimetres relative to factory height, two tracks (L/R):
   the left wheel drops to the droop stop, sweeps all the way to the bump stop and resets to 0;
   then both wheels drop together, sweep droop -> bump together and settle back at 0.
   3.80 s of motion -> 115 frames at 30 fps = 3.833 s, safely inside the 3.9 s live limit. */
const DUR = 3.8;
const KEYS = {
  L: [[0, -200], [0.10, -200], [1.05, 200], [1.17, 200], [1.50, 0], [1.64, 0],
      [1.92, -200], [2.04, -200], [3.04, 200], [3.16, 200], [3.52, 0], [3.80, 0]],
  R: [[0, 0], [1.64, 0], [1.92, -200], [2.04, -200], [3.04, 200], [3.16, 200],
      [3.52, 0], [3.80, 0]]
};
const SINGLE_END = 1.5;                          /* last second the left rail is being dragged */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ease = (x) => x * x * (3 - 2 * x);
function trackAt(keys, t) {
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i][0]) {
      const a = keys[i - 1], b = keys[i];
      return b[0] === a[0] ? b[1] : a[1] + (b[1] - a[1]) * ease((t - a[0]) / (b[0] - a[0]));
    }
  }
  return keys[keys.length - 1][1];
}

/* ------------------------------------------------------------- CDP plumbing */
let ws, nextId = 0;
const waiting = new Map();
function send(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    waiting.set(id, (m) => (m.error ? reject(new Error(method + ': ' + JSON.stringify(m.error))) : resolve(m.result)));
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
}
const evalJs = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('page: ' + JSON.stringify(r.exceptionDetails.exception || r.exceptionDetails.text));
  return r.result.value;
};

async function attach() {
  for (let i = 0; i < 120; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.filter((t) => t.type === 'page')[0];
      if (page && page.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch (e) { /* still booting */ }
    await sleep(250);
  }
  throw new Error('edge devtools never answered');
}

/* ------------------------------------------------------------- page driving */
const FIT = `(function () {
  var s = document.createElement('style');
  s.textContent = 'html,body{overflow:hidden}::-webkit-scrollbar{display:none;width:0}' +
    '#app{gap:8px;padding:8px 10px 8px;max-width:none}' +
    '#stage{height:330px}.plots canvas{height:132px}' +
    '#motion{padding:10px 10px 11px}#curve{padding:10px 12px 11px}';
  document.head.appendChild(s);
  window.dispatchEvent(new Event('resize'));
  var cv = document.getElementById('stage');
  var over = document.documentElement.scrollHeight - ${H};
  cv.style.height = Math.max(250, cv.clientHeight - over) + 'px';
  window.dispatchEvent(new Event('resize'));
  return { stage: cv.clientHeight, over: document.documentElement.scrollHeight - ${H},
    w: cv.clientWidth, railL: window.__app.rear.railGeom('L').x,
    railR: window.__app.rear.railGeom('R').x, px: window.__app.cam().px };
})()`;

const railY = (side, rel) => `(function () {
  var r = document.getElementById('stage').getBoundingClientRect();
  var g = window.__app.rear.railGeom('${side}');
  return { x: r.left + g.x, y: r.top + window.__app.rear.relY(g, ${Number(rel).toFixed(4)}) };
})()`;

/** Drag the left rail to `rel` through its pointer path, keeping the press held. */
async function dragLeft(rel, down) {
  const p = await evalJs(railY('L', rel));
  if (down) {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y,
      button: 'left', buttons: 1, clickCount: 1 });
  } else {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y,
      button: 'left', buttons: 1 });
  }
  return p;
}

/** Nudge both wheels together through the page's own wheel handler. */
const heave = (tL, tR) => `(function () {
  var t = window.__app.rear.t();
  document.getElementById('stage').dispatchEvent(new WheelEvent('wheel',
    { deltaY: (t.L - ${Number(tL).toFixed(4)}) * 400, cancelable: true, bubbles: true }));
  return window.__app.rear.t();
})()`;

async function shoot(view, framesDir) {
  const q = '?dbg=1&susp=rear' + (view === 'top' ? '&v=top' : '');
  await send('Page.navigate', { url: APP_URL + q });
  for (let i = 0; i < 100; i++) {
    if (await evalJs('!!(window.__app && document.getElementById("stage"))')) break;
    await sleep(120);
  }
  const fit = await evalJs(FIT);
  console.log(`  ${view}: stage ${fit.stage}px, ${fit.over}px past the fold, canvas ${fit.w}px, ${fit.px.toFixed(3)} px/mm`);
  const frames = Math.round(DUR * FPS) + 1;
  let held = false, moved = 0, prev = null, worst = 0, lastT = null;
  for (let f = 0; f < frames; f++) {
    const t = f / FPS;
    const relL = trackAt(KEYS.L, t), relR = trackAt(KEYS.R, t);
    if (t <= SINGLE_END + 1e-9) {
      await dragLeft(relL, !held);
      held = true;
      lastT = await evalJs('JSON.stringify(window.__app.rear.t())').then(JSON.parse);
    } else {
      if (held) {
        const p = await evalJs(railY('L', relL));
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y,
          button: 'left', buttons: 0, clickCount: 1 });
        held = false;
      }
      lastT = await evalJs(heave(relL, relR)).then((t2) => t2);
    }
    const off = Math.max(Math.abs(lastT.L - relL), Math.abs(lastT.R - relR));
    if (off > worst) worst = off;
    const got = lastT.L + 3 * lastT.R;
    if (prev !== null && Math.abs(got - prev) > 0.05) moved++;
    prev = got;
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(framesDir, `${String(f).padStart(4, '0')}.png`),
      Buffer.from(shot.data, 'base64'));
  }
  console.log(`  ${view}: ${frames} frames (${(frames / FPS).toFixed(3)} s), ${moved} of them moving, ` +
    `worst pose error ${worst.toFixed(2)} mm`);
  return frames;
}

function ffmpeg(args) {
  return new Promise((res, rej) => {
    const ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });
    ff.on('error', rej);
    ff.on('exit', (c) => (c ? rej(new Error('ffmpeg exit ' + c)) : res()));
  });
}

/* --------------------------------------------------------------------- main */
(async function main() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'promo-edge-'));
  const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`, '--disable-gpu',
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
    `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  let code = 0;
  try {
    ws = new WebSocket(await attach());
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('ws failed')); });
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
    };
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride',
      { width: W, height: H, deviceScaleFactor: DSF, mobile: true });

    for (const v of VIEWS) {
      const framesDir = path.join(DIR, 'frames-rear', v);
      fs.rmSync(framesDir, { recursive: true, force: true });
      fs.mkdirSync(framesDir, { recursive: true });
      const n = await shoot(v, framesDir);
      const mp4 = path.join(DIR, `live-rear-${v}.mp4`);
      await ffmpeg(['-framerate', String(FPS), '-start_number', '0',
        '-i', path.join(framesDir, '%04d.png'), '-frames:v', String(n),
        '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p',
        '-profile:v', 'high', '-movflags', '+faststart', mp4]);
      fs.copyFileSync(path.join(framesDir, '0000.png'), path.join(DIR, `cover-rear-${v}.png`));
      console.log('  wrote ' + path.basename(mp4) + ' + cover');
      if (!KEEP) fs.rmSync(framesDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    }
    const df = path.join(DIR, 'frames-rear');
    if (!KEEP && fs.existsSync(df)) fs.rmSync(df, { recursive: true, force: true });
  } catch (e) {
    code = 1;
    console.error('capture failed: ' + e.message);
  } finally {
    if (ws) ws.close();
    edge.kill();
    await sleep(1500);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 400 }); }
    catch (e) { console.error('temp profile left behind: ' + e.message); }
  }
  process.exit(code);
})();
