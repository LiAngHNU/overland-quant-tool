/* Portrait promo capture: drives app.html through the real drag path (the same wheel handler a
   finger uses) and screenshots one frame at a time over CDP, so the three views can be cut into
   9:18.7 clips for 抖音/小红书.
   Run: node capture.js [views] [fps]     e.g. node capture.js front,side,top 30
   KEEP=1 node capture.js ... leaves the PNG frames next to the clips. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');

const DIR = __dirname;
const VIEWER = path.join(DIR, '..');
const APP_URL = pathToFileURL(path.join(VIEWER, 'viewer', 'app.html')).href;
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9333;
const W = 360, H = 748, DSF = 3;                 /* 1080 x 2244 = 9 : 18.7 */
const FPS = Number(process.argv[3] || 30);
const VIEWS = (process.argv[2] || 'front,side,top').split(',');
const ZOOM = Number(process.env.ZOOM || 1.18);   /* the model alone, so it reads on a phone screen */
const KEEP = !!process.env.KEEP;

/* Wheel-travel choreography in millimetres relative to factory height, 0 = 原厂定位高度:
   hold at spec, drop to the 3.0" stop, hold, climb past full bump, settle back. */
const KEYS = [[0, 0], [0.7, 0], [2.5, -76.2], [3.2, -76.2], [5.0, 178], [5.8, 0], [6.4, 0]];
const DUR = KEYS[KEYS.length - 1][0];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ease = (x) => x * x * (3 - 2 * x);
function relAt(t) {
  for (let i = 1; i < KEYS.length; i++) {
    if (t <= KEYS[i][0]) {
      const a = KEYS[i - 1], b = KEYS[i];
      return b[0] === a[0] ? b[1] : a[1] + (b[1] - a[1]) * ease((t - a[0]) / (b[0] - a[0]));
    }
  }
  return KEYS[KEYS.length - 1][1];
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
/* The page is a scrolling phone app, so the clip needs the three cards inside one fold: tighten
   the gaps, fix the stage height, then shave the stage until nothing overflows past 748 px. */
const FIT = `(function () {
  var s = document.createElement('style');
  s.textContent = 'html,body{overflow:hidden}::-webkit-scrollbar{display:none;width:0}' +
    '#app{gap:8px;padding:8px 10px 8px;max-width:none}' +
    '#stage{height:330px}.plots canvas{height:132px}';
  document.head.appendChild(s);
  window.dispatchEvent(new Event('resize'));
  var cv = document.getElementById('stage');
  var over = document.documentElement.scrollHeight - ${H};
  cv.style.height = Math.max(260, cv.clientHeight - over) + 'px';
  window.__app.st.zoom = ${ZOOM};
  window.dispatchEvent(new Event('resize'));
  return { stage: cv.clientHeight, over: document.documentElement.scrollHeight - ${H},
    rail: window.__app.railWidth, px: window.__app.cam().px };
})()`;

/** Nudge the pose through the page's own wheel handler, so it moves exactly the way a drag moves it. */
const pose = (rel) => `(function () {
  var cur = window.__app.rel();
  document.getElementById('stage').dispatchEvent(new WheelEvent('wheel',
    { deltaY: (cur - ${rel.toFixed(4)}) * 400, cancelable: true, bubbles: true }));
  return window.__app.rel();
})()`;

async function shoot(view, framesDir) {
  await send('Page.navigate', { url: APP_URL + '?dbg=1&v=' + view });
  for (let i = 0; i < 100; i++) {
    if (await evalJs('!!(window.__app && document.getElementById("stage"))')) break;
    await sleep(120);
  }
  const fit = await evalJs(FIT);
  console.log(`  ${view}: stage ${fit.stage}px, ${fit.over}px past the fold, ${fit.px.toFixed(3)} px/mm`);
  const frames = Math.round(DUR * FPS) + 1;
  let moved = 0, prev = null;
  for (let f = 0; f < frames; f++) {
    const got = await evalJs(pose(relAt(f / FPS)));
    if (prev !== null && Math.abs(got - prev) > 0.05) moved++;
    prev = got;
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(framesDir, `${String(f).padStart(4, '0')}.png`),
      Buffer.from(shot.data, 'base64'));
  }
  console.log(`  ${view}: ${frames} frames, ${moved} of them actually moving`);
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
      const framesDir = path.join(DIR, 'frames', v);
      fs.rmSync(framesDir, { recursive: true, force: true });
      fs.mkdirSync(framesDir, { recursive: true });
      const n = await shoot(v, framesDir);
      const mp4 = path.join(DIR, `live-${v}.mp4`);
      await ffmpeg(['-framerate', String(FPS), '-start_number', '0',
        '-i', path.join(framesDir, '%04d.png'), '-frames:v', String(n),
        '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p',
        '-profile:v', 'high', '-movflags', '+faststart', mp4]);
      fs.copyFileSync(path.join(framesDir, '0021.png'), path.join(DIR, `cover-${v}.png`));
      console.log('  wrote ' + path.basename(mp4) + ' + cover');
      if (!KEEP) fs.rmSync(framesDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    }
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
