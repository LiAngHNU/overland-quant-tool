/* Headless boot + paint check for app.html: a recording DOM/canvas stub, no browser needed.
   Run: node test-app.js
   It exists because the phone page is all drawing - the only way to know the rail is level with
   the wheel centre, the damper is a tube in 前视, and no colour string is silently dropped, is to
   look at the canvas calls the page actually makes. */
const fs = require('fs');
const p = require('path');
const vm = require('vm');

const dir = __dirname;
const html = fs.readFileSync(p.join(dir, 'app.html'), 'utf8');
const cssText = (html.match(/<style>([\s\S]*?)<\/style>/) || [, ''])[1];
const bodyHTML = html.replace(/<script[\s\S]*?<\/script>/g, '')
  .match(/<body[^>]*>([\s\S]*)<\/body>/)[1];
const appScript = fs.readFileSync(p.join(dir, 'app.js'), 'utf8');

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL  ' + m); } else console.log('PASS  ' + m); };
const near = (a, b, tol, m) => ok(Math.abs(a - b) <= tol, m + ' (' + a.toFixed(4) + ' vs ' + b.toFixed(4) + ')');

/* ------------------------------------------------------- colour validation */
/* An invalid fillStyle assignment is silently ignored by a real canvas, which is how a broken
   rgba() string ends up painting in whatever colour the last valid one happened to be. */
function validColor(s) {
  if (typeof s !== 'string') return false;
  if (/^#[0-9a-f]{3,8}$/i.test(s)) return true;
  const m = s.match(/^rgba?\(([^)]*)\)$/i);
  if (!m) return false;
  const parts = m[1].split(',').map((x) => x.trim());
  if (parts.length < 3 || parts.length > 4) return false;
  return parts.every((x, i) => {
    const n = Number(x);
    return isFinite(n) && (i < 3 ? n >= 0 && n <= 255 : n >= 0 && n <= 1);
  });
}
function themeVars(theme) {
  const out = {};
  [/:root\s*\{([^}]*)\}/, new RegExp(':root\\[data-theme="' + theme + '"\\]\\s*\\{([^}]*)\\}')].forEach((re) => {
    const m = cssText.match(re);
    if (!m) return;
    m[1].split(';').forEach((d) => {
      const kv = d.split(':');
      if (kv[0] && kv[0].trim().charAt(0) === '-') out[kv[0].trim()] = kv.slice(1).join(':').trim();
    });
  });
  return out;
}

/* ------------------------------------------------------------------- DOM */
function camel(s) { return s.replace(/-([a-z])/g, (m, c) => c.toUpperCase()); }
function El(tag) {
  this.tagName = String(tag).toLowerCase();
  this.children = []; this.parent = null; this.dataset = {}; this.attrs = {};
  this.className = ''; this.style = {}; this.onclick = null;
  this._text = ''; this._html = ''; this._w = 0; this._h = 0;
  if (this.tagName === 'canvas') { this._cw = 200; this._ch = 158; }
}
El.prototype.appendChild = function (c) { c.parent = this; this.children.push(c); return c; };
/* A canvas the page builds out of an html string still has to answer getContext, and it needs a
   box to be drawn in - two-up on a 460 px card is roughly this much room per chart. */
El.prototype.getContext = function () {
  if (!this._ctx) { this._ctx = makeCtx(this, true); this.rec = this._ctx.rec; }
  return this._ctx;
};
El.prototype.all = function () {
  const out = [];
  (function walk(n) { n.children.forEach((c) => { out.push(c); walk(c); }); })(this);
  return out;
};
El.prototype.matches = function (sel) {
  const t = sel.trim();
  if (t.charAt(0) === '#') return this.attrs.id === t.slice(1);
  if (t.charAt(0) === '.') return this.className.split(/\s+/).indexOf(t.slice(1)) >= 0;
  return this.tagName === t;
};
El.prototype.querySelectorAll = function (sel) {
  const steps = sel.trim().split(/\s+/);
  let pool = this.all();
  for (let i = 0; i < steps.length; i++) {
    pool = pool.filter((e) => e.matches(steps[i]));
    if (i < steps.length - 1) pool = pool.reduce((a, e) => a.concat(e.all()), []);
  }
  return pool;
};
El.prototype.querySelector = function (sel) { return this.querySelectorAll(sel)[0] || null; };
function parseInto(root, s) {
  root.children = []; root._html = s;
  const stack = [root];
  const re = /<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let m, at = 0;
  const text = (chunk) => {
    const t = chunk.trim();
    if (t) stack[stack.length - 1]._text = (stack[stack.length - 1]._text || '') + t;
  };
  while ((m = re.exec(s))) {
    text(s.slice(at, m.index)); at = re.lastIndex;
    if (m[1] === '/') { if (stack.length > 1) stack.pop(); continue; }
    const e = new El(m[2]);
    const ar = /([\w-]+)\s*=\s*"([^"]*)"/g;
    let a;
    while ((a = ar.exec(m[3]))) {
      if (a[1] === 'class') e.className = a[2];
      else if (a[1].indexOf('data-') === 0) e.dataset[camel(a[1].slice(5))] = a[2];
      else e.attrs[a[1]] = a[2];
    }
    e.parent = stack[stack.length - 1];
    e.parent.children.push(e);
    stack.push(e);
  }
}
Object.defineProperty(El.prototype, 'innerHTML', {
  get() { return this._html; },
  set(h) { parseInto(this, h); }
});
Object.defineProperty(El.prototype, 'textContent', {
  get() { return this._text; },
  set(t) { this._text = String(t); this.children = []; }
});
Object.defineProperty(El.prototype, 'width', { get() { return this._w; }, set(v) { this._w = v; } });
Object.defineProperty(El.prototype, 'height', { get() { return this._h; }, set(v) { this._h = v; } });
Object.defineProperty(El.prototype, 'clientWidth', { get() { return this._cw || 0; } });
Object.defineProperty(El.prototype, 'clientHeight', { get() { return this._ch || 0; } });

/* ------------------------------------------------------------ canvas stub */
function Gradient() { this.stops = []; }
Gradient.prototype.addColorStop = function (o, c) {
  this.stops.push([o, c]);
  if (!validColor(c)) this.bad = c;
};

function makeCtx(canvas, log) {
  const rec = { ops: [], bad: [], fills: 0, strokes: 0, texts: 0 };
  const st = { fillStyle: '#000000', strokeStyle: '#000000', lineWidth: 1, dash: null,
    textAlign: 'start', textBaseline: 'alphabetic', font: '' };
  let path = [];
  function push(type, style, extra) {
    rec[type] = (rec[type] || 0) + 1;
    if (style !== undefined && style !== null && typeof style !== 'object' && !validColor(style)) {
      rec.bad.push(type + ':' + style);
    }
    if (style && typeof style === 'object' && style.bad) rec.bad.push(type + ':gradient ' + style.bad);
    if (log) rec.ops.push(Object.assign({ type: type, style: style, dash: st.dash,
      align: st.textAlign }, extra || {}));
  }
  const ctx = {
    canvas: canvas, rec: rec,
    save() {}, restore() {}, setTransform() {}, translate() {}, scale() {},
    beginPath() { path = []; },
    moveTo(x, y) { path.push({ x: x, y: y }); },
    lineTo(x, y) { path.push({ x: x, y: y }); },
    closePath() {},
    arc(x, y, r) { path.push({ x: x, y: y, r: r }); },
    rect(x, y, w, h) { path.push({ x: x, y: y, w: w, h: h }); },
    fill() { push('fill', st.fillStyle, { path: path.slice() }); },
    stroke() { push('stroke', st.strokeStyle, { path: path.slice() }); },
    fillRect(x, y, w, h) { push('fillRect', st.fillStyle, { x: x, y: y, w: w, h: h }); },
    clearRect() {}, strokeRect() {},
    fillText(t, x, y) { push('text', st.fillStyle, { text: String(t), x: x, y: y }); },
    strokeText() {},
    measureText(t) { return { width: String(t).length * 6 }; },
    setLineDash(d) { st.dash = d ? d.slice() : null; },
    createLinearGradient() { return new Gradient(); },
    drawImage(img, x, y, w, h) { push('blit', null, { x: x, y: y, w: w || img.width, h: h || img.height }); }
  };
  ['lineWidth', 'lineCap', 'lineJoin', 'textAlign', 'textBaseline', 'font',
    'imageSmoothingEnabled', 'imageSmoothingQuality'].forEach((k) => {
    Object.defineProperty(ctx, k, { set(v) { st[k] = v; }, get() { return st[k]; } });
  });
  ['fillStyle', 'strokeStyle'].forEach((k) => {
    Object.defineProperty(ctx, k, {
      set(v) { if (typeof v === 'string' && !validColor(v)) rec.bad.push(k + ':' + v); st[k] = v; },
      get() { return st[k]; }
    });
  });
  return ctx;
}

/* ---------------------------------------------------------------- sandbox */
const SIZE = { w: 436, h: 480 };

function boot(query) {
  const docEl = new El('html');
  docEl.attrs['data-theme'] = (html.match(/<html[^>]*data-theme="(\w+)"/) || [, 'gold'])[1];
  const body = new El('body');
  docEl.appendChild(body);
  parseInto(body, bodyHTML);
  let theme = docEl.attrs['data-theme'];

  const nodes = () => [docEl].concat(docEl.all());
  const byId = (id) => nodes().filter((e) => e.attrs.id === id)[0] || null;
  const made = [];

  function wireCanvas(e, log) {
    e._ctx = makeCtx(e, log);
    e.rec = e._ctx.rec;
    e.getContext = () => e._ctx;
    e.listeners = {};
    e.addEventListener = function (t, fn) { (e.listeners[t] = e.listeners[t] || []).push(fn); };
    e.fire = function (t, ev) { (e.listeners[t] || []).forEach((fn) => fn(ev)); };
    e.setPointerCapture = () => {};
    e.getBoundingClientRect = () => ({ width: SIZE.w, height: SIZE.h, left: 0, top: 0 });
    return e;
  }
  wireCanvas(byId('stage'), true);
  byId('stage')._cw = SIZE.w; byId('stage')._ch = SIZE.h;

  const sandbox = { console, Math, JSON, Date, Object, Error, isFinite, NaN, Infinity, Set, Map,
    RegExp, String, Number, Boolean, parseInt, parseFloat, encodeURIComponent, decodeURIComponent,
    setTimeout, setInterval: () => 0, clearInterval: () => {},
    Buffer, Uint8Array, Int16Array, Uint16Array, Int32Array, Float32Array, ArrayBuffer,
    performance: { now: () => Date.now() } };
  /* The preset jump is a tween, so rAF has to actually run or a tap never arrives anywhere. */
  let rafQ = [];
  sandbox.requestAnimationFrame = (fn) => rafQ.push(fn);
  sandbox.cancelAnimationFrame = () => { rafQ = []; };
  sandbox.flushRaf = () => {
    let n = 0;
    while (rafQ.length && n++ < 400) rafQ.shift()(sandbox.performance.now() + n * 16);
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox; sandbox.self = sandbox;
  sandbox.document = {
    documentElement: docEl, body: body,
    getElementById: byId,
    querySelectorAll: (s) => body.querySelectorAll(s),
    createElement: (t) => {
      const e = new El(t);
      if (t === 'canvas') wireCanvas(e, false);
      made.push(e);
      return e;
    }
  };
  sandbox.getComputedStyle = () => {
    const v = themeVars(theme);
    return { getPropertyValue: (n) => (n in v ? v[n] : '') };
  };
  sandbox.localStorage = { _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; },
    setItem(k, v) { this._d[k] = String(v); } };
  /* every boot reads the app back through the ?dbg seam, so it is always open */
  sandbox.location = { search: query + (query.indexOf('dbg') >= 0 ? '' : '&dbg=1') };
  sandbox.addEventListener = () => {};
  docEl.setAttribute = function (k, v) { this.attrs[k] = v; if (k === 'data-theme') theme = v; };
  docEl.getAttribute = function (k) { return this.attrs[k]; };

  vm.createContext(sandbox);
  ['kinematics.js', 'geometry.js', 'meshes.js', 'mesh3d.js'].forEach((f) =>
    vm.runInContext(fs.readFileSync(p.join(dir, f), 'utf8'), sandbox, { filename: f }));
  const t0 = Date.now();
  vm.runInContext(appScript, sandbox, { filename: 'app.js' });
  const out = { sb: sandbox, byId: byId, stage: byId('stage'),
    soft: made.filter((e) => e.tagName === 'canvas')[0], ms: Date.now() - t0 };
  /* the chart row is rebuilt whenever the view changes, so read it live off the DOM */
  Object.defineProperty(out, 'plots', { get: () => byId('plots').querySelectorAll('canvas') });
  return out;
}

let A;
try { A = boot('?dbg=1'); } catch (e) {
  console.log('FAIL  app.html threw on boot: ' + e.message + '\n      ' +
    String(e.stack).split('\n').slice(1, 5).join('\n      '));
  process.exit(1);
}
console.log('      booted and painted in ' + A.ms + ' ms');
ok(true, 'app.html boots without throwing');

const GEO = A.sb.GEO, ACCENT = themeVars('gold')['--accent'];
const ops = A.stage.rec.ops;
const bad = A.stage.rec.bad.concat(A.soft.rec.bad,
  [].concat.apply([], A.plots.map((c) => c.rec.bad)));

/* ---- 1. every colour that reached a canvas was parseable ---- */
ok(bad.length === 0, 'every canvas colour is valid (' + ops.length + ' stage ops, ' +
  bad.slice(0, 3).join(' | ') + ')');

/* ---- 2. the grey model is rasterised and blitted across the whole stage ---- */
ok(A.soft.rec.fill > 500, 'the offscreen pass rasterises ' + A.soft.rec.fill + ' shell faces');
const blit = ops.filter((o) => o.type === 'blit')[0];
ok(!!blit, 'the grey model is blitted onto the stage');
ok(blit && blit.w >= A.stage.width - 1 && blit.h >= A.stage.height - 1,
  'the blit covers the full canvas (' + (blit && blit.w) + 'x' + (blit && blit.h) + ' of ' +
  A.stage.width + 'x' + A.stage.height + ')');

/* ---- 3. the three overlay families, in the hues the layout asks for ---- */
const HUES = {
  gold: { arm: '104,176,255', tube: '240,200,110', knu: '255,112,106' },
  green: { arm: '21,86,170', tube: '176,124,10', knu: '182,52,44' }
};
const HUE = HUES.gold;
Object.keys(HUE).forEach((k) => {
  const f = ops.filter((o) => o.type === 'fill' && String(o.style).indexOf(HUE[k]) >= 0).length;
  const s = ops.filter((o) => o.type === 'stroke' && String(o.style).indexOf(HUE[k]) >= 0).length;
  ok(f >= 1 && s >= 1, k + ': translucent fill + outline in rgb(' + HUE[k] + ') - ' + f + ' fills, ' + s + ' strokes');
});

/* ---- 4. the damper must read as a tube in 前视, not a hairline ---- */
const tube = ops.filter((o) => o.type === 'fill' && String(o.style).indexOf(HUE.tube) >= 0 &&
  o.path.length === 4)[0];
ok(!!tube, 'the damper silhouette is a four-corner fill');
const tubeW = tube ? Math.hypot(tube.path[0].x - tube.path[3].x, tube.path[0].y - tube.path[3].y) : 0;
ok(tubeW > 12, 'the damper body is ' + tubeW.toFixed(1) + ' px wide in 前视');

/* ---- 5. the rail is its own long scale over the stroke the machine actually allows ---- */
const APP = A.sb.__app;
ok(!!APP, 'the page publishes its geometry under ?dbg so the rail can be checked, not eyeballed');
const g = APP.railGeom();
const pxmm = (g.bot - g.top) / (APP.domain[1] - APP.domain[0]);
const thumb = ops.filter((o) => o.type === 'fill' && o.path.length === 1 &&
  o.path[0].r === APP.thumbR)[0];
ok(!!thumb, 'the rail thumb is drawn as a ' + APP.thumbR * 2 + ' px disc');
ok(APP.railWidth >= 100, 'the rail column is ' + APP.railWidth + ' px, so the buttons and the ' +
  'numbers both have room');
ok(g.x > 60, 'and the track itself sits at x=' + g.x.toFixed(0) + ', clear of the preset column');
ok(g.bot - g.top > SIZE.h * 0.8, 'the track runs ' + (g.bot - g.top).toFixed(0) + ' px of the ' +
  SIZE.h + ' px stage, not a band inside it');
ok(pxmm / APP.cam().px > 2, 'the rail is ' + pxmm.toFixed(2) + ' px/mm against the model\'s ' +
  APP.cam().px.toFixed(2) + ', so the finger gets the whole card for the travel');
ok(APP.domain[1] > 190 && APP.domain[0] < -100, 'the scale spans +' + APP.domain[1].toFixed(1) +
  ' mm of bump to ' + APP.domain[0].toFixed(1) + ' mm of droop');
ok(APP.stroke[1] > 190, 'the ceiling is the damper going solid at ' + APP.stroke[1].toFixed(1) +
  ' mm, not the old guessed 82');

const grad = ops.filter((o) => o.type === 'text' && /^[+−]\d{2,3}$/.test(o.text));
ok(grad.length >= 5, 'the rail is numbered every 50 mm: ' + grad.map((t) => t.text).join(' '));
ok(!ops.some((o) => o.type === 'text' && /^−0/.test(o.text)), 'no label anywhere prints −0');
if (thumb && grad.length) {
  const hi = grad.filter((t) => t.text === '+100')[0];
  const rel = APP.rel();
  near(thumb.path[0].y, hi.y - 3 - (rel - 100) * pxmm, 0.6,
    'the thumb sits where the rail scale says ' + rel.toFixed(1) + ' mm belongs');
}

/* a lift raises the body, so in the chassis frame it is the wheel that comes down */
const btns = A.byId('lifts').children;
ok(btns.length === 5 && btns.map((b) => b.textContent).join('/') ===
  APP.presets.map((p) => p.label).join('/'),
  'the five ride heights are real buttons, styled like the view switch: ' +
  btns.map((b) => b.textContent).join(' '));
ok(APP.presets.every((p) => p.rel <= 0), 'and they sit on the extension side: ' +
  APP.presets.map((p) => p.rel.toFixed(1)).join(' '));
ok(!APP.presets.some((p) => p.rel < APP.domain[0]), 'every mark is inside the reachable band');
ok(!ops.some((o) => o.type === 'text' && /^(原厂|[\d.]+″)$/.test(o.text)),
  'the rail no longer draws them itself - they are DOM buttons now');
const legs = ops.filter((o) => o.type === 'stroke' && o.dash && o.dash.join() === '1,3');
ok(legs.length === 0, 'no leader ties the thumb to the wheel centre any more - the scales differ');

/* ET +36 puts the rubber, and the footprint under it, inboard of the hub the scan measured */
near(APP.et, 36, 0, 'the viewer carries the factory ET of +36');
(function () {
  const pose = APP.wb.solve(APP.st.th), px = APP.cam().px;
  const hub = APP.proj(pose.wheelCentre), foot = APP.proj(APP.contact(pose));
  near(hub[0] - foot[0], 36 * px, 0.4, 'in 前视 the contact centre is ' +
    (36 * px).toFixed(1) + ' px - 36 mm - to the LEFT of the hub');
})();

/* ---- 5b. every pixel of the rail resolves, so a drag cannot stall ---- */
(function () {
  const S = boot('?dbg=1'), T = S.sb.__app, tg = T.railGeom();
  const n = 40, seen = [];
  let stall = 0;
  S.stage.fire('pointerdown', { pointerId: 1, clientX: tg.x, clientY: tg.top });
  for (let i = 0; i <= n; i++) {
    S.stage.fire('pointermove', {
      pointerId: 1, clientX: tg.x, clientY: tg.top + (tg.bot - tg.top) * i / n
    });
    if (i && seen[i - 1] - T.rel() <= 0) stall++;
    seen.push(T.rel());
  }
  ok(stall === 0, 'one continuous drag never stalls: ' + seen[0].toFixed(1) + ' mm down to ' +
    seen[n].toFixed(1) + ' mm in ' + n + ' steps');
  ok(Math.abs(seen[0] - T.domain[1]) < 0.6 && Math.abs(seen[n] - T.domain[0]) < 0.6,
    'and it reaches both ends of the domain, ' + T.domain[0] + ' to +' + T.domain[1]);
})();

/* ---- 5c. pressing a ride-height button glides there and lights itself up ---- */
const B = boot('?dbg=1');
const C = B.sb.__app, cg = C.railGeom();
C.presets.forEach(function (p, i) {
  const btn = B.byId('lifts').children[i];
  ok(typeof btn.onclick === 'function', p.label + ' is wired');
  btn.onclick();
  B.sb.flushRaf();
  const off = Math.abs(C.rel() - p.rel);
  ok(off < 0.1, 'pressing ' + p.label + ' lands at ' + p.rel.toFixed(1) + ' mm - off by ' +
    off.toFixed(3) + ', readout "' + B.byId('read').textContent + '"');
  ok(btn.className === 'on', p.label + ' lights up as the active gear');
  ok(B.byId('lifts').children.filter((x) => x.className === 'on').length === 1,
    p.label + ': exactly one gear is lit');
});
(function () {
  const y = C.relY(cg, C.domain[1] + 30);            // shove the finger past the top of the scale
  B.stage.fire('pointerdown', { pointerId: 1, clientX: cg.x, clientY: y });
  B.stage.fire('pointermove', { pointerId: 1, clientX: cg.x, clientY: y - 20 });
  ok(Math.abs(C.rel() - C.domain[1]) < .6 && C.rel() <= C.stroke[1],
    'the rail stops at the damper solid point, ' + C.rel().toFixed(1) + ' mm of ' +
    C.stroke[1].toFixed(1));
})();
ok(B.byId('read').children.length === 0 && B.byId('len').children.length === 0,
  'the readout stays plain text');

/* ---- 5e. the pills hang off the rail's own millimetre scale ---- */
(function () {
  const S = boot('?dbg=1'), T = S.sb.__app, tg = T.railGeom();
  const tops = S.byId('lifts').children.map((b) => parseFloat(b.style.top));
  ok(tops.length === 5 && tops.every((y) => isFinite(y)),
    'every ride-height pill is placed by hand: ' + tops.map((y) => y.toFixed(0)).join(' '));
  const want = T.presets.map((t) => T.relY(tg, t.rel));
  ok(tops.every((y, i) => y >= want[i] - .5), 'and never above the height it stands for');
  ok(tops.every((y, i) => y - want[i] < 26), 'within ' + Math.max(0, Math.round(Math.max(...
    tops.map((y, i) => y - want[i])))) + ' px of it, so the label still reads as the mark');
  ok(tops.every((y, i) => !i || y - tops[i - 1] >= 20),
    'yet no two of them land on each other: ' + tops.map((y, i) =>
      (i ? (y - tops[i - 1]).toFixed(0) : '—')).join('/'));
  const marks = ops.filter((o) => o.type === 'stroke' && o.path.length === 2 &&
    Math.abs(o.path[0].x - (tg.x - 6)) < .01 && Math.abs(o.path[1].x - (tg.x - 15)) < .01 &&
    Math.abs(o.path[0].y - o.path[1].y) < .01 && want.some((y) => Math.abs(y - o.path[0].y) < .01));
  ok(marks.length === T.presets.length, 'the track ticks every marked height, so a nudged pill ' +
    'still points at its true millimetres');
})();

/* ---- 5d. grabbing the thumb drags from under the finger, not to it ---- */
(function () {
  const S = boot('?dbg=1'), T = S.sb.__app, sg = T.railGeom();
  const y = T.relY(sg, 0) + 5;                      // 5 px off the factory thumb: a grab, not a jump
  S.stage.fire('pointerdown', { pointerId: 1, clientX: sg.x, clientY: y });
  S.stage.fire('pointermove', { pointerId: 1, clientX: sg.x, clientY: y + 30 });
  const want = -30 / sg.pmm;
  ok(Math.abs(T.rel() - want) < .05, 'the thumb kept its offset: ' + T.rel().toFixed(2) +
    ' mm where the finger asked for ' + want.toFixed(2));
  const U = boot('?dbg=1'), V2 = U.sb.__app, ug = V2.railGeom();
  U.stage.fire('pointerdown', { pointerId: 1, clientX: ug.x, clientY: V2.relY(ug, 60) });
  ok(Math.abs(V2.rel() - 60) < .05, 'a press on bare track still jumps straight there');
})();

/* ---- 6. the four live readings, at the factory pose, all inside tolerance ---- */
const LABELS = ['主销内倾', '主销后倾', '前轮外倾', '前轮前束'];
const rows = A.byId('live').querySelectorAll('.r');
ok(rows.length === 4, 'the live panel carries four rows');
const got = rows.map((r) => ({ i: r.querySelector('i').textContent,
  b: r.querySelector('b').textContent, e: r.querySelector('em').textContent,
  c: r.querySelector('em').className }));
ok(got.map((g) => g.i).join('/') === LABELS.join('/'), 'the live panel is labelled ' + LABELS.join('/'));
ok(got.every((g) => g.c === 'ok'), 'the factory height puts all four in tolerance - ' +
  got.map((g) => g.i + g.b + g.e + '[' + g.c + ']').join(' '));
ok(got.every((g) => /^\d+\.\d\d°$/.test(g.b)), 'values print to 0.01°: ' + got.map((g) => g.b).join(' '));
const spec = GEO.align;
near(parseFloat(got[0].b), spec.sai_deg.fit_deg, 0.005, 'the live 主销内倾 matches the fitted spec pose');
near(parseFloat(got[1].b), spec.caster_deg.fit_deg, 0.005, 'the live 主销后倾 matches the fitted spec pose');
(function () {
  const pose = A.sb.__app.wb.solve(A.sb.__app.st.th);
  const read = A.byId('read').textContent, len = A.byId('len').textContent;
  ok(/^轮心行程：[+−]\d{3}\.\dmm$/.test(read), 'the stage reads travel as +000.0mm: ' + read);
  ok(/^减震长度：\d{3}\.\dmm$/.test(len), 'and the damper eye-to-eye the same way: ' + len);
  near(parseFloat(read.slice(5).replace('−', '-')), pose.travel - GEO.factory_travel_mm, .06,
    'the travel number is the model\'s own');
  near(parseFloat(len.slice(5)), pose.shockLength, .06, 'so is the damper length');
  ok(!/压缩余|回弹余|拖动/.test(read + len), 'no stroke-budget line, no drag hint: ' + read + ' / ' + len);
})();

/* ---- 7. controls are built from the data ---- */
const views = A.byId('views').children;
ok(views.map((b) => b.dataset.v).join('/') === 'front/side/top',
  'the view switch offers 前视/侧视/俯视: ' + views.map((b) => b.textContent).join(' '));
const car = A.byId('car').children, yr = A.byId('year').children;
ok(car.length === 2 && car[0].textContent === GEO.vehicle.model &&
  car[1].textContent === '更多车型待开发' && car[1].attrs.disabled === 'disabled',
  'the 车型 dropdown is filled from geometry.js and tails a row nobody can pick: ' +
  car.map((o) => o.textContent + (o.attrs.disabled ? '(off)' : '')).join(' '));
ok(yr.length === GEO.vehicle.years.length + 1 &&
  yr[yr.length - 1].attrs.disabled === 'disabled' && yr[yr.length - 1].textContent === '更多车型待开发',
  'the 年款 dropdown lists ' + GEO.vehicle.years.length + ' entry and the same waitlist row');
ok(A.byId('night') && A.byId('night').children.some((c) => c.textContent === '夜间模式'),
  'the palette is one switch, not two buttons');
ok(A.byId('theme') === null, 'the 白绿/黑金 pair is gone');
(function () {
  const S = boot('?dbg=1'), root = S.sb.document.documentElement;
  const seen = [root.attrs['data-theme']];
  S.byId('night').onclick(); seen.push(root.attrs['data-theme']);
  S.byId('night').onclick(); seen.push(root.attrs['data-theme']);
  ok(seen.join('/') === 'gold/green/gold' && S.byId('night').className === 'switch on',
    'night on -> off -> on walks gold / green / gold and the switch follows: ' + seen.join(' '));
})();
ok(views.filter((b) => b.className === 'on').map((b) => b.dataset.v).join() === 'front',
  '前视 is the default view');

/* ---- 8. 前视 charts the two angles in its own plane, side by side ---- */
ok(APP.curves().join('/') === 'sai_deg/camber_deg',
  '前视 draws 主销内倾 and 前轮外倾 together: ' + APP.curves().join(' '));
ok(A.plots.length === 2, 'and they get two canvases, not one tab at a time');
A.plots.forEach(function (c, i) {
  const o = c.rec.ops, key = APP.curves()[i];
  const band = o.filter((x) => x.type === 'fillRect')[0];
  ok(!!band && band.h > 0, key + ': tolerance band is a ' + (band && band.h.toFixed(1)) + ' px fillRect');
  const curve = o.filter((x) => x.type === 'stroke' && x.path.length > 60)
    .sort((a, b) => b.path.length - a.path.length)[0];
  ok(!!curve, key + ': the curve is a ' + (curve ? curve.path.length : 0) + '-point polyline');
  ok(curve && curve.style === ACCENT, key + ': the curve uses the accent colour');
  const axis = o.filter((x) => x.type === 'text' && /(?:^|\s)[+−-]?\d+$/.test(x.text) &&
    Math.abs(x.y - (158 - 6)) < 1);
  ok(o.filter((x) => x.type === 'text' && /mm$/.test(x.text)).length >= 1 && axis.length >= 2,
    key + ': the travel axis is labelled at both ends and at zero, unit once');
  const boxes = o.filter((x) => x.type === 'text').map((x) => {
    const w = x.text.length * 5.3, al = x.align || 'left';
    return [al === 'center' ? x.x - w / 2 : al === 'right' ? x.x - w : x.x,
            x.y - 9, al === 'center' ? x.x + w / 2 : al === 'right' ? x.x : x.x + w, x.y + 2];
  });
  const hits = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a[0] < b[2] - 1 && b[0] < a[2] - 1 && a[1] < b[3] - 1 && b[1] < a[3] - 1) hits.push(i + '/' + j);
  }
  ok(hits.length === 0, key + ': no two canvas labels land on each other' +
    (hits.length ? ' - ' + hits.map((k) => {
      const t = o.filter((x) => x.type === 'text')[+k.split('/')[0]];
      return t.text;
    }).join(' ') : ''));
  ok(o.filter((x) => x.type === 'text' && /°$/.test(x.text)).length >= 3,
    key + ': the angle axis is labelled');
  const sp = c.parent.querySelector('.spec');
  ok(/标准/.test(sp.innerHTML) && /偏差/.test(sp.innerHTML),
    key + ': the caption prints the target and the deviation');
});

/* ---- 9. nothing is drawn off-stage ---- */
const stray = ops.filter((o) => o.type === 'text' &&
  (o.x < -2 || o.x > SIZE.w + 2 || o.y < -6 || o.y > SIZE.h + 6));
ok(stray.length === 0, 'no canvas label falls outside the stage' +
  (stray.length ? ': ' + stray.map((s) => s.text + '@' + s.x.toFixed(0) + ',' + s.y.toFixed(0)).join(' ') : ''));

/* ---- 10. dragging the model moves the wheel the way the finger does ---- */
{
  const D = boot('?dbg=1'), E = D.sb.__app;
  const thumbOf = (o) => o.filter((x) => x.type === 'fill' && x.path.length === 1 &&
    x.path[0].r === E.thumbR).pop();
  const y0 = thumbOf(D.stage.rec.ops).path[0].y, rel0 = E.rel();
  D.stage.fire('pointerdown', { pointerId: 1, clientX: 300, clientY: 400 });
  D.stage.fire('pointermove', { pointerId: 1, clientX: 300, clientY: 340 });   // 60 px up
  const rel1 = E.rel();
  ok(rel1 > rel0 + 20, 'dragging the model up lifts the wheel ' + (rel1 - rel0).toFixed(1) + ' mm');
  const y1 = thumbOf(D.stage.rec.ops).path[0].y;
  ok(y1 < y0 - 20, 'and the rail thumb runs with it, ' + (y0 - y1).toFixed(1) + ' px');
  ok(/^轮心行程：\+/.test(D.byId('read').textContent),
    'the travel readout goes positive on bump-up: ' + D.byId('read').textContent);
  [1400, 2400, 3400, 4400].forEach((y) =>
    D.stage.fire('pointermove', { pointerId: 1, clientX: 300, clientY: y }));
  const relA = E.rel();
  D.stage.fire('pointermove', { pointerId: 1, clientX: 300, clientY: 5400 });
  ok(Math.abs(E.rel() - relA) < 1e-9 && Math.abs(relA - E.domain[0]) < .05,
    'the wheel settles on the droop stop at ' + relA.toFixed(1) + ' mm instead of running off');
  D.stage.fire('pointerup', { pointerId: 1, clientX: 300, clientY: 5400 });
  const yB = thumbOf(D.stage.rec.ops).path[0].y;
  D.stage.fire('pointermove', { pointerId: 1, clientX: 300, clientY: 40 });
  ok(Math.abs(thumbOf(D.stage.rec.ops).path[0].y - yB) < .01, 'releasing the pointer stops the wheel');
}

/* ---- 11. the other states boot clean, and each carries its own chart ---- */
[['?v=side', '侧视', 'gold', 'caster_deg'],
 ['?v=top', '俯视', 'gold', 'toe_deg'],
 ['?theme=green', '白绿', 'green', 'sai_deg/camber_deg'],
 ['?v=top&theme=green&lift=3.0', '俯视+白绿+3寸', 'green', 'toe_deg']].forEach((c) => {
  const H = HUES[c[2]], TUBE = c[0].indexOf('green') >= 0 ? H.tube : HUE.tube, top = c[0].indexOf('top') >= 0;
  let S;
  try { S = boot(c[0]); } catch (e) { ok(false, c[1] + ' boots: ' + e.message); return }
  const b2 = S.stage.rec.bad.concat(S.soft.rec.bad,
    [].concat.apply([], S.plots.map((x) => x.rec.bad)));
  ok(b2.length === 0, c[1] + ': clean boot, ' + b2.length + ' bad colours');
  ok(S.sb.__app.curves().join('/') === c[3], c[1] + ': the chart row follows the view - ' +
    S.sb.__app.curves().join(' '));
  ok(S.soft.rec.fill > 500 && S.stage.rec.fill > 8,
    c[1] + ': ' + S.soft.rec.fill + ' shell faces + ' + S.stage.rec.fill + ' overlay fills');
  if (!top) {
    const t2 = S.stage.rec.ops.filter((o) => o.type === 'fill' &&
      String(o.style).indexOf(TUBE) >= 0 && o.path.length === 4)[0];
    const w = t2 ? Math.hypot(t2.path[0].x - t2.path[3].x, t2.path[0].y - t2.path[3].y) : 0;
    ok(w > 12, c[1] + ': the damper is a ' + w.toFixed(1) + ' px tube');
  } else {
    ok(!S.stage.rec.ops.some((o) => o.type === 'text' && /接地面/.test(o.text)),
      c[1] + ': looking down there is no horizon, so no ground line either');
    ok(S.stage.rec.ops.some((o) => o.type === 'text' && /行驶方向/.test(o.text)),
      c[1] + ': the plan view carries a straight-ahead datum');
    const toe = S.stage.rec.ops.filter((o) => o.type === 'text' && /前轮前束/.test(o.text))[0];
    ok(!!toe && toe.x > 0 && toe.x < SIZE.w, c[1] + ': the toe wedge is labelled on stage');
  }
  const th = S.byId('live').querySelectorAll('.r');
  const verdicts = th.map((r) => r.querySelector('em').className);
  ok(th.length === 4 && verdicts.every((v) => v === 'ok' || v === 'no'),
    c[1] + ': the four live readings survive the switch');
  ok(c[0].indexOf('lift') >= 0 ? verdicts.indexOf('no') >= 0 : verdicts.every((v) => v === 'ok'),
    c[1] + ': the verdicts follow the kinematics, not the theme - ' + verdicts.join(','));
  if (c[0].indexOf('green') >= 0) {
    ok(S.stage.rec.ops.some((o) => String(o.style).indexOf(H.arm) >= 0),
      c[1] + ': 白绿 swaps the arm lines to rgb(' + H.arm + ')');
  }
  const v = S.byId('views').children.filter((x) => x.className === 'on').map((x) => x.dataset.v).join();
  ok(v === (c[0].match(/v=(\w+)/) || [, 'front'])[1], c[1] + ': active view = ' + v);
  const stray = S.stage.rec.ops.filter((o) => o.type === 'text' &&
    (o.x < -2 || o.x > SIZE.w + 2 || o.y < -6 || o.y > SIZE.h + 6));
  ok(stray.length === 0, c[1] + ': no label falls off the stage' +
    (stray.length ? ' - ' + stray.map((s) => s.text + '@' + s.x.toFixed(0)).join(' ') : ''));
});

/* ---- 12. 俯视 looks down, with the nose up and the car centre to the right ---- */
{
  const T = boot('?v=top'), W = T.sb.__app;
  const c = W.cam();
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  ok(dot(c.fwd, [0, 0, -1]) > .999, '俯视 looks straight down');
  ok(dot(c.up, [-1, 0, 0]) > .999, 'the nose of the car is up on screen');
  ok(dot(c.right, [0, 1, 0]) > .999, 'and inboard (toward the car centre) is to the right');
  const pose = W.wb.solve(W.st.th);
  const mid = W.tyreMid(pose), hub = pose.wheelCentre;
  ok(mid[1] - hub[1] > 35 && mid[1] - hub[1] < 37,
    'the tyre plane sits 36 mm inboard of the hub the scan found: ΔY=' + (mid[1] - hub[1]).toFixed(2));
  const dx = W.proj(mid)[0] - W.proj(hub)[0];
  ok(dx > 34 * c.px && dx < 38 * c.px,
    'so in 俯视 the rubber lies ' + (dx / c.px).toFixed(1) + ' mm to the right of the hub on screen');
  /* switching through all three views keeps the overlay and the chart row in step */
  ['side', 'top', 'front'].forEach(function (v) {
    const b = T.byId('views').children.filter((x) => x.dataset.v === v)[0];
    b.onclick();
    ok(W.st.view === v, 'tapping ' + b.textContent + ' switches the view');
    ok(W.curves().length === (v === 'front' ? 2 : 1), v + ': the row shows ' + W.curves().join(' '));
    ok(T.plots.every((p) => p.rec.ops.some((x) => x.type === 'stroke')), v + ': the charts redrew');
  });
  ok(T.stage.rec.ops.some((o) => o.type === 'text' && /主销内倾/.test(o.text)),
    'back in 前视 the protractor measures the kingpin again, not the toe wedge');
}

/* ---- 13. the package stays legal for the 小红书 小工具 container ---- */
{
  /* Comments talk about the capabilities the code must not call, so scan the code without them. */
  const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const libs = ['geometry.js', 'kinematics.js', 'meshes.js', 'mesh3d.js', 'app.js']
    .map((f) => code(fs.readFileSync(p.join(dir, f), 'utf8'))).join('\n');
  const all = code(html) + '\n' + libs;

  const inline = html.match(/<script(?![^>]*\ssrc=)[^>]*>/g) || [];
  ok(inline.length === 0, 'no inline <script>: the container CSP has no unsafe-inline' +
    (inline.length ? ' -> ' + inline.join(' ') : ''));
  const tags = html.match(/<script[^>]*>/g) || [];
  ok(tags.length === 5 && tags.every((t) => /src="\.\/[\w.]+\.js"/.test(t)),
    'all five scripts are same-origin relative files: ' + tags.length);
  ok(!/type="module"|<base\s|<iframe|<object|https?:\/\/[^"'\s]*\.(com|cn|net|org|io)\b/.test(html),
    'no module scripts, no <base>, no frame, no external host in the entry');
  ok(!/^\s*(import|export)\s/m.test(libs), 'no import / export in the delivered scripts');

  const banned = ['fetch(', 'XMLHttpRequest', 'new WebSocket(', 'new EventSource(',
    'navigator.geolocation', 'navigator.clipboard', 'document.execCommand', 'new Worker(',
    'navigator.serviceWorker', 'requestFullscreen', 'eval(', 'new Function(', 'WebAssembly',
    'window.open(', 'window.prompt(', 'localStorage', 'sessionStorage', 'indexedDB',
    'document.cookie', 'location.href =', 'target="_blank"'];
  const hits = banned.filter((b) => all.indexOf(b) >= 0);
  ok(hits.length === 0, 'no disabled capability is referenced' + (hits.length ? ' -> ' + hits.join(', ') : ''));

  /* Chrome 61 is the floor: no flex gap, no bare clamp()/env(), no logical inset. */
  const gaps = cssText.match(/(^|[^-])\bgap\s*:/g) || [];
  ok(gaps.length === 0, 'the stylesheet spaces flex children with margins, not gap' +
    (gaps.length ? ' -> ' + gaps.length + ' gap declaration(s)' : ''));
  ok(/grid-gap:\s*3px 9px/.test(cssText), 'the one grid uses the Chrome 57 grid-gap spelling');
  ok(/height:\s*44vh;\s*height:\s*clamp\(/.test(cssText),
    'clamp() only layers on top of a plain vh height');
  ok(/padding:\s*10px 12px 22px[\s\S]{0,200}padding-bottom:\s*calc\(22px \+ var\(--safe-area-inset-bottom, env\(/
    .test(cssText), 'the safe-area inset keeps a static 22px first and reads the container variable');
  ok(/-webkit-appearance:\s*none;\s*appearance:\s*none/.test(cssText),
    'the select arrow needs the prefixed appearance');
  ok(!/(^|[^-\w])inset:\s|:has\(|aspect-ratio|backdrop-filter|:focus-visible|@container|@layer/.test(cssText),
    'no post-61 shorthand, pseudo-class or at-rule in the CSS');

  /* ES2017 ceiling: the WebView parses the file or nothing runs, so check the syntax itself. */
  ok(!/\?\?|\?\.[a-zA-Z_[(]|=>|`|\bclass\s+[A-Z]|\basync\b|\bawait\b/.test(libs),
    'the delivered JS stays ES5 - no arrow, template, class, optional chain or async syntax');

  /* 首屏: with app.js held back the entry still shows the real card shapes. */
  const liveRows = (bodyHTML.match(/class="r"/g) || []).length;
  const cells = (bodyHTML.match(/class="cell"/g) || []).length;
  ok(liveRows === 4, 'the angle chip is written out statically, not left to JS: ' + liveRows + ' rows');
  ok(cells === 2, 'the 前视 chart pair is pre-rendered: ' + cells + ' cells');
  ok(/<h1>悬架升高改装计算器<\/h1>/.test(bodyHTML), 'the title is in the HTML before any script runs');
}

console.log(fails ? '\n' + fails + ' FAILED' : '\nall app checks passed');
process.exit(fails ? 1 : 0);
