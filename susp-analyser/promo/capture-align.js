/* Split-screen 9:18 live clips for the four-wheel alignment simulation.
   Each clip stacks two app iframes (top/bottom) and drives both sliders through the real
   applyAdj path from the factory mount positions to the minimum-error positions, so the
   suspension stage, live readouts and sliders stay in sync. While the eccentrics move, both
   suspensions compress to the bump stop and settle back at the lifted height; then the clip
   freezes for 1 s while a green tick or a blinking red cross fades in. Total 3.9 s.
   Run: node capture-align.js [stock,upper] [fps] */
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const DIR = __dirname;
const ROOT = path.join(DIR, '..');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9341;
const W = 540, H = 1080, DSF = 2;                 /* 1080 x 2160 = 9 : 18 */
const FPS = Number(process.argv[3] || 30);
const MODES = (process.argv[2] || 'stock,upper').split(',');
const KEEP = !!process.env.KEEP;
const DUR = 3.9, PROCESS = 2.9;                  /* 2.9 s motion + 1.0 s frozen result */
const SLIDER0 = 0.30, SLIDER1 = 2.75;            /* slider adjustment window */
const COMP0 = 0.20, COMP1 = 1.15;                /* compress to bump stop */
const RET0 = 1.30, RET1 = 2.25;                  /* return to lifted ride height */

const CLIPS = {
  stock: {
    view: 'side', mode: 'stock', top: '1.5', bottom: '2.0',
    lifts: { top: 1.5, bottom: 2.0 },
    targets: {
      top: { start: [5.02, -0.65, 0, 0], end: [9.39, -9.09, 0, 0] },
      bottom: { start: [5.02, -0.65, 0, 0], end: [9.39, -9.26, 0, 0] }
    }
  },
  upper: {
    view: 'front', mode: 'upper', top: '1.5', bottom: '2.0',
    lifts: { top: 1.5, bottom: 2.0 },
    targets: {
      top: { start: [5.02, -0.65, 0, 0], end: [6.04, 9.26, -20, 8.30] },
      bottom: { start: [5.02, -0.65, 0, 0], end: [9.39, 3.47, -20, 4.68] }
    }
  }
};

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

function startServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const u = decodeURIComponent(req.url.split('?')[0]);
      const file = path.normalize(path.join(ROOT, u));
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404); res.end('not found'); return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': 'no-store' });
      fs.createReadStream(file).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ease = (x) => x * x * (3 - 2 * x);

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

/* ------------------------------------------------------------ page helpers */
const FIT_CSS = `
:root{--inset:102px!important}
html,body{overflow:hidden!important;width:100%!important;height:100%!important}
::-webkit-scrollbar{display:none!important;width:0!important}
#app{max-width:none!important;width:100%!important;height:100%!important;margin:0!important;
  padding:4px 8px 6px!important;display:flex!important;flex-direction:column!important}
header,#model,#curve{display:none!important}
#app > * + *{margin-top:0!important}
#motion{flex:1 1 auto!important;min-height:0!important;display:flex!important;
  flex-direction:column!important;padding:4px 8px 6px!important;border-radius:12px!important}
#motion h2{flex:none!important;font-size:12.5px!important;margin:0 0 4px 2px!important;
  letter-spacing:.08em!important}
#board{flex:1 1 auto!important;min-height:0!important;display:flex!important;
  flex-direction:column!important}
#stage{flex:1 1 auto!important;min-height:0!important;height:auto!important;width:100%!important}
#live{top:37px!important;left:calc(var(--rail) + 10px)!important;padding:4px 6px 3px!important;
  grid-gap:2px 6px!important;border-radius:8px!important}
#live .h > * + *{margin-left:4px!important}
#live i,#live em{font-size:8px!important}
#live b{font-size:11.5px!important;line-height:1.1!important}
#views{top:5px!important;right:6px!important}
#views button{font-size:10px!important;padding:4px 7px!important}
#hint{bottom:3px!important;padding:3px 6px!important;font-size:10px!important;line-height:1.45!important}
#adj{flex:none!important;margin-top:4px!important;padding-top:4px!important}
#adj .ah{margin-bottom:2px!important}
#adj .ah span{font-size:11.5px!important}
#adjHelp{width:15px!important;height:15px!important;font-size:10px!important}
#adjReset{font-size:9.5px!important;padding:3px 7px!important}
#adj .au{font-size:10.5px!important;margin:0!important}
#adj .au input{width:11px!important;height:11px!important;margin:0 5px 0 0!important}
#adj .ar + .ar{margin-top:0!important}
#adj .ak{font-size:10.5px!important;line-height:1.15!important}
#adj .ak i{font-size:9.5px!important}
#adj input[type=range]{height:16px!important;margin:0!important}
#adj input[type=range]::-webkit-slider-thumb{width:14px!important;height:14px!important;margin-top:-5px!important}
`;

async function fitFrames() {
  return evalJs(`(function () {
    var out = {};
    ['topFrame', 'bottomFrame'].forEach(function (id) {
      var f = document.getElementById(id), d = f.contentDocument, w = f.contentWindow;
      if (!d || !w) return;
      var s = d.getElementById('promoFit');
      if (!s) { s = d.createElement('style'); s.id = 'promoFit'; d.head.appendChild(s); }
      s.textContent = ${JSON.stringify(FIT_CSS)};
      if (w.__app && w.__app.st) w.__app.st.zoom = 1.12;
      w.dispatchEvent(new Event('resize'));
      var cv = d.getElementById('stage');
      var r = cv.getBoundingClientRect();
      var app = d.getElementById('app');
      out[id] = { stageW: Math.round(r.width), stageH: Math.round(r.height),
        scrollH: d.documentElement.scrollHeight, bodyH: d.body.scrollHeight,
        adjH: Math.round(d.getElementById('adj').getBoundingClientRect().height),
        appH: Math.round(app.getBoundingClientRect().height) };
    });
    return out;
  })()`);
}

/** Per-frame state: slide the eccentrics from start to end and move both wheels through
    lift -> bump stop -> lift with the page's own wheel handler. */
const DRIVE = `(function (p, relFrac, cfg) {
  ['topFrame', 'bottomFrame'].forEach(function (id) {
    var frame = document.getElementById(id), w = frame.contentWindow;
    var A = w && w.__app;
    if (!A || !A.adj) return;
    var key = id === 'topFrame' ? 'top' : 'bottom';
    var t = cfg.targets[key];
    var v = t.start.map(function (a, i) { return a + (t.end[i] - a) * p; });
    A.adj.set(v[0], v[1], v[2], v[3]);
    var startRel = -cfg.lifts[key] * 25.4;
    var limit = A.domain[1];
    var want = startRel + (limit - startRel) * relFrac;
    var cur = A.rel();
    if (Math.abs(cur - want) > 1e-6) {
      var stage = frame.contentDocument.getElementById('stage');
      stage.dispatchEvent(new w.WheelEvent('wheel',
        { deltaY: (cur - want) * 400, cancelable: true, bubbles: true }));
    }
  });
  return true;
})`;

const GET_STATUS = `(function () {
  var out = {};
  ['top', 'bottom'].forEach(function (key) {
    var id = key === 'top' ? 'topFrame' : 'bottomFrame';
    var w = document.getElementById(id).contentWindow, A = w && w.__app;
    if (!A) { out[key] = false; return; }
    var pose = A.wb.solve(A.st.th), ok = true;
    ['sai', 'caster', 'camber'].forEach(function (k) {
      var al = A.G.align[k + '_deg'];
      if (!al || Math.abs(pose[k] - al.target_deg) > al.tol_deg + 1e-6) ok = false;
    });
    out[key] = ok;
  });
  return out;
})()`;

const SET_RESULT = `(function (elapsed, cls) {
  var fade = Math.max(0, Math.min(1, elapsed / 0.4));
  var e = fade * fade * (3 - 2 * fade);
  var blink = elapsed <= 0.4 ? 1 :
    0.2 + 0.8 * (0.5 + 0.5 * Math.cos((elapsed - 0.4) * 2 * Math.PI * 4));
  ['top', 'bottom'].forEach(function (key) {
    var el = document.getElementById(key + 'Result');
    if (!el) return;
    var ok = !!cls[key];
    el.className = 'result' + (ok ? '' : ' bad');
    el.style.opacity = (e * (ok ? 1 : blink)).toFixed(3);
    el.style.transform = 'translate(-50%, -50%) scale(' + (0.78 + 0.22 * e).toFixed(3) + ')';
  });
})`;

function relFracAt(t) {
  if (t <= COMP0) return 0;
  if (t <= COMP1) return ease((t - COMP0) / (COMP1 - COMP0));
  if (t <= RET0) return 1;
  if (t <= RET1) return 1 - ease((t - RET0) / (RET1 - RET0));
  return 0;
}

async function captureMode(mode, cfg, framesDir) {
  const q = `view=${cfg.view}&mode=${cfg.mode}&top=${cfg.top}&bottom=${cfg.bottom}`;
  const url = `http://127.0.0.1:${SERVER.address().port}/promo/align-live.html?${q}`;
  await send('Page.navigate', { url });
  for (let i = 0; i < 140; i++) {
    const ready = await evalJs(`(function () {
      function ok(id) {
        var f = document.getElementById(id);
        if (!f) return false;
        try { var w = f.contentWindow; return !!(w && w.__app && w.__app.adj && w.document.getElementById('stage')); }
        catch (e) { return false; }
      }
      return ok('topFrame') && ok('bottomFrame');
    })()`);
    if (ready) break;
    await sleep(100);
  }
  const fit = await fitFrames();
  console.log(`  ${mode}: ${JSON.stringify(fit)}`);
  await sleep(150);
  const frames = Math.round(DUR * FPS);
  let lastP = -1, lastRel = -1, status = null;
  for (let f = 0; f < frames; f++) {
    const t = f / FPS;
    const rawP = Math.max(0, Math.min(1, (t - SLIDER0) / (SLIDER1 - SLIDER0)));
    const p = ease(rawP);
    const relFrac = relFracAt(t);
    if (p !== lastP || Math.abs(relFrac - lastRel) > 1e-12) {
      await evalJs(`(${DRIVE})(${p}, ${relFrac}, ${JSON.stringify(cfg)})`);
      lastP = p; lastRel = relFrac;
    }
    if (t >= PROCESS) {
      if (!status) {
        status = await evalJs(GET_STATUS);
        console.log(`  ${mode}: result top=${status.top ? 'pass' : 'fail'} ` +
          `bottom=${status.bottom ? 'pass' : 'fail'}`);
      }
      await evalJs(`(${SET_RESULT})(${(t - PROCESS).toFixed(4)}, ${JSON.stringify(status)})`);
    }
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(framesDir, `${String(f).padStart(4, '0')}.png`),
      Buffer.from(shot.data, 'base64'));
  }
  console.log(`  ${mode}: ${frames} frames = ${(frames / FPS).toFixed(3)} s`);
  return frames;
}

function ffmpeg(args) {
  return new Promise((res, rej) => {
    const ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });
    ff.on('error', rej);
    ff.on('exit', (c) => (c ? rej(new Error('ffmpeg exit ' + c)) : res()));
  });
}

let SERVER = null;
(async function main() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'promo-edge-'));
  SERVER = await startServer();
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
      { width: W, height: H, deviceScaleFactor: DSF, mobile: false });

    for (const m of MODES) {
      const cfg = CLIPS[m];
      if (!cfg) throw new Error('unknown mode ' + m);
      const framesDir = path.join(DIR, 'frames-align', m);
      fs.rmSync(framesDir, { recursive: true, force: true });
      fs.mkdirSync(framesDir, { recursive: true });
      const n = await captureMode(m, cfg, framesDir);
      const mp4 = path.join(DIR, `live-align-${m}.mp4`);
      await ffmpeg(['-framerate', String(FPS), '-start_number', '0',
        '-i', path.join(framesDir, '%04d.png'), '-frames:v', String(n),
        '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p',
        '-profile:v', 'high', '-movflags', '+faststart', mp4]);
      fs.copyFileSync(path.join(framesDir, String(Math.min(n - 1, Math.round((PROCESS + 0.4) * FPS))).padStart(4, '0') + '.png'),
        path.join(DIR, `cover-align-${m}.png`));
      console.log('  wrote ' + path.basename(mp4) + ' + cover');
      if (!KEEP) fs.rmSync(framesDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    }
    const df = path.join(DIR, 'frames-align');
    if (!KEEP && fs.existsSync(df)) fs.rmSync(df, { recursive: true, force: true });
  } catch (e) {
    code = 1;
    console.error('capture failed: ' + e.stack);
  } finally {
    if (ws) ws.close();
    edge.kill();
    if (SERVER) SERVER.close();
    await sleep(1500);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 400 }); }
    catch (e) { console.error('temp profile left behind: ' + e.message); }
  }
  process.exit(code);
})();
