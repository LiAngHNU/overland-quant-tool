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
  let tx = 0, ty = 0, tstack = [];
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
    save() { tstack.push([tx, ty]); }, restore() { const t = tstack.pop(); if (t) { tx = t[0]; ty = t[1]; } },
    setTransform(a, b, c, d, e, f) { tx = e || 0; ty = f || 0; },
    translate(x, y) { tx += x; ty += y; },
    scale() {}, clip() {},
    beginPath() { path = []; },
    moveTo(x, y) { path.push({ x: x + tx, y: y + ty }); },
    lineTo(x, y) { path.push({ x: x + tx, y: y + ty }); },
    arcTo(x1, y1, x2, y2) { path.push({ x: x2 + tx, y: y2 + ty }); },
    closePath() {},
    arc(x, y, r) { path.push({ x: x + tx, y: y + ty, r: r }); },
    rect(x, y, w, h) { path.push({ x: x + tx, y: y + ty, w: w, h: h }); },
    fill() { push('fill', st.fillStyle, { path: path.slice() }); },
    stroke() { push('stroke', st.strokeStyle, { path: path.slice() }); },
    fillRect(x, y, w, h) { push('fillRect', st.fillStyle, { x: x + tx, y: y + ty, w: w, h: h }); },
    clearRect() {}, strokeRect() {},
    fillText(t, x, y) { push('text', st.fillStyle, { text: String(t), x: x + tx, y: y + ty }); },
    strokeText() {},
    measureText(t) { return { width: String(t).length * 6 }; },
    setLineDash(d) { st.dash = d ? d.slice() : null; },
    createLinearGradient() { return new Gradient(); },
    drawImage(img, x, y, w, h) { push('blit', null, { x: x + tx, y: y + ty, w: w || img.width, h: h || img.height }); }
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
  const plotEl = byId('plot');
  if (plotEl) {
    wireCanvas(plotEl, true);
    plotEl._cw = SIZE.w - 24;
    plotEl.getBoundingClientRect = () => ({ width: plotEl._cw, height: plotEl._ch, left: 0, top: 0 });
  }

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
  ['kinematics.js', 'geometry.js', 'geometry_rear.js', 'kinematics_rear.js',
    'meshes.js', 'meshes_rear.js', 'mesh3d.js', 'charts.js'].forEach((f) =>
    vm.runInContext(fs.readFileSync(p.join(dir, f), 'utf8'), sandbox, { filename: f }));
  const t0 = Date.now();
  vm.runInContext(appScript, sandbox, { filename: 'app.js' });
  const out = { sb: sandbox, byId: byId, stage: byId('stage'),
    soft: made.filter((e) => e.tagName === 'canvas')[0], ms: Date.now() - t0 };
  Object.defineProperty(out, 'plots', { get: () => { const e = byId('plot'); return e ? [e] : []; } });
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
const BAD_RGBA = 'rgba(' + themeVars('gold')['--bad'].replace('#', '').match(/../g)
  .map((x) => parseInt(x, 16)).join(',') + ',0.95)';
const STOCK_FILL = /,0\.12\)$/;
const ops = A.stage.rec.ops;
const bad = A.stage.rec.bad.concat(A.soft.rec.bad,
  [].concat.apply([], A.plots.map((c) => c.rec.bad)));

const PLOT_W = SIZE.w - 24;
function chartCells(S) {
  const eng = S.sb.__app.chart();
  return (eng && eng._layout) ? eng._layout.cells : [];
}
function cellOps(S, i, from) {
  const c = chartCells(S)[i], el = S.byId('plot');
  if (!c || !el) return [];
  return el.rec.ops.slice(from || 0).filter(function (o) {
    if (o.path && o.path.length) {
      return o.path.some(function (pt) { return pt.y >= c.y - 1 && pt.y <= c.y + c.h + 1; });
    }
    return o.y !== undefined && o.y >= c.y - 1 && o.y <= c.y + c.h + 1;
  });
}
function cellTexts(S, i, from) {
  return cellOps(S, i, from).filter(function (o) { return o.type === 'text'; })
    .map(function (o) { return o.text; });
}
function curveShown(S) {
  const sec = S.byId('curveSec'), card = S.byId('curve');
  return !!sec && sec.style.display !== 'none' && !!card && card.style.display !== 'none';
}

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
ok(APP.domain[1] > 101.9 && APP.domain[1] < 102.1 && APP.domain[0] < -100,
  'the scale spans +' + APP.domain[1].toFixed(1) +
  ' mm of bump to ' + APP.domain[0].toFixed(1) + ' mm of droop');
ok(APP.stroke[1] > 101.9 && APP.stroke[1] < 102.1,
  'the ceiling is the lower arm on the frame bump stop at ' + APP.stroke[1].toFixed(1) +
  ' mm of wheel height (the damper itself goes solid at 423.9 mm eye-to-eye, +225.7 mm)');

const grad = ops.filter((o) => o.type === 'text' && /^[+−]\d{2,3}$/.test(o.text));
ok(grad.length >= 4, 'the rail is numbered every 50 mm: ' + grad.map((t) => t.text).join(' '));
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

/* factory travel limits: +102.0 mm to the frame bump-stop contact, -103.0 mm of droop from the 205 mm total */
ok(Array.isArray(APP.stock) && Math.abs(APP.stock[0] + 103.0) < 1e-9 &&
   Math.abs(APP.stock[1] - 102.0) < 1e-9 && Math.abs(APP.stock[1] - APP.stock[0] - 205) < 1e-9,
  'front original travel is +102.0 / -103.0 mm (205 mm total)');
ok(APP.stock.every((v) => {
  const y = APP.relY(g, v);
  return ops.some((o) => o.type === 'stroke' && o.style === BAD_RGBA && o.path.length === 2 &&
    Math.abs(o.path[0].y - y) < .01 && Math.abs(o.path[1].y - y) < .01 &&
    Math.min(o.path[0].x, o.path[1].x) <= g.x - 13 && Math.max(o.path[0].x, o.path[1].x) >= g.x + 13);
}), 'the front rail marks both factory travel limits with red horizontal lines');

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
  const travelLbl = B.stage.rec.ops.filter((o) => o.type === 'text' && /^轮心行程 /.test(o.text)).pop();
  ok(off < 0.1, 'pressing ' + p.label + ' lands at ' + p.rel.toFixed(1) + ' mm - off by ' +
    off.toFixed(3) + ', readout "' + (travelLbl && travelLbl.text) + '"');
  ok(btn.className === 'on', p.label + ' lights up as the active gear');
  ok(B.byId('lifts').children.filter((x) => x.className === 'on').length === 1,
    p.label + ': exactly one gear is lit');
});
(function () {
  const y = C.relY(cg, C.domain[1] + 30);            // shove the finger past the top of the scale
  B.stage.fire('pointerdown', { pointerId: 1, clientX: cg.x, clientY: y });
  B.stage.fire('pointermove', { pointerId: 1, clientX: cg.x, clientY: y - 20 });
  ok(Math.abs(C.rel() - C.domain[1]) < .6 && C.rel() - C.stroke[1] < .05,
    'the rail stops at the frame bump stop, ' + C.rel().toFixed(1) + ' mm of ' +
    C.stroke[1].toFixed(1));
})();
ok(!B.byId('hint') && !B.byId('read') && !B.byId('len') && !B.byId('scrub') &&
   !B.byId('kp') && !B.byId('trail'),
  'the old bottom text block is gone from the stage markup');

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
  const texts = A.stage.rec.ops.filter((o) => o.type === 'text').map((o) => o.text);
  const read = texts.filter((t) => /^轮心行程 /.test(t)).pop() || '';
  ok(/^轮心行程 [+−]\d{3}\.\dmm$/.test(read), 'the wheel centre reads travel as +000.0mm: ' + read);
  near(parseFloat(read.slice(5).replace('−', '-')), pose.travel - GEO.factory_travel_mm, .06,
    'the travel label is the model\'s own');
  ok(!texts.some((t) => /^(减震长度|Scrub：|主销偏距：|主销拖距：)/.test(t)),
    'no bottom text block overlap: travel/scrub/kingpin sit on the model');
  const scr = texts.filter((t) => /^Scrub /.test(t)).pop() || '';
  ok(/^Scrub [+−]?\d+\.\d mm（(外移|内移|原位)）$/.test(scr),
    'the stage marks the contact-patch scrub: ' + scr);
  near(parseFloat(scr.slice(6).replace('−', '-')), A.sb.__app.scrub(), .06,
    'and the scrub number is the solver\'s own');
  const kp = texts.filter((t) => /^主销偏距 /.test(t)).pop() || '';
  ok(/^主销偏距 [+−]?\d+\.\d mm（(内偏|外偏|零位)）$/.test(kp),
    'the stage marks the kingpin offset: ' + kp);
  near(parseFloat(kp.slice(5).replace('−', '-')), A.sb.__app.kpOffset(), .06,
    'and the kingpin offset is the solver\'s own');
  const saiLbl = texts.filter((t) => /^主销内倾 /.test(t)).pop() || '';
  ok(new RegExp('^主销内倾 ' + pose.sai.toFixed(2) + '°$').test(saiLbl),
    'the kingpin itself is labelled with 主销内倾 and its angle: ' + saiLbl);
  ok(!texts.some((t) => /^主销后倾 /.test(t)), 'the front view labels only the in-plane SAI on the kingpin');
  ok(!texts.some((t) => /^主销拖距 /.test(t)), 'the front view hides the side-view trail marker');
})();

/* ---- 7. controls are built from the data ---- */
const views = A.byId('views').children;
ok(views.map((b) => b.dataset.v).join('/') === 'front/side/top/iso',
  'the view switch offers 前视/侧视/俯视/三维: ' + views.map((b) => b.textContent).join(' '));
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

/* ---- 8. 前视 charts the two angles in its own plane plus scrub, kingpin offset, motion ratio and roll centre ---- */
const ALT = themeVars('gold')['--alt'] || '#68b0ff';
ok(APP.curves().join('/') === 'sai_deg/camber_deg/scrub_mm/kp_offset_mm/motion_ratio/roll_center_mm',
  '前视 draws 主销内倾, 前轮外倾, 横向位移, 主销偏距, 压缩比 and 侧倾中心 together: ' + APP.curves().join(' '));
ok(A.plots.length === 1 && A.byId('plot') && A.byId('curve').querySelector('canvas') === A.byId('plot'),
  'the charts share one full-width canvas #plot, like the mini program');
(function () {
  const cs = chartCells(A), H = PLOT_W / 2;
  ok(cs.length === 6 && cs.map((c) => c.key).join('/') === APP.curves().join('/') &&
     cs.every((c, i) => c.x === 0 && c.w === PLOT_W && c.h === H && c.y === i * (H + 6)),
    'six 2:1 stacked cells at full width: ' + cs.map((c) => c.y + '+' + c.h).join(' '));
  ok(A.byId('plot').style.height === (6 * H + 5 * 6) + 'px',
    'the canvas carries the stacked height: ' + A.byId('plot').style.height);
})();
APP.curves().forEach(function (key, i) {
  const cell = chartCells(A)[i], o = cellOps(A, i), ch = cell.h;
  const isScrub = key === 'scrub_mm';
  const isRatio = key === 'motion_ratio', isRoll = key === 'roll_center_mm';
  const isGeo = key === 'kp_offset_mm' || key === 'trail_mm';
  const isMetric = isScrub || isGeo || isRatio || isRoll;
  const fills = o.filter((x) => x.type === 'fillRect');
  const stockFill = fills.filter((x) => STOCK_FILL.test(x.style));
  ok(stockFill.length === 1 && stockFill[0].h > 0 && stockFill[0].w > 40,
    key + ': original travel range is shaded grey (' + (stockFill[0] && stockFill[0].w.toFixed(1)) + ' px)');
  if (!isMetric) {
    const band = fills.filter((x) => !STOCK_FILL.test(x.style))[0];
    ok(!!band && band.h > 0, key + ': tolerance band is a ' + (band && band.h.toFixed(1)) + ' px fillRect');
  } else {
    ok(fills.length === 1, key + ': there is no tolerance band on the metric curve');
    const ref = o.filter((x) => x.type === 'stroke' && x.dash && x.dash.join() === '4,4' &&
      x.path.length === 2);
    ok(ref.length >= 1, key + ': the datum line is drawn dashed');
  }
  const curve = o.filter((x) => x.type === 'stroke' && x.path.length > 60)
    .sort((a, b) => b.path.length - a.path.length)[0];
  ok(!!curve, key + ': the curve is a ' + (curve ? curve.path.length : 0) + '-point polyline');
  ok(curve && curve.style === ACCENT,
    key + ': the curve uses the accent colour, same as every other chart');
  const axis = o.filter((x) => x.type === 'text' && /(?:^|\s)[+−-]?\d+$/.test(x.text) &&
    Math.abs(x.y - (cell.y + ch - 50 + 12)) < 1);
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
  if (isMetric) {
    ok(o.filter((x) => x.type === 'text' && /°$/.test(x.text)).length === 0,
      key + ': no degree label leaks onto the metric chart');
    if (isRatio) {
      ok(o.filter((x) => x.type === 'text' && /^\d+\.\d\d$/.test(x.text)).length >= 3,
        key + ': the motion-ratio axis reads as a decimal ratio');
    } else {
      ok(o.filter((x) => x.type === 'text' && /mm$/.test(x.text)).length >= 3,
        key + ': both y-axis ends read in mm, like the travel axis');
    }
    const axes = o.filter((x) => x.type === 'text' && /mm$/.test(x.text));
    if (isScrub) ok(axes.some((x) => x.text === '0mm'), key + ': the zero datum is labelled on the y axis');
    else if (!isRatio) ok(axes.filter((x) => /^[+−]?\d+\.\dmm$/.test(x.text)).length >= 2,
      key + ': the metric axis labels both ends with one decimal: ' +
      axes.map((x) => x.text).join(' / '));
  } else {
    ok(o.filter((x) => x.type === 'text' && /°$/.test(x.text)).length >= 3,
      key + ': the angle axis is labelled');
  }
  const cap = o.filter((x) => x.type === 'text').map((x) => x.text).join('|');
  if (isScrub) {
    ok(/mm/.test(cap) && /零位=原厂高度/.test(cap) && /原位|外移|内移/.test(cap),
      key + ': the canvas caption prints the scrub value, direction and datum');
  } else if (isGeo) {
    ok(/mm/.test(cap) && /虚线=原厂高度/.test(cap) && /内偏|外偏|零位|正拖距|负拖距|零拖距/.test(cap),
      key + ': the canvas caption prints the metric value, direction and datum');
  } else if (isRatio) {
    ok(/\d+\.\d\d/.test(cap) && /车轮\/减振器/.test(cap) && /虚线=原厂高度/.test(cap),
      key + ': the canvas caption prints the motion ratio, meaning and datum');
  } else if (isRoll) {
    ok(/mm/.test(cap) && /离地高度/.test(cap) && /虚线=原厂高度/.test(cap),
      key + ': the canvas caption prints the roll-centre height and datum');
  } else {
    ok(/标准/.test(cap) && /偏差/.test(cap),
      key + ': the canvas caption prints the target and the deviation');
  }
});

/* ---- 8z. UI: collapsed alignment panel, per-chart ? help, renamed heading and scrub ---- */
{
  const S = boot('?dbg=1'), adj = S.byId('adj'), tg = S.byId('adjToggle');
  ok(!!tg && !!S.byId('adjBody') && adj.className === '' && S.sb.__app.adj.open() === false,
    '模拟四轮定位 starts collapsed with its body closed');
  ok(/\.adjBody\s*\{[^}]*display:\s*none/.test(cssText) &&
     /#adj\.open\s+\.adjBody\s*\{[^}]*display:\s*block/.test(cssText),
    'the panel body is CSS-hidden until the header is opened');
  tg.onclick();
  ok(adj.className === 'open' && S.sb.__app.adj.open() === true,
    'clicking the header expands the alignment controls');
  tg.onclick();
  ok(adj.className === '' && S.sb.__app.adj.open() === false,
    'clicking the header again folds the panel back');
  const D = boot('?dbg=1&sf=9.39&lca=1');
  ok(D.byId('adj').className === 'open' && D.sb.__app.adj.open() === true,
    'a deep link carrying mount shifts opens the panel automatically');
  ok(/<div class="sec" id="curveSec">悬架几何图表<\/div>/.test(bodyHTML) &&
     !/定位角度、Scrub 与主销几何曲线/.test(bodyHTML),
    'the curve section is titled 悬架几何图表 and sits outside a card, like the mini program');
  ok(S.byId('curve').querySelector('canvas') === S.byId('plot') &&
     S.byId('curve').querySelector('.soon') &&
     S.byId('curve').querySelector('.soon').textContent === '更多车型待开发',
    'the 悬架几何图表 card holds the single plot canvas and the 更多车型待开发 caption');
  const axleEl = S.byId('axle'), motionEl = S.byId('motion');
  ok(/<div class="sec secrow">[\s\S]{0,80}?<span>悬架几何动态展示<\/span>[\s\S]{0,60}?<div id="axle">/.test(bodyHTML) &&
     !!axleEl && !!motionEl && bodyHTML.indexOf('id="axle"') < bodyHTML.indexOf('id="motion"'),
    '悬架几何动态展示 carries the 前悬架/后悬架 pills outside the motion card');
  ok(S.byId('tip') && S.byId('tip').textContent === '上下拖动左侧滑轨改升高，按住车轮上下拖动看轮胎行程',
    'the front drag tip matches the mini program: ' + (S.byId('tip') && S.byId('tip').textContent));
  const RS = boot('?dbg=1&susp=rear');
  ok(RS.byId('tip').textContent === '左右两条滑轨分别调两轮高度，按住车桥上下拖动可同时升降',
    'the rear drag tip matches the mini program: ' + RS.byId('tip').textContent);
  ok(!/<div class="cell">|class="plots/.test(bodyHTML) && !/\.plots/.test(cssText),
    'the old multi-canvas grid markup and CSS are gone');
  const eng = S.sb.__app.chart(), HLP = S.sb.ChartsModule.HELP;
  ok(!!eng && eng._btns.length === 6 &&
     eng._btns.map((b) => b.key).join('/') === S.sb.__app.curves().join('/'),
    'each stacked cell exposes a ? hit region: ' + (eng && eng._btns.length));
  ok(S.sb.__app.curves().map(function (k, i) {
    return cellTexts(S, i)[0];
  }).join('/') === '主销内倾/前轮外倾/横向位移/主销偏距/压缩比/侧倾中心',
    'the front cell titles use the new 横向位移 name: ' +
    S.sb.__app.curves().map(function (k, i) { return cellTexts(S, i)[0]; }).join(' / '));
  const plot = S.byId('plot');
  let scrubPanel = '';
  S.sb.__app.curves().forEach(function (key, i) {
    const b = eng._btns.filter((x) => x.key === key)[0];
    const n = plot.rec.ops.length;
    plot.fire('pointerdown', { clientX: b.x, clientY: b.y });
    const txt = cellTexts(S, i, n).join('');
    if (key === 'scrub_mm') scrubPanel = txt;
    ok(eng.isOpen(key) && chartCells(S)[i].open,
      key + ': tapping ? opens the inline help panel inside its own cell');
    ok(txt.indexOf('介绍') >= 0 && txt.indexOf('过大会怎样') >= 0 && txt.indexOf('过小会怎样') >= 0 &&
       txt.indexOf(HLP[key].intro) >= 0 && txt.indexOf(HLP[key].high) >= 0 &&
       txt.indexOf(HLP[key].low) >= 0,
      key + ': the panel prints the full 介绍 / 过大会怎样 / 过小会怎样 text');
    const b2 = eng._btns.filter((x) => x.key === key)[0];
    plot.fire('pointerdown', { clientX: b2.x, clientY: b2.y });
    ok(!eng.isOpen(key) && !chartCells(S)[i].open,
      key + ': tapping ? again folds the panel back');
  });
  const keys0 = S.sb.__app.curves();
  let bb = eng._btns.filter((x) => x.key === keys0[0])[0];
  plot.fire('pointerdown', { clientX: bb.x, clientY: bb.y });
  bb = eng._btns.filter((x) => x.key === keys0[1])[0];
  plot.fire('pointerdown', { clientX: bb.x, clientY: bb.y });
  ok(eng.isOpen(keys0[0]) && eng.isOpen(keys0[1]),
    'two help panels can stay open at the same time');
  const openCs = chartCells(S);
  ok(openCs.every((c, i) => !i || c.y === openCs[i - 1].y + openCs[i - 1].h + 6) &&
     plot.style.height === Math.ceil(openCs[openCs.length - 1].y +
       openCs[openCs.length - 1].h) + 'px',
    'the open cells keep the 6px stack and the canvas height follows: ' + plot.style.height);
  keys0.slice(0, 2).forEach(function (key) {
    const b3 = eng._btns.filter((x) => x.key === key)[0];
    plot.fire('pointerdown', { clientX: b3.x, clientY: b3.y });
  });
  ok(!eng.isOpen(keys0[0]) && !eng.isOpen(keys0[1]) &&
     chartCells(S).length === 6 && chartCells(S).every((c) => !c.open && c.h === PLOT_W / 2),
    'closing both panels restores the six closed 2:1 cells');
  ok(/Scrub/.test(scrubPanel) && /向外/.test(scrubPanel) && /向内/.test(scrubPanel),
    '横向位移 help defines the Scrub zero, outward-positive sign and both directions');
  [['?v=side', '主销后倾/主销拖距/Anti-Dive', 3],
   ['?v=top', '前轮前束', 1],
   ['?dbg=1&susp=rear', '左右车轮外倾角/后桥横向位移', 2],
   ['?dbg=1&susp=rear&v=top', '后桥推进角', 1],
   ['?dbg=1&susp=rear&v=side', '后桥纵向位移/Anti-Squat', 2]]
    .forEach(function (row) {
      const T = boot(row[0]), e2 = T.sb.__app.chart();
      const cs = chartCells(T), H2 = T.sb.ChartsModule.HELP;
      const ts = cs.map(function (c, i) { return cellTexts(T, i)[0]; }).join('/');
      ok(ts === row[1] && cs.length === row[2] && ts.split('/').length === cs.length &&
         e2._btns.length === cs.length,
        row[0] + ': every stacked cell is titled and has its own ? (' + ts + ')');
      const b4 = e2._btns[0], key = b4.key, n = T.byId('plot').rec.ops.length;
      T.byId('plot').fire('pointerdown', { clientX: b4.x, clientY: b4.y });
      const ot = cellTexts(T, 0, n).join('');
      ok(e2.isOpen(key) && ot.indexOf(H2[key].intro) >= 0 &&
         ot.indexOf(H2[key].high) >= 0 && ot.indexOf(H2[key].low) >= 0,
        row[0] + ': tapping ? opens the full explanation inside the first cell');
    });
}

/* ---- 8a. scrub, kingpin offset and trail numbers, per-view overlay and factory-mount reference ---- */
{
  const U = A.sb.__app;
  near(U.scrub(), 0, 0.05, 'factory height puts the contact patch at the scrub datum');
  near(U.kpOffset(), -16.020, 0.02, 'factory kingpin offset is −16.02 mm (外偏)');
  near(U.trail(), 30.109, 0.02, 'factory mechanical trail is +30.11 mm (正拖距)');
  const kpS = U.kpOffsetSeries(), trS = U.trailSeries();
  ok(kpS.length === 121 && trS.length === 121,
    'both kingpin series cover the full 121-point travel sweep');
  ok(Math.min.apply(null, kpS) < -16.2 && Math.max.apply(null, kpS) < -15.9 &&
     Math.min.apply(null, trS) < 0 && Math.max.apply(null, trS) > 50,
    'kingpin offset sweeps ' + Math.min.apply(null, kpS).toFixed(1) + '..' +
    Math.max.apply(null, kpS).toFixed(1) + ' mm and trail ' +
    Math.min.apply(null, trS).toFixed(1) + '..+' + Math.max.apply(null, trS).toFixed(1) + ' mm');
  [['?dbg=1&lift=1.5', -16.040, 20.754, '外偏', '正拖距'],
   ['?dbg=1&lift=2.0', -16.048, 17.392, '外偏', '正拖距'],
   ['?dbg=1&lift=3.0', -16.068, 10.055, '外偏', '正拖距']].forEach(function (row) {
    const T = boot(row[0]), W = T.sb.__app;
    near(W.kpOffset(), row[1], 0.02, row[0] + ': kingpin offset = ' + row[1] + ' mm');
    near(W.trail(), row[2], 0.02, row[0] + ': trail = ' + row[2] + ' mm');
    ok(!T.byId('kp') && !T.byId('read') && !T.byId('len') && !T.byId('scrub') && !T.byId('trail'),
      row[0] + ': the old bottom readout block is gone');
    const label = T.stage.rec.ops.filter((o) => o.type === 'text' && /^主销偏距 /.test(o.text))[0];
    ok(!!label && label.text.indexOf(row[3]) >= 0,
      row[0] + ': the front stage marks the kingpin offset at the ground: ' + (label && label.text));
  });
  const sv = U.scrubSeries();
  ok(sv.length === 121 && Math.min.apply(null, sv) < -15 && Math.max.apply(null, sv) > 12,
    'scrub runs from ' + Math.min.apply(null, sv).toFixed(1) + ' to +' +
    Math.max.apply(null, sv).toFixed(1) + ' mm over the travel sweep');
  [['?dbg=1&lift=1.5', -38.1, -9.308, '内移'],
   ['?dbg=1&lift=2.0', -50.8, -12.665, '内移'],
   ['?dbg=1&lift=3.0', -76.2, -19.035, '内移']].forEach(function (row) {
    const T = boot(row[0]), W = T.sb.__app;
    near(W.rel(), row[1], 0.05, row[0] + ': lift lands on ' + row[1] + ' mm');
    near(W.scrub(), row[2], 0.03, row[0] + ': scrub = ' + row[2] + ' mm');
    const label = T.stage.rec.ops.filter((o) => o.type === 'text' && /^Scrub /.test(o.text))[0];
    ok(!!label && label.text.indexOf(row[3]) >= 0,
      row[0] + ': the front stage marks the scrub and its direction: ' + (label && label.text));
  });
  const side = boot('?v=side');
  ok(!side.stage.rec.ops.some((o) => o.type === 'text' && /^Scrub /.test(o.text)),
    '侧视 does not inherit the front-plane scrub marker');
  ok(!side.stage.rec.ops.some((o) => o.type === 'text' && /^主销偏距 /.test(o.text)),
    '侧视 does not inherit the front-plane kingpin-offset marker');
  const trLabel = side.stage.rec.ops.filter((o) => o.type === 'text' && /^主销拖距 /.test(o.text))[0];
  ok(!!trLabel && /正拖距/.test(trLabel.text),
    '侧视 marks the mechanical trail on the ground: ' + (trLabel && trLabel.text));
  ok(!side.stage.rec.ops.some((o) => o.type === 'text' && /^Scrub |^主销偏距 /.test(o.text)),
    '侧视 hides the front-only scrub and kingpin-offset markers');
  const casLbl = side.stage.rec.ops.filter((o) => o.type === 'text' && /^主销后倾 /.test(o.text)).pop();
  ok(!!casLbl && casLbl.text === '主销后倾 ' + side.sb.__app.wb.solve(side.sb.__app.st.th).caster.toFixed(2) + '°',
    '侧视 labels the kingpin with 主销后倾 and its angle: ' + (casLbl && casLbl.text));
  ok(!side.byId('trail') && !side.byId('scrub') && !side.byId('kp'),
    '侧视 has no bottom metric readout block');
  ok(side.sb.__app.curves().join('/') === 'caster_deg/trail_mm/anti_dive_pct' &&
     !side.sb.__app.curves().some((k) => k === 'scrub_mm'),
    'and its chart row pairs caster with trail plus anti-dive: ' + side.sb.__app.curves().join(' '));
  const top = boot('?v=top');
  ok(top.byId('sr false') === null && !top.byId('scrub') && !top.byId('kp') && !top.byId('trail') &&
     !top.stage.rec.ops.some((o) => o.type === 'text' && /^Scrub |^主销偏距 |^主销拖距 /.test(o.text)),
    '俯视 hides every ground-plane metric marker');
  const iso = boot('?v=iso');
  ok(!iso.stage.rec.ops.some((o) => o.type === 'text' && /主销偏距|主销拖距|^Scrub /.test(o.text)),
    '三维 draws no kingpin-offset, trail or scrub marker');
  const shifted = boot('?dbg=1&sf=9.39&lift=1.5'), SW = shifted.sb.__app;
  ok(SW.adj.shifted() && SW.scrub() !== 0 && Math.abs(SW.scrub() - SW.scrubBase()) > 0.01,
    'moving the mount makes the factory-mount scrub reference distinct: ' +
    SW.scrub().toFixed(2) + ' vs ' + SW.scrubBase().toFixed(2));
  const bs = SW.adj.base();
  ok(bs && bs.s.scrub_mm && bs.s.scrub_mm.length === 61 && bs.s.scrub_mm[0] !== null,
    'the dashed reference series carries scrub too');
  ok(bs && bs.s.kp_offset_mm && bs.s.kp_offset_mm.length === 61 && bs.s.kp_offset_mm[0] !== null &&
     bs.s.trail_mm && bs.s.trail_mm.length === 61 && bs.s.trail_mm[0] !== null,
    'and carries kingpin offset and trail for the dashed factory-mount curves');
  SW.curves().forEach(function (key, i) {
    const baseLine = cellOps(shifted, i).filter((x) => x.type === 'stroke' && x.dash &&
      x.dash.join() === '3,3' && x.path.length >= 40 && x.path.length <= 61);
    ok(baseLine.length === 1, key + ': factory-mount dashed reference joins the chart');
  });
}

/* ---- 8b. motion ratio, roll centre, anti-dive and anti-squat metrics ---- */
{
  const U = A.sb.__app;
  near(U.motionRatio(), 1.866, 0.02, 'factory motion ratio is wheel travel over damper travel');
  near(U.rollCenter(), 162.82, 0.5, 'factory roll-centre height is +162.8 mm above ground');
  near(U.antiDive(), 80.2, 0.5, 'factory brake anti-dive is +80.2%');
  ['motion_ratio', 'roll_center_mm', 'anti_dive_pct'].forEach(function (k) {
    const sv = U.metricSeries(k);
    ok(sv.length === 121 && sv.every((v) => isFinite(v)),
      k + ': the 121-point sweep has no gaps or singular values');
  });
  const R = boot('?dbg=1&susp=rear'), RW = R.sb.__app.rear;
  near(RW.antiSquat(), 66.2, 0.5, 'factory acceleration anti-squat is +66.2%');
  const as = RW.antiSquatSeries();
  ok(as.length === 81 && as.every((v) => isFinite(v)),
    'rear anti-squat curve covers the 81-point pure-heave sweep with finite values');
}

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
  near(rel1, rel0 + 60 / E.railGeom().pmm, 0.1,
    'dragging the model uses the rail scale, so 60 px is precise, not saturated');
  ok(rel1 > rel0 + 20 && rel1 < E.domain[1], 'dragging the model up lifts the wheel ' +
    (rel1 - rel0).toFixed(1) + ' mm without jumping to the stop');
  const y1 = thumbOf(D.stage.rec.ops).path[0].y;
  ok(y1 < y0 - 20, 'and the rail thumb runs with it, ' + (y0 - y1).toFixed(1) + ' px');
  const dragLbl = D.stage.rec.ops.filter((o) => o.type === 'text' && /^轮心行程 /.test(o.text)).pop();
  ok(dragLbl && /^轮心行程 \+/.test(dragLbl.text),
    'the wheel-centre travel label goes positive on bump-up: ' + (dragLbl && dragLbl.text));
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
[['?v=side', '侧视', 'gold', 'caster_deg/trail_mm/anti_dive_pct'],
 ['?v=top', '俯视', 'gold', 'toe_deg'],
 ['?v=iso', '三维', 'gold', ''],
 ['?theme=green', '白绿', 'green', 'sai_deg/camber_deg/scrub_mm/kp_offset_mm/motion_ratio/roll_center_mm'],
 ['?v=top&theme=green&lift=3.0', '俯视+白绿+3寸', 'green', 'toe_deg']].forEach((c) => {
  const H = HUES[c[2]], TUBE = c[0].indexOf('green') >= 0 ? H.tube : HUE.tube, top = c[0].indexOf('top') >= 0;
  let S;
  try { S = boot(c[0]); } catch (e) { ok(false, c[1] + ' boots: ' + e.message); return }
  const b2 = S.stage.rec.bad.concat(S.soft.rec.bad,
    [].concat.apply([], S.plots.map((x) => x.rec.bad)));
  ok(b2.length === 0, c[1] + ': clean boot, ' + b2.length + ' bad colours');
  ok(S.sb.__app.curves().join('/') === c[3], c[1] + ': the chart row follows the view - ' +
    S.sb.__app.curves().join(' '));
  ok(c[0] === '?v=iso'
      ? !curveShown(S) && chartCells(S).length === 0
      : curveShown(S) && chartCells(S).length === c[3].split('/').length,
    c[1] + (c[0] === '?v=iso' ? ': 三维 hides the 悬架几何图表 section' : ': the chart cells show'));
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
  /* switching through all four views keeps the overlay and the chart row in step */
  ['side', 'top', 'iso', 'front'].forEach(function (v) {
    const b = T.byId('views').children.filter((x) => x.dataset.v === v)[0];
    const nBefore = T.byId('plot').rec.ops.length;
    b.onclick();
    ok(W.st.view === v, 'tapping ' + b.textContent + ' switches the view');
    ok(W.curves().length === (v === 'front' ? 6 : v === 'iso' ? 0 : v === 'side' ? 3 : 1),
      v + ': the row shows ' + W.curves().join(' '));
    const added = T.byId('plot').rec.ops.slice(nBefore);
    if (v === 'iso') {
      ok(added.length === 0 && !curveShown(T), v + ': 三维 hides the whole chart section');
    } else {
      ok(added.some((x) => x.type === 'stroke') && curveShown(T) && chartCells(T).length > 0,
        v + ': the stacked chart redraws');
    }
  });
  ok(T.stage.rec.ops.some((o) => o.type === 'text' && /主销内倾/.test(o.text)),
    'back in 前视 the protractor measures the kingpin again, not the toe wedge');
}

/* ---- 12a. 三维: an orthographic 45° view of the same corner and the same axle ---- */
{
  const T = boot('?dbg=1'), A = T.sb.__app;
  const b = T.byId('views').children.filter((x) => x.dataset.v === 'iso')[0];
  ok(!!b && b.textContent === '三维', 'the view row carries a 三维 button');
  const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const S2 = Math.SQRT2 / 2, n0 = T.stage.rec.ops.length, rel0 = A.rel(), th0 = A.st.th;
  const tmp = makeCtx(new El('canvas'), false);
  const frontFaces = A.asm.faces;
  ok(frontFaces > 0 && A.asm.draw(tmp, A.cam(), A.wb, A.wb.solve(A.st.th), 1.1) === frontFaces,
    '前视 keeps the tyre and spoke shells: ' + frontFaces + ' faces');
  b.onclick();
  const iso = T.stage.rec.ops.slice(n0), c = A.cam();
  const isoFaces = A.asm.faces;
  const fullIso = A.asm.draw(tmp, c, A.wb, A.wb.solve(A.st.th), 1.1);
  const bareIso = A.asm.draw(tmp, c, A.wb, A.wb.solve(A.st.th), 1.1, { hideWheels: true });
  ok(isoFaces === bareIso && fullIso > bareIso,
    '三维 hides the tyre and spoke shells: ' + isoFaces + ' vs ' + fullIso + ' faces with wheels');
  ok(A.st.view === 'iso' && b.className === 'on', 'tapping 三维 moves the stage to the diagonal view');
  ok(Math.abs(Math.hypot(c.fwd[0], c.fwd[1], c.fwd[2]) - 1) < 1e-9,
    'the 三维 camera basis stays a unit vector');
  ok(dot(c.fwd, [0.5, 0.5, -S2]) > .999,
    '三维 looks along the 45° diagonal: f=' + c.fwd.map((x) => x.toFixed(3)).join(','));
  ok(dot(c.up, [0.5, 0.5, S2]) > .999 && dot(c.right, [S2, -S2, 0]) > .999,
    'and stands the corner upright: right/up follow at 45°');
  ok(Math.abs(A.rel() - rel0) < 1e-9 && A.st.th === th0, 'switching view leaves the wheel where it was');
  ok(A.curves().length === 0 && !curveShown(T) && chartCells(T).length === 0,
    '三维 hides the chart section instead of charting the front-view angles');
  ok(iso.some((o) => o.type === 'text' && /三维 · 正交 45°/.test(o.text)),
    'the stage captions itself 三维 · 正交 45°');
  ok(!iso.some((o) => o.type === 'text' && /主销内倾|主销后倾|接地面|行驶方向/.test(o.text)),
    '三维 draws no kingpin arc, horizon line or plan datum');
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(',');
  const gridCol = 'rgba(' + rgb(themeVars('gold')['--dim']) + ',0.22)';
  const grid = iso.filter((o) => o.type === 'stroke' && o.style === gridCol);
  ok(grid.length >= 8, 'a ground grid is drawn under the wheel: ' + grid.length + ' lines');
  const area = c.area;
  ok(grid.every((o) => o.path.length === 2 && o.path.every((p) =>
    p.x >= area.x - .01 && p.x <= area.x + area.w + .01 &&
    p.y >= area.y - .01 && p.y <= area.y + area.h + .01)),
    'every grid segment is clipped to the stage box');
  const dotsF = iso.filter((o) => o.type === 'fill' && o.path.length === 1 && o.path[0].r === 3.4);
  ok(dotsF.length === 1 && dotsF[0].style === themeVars('gold')['--accent'],
    'the tyre contact is dotted on the grid in the accent colour');
  ok(iso.filter((o) => o.type === 'fill' && o.path.length === 1 && o.path[0].r === A.thumbR).length === 1,
    'the single front rail thumb still draws in 三维');

  /* the model still follows the finger, and the next view picks the new height up */
  T.stage.fire('pointerdown', { pointerId: 1, clientX: 250, clientY: 300 });
  T.stage.fire('pointermove', { pointerId: 1, clientX: 250, clientY: 260 });
  T.stage.fire('pointerup', { pointerId: 1, clientX: 250, clientY: 260 });
  const rel1 = A.rel();
  ok(rel1 > rel0 + 5, 'dragging in 三维 lifts the wheel ' + (rel1 - rel0).toFixed(1) + ' mm');
  const front = T.byId('views').children.filter((x) => x.dataset.v === 'front')[0];
  front.onclick();
  ok(A.st.view === 'front' && dot(A.cam().fwd, [1, 0, 0]) > .999, 'tapping 前视 returns to the front view');
  ok(Math.abs(A.rel() - rel1) < 1e-9 &&
     A.curves().join('/') === 'sai_deg/camber_deg/scrub_mm/kp_offset_mm/motion_ratio/roll_center_mm',
    'and keeps both the height and the chart row');

  /* lifted: the factory ground reappears dashed under the wheel */
  const L = boot('?v=iso&lift=2.5'), U = L.sb.__app, lops = L.stage.rec.ops;
  const dashCol = 'rgba(' + rgb(themeVars('gold')['--accent']) + ',0.32)';
  ok(lops.some((o) => o.type === 'stroke' && o.style === dashCol && o.dash &&
    o.dash.join() === '4,5' && o.path.length === 2),
    'with the wheel lifted the factory ground grid rides dashed underneath');
  ok(lops.some((o) => o.type === 'text' && o.text === '虚线为原厂接地面'),
    'and the stage names the dashed plane');
  const badL = L.stage.rec.bad.concat(L.soft.rec.bad,
    [].concat.apply([], L.plots.map((x) => x.rec.bad)));
  ok(badL.length === 0, '三维 at 2.5″ lift uses only valid colours');
  const strayL = lops.filter((o) => o.type === 'text' &&
    (o.x < -2 || o.x > SIZE.w + 2 || o.y < -6 || o.y > SIZE.h + 6));
  ok(strayL.length === 0, 'no 三维 label falls off the stage');
  ok(U.st.view === 'iso' && U.curves().length === 0 && !curveShown(L),
    '?v=iso&lift=2.5 boots straight into 三维 with the chart hidden');
}
{
  const R = boot('?susp=rear&v=iso'), T = R.sb.__app, c = T.cam(), ops2 = R.stage.rec.ops;
  const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const S2 = Math.SQRT2 / 2;
  ok(T.st.view === 'iso' && T.susp() === 'rear' && T.curves().length === 0,
    '后悬架 boots into 三维 with the chart hidden');
  ok(dot(c.fwd, [-0.5, 0.5, -S2]) > .999 && dot(c.up, [-0.5, 0.5, S2]) > .999 &&
     dot(c.right, [S2, S2, 0]) > .999,
    'rear 三维 sits behind the left corner, looking 45° down and across');
  const tmpR = makeCtx(new El('canvas'), false), isoRFaces = T.rasm.faces, rPose = T.rear.pose();
  const fullR = T.rasm.draw(tmpR, c, rPose, 1.1);
  const bareR = T.rasm.draw(tmpR, c, rPose, 1.1, { hideWheels: true });
  ok(isoRFaces === bareR && fullR > bareR,
    'rear 三维 hides both tyres and spokes: ' + isoRFaces + ' vs ' + fullR + ' faces with wheels');
  ok(ops2.some((o) => o.type === 'text' && /三维 · 正交 45°/.test(o.text)),
    'the rear stage is captioned 三维 · 正交 45°');
  ok(!ops2.some((o) => o.type === 'text' && /外倾 |后桥推进角|接地面|前进方向/.test(o.text)),
    'rear 三维 draws no camber/propulsion wedge, horizon or plan datum');
  const ACC = themeVars('gold')['--accent'], ALT = themeVars('gold')['--alt'];
  const dots = ops2.filter((o) => o.type === 'fill' && o.path.length === 1 && o.path[0].r === 3.4);
  ok(dots.length === 2 && dots.some((d) => d.style === ACC) && dots.some((d) => d.style === ALT),
    'both tyre contacts are dotted on the grid in accent / blue');
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(',');
  const gridCol = 'rgba(' + rgb(themeVars('gold')['--dim']) + ',0.22)';
  const grid = ops2.filter((o) => o.type === 'stroke' && o.style === gridCol);
  const area = c.area;
  ok(grid.length >= 8 && grid.every((o) => o.path.length === 2 && o.path.every((p) =>
    p.x >= area.x - .01 && p.x <= area.x + area.w + .01 &&
    p.y >= area.y - .01 && p.y <= area.y + area.h + .01)),
    'the rear ground grid is drawn and clipped to the stage box: ' + grid.length + ' lines');
  ok(!curveShown(R) && chartCells(R).length === 0 && R.byId('plot').rec.ops.length === 0,
    'rear 三维 hides the chart section');
  const badR = R.stage.rec.bad.concat(R.soft.rec.bad,
    [].concat.apply([], R.plots.map((x) => x.rec.bad)));
  ok(badR.length === 0, 'rear 三维 uses only valid colours');
  const strayR = ops2.filter((o) => o.type === 'text' &&
    (o.x < -2 || o.x > SIZE.w + 2 || o.y < -6 || o.y > SIZE.h + 6));
  ok(strayR.length === 0, 'no rear 三维 label falls off the stage');

  /* the rails and the model still drag in 三维 */
  const t0 = T.rear.t(), gL = T.rear.railGeom('L'), yL = T.rear.relY(gL, 0);
  R.stage.fire('pointerdown', { pointerId: 1, clientX: gL.x, clientY: yL + 4 });
  R.stage.fire('pointermove', { pointerId: 1, clientX: gL.x, clientY: yL + 4 - 30 });
  R.stage.fire('pointerup', { pointerId: 1, clientX: gL.x, clientY: yL + 4 - 30 });
  const t1 = T.rear.t();
  ok(t1.L > t0.L + 10 && Math.abs(t1.R - t0.R) < 1e-9,
    'the left rail drags alone in 三维: L=' + t1.L.toFixed(1) + ' R=' + t1.R.toFixed(1));
  R.stage.fire('pointerdown', { pointerId: 1, clientX: 218, clientY: 300 });
  R.stage.fire('pointermove', { pointerId: 1, clientX: 218, clientY: 296 });
  R.stage.fire('pointerup', { pointerId: 1, clientX: 218, clientY: 296 });
  const t2 = T.rear.t(), dL = t2.L - t1.L, dR = t2.R - t1.R;
  ok(dL > 3 && Math.abs(dL - dR) < 1e-6,
    'dragging the rear model heaves both wheels in 三维 (+' + dL.toFixed(1) + ' mm each)');
}

/* ---- 12b. 后悬架: five-link live axle, two travel rails, its own charts ---- */
{
  const R = boot('?dbg=1'), T = R.sb.__app;
  const ab = R.byId('axle').children, axEl = R.byId('axle');
  ok(ab.length === 2 && ab[0].textContent === '前悬架' && ab[1].textContent === '后悬架',
    'the 悬架几何动态展示 heading carries the 前悬架/后悬架 switch: ' + ab.map((b) => b.textContent).join(' '));
  ok(axEl.parent && axEl.parent.className === 'sec secrow' && axEl.parent.children[0] &&
     axEl.parent.children[0].textContent === '悬架几何动态展示' &&
     axEl.parent.children[1] === axEl && axEl.parent.parent === R.byId('motion').parent,
    'the 前悬架/后悬架 switch sits in the section row above the motion card, like the mini program');
  ok(/\.secrow\s*\{[^}]*display:\s*flex/.test(cssText) &&
     /\.secrow\s*\{[^}]*justify-content:\s*space-between/.test(cssText),
    'the section row is flex space-between so the switch hugs the right edge');
  ok(ab[0].className === 'on' && T.susp() === 'front', '前悬架 starts active');
  const n0 = R.stage.rec.ops.length, soft0 = R.soft.rec.fill;
  const nRearPlot = R.byId('plot').rec.ops.length;
  ab[1].onclick();
  const rops = () => R.stage.rec.ops.slice(n0);
  ok(T.susp() === 'rear' && ab[1].className === 'on' && ab[0].className === '',
    'tapping 后悬架 lights it and moves the page to the live axle');
  ok(R.byId('board').className === 'rear', 'and the board switches to its rear layout');
  ok(R.byId('views').children.map((b) => b.textContent).join('/') === '后视/侧视/俯视/三维',
    'the four views read 后视/侧视/俯视/三维');
  ok(R.soft.rec.fill - soft0 > 300, 'the rear shells rasterise offscreen: ' +
    (R.soft.rec.fill - soft0) + ' fills per frame');
  const tmpW = makeCtx(new El('canvas'), false), rearFaces = T.rasm.faces;
  ok(rearFaces > 0 &&
     T.rasm.draw(tmpW, T.cam(), T.rear.pose(), 1.1) === rearFaces,
    '后视 keeps both wheels on the live axle: ' + rearFaces + ' faces');

  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const c = T.cam();
  ok(dot(c.fwd, [-1, 0, 0]) > .999 && dot(c.up, [0, 0, 1]) > .999 && dot(c.right, [0, 1, 0]) > .999,
    '后视 stands behind the axle and looks forward, +Z up, car right on screen right');

  const pose = T.rear.pose(), ref = T.rear.reference;
  near(pose.camberL, ref.camber_L_deg, .001, 'factory left camber matches the scan fit');
  near(pose.camberR, ref.camber_R_deg, .001, 'factory right camber matches the scan fit');
  near(pose.thrust, ref.thrust_deg, .001, 'factory propulsion angle matches the scan fit');
  const ra = T.rear.align;
  ok(ra && ra.camber_deg.target_deg === 0 && ra.camber_deg.tol_deg === 0.5 &&
     ra.toe_deg.target_deg === 0 && ra.toe_deg.tol_deg === 0.5 &&
     ra.thrust_deg.target_deg === 0 && ra.thrust_deg.tol_deg === 0.25,
    '后悬架 reference specs: camber 0°±30′ / toe 0°±30′ / propulsion 0′±15′');
  near(pose.track, ref.track_mm, .01, 'factory track reads the scanned 1610 mm');
  near(pose.shockL, ref.shock_L_mm, .01, 'and the damper eye-to-eye the scanned 493.6 mm');

  const gL = T.rear.railGeom('L'), gR = T.rear.railGeom('R');
  ok(gL.x === 40 && gR.x === SIZE.w - 40, 'two rails hug the outer columns at x=' + gL.x + ' / ' + gR.x);
  ok(T.rear.range[0] === -200 && T.rear.range[1] === 200,
    'the rear rails cover −200 .. +200 mm: ' + T.rear.range.join(' .. '));
  ok(Array.isArray(T.rear.stock) && Math.abs(T.rear.stock[0] + 110.4) < 1e-9 &&
     Math.abs(T.rear.stock[1] - 106.6) < 1e-9 &&
     Math.abs(T.rear.stock[1] - T.rear.stock[0] - 217) < 1e-9,
    'rear original travel is +106.6 / -110.4 mm (217 mm total)');
  ok(T.rear.stock.every((v) => [gL, gR].every((gg) => {
    const y = T.rear.relY(gg, v);
    return rops().some((o) => o.type === 'stroke' && o.style === BAD_RGBA && o.path.length === 2 &&
      Math.abs(o.path[0].y - y) < .01 && Math.abs(o.path[1].y - y) < .01 &&
      Math.min(o.path[0].x, o.path[1].x) <= gg.x - 13 &&
      Math.max(o.path[0].x, o.path[1].x) >= gg.x + 13);
  })), 'both rear rails mark the factory travel limits with red horizontal lines');
  ok(gL.bot - gL.top > SIZE.h * .8, 'each track spans the stage height (' +
    (gL.bot - gL.top).toFixed(0) + ' px)');
  ok(Math.abs((gL.bot - gL.top) / (T.rear.range[1] - T.rear.range[0]) - gL.pmm) < 1e-9,
    'the rail maps the full ' + (T.rear.range[1] - T.rear.range[0]) + ' mm band end to end');
  const thumbAt = (x) => rops().filter((o) => o.type === 'fill' && o.path.length === 1 &&
    o.path[0].r === T.thumbR && Math.abs(o.path[0].x - x) < .01).pop();
  const thL = thumbAt(gL.x), thR = thumbAt(gR.x);
  ok(!!thL && !!thR, 'both rail thumbs are drawn at the factory height');
  const ACC = themeVars('gold')['--accent'], ALT = themeVars('gold')['--alt'];
  ok(!!ALT, 'the secondary blue is declared in the palette: ' + ALT);
  ok(thL && thR && thL.style === ACC && thR.style === ALT,
    'left thumb carries the accent, right thumb the secondary blue');
  ok(thL && Math.abs(thL.path[0].y - T.rear.relY(gL, 0)) < .01 && thR &&
     Math.abs(thR.path[0].y - T.rear.relY(gR, 0)) < .01, 'each thumb sits on the zero mark');
  ok(rops().some((o) => o.type === 'text' && o.text === '左轮行程') &&
     rops().some((o) => o.type === 'text' && o.text === '右轮行程'),
    'each rail is titled 左轮行程 / 右轮行程');
  ok(rops().some((o) => o.type === 'text' && /左外倾 [+−]\d+\.\d\d°$/.test(o.text)) &&
     rops().some((o) => o.type === 'text' && /右外倾 [+−]\d+\.\d\d°$/.test(o.text)),
    '后视 labels both wheel cambers on the stage');

  const lr = R.byId('live').querySelectorAll('.r').map((r) => ({
    i: r.querySelector('i').textContent, b: r.querySelector('b').textContent,
    e: r.querySelector('em').textContent, c: r.querySelector('em').className }));
  ok(lr.map((x) => x.i).join('/') ===
     '左轮外倾/右轮外倾/左轮前束/右轮前束/后桥推进角/轮距',
    'the live panel now reads ' + lr.map((x) => x.i).join('/'));
  ok(rops().some((o) => o.type === 'text' && /^左轮行程 [+−]\d{3}\.\dmm$/.test(o.text)) &&
     rops().some((o) => o.type === 'text' && /^右轮行程 [+−]\d{3}\.\dmm$/.test(o.text)),
    'the wheel-centre labels name each wheel and its travel');
  ok(rops().some((o) => o.type === 'text' && o.text === '后桥横向位移 0.0 mm（原位）'),
    '后视 labels the axle lateral displacement at the centre line');
  near(parseFloat(lr[0].b), pose.camberL, .006, '左轮外倾 follows the solver');
  near(parseFloat(lr[1].b), pose.camberR, .006, '右轮外倾 follows the solver');
  near(parseFloat(lr[2].b), pose.toeL, .006, '左轮前束 follows the solver');
  near(parseFloat(lr[3].b), pose.toeR, .006, '右轮前束 follows the solver');
  near(parseFloat(lr[4].b), pose.thrust, .006, '后桥推进角 follows the solver');
  near(parseFloat(lr[5].b), pose.track, .06, '轮距 follows the solver');
  const minText = (v) => { const d = v * 60; return (d >= 0 ? '+' : '−') + Math.abs(d).toFixed(0) + '′'; };
  ok(lr[0].e === minText(pose.camberL) && lr[1].e === minText(pose.camberR) &&
     lr[2].e === minText(pose.toeL) && lr[3].e === minText(pose.toeR) &&
     lr[4].e === minText(pose.thrust),
    'rear angle deviations print in arc-minutes from the 0 datum: ' +
    [0, 1, 2, 3, 4].map((i) => lr[i].e).join(' / '));
  ok(lr.slice(0, 5).every((x) => x.c === 'ok') && lr[5].c === '',
    'factory rear angles all sit inside the 0°±30′ / 0′±15′ specs, track keeps its scan delta');
  near(parseFloat(String(lr[5].e).replace('−', '-')), pose.track - ref.track_mm, .06,
    'and track prints its deviation from the scanned 1610 mm');

  ok(T.curves().join('/') === 'camber/lateral', '后视 charts both wheel cambers and lateral displacement: ' +
    T.curves().join(' '));
  ok(R.plots.length === 1 && chartCells(R).length === 2 && curveShown(R),
    'one full-width canvas carries two stacked rear cells: camber then lateral');
  const co = cellOps(R, 0, nRearPlot);
  const lines = co.filter((o) => o.type === 'stroke' && o.path.length > 60);
  ok(lines.length === 2 && lines.some((l) => l.style === ACC) && lines.some((l) => l.style === ALT),
    'the two camber curves share the axes in accent / blue: ' + lines.length + ' polylines');
  ok(co.some((o) => o.type === 'text' && /右高/.test(o.text)) &&
     co.some((o) => o.type === 'text' && /左高/.test(o.text)),
    'the x axis is the left-minus-right wheel-height difference');
  ok(co.some((o) => o.type === 'text' && /mm$/.test(o.text)) &&
     co.filter((o) => o.type === 'text' && /°$/.test(o.text)).length >= 3,
    'both axes carry units and the angle ticks are labelled');
  const coFills = co.filter((x) => x.type === 'fillRect');
  const bandR0 = coFills.filter((x) => !STOCK_FILL.test(x.style))[0];
  ok(!!bandR0 && bandR0.h > 0, 'rear camber chart shades the 0°±30′ tolerance band');
  const stockR0 = coFills.filter((x) => STOCK_FILL.test(x.style))[0];
  ok(!!stockR0 && stockR0.h > 0 && stockR0.w > 20 && stockR0.w >= bandR0.w - .01,
    'rear camber chart also shades the original travel range in grey (covers the whole ±200 roll sweep)');
  ok(co.some((x) => x.type === 'stroke' && x.dash && x.dash.join() === '4,4' &&
    x.path.length === 2 && x.path[0].y === x.path[1].y),
    'rear camber chart draws the zero target line dashed');
  const coTxt = co.filter((o) => o.type === 'text').map((o) => o.text);
  const cap0s = coTxt.join('|');
  const dev0 = co.filter((o) => o.type === 'text' && /^偏差 /.test(o.text))[0];
  ok(coTxt.indexOf('左 ' + pose.camberL.toFixed(2) + '°') >= 0 &&
     coTxt.indexOf('右 ' + pose.camberR.toFixed(2) + '°') >= 0 &&
     /轮高差/.test(cap0s) && /标准 0° ± 30′/.test(cap0s) &&
     !!dev0 && dev0.text.indexOf(minText(pose.camberL)) >= 0 &&
     dev0.text.indexOf(minText(pose.camberR)) >= 0 &&
     dev0.style === themeVars('gold')['--good'],
    'the caption prints both cambers, difference, 0°±30′ spec and coloured deviation');
  const cl = cellOps(R, 1, nRearPlot);
  const clTxt = cl.filter((o) => o.type === 'text').map((o) => o.text);
  const latLine = cl.filter((o) => o.type === 'stroke' && o.path.length > 60);
  ok(latLine.length === 1 && latLine[0].style === ACC,
    '后视 lateral chart draws one accent displacement curve');
  ok(!cl.some((x) => x.type === 'fillRect' && !STOCK_FILL.test(x.style)),
    'lateral displacement has no tolerance band');
  ok(cl.some((x) => x.type === 'fillRect' && STOCK_FILL.test(x.style) && x.w > 40 && x.h > 0),
    'lateral displacement shades the original travel range in grey');
  ok(cl.some((x) => x.type === 'stroke' && x.dash && x.dash.join() === '4,4' &&
    x.path.length === 2 && x.path[0].y === x.path[1].y),
    'lateral chart draws the factory zero line dashed');
  ok(cl.some((o) => o.type === 'text' && o.text === '后桥整体压缩行程') &&
     !cl.some((o) => o.type === 'text' && /右高|左高/.test(o.text)),
    'lateral chart x axis is the axle overall compression travel, not wheel-height difference');
  ok(clTxt[0] === '后桥横向位移' &&
     cl.some((o) => o.type === 'text' && /mm$/.test(o.text)),
    'lateral cell is titled 后桥横向位移 with millimetre ticks');
  const capL = clTxt.join('|');
  ok(capL.indexOf('0.0 mm') >= 0 && capL.indexOf('原位') >= 0 &&
     capL.indexOf('右移为正') >= 0 && capL.indexOf('零线=原厂') >= 0,
    'lateral caption prints the value, direction and sign convention: ' + capL);
  const noBad0 = R.stage.rec.bad.concat(R.soft.rec.bad,
    [].concat.apply([], R.plots.map((x) => x.rec.bad)));
  ok(noBad0.length === 0, 'every colour in 后悬架 mode parses: ' + noBad0.slice(0, 3).join(' | '));

  /* the two rails drag independently */
  const yL0 = T.rear.relY(gL, 0);
  R.stage.fire('pointerdown', { pointerId: 1, clientX: gL.x, clientY: yL0 + 4 });
  R.stage.fire('pointermove', { pointerId: 1, clientX: gL.x, clientY: yL0 + 4 - 50 });
  const t1 = T.rear.t();
  ok(t1.L > 20 && Math.abs(t1.R) < 1e-9, 'dragging the left rail lifts only the left wheel: L=' +
    t1.L.toFixed(1) + ' R=' + t1.R.toFixed(1));
  near(t1.L, 50 / gL.pmm, .05, 'and follows the finger pixel for pixel');
  const dragTxt = R.stage.rec.ops.filter((o) => o.type === 'text').map((o) => o.text);
  ok(dragTxt.filter((t) => /^左轮行程 \+/.test(t)).length > 0 &&
     dragTxt[dragTxt.length - 1] !== undefined &&
     dragTxt.some((t) => t === '右轮行程 +000.0mm'),
    'only the left wheel-centre travel label moves on a left-rail drag');
  R.stage.fire('pointerup', { pointerId: 1, clientX: gL.x, clientY: yL0 - 46 });
  const yR0 = T.rear.relY(gR, 0);
  R.stage.fire('pointerdown', { pointerId: 1, clientX: gR.x, clientY: yR0 + 4 });
  R.stage.fire('pointermove', { pointerId: 1, clientX: gR.x, clientY: yR0 + 4 + 40 });
  const t2 = T.rear.t();
  ok(t2.R < -15 && Math.abs(t2.L - t1.L) < 1e-9, 'the right rail moves only the right wheel: R=' +
    t2.R.toFixed(1) + ', L still ' + t2.L.toFixed(1));
  R.stage.fire('pointerup', { pointerId: 1, clientX: gR.x, clientY: yR0 + 44 });
  const pose2 = T.rear.pose();
  ok(pose2.camberL < pose.camberL - 1 && pose2.camberR > pose.camberR + 1,
    'left-up / right-down rolls the axle: camber swings ' + pose.camberL.toFixed(2) + '° / ' +
    pose.camberR.toFixed(2) + '° -> ' + pose2.camberL.toFixed(2) + '° / ' +
    pose2.camberR.toFixed(2) + '°');
  const lr2 = R.byId('live').querySelectorAll('.r').map((r) => r.querySelector('b').textContent);
  near(parseFloat(lr2[1]), pose2.camberR, .006, 'the live 右轮外倾 follows the roll');
  near(parseFloat(lr2[0]), pose2.camberL, .006, 'the live 左轮外倾 follows the roll');

  /* dragging the bare model heaves both wheels by the same amount */
  const tb = T.rear.t(), n3 = R.stage.rec.ops.length;
  R.stage.fire('pointerdown', { pointerId: 1, clientX: 218, clientY: 300 });
  R.stage.fire('pointermove', { pointerId: 1, clientX: 218, clientY: 296 });
  R.stage.fire('pointerup', { pointerId: 1, clientX: 218, clientY: 296 });
  const ta = T.rear.t(), dL = ta.L - tb.L, dR = ta.R - tb.R;
  ok(dL > 5 && Math.abs(dL - dR) < 1e-6, 'dragging the model heaves both wheels together (+' +
    dL.toFixed(1) + ' mm each)');
  const thL3 = R.stage.rec.ops.slice(n3).filter((o) => o.type === 'fill' && o.path.length === 1 &&
    o.path[0].r === T.thumbR && Math.abs(o.path[0].x - gL.x) < .01).pop();
  ok(thL3 && Math.abs(thL3.path[0].y - T.rear.relY(gL, ta.L)) < .01,
    'the left thumb ran up with its wheel');

  /* 侧视: longitudinal displacement */
  const nSide = R.stage.rec.ops.length, nSidePlot = R.byId('plot').rec.ops.length;
  R.byId('views').children.filter((x) => x.dataset.v === 'side')[0].onclick();
  ok(T.st.view === 'side' && dot(T.cam().fwd, [0, 1, 0]) > .999, 'tapping 侧视 looks inboard');
  ok(T.curves().join('/') === 'longitudinal/anti_squat_pct',
    '侧视 charts the axle longitudinal displacement and anti-squat: ' + T.curves().join(' '));
  const po = cellOps(R, 0, nSidePlot), poTxt = cellTexts(R, 0, nSidePlot);
  ok(poTxt[0] === '后桥纵向位移' && poTxt.join('|').indexOf('后移为正') >= 0,
    'the longitudinal cell is titled and notes its sign convention');
  const fmtDisp = (v) => (Math.abs(v) < .05 ? '0.0' : (v > 0 ? '+' : '−') + Math.abs(v).toFixed(1)) + ' mm';
  const tsL = T.rear.t(), meanT = (tsL.L + tsL.R) / 2;
  const heavePose = T.rear.solver.solve(meanT, meanT);
  ok(po.some((o) => o.type === 'text' && o.text === '后桥整体压缩行程') &&
     !po.some((o) => o.type === 'text' && /右高|左高/.test(o.text)) &&
     poTxt.join('|').indexOf(fmtDisp(heavePose.d[0])) >= 0,
    'longitudinal chart ignores twist: x axis is overall compression and marker reads pure heave');
  const lonLine = po.filter((o) => o.type === 'stroke' && o.path.length > 60);
  ok(lonLine.length === 1 && lonLine[0].style === ACC &&
     !po.some((x) => x.type === 'fillRect' && !STOCK_FILL.test(x.style)),
    'the longitudinal curve is a single accent line with no tolerance band');
  ok(po.some((x) => x.type === 'fillRect' && STOCK_FILL.test(x.style) && x.w > 40 && x.h > 0),
    'longitudinal displacement shades the original travel range in grey');
  const sideOps = R.stage.rec.ops.slice(nSide);
  const lonLbl = sideOps.filter((o) => o.type === 'text' && /^后桥纵向位移 /.test(o.text)).pop();
  ok(!!lonLbl && /^后桥纵向位移 [+−]\d+\.\d mm（(后移|前移|原位)）$/.test(lonLbl.text),
    '侧视 labels the axle longitudinal displacement at the centre line: ' + (lonLbl && lonLbl.text));
  ok(sideOps.some((o) => o.type === 'text' &&
    /^轮心行程 左 [+−]\d{3}\.\dmm \/ 右 [+−]\d{3}\.\dmm$/.test(o.text)),
    '侧视 combines both wheels into one hub-travel label');
  ok(!sideOps.some((o) => o.type === 'text' && /外倾|推进角|后桥横向位移/.test(o.text)),
    '侧视 draws no rear angle wedge or lateral displacement label');

  /* 俯视: propulsion angle */
  const nTop = R.stage.rec.ops.length, nTopPlot = R.byId('plot').rec.ops.length;
  R.byId('views').children.filter((x) => x.dataset.v === 'top')[0].onclick();
  ok(T.st.view === 'top' && T.curves().join('/') === 'thrust', '俯视 charts the axle propulsion angle');
  const ct = T.cam();
  ok(dot(ct.fwd, [0, 0, -1]) > .999 && dot(ct.up, [-1, 0, 0]) > .999,
    '俯视 still looks down with the nose up');
  const to = cellOps(R, 0, nTopPlot);
  ok(to.filter((o) => o.type === 'stroke' && o.path.length > 60 && o.style === ACC).length === 1,
    'the propulsion curve is a single accent polyline');
  const bandTop = to.filter((x) => x.type === 'fillRect' && !STOCK_FILL.test(x.style))[0];
  ok(!!bandTop && bandTop.h > 0, 'front-view propulsion chart shades the 0′±15′ tolerance band');
  ok(to.some((x) => x.type === 'fillRect' && STOCK_FILL.test(x.style) && x.w > 40 && x.h > 0),
    'front-view propulsion chart shades the original travel range in grey');
  ok(to.some((x) => x.type === 'stroke' && x.dash && x.dash.join() === '4,4' &&
    x.path.length === 2 && x.path[0].y === x.path[1].y),
    'front-view propulsion chart draws the zero target line dashed');
  ok(to.some((o) => o.type === 'text' && /mm$/.test(o.text)),
    'and the x axis still labels the wheel-height difference');
  const toTxt = cellTexts(R, 0, nTopPlot);
  const toDev = to.filter((o) => o.type === 'text' && /^偏差 /.test(o.text))[0];
  ok(toTxt.join('|').indexOf('标准 0′ ± 15′') >= 0 &&
     !!toDev && toDev.text.indexOf(minText(T.rear.pose().thrust)) >= 0 &&
     toDev.style === themeVars('gold')['--good'],
    'the propulsion caption prints the 0′±15′ spec and coloured arc-minute deviation');
  const tap = R.stage.rec.ops.slice(nTop);
  ok(tap.some((o) => o.type === 'text' && /后桥推进角 [+−]\d+\.\d\d°（放大 10×）/.test(o.text)),
    'the plan view writes the propulsion angle with its magnification');
  const propLbl = tap.filter((o) => o.type === 'text' && /后桥推进角/.test(o.text)).pop();
  ok(propLbl && propLbl.x > 0 && propLbl.x < SIZE.w && propLbl.y > 0 && propLbl.y < SIZE.h,
    'and keeps the wedge label on stage at ' + (propLbl && propLbl.x.toFixed(0)) + ',' +
    (propLbl && propLbl.y.toFixed(0)));
  ok(tap.some((o) => o.type === 'text' && /车辆前进方向/.test(o.text)) &&
     !tap.some((o) => o.type === 'text' && /接地面/.test(o.text)),
    '俯视 drops the horizon for the vehicle-forward datum');
  const propBase = tap.filter((o) => o.type === 'stroke' && o.dash && o.dash.join() === '4,4' &&
    o.path.length === 2 && Math.abs(o.path[0].x - o.path[1].x) < .01 &&
    o.path[1].y < o.path[0].y).pop();
  ok(!!propBase, '推进角基准线从后桥中点沿车辆前进方向（俯视屏幕向上）');
  const propRay = propBase && tap.filter((o) => o.type === 'stroke' &&
    o.path.length === 2 && o.style === ACC &&
    Math.abs(o.path[0].x - propBase.path[0].x) < .01 &&
    Math.abs(o.path[0].y - propBase.path[0].y) < .01).pop();
  ok(!!propRay, '推进角标注射线从同一后桥中点出发');
  if (propBase && propRay) {
    const rx = propRay.path[1].x - propRay.path[0].x;
    const ry = propRay.path[1].y - propRay.path[0].y;
    const drawnDeg = Math.atan2(rx, -ry) * 180 / Math.PI;
    ok(ry < 0, '标注射线指向车辆前进方向一侧（屏幕上方）');
    near(drawnDeg / 10, T.rear.pose().thrust, .02,
      '标注射线为后桥行驶方向，其与车辆前进方向的夹角即后桥推进角（放大 10×）');
  }
  const strayR = R.stage.rec.ops.filter((o) => o.type === 'text' &&
    (o.x < -2 || o.x > SIZE.w + 2 || o.y < -6 || o.y > SIZE.h + 6));
  ok(strayR.length === 0, 'no rear stage label falls outside the stage' +
    (strayR.length ? ': ' + strayR.slice(0, 4).map((s) =>
      s.text + '@' + s.x.toFixed(0) + ',' + s.y.toFixed(0)).join(' ') : ''));

  /* back to 后视, then back to 前悬架 */
  const frontBtn = R.byId('views').children.filter((x) => x.dataset.v === 'front')[0];
  ok(frontBtn.textContent === '后视', 'the first view button reads 后视 in rear mode');
  frontBtn.onclick();
  ok(T.curves().join('/') === 'camber/lateral' && T.st.view === 'front',
    '后视 brings camber and lateral displacement back');
  const nBack = R.stage.rec.ops.length;
  ab[0].onclick();
  ok(T.susp() === 'front' && ab[0].className === 'on' && ab[1].className === '',
    'tapping 前悬架 returns to the double wishbone');
  ok(R.byId('views').children[0].textContent === '前视', 'and the first view reads 前视 again');
  ok(R.byId('board').className === '', 'the rear board class is cleared');
  ok(T.curves().join('/') === 'sai_deg/camber_deg/scrub_mm/kp_offset_mm/motion_ratio/roll_center_mm',
    'the front chart row comes back: ' + T.curves().join(' '));
  const back = R.byId('live').querySelectorAll('.r').map((r) => r.querySelector('i').textContent);
  ok(back.join('/') === '主销内倾/主销后倾/前轮外倾/前轮前束',
    'the four front readings are back: ' + back.join(' '));
  const frontBackOps = R.stage.rec.ops.slice(nBack);
  ok(frontBackOps.some((o) => o.type === 'text' && /^轮心行程 [+−]\d{3}\.\dmm$/.test(o.text)) &&
     !R.byId('read') && !R.byId('len') && !R.byId('hint'),
    'the front wheel-centre travel label is back on the model');
  ok(dot(T.cam().fwd, [1, 0, 0]) > .999, '前视 looks rearward into the front axle again');
  const thumbBack = R.stage.rec.ops.slice(nBack).filter((o) => o.type === 'fill' &&
    o.path.length === 1 && o.path[0].r === T.thumbR).pop();
  ok(thumbBack && Math.abs(thumbBack.path[0].x - T.railGeom().x) < .01,
    'and the single front rail thumb is back at x=' + T.railGeom().x);
}

/* ---- 12b2. rear ±200 bands, ride-height pills on both rails, and honest curve ranges ---- */
{
  const S = boot('?susp=rear'), T = S.sb.__app;
  const gL = T.rear.railGeom('L'), gR = T.rear.railGeom('R');
  ok(T.rear.range[0] === -200 && T.rear.range[1] === 200,
    'the rear travel band is ' + T.rear.range.join(' .. ') + ' mm');
  ok(Math.abs(T.rear.relY(gL, -200) - gL.bot) < 1e-9 &&
     Math.abs(T.rear.relY(gL, 200) - gL.top) < 1e-9,
    'the ±200 mm ends land on the rail ends');
  ok(T.rear.presets.map((p) => p.rel.toFixed(1)).join('/') === '0.0/-38.1/-50.8/-63.5/-76.2',
    'the five ride heights are ' + T.rear.presets.map((p) => p.label).join('/'));

  const lb = S.byId('lifts').children;
  const rows = T.rear.liftRows(gL);
  ok(lb.length === 10 && lb.slice(0, 5).every((b) => b.dataset.side === 'L') &&
     lb.slice(5).every((b) => b.dataset.side === 'R'),
    'each rail owns its own column of five pills');
  ok(lb.every((b, i) => Math.abs(parseFloat(b.style.top) - rows[i % 5]) < 0.06),
    'both columns sit on the rail scale: ' + rows.map((y) => y.toFixed(0)).join(' '));
  ok(lb[0].style.left === '0px' && lb[0].style.width === '25px' &&
     lb[5].style.left === (SIZE.w - 25) + 'px' && lb[5].style.width === '25px',
    'pill columns hug the outer edges at 0 / ' + (SIZE.w - 25));
  ok(rows.every((y, i) => y >= gL.top && y <= gL.bot && (!i || y - rows[i - 1] >= 20)),
    'no pill overlaps its neighbour or leaves the track');
  ok(lb[0].className === 'on' && lb[5].className === 'r on' &&
     lb.filter((b) => /(^|\s)on(\s|$)/.test(b.className)).length === 2,
    'at factory each rail lights its 原厂 pill');

  const tickAt = (g, x1, x2, y) => S.stage.rec.ops.some((o) => o.type === 'stroke' &&
    o.path.length === 2 && Math.abs(o.path[0].y - y) < 0.01 && Math.abs(o.path[1].y - y) < 0.01 &&
    Math.abs(o.path[0].x - x1) < 0.01 && Math.abs(o.path[1].x - x2) < 0.01);
  const lastText = (re) => {
    const arr = S.stage.rec.ops.filter((o) => o.type === 'text' && re.test(o.text));
    return arr.length ? arr[arr.length - 1].text : '';
  };
  const ticksOk = T.rear.presets.every((p) => {
    const ty = T.rear.relY(gL, p.rel);
    return tickAt(gL, gL.x - 6, gL.x - 15, ty) && tickAt(gR, gR.x + 6, gR.x + 15, ty);
  });
  ok(ticksOk, 'both rails tick all five ride heights');

  /* drag the left rail to both ends of its new ±200 range */
  S.stage.fire('pointerdown', { pointerId: 1, clientX: gL.x, clientY: gL.bot + 30 });
  S.stage.fire('pointermove', { pointerId: 1, clientX: gL.x, clientY: gL.bot + 30 });
  let t = T.rear.t();
  ok(t.L === -200 && t.R === 0 &&
     lastText(/^左轮行程 /) === '左轮行程 −200.0mm' &&
     lastText(/^右轮行程 /) === '右轮行程 +000.0mm',
    'left rail reaches full droop: ' + lastText(/^左轮行程 /) + ' / ' + lastText(/^右轮行程 /));
  S.stage.fire('pointermove', { pointerId: 1, clientX: gL.x, clientY: gL.top - 30 });
  t = T.rear.t();
  let p = T.rear.pose();
  ok(t.L === 200 && t.R === 0 && lastText(/^左轮行程 /) === '左轮行程 +200.0mm',
    'then the full +200 mm bump: ' + lastText(/^左轮行程 /));
  ok(p.heightError < 1e-3 && p.linkError < 20 && isFinite(p.thrust) && p.shockL < p.shockR,
    'the solver holds the extended pose: linkErr=' + p.linkError.toFixed(1) +
    ' mm, heightErr=' + p.heightError.toFixed(4) + ' mm');
  S.stage.fire('pointerup', { pointerId: 1, clientX: gL.x, clientY: gL.top - 30 });

  S.stage.fire('pointerdown', { pointerId: 1, clientX: gR.x, clientY: gR.bot + 30 });
  S.stage.fire('pointermove', { pointerId: 1, clientX: gR.x, clientY: gR.bot + 30 });
  t = T.rear.t();
  ok(t.R === -200 && t.L === 200 &&
     lastText(/^右轮行程 /) === '右轮行程 −200.0mm',
    'the right rail drags independently to ' + lastText(/^右轮行程 /));
  S.stage.fire('pointerup', { pointerId: 1, clientX: gR.x, clientY: gR.bot + 30 });

  /* tapping a pill glides both rails to that ride height and relights it */
  lb[0].onclick(); S.sb.flushRaf();
  t = T.rear.t();
  ok(Math.abs(t.L) < 0.1 && Math.abs(t.R) < 0.1 &&
     lastText(/^左轮行程 /) === '左轮行程 +000.0mm' &&
     lastText(/^右轮行程 /) === '右轮行程 +000.0mm',
    '原厂 returns both wheels to zero');
  lb[8].onclick(); S.sb.flushRaf();
  t = T.rear.t();
  ok(Math.abs(t.L + 63.5) < 0.1 && Math.abs(t.R + 63.5) < 0.1 &&
     lastText(/^左轮行程 /) === '左轮行程 −063.5mm' &&
     lastText(/^右轮行程 /) === '右轮行程 −063.5mm',
    '2.5″ glides both wheels to −63.5 mm');
  ok(lb[3].className === 'on' && lb[8].className === 'r on' &&
     lb.filter((b) => /(^|\s)on(\s|$)/.test(b.className)).length === 2,
    'the 2.5″ pill lights on both rails, and only it');

  /* solver values behind the curves: roll sweeps stay sub-degree in thrust, ±7° in camber */
  const ax = T.rear.solver;
  const pA = ax.solve(-100, 100), pB = ax.solve(100, -100), pC = ax.solve(200, 200);
  near(pA.thrust, 0.221, .01, 'full roll one way: thrust +0.22°');
  near(pB.thrust, -0.122, .01, 'full roll the other way: thrust −0.12°');
  near(pA.camberL, 7.31, .03, 'and the left camber rides to +7.31°');
  near(pB.camberL, -6.96, .03, 'or −6.96° in the opposite roll');
  near(pC.shockL, 325.07, .3, 'the damper closes to ~325 mm at +200 mm heave');
  ok(pA.heightError < 1e-3 && pB.heightError < 1e-3 && pC.heightError < 1e-3 &&
     pA.linkError < 8 && pB.linkError < 8 && pC.linkError < 12,
    'every extreme pose converges: max heightErr ' +
    Math.max(pA.heightError, pB.heightError, pC.heightError).toFixed(5) + ' mm');

  const axisVals = (ops) => ops.filter((o) => o.type === 'text' && /^[-−]?\d+\.\d\d°$/.test(o.text))
    .map((o) => parseFloat(o.text.replace('−', '-')));
  const CT = boot('?susp=rear&v=top');
  const tv = axisVals(cellOps(CT, 0));
  ok(tv.length >= 3 && tv.every((v) => Math.abs(v) <= 0.5) && Math.max.apply(null, tv.map(Math.abs)) > 0.15,
    '俯视 thrust axis is a sane sub-degree range: ' + tv.map((v) => v.toFixed(2)).join(' / '));
  const CR = boot('?susp=rear');
  const cv = axisVals(cellOps(CR, 0));
  ok(cv.length >= 3 && cv.every((v) => Math.abs(v) <= 10) && Math.max.apply(null, cv.map(Math.abs)) >= 6,
    '后视 camber axis spans the ±7° roll: ' + cv.map((v) => v.toFixed(2)).join(' / '));
  const latTicks = cellOps(CR, 1).filter((o) => o.type === 'text' && /^[+−]?\d+\.\dmm$/.test(o.text))
    .map((o) => parseFloat(o.text.replace('−', '-')));
  ok(latTicks.length >= 2 && latTicks.every((v) => Math.abs(v) < 30) &&
     Math.max.apply(null, latTicks.map(Math.abs)) > 1,
    '后视 lateral axis labels both ends in millimetres: ' + latTicks.map((v) => v.toFixed(1)).join(' / '));
}

/* ---- 12c. rear mode boots straight from the deep link in both themes ---- */
[['?susp=rear', 'front', 'gold', 'camber/lateral', '后视'],
 ['?susp=rear&v=side', 'side', 'gold', 'longitudinal/anti_squat_pct', '侧视'],
 ['?susp=rear&v=top&theme=green', 'top', 'green', 'thrust', '俯视']].forEach((c) => {
  let S;
  try { S = boot(c[0]); } catch (e) { ok(false, c[4] + ': rear boot threw ' + e.message); return }
  const U = S.sb.__app;
  const b2 = S.stage.rec.bad.concat(S.soft.rec.bad,
    [].concat.apply([], S.plots.map((x) => x.rec.bad)));
  ok(b2.length === 0, c[4] + ': clean rear boot, ' + b2.length + ' bad colours');
  ok(U.susp() === 'rear' && S.byId('board').className === 'rear',
    c[4] + ': ?susp=rear lands on the live axle');
  ok(U.curves().join('/') === c[3], c[4] + ': the rear chart row is ' + c[3]);
  ok(S.byId('views').children.map((b) => b.textContent).join('/') === '后视/侧视/俯视/三维',
    c[4] + ': the view buttons carry the rear labels');
  const on = S.byId('views').children.filter((b) => b.className === 'on')
    .map((b) => b.dataset.v).join();
  ok(on === c[1], c[4] + ': active view = ' + on);
  ok(S.byId('live').querySelectorAll('.r').map((r) => r.querySelector('i').textContent).join('/') ===
     '左轮外倾/右轮外倾/左轮前束/右轮前束/后桥推进角/轮距' &&
     S.byId('live').querySelectorAll('.r').length === 6,
    c[4] + ': the rear live rows are written');
  ok(S.byId('lifts').children.length === 10 &&
     S.byId('lifts').children.slice(0, 5).map((b) => b.textContent).join('/') ===
       '原厂/1.5″/2.0″/2.5″/3.0″' &&
     S.byId('lifts').children.slice(5).map((b) => b.textContent).join('/') ===
       '原厂/1.5″/2.0″/2.5″/3.0″' &&
     S.byId('lifts').children.every((b, i) => b.dataset.side === (i < 5 ? 'L' : 'R')),
    c[4] + ': both rails carry their five ride-height pills');
  ok(S.byId('lifts').children.filter((b) => /(^|\s)on(\s|$)/.test(b.className)).length === 2,
    c[4] + ': factory lights one pill per rail');
  const stTxt = S.stage.rec.ops.filter((o) => o.type === 'text').map((o) => o.text);
  if (c[1] === 'side') {
    ok(stTxt.some((t) => /^轮心行程 左 \+000\.0mm \/ 右 \+000\.0mm$/.test(t)),
      c[4] + ': the combined hub-travel label starts at factory');
  } else {
    ok(stTxt.indexOf('左轮行程 +000.0mm') >= 0 && stTxt.indexOf('右轮行程 +000.0mm') >= 0,
      c[4] + ': both hub-travel labels start at factory');
  }
  if (c[2] === 'green') {
    ok(S.stage.rec.ops.some((o) => String(o.style).indexOf(HUES.green.arm) >= 0),
      c[4] + ': 白绿 swaps the rear link overlay to rgb(' + HUES.green.arm + ')');
  }
  const stray = S.stage.rec.ops.filter((o) => o.type === 'text' &&
    (o.x < -2 || o.x > SIZE.w + 2 || o.y < -6 || o.y > SIZE.h + 6));
  ok(stray.length === 0, c[4] + ': no rear label falls off the stage' +
    (stray.length ? ' - ' + stray.map((s) => s.text + '@' + s.x.toFixed(0)).join(' ') : ''));
});

/* ---- 12d. 虚拟四轮定位：the two lower-arm eccentric sliders ---- */
(function () {
  const S = boot('?dbg=1'), U = S.sb.__app, GA = U.G;
  ok(!!U.adj && !!GA.lca_adjust && !!GA.lca_adjust.front && !!GA.lca_adjust.rear,
    'the mount-slot measurements ship in geometry.js');
  const AF = S.byId('adjF'), AR = S.byId('adjR');
  ok(!!AF && !!AR && !!S.byId('adjReset') && !!S.byId('adjFv') && !!S.byId('adjRv'),
    'both eccentric sliders, their readouts and the reset button are in the panel');
  const adjTitle = S.byId('adj').querySelector('span');
  ok(!!adjTitle && adjTitle.textContent === '模拟四轮定位',
    'the panel is titled 模拟四轮定位: ' + (adjTitle && adjTitle.textContent));
  const helpBtn = S.byId('adjHelp'), noteEl = S.byId('adjNote');
  ok(!!helpBtn && helpBtn.textContent === '?' && !!noteEl,
    'a small ? button sits beside the title');
  ok(noteEl.className === '' && /滑块为安装孔内偏心螺丝/.test(noteEl.textContent) &&
     /灰虚线/.test(noteEl.textContent),
    'the explanation stays folded until asked for');
  helpBtn.onclick();
  ok(noteEl.className === 'show' && helpBtn.className === 'on',
    'clicking ? pops the explanation open');
  helpBtn.onclick();
  ok(noteEl.className === '' && helpBtn.className === '',
    'clicking ? again folds it back');
  ok(/#adjNote\s*\{[^}]*display:\s*none/.test(cssText) &&
     /#adjNote\.show\s*\{\s*display:\s*block/.test(cssText),
    'the popup is CSS-hidden until .show');
  near(parseFloat(AF.min), -9.39, 0, 'front slider spans ±9.39 mm');
  near(parseFloat(AR.min), -9.26, 0, 'rear slider spans ±9.26 mm');
  near(parseFloat(AF.value), 5.02, 0.001, 'front slider starts at the measured +5.02 mm');
  near(parseFloat(AR.value), -0.65, 0.001, 'rear slider starts at the measured −0.65 mm');
  ok(S.byId('adjFv').textContent === '+5.02 mm' && S.byId('adjRv').textContent === '−0.65 mm',
    'the readouts start at the factory positions: ' + S.byId('adjFv').textContent + ' / ' +
    S.byId('adjRv').textContent);
  ok(S.byId('adjFr').textContent === '±9.39 mm' && S.byId('adjRr').textContent === '±9.26 mm',
    'each slider prints the measured slot half-travel beside its name');
  ok(/#board\.rear\s*\+\s*#adj\s*\{[^}]*display:\s*none/.test(cssText),
    '后悬架 hides the front eccentric panel');
  ok(!U.adj.shifted(), 'the factory sliders start unshifted');
  ok(!A.plots.some((c) => c.rec.ops.some((o) => o.type === 'stroke' && o.dash &&
    o.dash.join() === '3,3' && o.path.length > 40)),
    'at factory there is no reference curve on the charts');

  /* Move the front pivot to the inboard end of its slot, as the input event does. */
  const nStage = S.stage.rec.ops.length, nPlot0 = S.byId('plot').rec.ops.length;
  AF.value = '9.39'; AF.oninput();
  near(U.adj.sf(), 9.39, 0, 'input event moves the front pivot to +9.39 mm');
  ok(U.adj.shifted(), 'and the app reports itself shifted');
  ok(S.byId('adjFv').textContent === '+9.39 mm', 'the front readout follows to ' + S.byId('adjFv').textContent);
  const p1 = U.wb.solve(U.st.th);
  near(p1.travel - GA.factory_travel_mm, 0, 0.02,
    'moving the eccentric leaves the wheel height where it was');
  near(p1.sai, 12.0054, 0.01, 'front +9.39 mm: SAI follows the solver');
  near(p1.caster, 4.4184, 0.01, 'front +9.39 mm: caster follows the solver');
  near(p1.camber, 0.0957, 0.01, 'front +9.39 mm: camber follows the solver');
  near(p1.toe, 0.1306, 0.01, 'front +9.39 mm: toe follows the solver');
  const rows1 = S.byId('live').querySelectorAll('.r');
  ok(rows1[0].querySelector('b').textContent === p1.sai.toFixed(2) + '°' &&
     rows1[1].querySelector('b').textContent === p1.caster.toFixed(2) + '°' &&
     rows1[2].querySelector('b').textContent === p1.camber.toFixed(2) + '°' &&
     rows1[3].querySelector('b').textContent === p1.toe.toFixed(2) + '°',
    'the live rows reprint every angle from the shifted pose');
  ok(rows1[0].querySelector('em').className === 'ok' &&
     rows1[1].querySelector('em').className === 'ok' &&
     rows1[2].querySelector('em').className === 'ok' &&
     rows1[3].querySelector('em').className === 'ok',
    '+9.39 mm / rear factory: all four angles still sit inside tolerance at factory height');
  U.curves().forEach((key, i) => {
    const added = cellOps(S, i, nPlot0);
    const strokes = added.filter((o) => o.type === 'stroke' && o.path.length > 20);
    const baseLine = strokes.filter((o) => o.dash && o.dash.join() === '3,3');
    const main = strokes.filter((o) => o.style === ACCENT)
      .sort((a, b) => b.path.length - a.path.length)[0];
    ok(baseLine.length === 1 && baseLine[0].path.length >= 40 && baseLine[0].path.length <= 61 &&
       baseLine[0].style !== ACCENT,
      key + ': a faint dashed factory-mount curve joins the chart (' +
      (baseLine[0] ? baseLine[0].path.length : 0) + ' pts)');
    ok(!!main && main.path.length === 121,
      key + ': the live shifted curve is still the long main polyline');
  });
  near(p1.travel - GA.factory_travel_mm, 0, 0.02,
    'wheel height held across the rebuild');

  /* Now swing the rear pivot outboard as well: the two eccentrics push caster further out. */
  AR.value = '-9.26'; AR.oninput();
  near(U.adj.sr(), -9.26, 0, 'rear slider moves to -9.26 mm');
  ok(S.byId('adjRv').textContent === '−9.26 mm', 'rear readout prints −9.26 mm');
  const p2 = U.wb.solve(U.st.th);
  near(p2.sai, 12.4841, 0.01, 'both eccentrics moved: SAI');
  near(p2.caster, 5.2583, 0.01, 'both eccentrics moved: caster');
  near(p2.camber, 0.1070, 0.01, 'both eccentrics moved: camber');
  near(p2.toe, 0.1203, 0.01, 'both eccentrics moved: toe');

  /* At 1.5″ lift the extremes claw three angles back but toe stays out (tie rod fixed). */
  const lifts = S.byId('lifts').children;
  lifts[1].onclick();
  S.sb.flushRaf();
  near(U.rel(), -38.1, 0.05, 'pressing 1.5″ lands the wheel at -38.1 mm');
  const p3 = U.wb.solve(U.st.th);
  near(p3.sai, 12.7196, 0.01, '1.5″ at +9.39/-9.26: SAI');
  near(p3.caster, 3.7988, 0.01, '1.5″ at +9.39/-9.26: caster');
  near(p3.camber, -0.1276, 0.01, '1.5″ at +9.39/-9.26: camber');
  near(p3.toe, -0.2165, 0.01, '1.5″ at +9.39/-9.26: toe');
  const cls3 = S.byId('live').querySelectorAll('.r').map((r) => r.querySelector('em').className);
  ok(cls3.join() === 'ok,ok,ok,no',
    '1.5″ with both eccentrics at the stops: SAI/caster/camber green, toe red');
  const stLbl = S.stage.rec.ops.filter((o) => o.type === 'text' && /^轮心行程 /.test(o.text)).pop();
  ok(stLbl && stLbl.text === '轮心行程 −038.1mm' &&
     S.byId('lifts').children[1].className === 'on',
    'the wheel-centre label and 1.5″ pill stay in step: ' + (stLbl && stLbl.text));

  /* One more inch: caster can no longer be brought back into the band. */
  lifts[2].onclick();
  S.sb.flushRaf();
  const p4 = U.wb.solve(U.st.th);
  const cls4 = S.byId('live').querySelectorAll('.r').map((r) => r.querySelector('em').className);
  ok(p4.caster < 3.5 && cls4[1] === 'no',
    '2.0″ at the eccentric limits leaves caster at ' + p4.caster.toFixed(2) + '° (out of band)');

  /* Reset returns to the scanned mount positions at the same ride height. */
  const nPlotReset = S.byId('plot').rec.ops.length;
  S.byId('adjReset').onclick();
  near(U.adj.sf(), 5.02, 0.001, 'reset restores the front factory position of +5.02 mm');
  near(U.adj.sr(), -0.65, 0.001, 'reset restores the rear factory position of -0.65 mm');
  near(parseFloat(AF.value), 5.02, 0.001, 'and the front slider snaps back');
  near(parseFloat(AR.value), -0.65, 0.001, 'and the rear slider snaps back');
  ok(!U.adj.shifted(), 'reset clears the shifted flag');
  near(U.rel(), -50.8, 0.05, 'reset keeps the 2.0″ ride height instead of jumping');
  const p5 = U.wb.solve(U.st.th);
  const fw = new S.sb.Wishbone(GA);
  const fp = fw.solveWheelHeight(GA.spec_pose.wheel_centre[2] - 50.8);
  near(p5.sai, fp.sai, 0.001, 'after reset the pose matches the factory-mount solver');
  near(p5.caster, fp.caster, 0.001, 'after reset caster matches the factory-mount solver');
  near(p5.camber, fp.camber, 0.001, 'after reset camber matches the factory-mount solver');
  near(p5.toe, fp.toe, 0.001, 'after reset toe matches the factory-mount solver');
  U.curves().forEach((key, i) => {
    const added = cellOps(S, i, nPlotReset);
    ok(!added.some((o) => o.type === 'stroke' && o.dash && o.dash.join() === '3,3' && o.path.length > 40),
      key + ': the reference curve disappears at factory positions');
  });

  /* Values beyond the slot are clamped, not accepted. */
  AF.value = '50'; AF.oninput();
  near(U.adj.sf(), 9.39, 0, 'a slider value past the slot is clamped to +9.39 mm');
  ok(S.byId('adjFv').textContent === '+9.39 mm', 'and the readout shows the clamped position');
  ok(S.stage.rec.bad.length === 0 && S.soft.rec.bad.length === 0 &&
     S.plots.every((c) => c.rec.bad.length === 0),
    'no canvas colour goes invalid while dragging the eccentrics');

  /* Deep link reopens an exact eccentric setting and clamps it. */
  const D = boot('?dbg=1&sf=9.39&sr=-9.26&lift=1.5'), W = D.sb.__app;
  near(W.adj.sf(), 9.39, 0.001, '?sf=9.39 reopens the front eccentric');
  near(W.adj.sr(), -9.26, 0.001, '?sr=-9.26 reopens the rear eccentric');
  near(parseFloat(D.byId('adjF').value), 9.39, 0.001, 'and the slider takes that value');
  const dLbl = D.stage.rec.ops.filter((o) => o.type === 'text' && /^轮心行程 /.test(o.text)).pop();
  near(dLbl && dLbl.text === '轮心行程 −038.1mm' ? -38.1 : NaN, -38.1, 0.05,
    'deep link with lift=1.5 lands on the same wheel height');
  const dp = W.wb.solve(W.st.th);
  near(dp.sai, 12.7196, 0.01, 'deep-linked shifted pose reproduces SAI');
  near(dp.caster, 3.7988, 0.01, 'deep-linked shifted pose reproduces caster');
  const C = boot('?dbg=1&sf=99&sr=-99'), V = C.sb.__app;
  near(V.adj.sf(), 9.39, 0.001, '?sf past the slot clamps to +9.39 mm');
  near(V.adj.sr(), -9.26, 0.001, '?sr past the slot clamps to -9.26 mm');
  const R = boot('?dbg=1&susp=rear');
  ok(!!R.sb.__app.adj && R.byId('board').className === 'rear',
    'the rear axle still boots cleanly with the panel present but hidden by CSS');
})();

/* ---- 12e. 模拟四轮定位：四滑块布局、上下可调复选框与一键四轮定位 ---- */
(function () {
  const S = boot('?dbg=1'), U = S.sb.__app, GA = U.G;
  const CHK = S.byId('adjUca'), LCHK = S.byId('adjLca');
  const UF = S.byId('adjUF'), UR = S.byId('adjUR');
  const AF = S.byId('adjF'), AR = S.byId('adjR');
  const UFR = S.byId('adjUFRow'), URR = S.byId('adjURRow');
  const ALIGN = S.byId('adjAlign');
  ok(!!CHK && CHK.attrs.type === 'checkbox' && !!LCHK && LCHK.attrs.type === 'checkbox' &&
     !!UF && !!UR && !!UFR && !!URR && !!ALIGN && ALIGN.textContent === '一键四轮定位',
    'both checkboxes, four sliders and the 一键四轮定位 button sit in the panel');
  const labels = S.byId('adj').querySelectorAll('.ak').map((r) => r.querySelector('span').textContent);
  ok(labels.join('/') ===
     '上控制臂前安装点/上控制臂后安装点/下控制臂前安装点/下控制臂后安装点',
    'four sliders run top-down: upper front, upper rear, lower front, lower rear - ' + labels.join(' / '));
  ok(/<label class="uc" for="adjUca">[\s\S]*?使用可调上控制臂[\s\S]*?<label class="uc" for="adjLca">[\s\S]*?使用可调下控制臂/.test(bodyHTML) &&
     bodyHTML.indexOf('使用可调上控制臂') < bodyHTML.indexOf('上控制臂前安装点') &&
     bodyHTML.indexOf('上控制臂后安装点') < bodyHTML.indexOf('使用可调下控制臂') &&
     bodyHTML.indexOf('使用可调下控制臂') < bodyHTML.indexOf('下控制臂前安装点'),
    'each arm pair has its own checkbox, upper checkbox above the upper pair and lower above the lower pair');
  ok(/#adj \.ar\.frozen\s*\{[^}]*opacity/.test(cssText) &&
     /#adj \.ar\.frozen input\[type="range"\]/.test(cssText),
    'the frozen upper rows are greyed out through CSS');
  ok(!/#adj \.ug/.test(cssText), 'the old hidden-rows CSS is gone');

  const GA_LIM_F = GA.lca_adjust.front.half_travel_mm;
  const GA_LIM_R = GA.lca_adjust.rear.half_travel_mm;
  near(parseFloat(UF.min), -20, 0, 'UCA front slider spans -20 mm');
  near(parseFloat(UF.max), 20, 0, 'UCA front slider spans +20 mm');
  near(parseFloat(UR.min), -20, 0, 'UCA rear slider spans -20 mm');
  near(parseFloat(UR.max), 20, 0, 'UCA rear slider spans +20 mm');
  near(parseFloat(UF.value), 0, 0, 'UCA front slider starts at 0 mm');
  near(parseFloat(UR.value), 0, 0, 'UCA rear slider starts at 0 mm');
  ok(S.byId('adjUFr').textContent === '±20 mm' && S.byId('adjURr').textContent === '±20 mm',
    'both upper sliders print the ±20 mm range beside their names');
  ok(S.byId('adjUFv').textContent === '+0.00 mm' && S.byId('adjURv').textContent === '+0.00 mm',
    'the upper readouts start at +0.00 mm');
  ok(!CHK.checked && !LCHK.checked && !U.adj.ucaOn() && !U.adj.lcaOn() && !U.adj.shifted(),
    'both arm selections start unchecked');
  ok(UF.disabled === true && UR.disabled === true &&
     UFR.className === 'ar frozen' && URR.className === 'ar frozen',
    'the upper sliders start frozen, grey and disabled');
  near(parseFloat(AF.min), -GA_LIM_F, 0, 'lower front starts in the factory slot range');
  near(parseFloat(AF.max), GA_LIM_F, 0, 'lower front factory range +' + GA_LIM_F);
  near(parseFloat(AR.min), -GA_LIM_R, 0, 'lower rear starts in the factory slot range');
  near(parseFloat(AR.max), GA_LIM_R, 0, 'lower rear factory range +' + GA_LIM_R);
  ok(S.byId('adjFr').textContent === '±9.39 mm' && S.byId('adjRr').textContent === '±9.26 mm',
    'lower sliders print the stock slot ranges');

  /* Frozen upper slider ignores events until the box is checked. */
  UF.value = '20'; UF.oninput();
  ok(U.adj.uf() === 0 && parseFloat(UF.value) === 0 && !U.adj.shifted(),
    'a frozen upper slider cannot move while 使用可调上控制臂 is unchecked');

  CHK.checked = true; CHK.onchange();
  ok(U.adj.ucaOn() && UF.disabled === false && UR.disabled === false &&
     UFR.className === 'ar' && URR.className === 'ar',
    'checking 使用可调上控制臂 unfreezes the two upper sliders');
  ok(!U.adj.shifted(), 'checked at 0 mm is still the factory geometry');

  UF.value = '20'; UF.oninput();
  near(U.adj.uf(), 20, 0, 'UCA front slider moves to +20 mm');
  near(U.adj.ur(), 0, 0, 'UCA rear slider stays at 0 mm');
  ok(U.adj.shifted() && S.byId('adjUFv').textContent === '+20.00 mm',
    'the upper front readout follows to +20.00 mm and the app reports itself shifted');
  near(U.wb.uf[1], -406, 0.01, '+20 moves the upper front mount 20 mm inboard');
  near(U.wb.ur[1], -410.5, 0.01, 'the upper rear mount stays put');
  const p1 = U.wb.solve(U.st.th);
  near(p1.travel - GA.factory_travel_mm, 0, 0.02, 'moving the UCA mount leaves the wheel height alone');
  near(p1.sai, 12.7217, 0.01, 'UCA front +20 mm: SAI follows the solver');
  near(p1.caster, 2.1776, 0.01, 'UCA front +20 mm: caster follows the solver');
  near(p1.camber, 0.0698, 0.01, 'UCA front +20 mm: camber follows the solver');
  near(p1.toe, 0.1086, 0.01, 'UCA front +20 mm: toe follows the solver');

  UR.value = '20'; UR.oninput();
  const p2 = U.wb.solve(U.st.th);
  near(p2.travel - GA.factory_travel_mm, 0, 0.02, 'both UCA mounts moved: wheel height held');
  near(p2.sai, 14.4822, 0.01, 'both UCA mounts +20 mm: SAI');
  near(p2.caster, 3.9924, 0.01, 'both UCA mounts +20 mm: caster');
  near(p2.camber, 0.0982, 0.01, 'both UCA mounts +20 mm: camber');
  near(p2.toe, 0.0697, 0.01, 'both UCA mounts +20 mm: toe');
  ok(!!U.adj.base(), 'a factory-mount reference curve exists while the UCA is shifted');

  /* Unchecking freezes the upper pair again and restores the stock arm at zero.**/
  CHK.checked = false; CHK.onchange();
  ok(!U.adj.ucaOn() && UF.disabled === true && UR.disabled === true &&
     UFR.className === 'ar frozen' && URR.className === 'ar frozen' && !U.adj.shifted(),
    'unchecking freezes the upper sliders and returns to the stock upper arm');
  ok(U.adj.uf() === 0 && U.adj.ur() === 0 &&
     parseFloat(UF.value) === 0 && parseFloat(UR.value) === 0 &&
     S.byId('adjUFv').textContent === '+0.00 mm' && S.byId('adjURv').textContent === '+0.00 mm',
    'the frozen upper sliders and their readouts reset to +0.00 mm');
  const p3 = U.wb.solve(U.st.th);
  const fw = new S.sb.Wishbone(GA);
  const fp = fw.solveWheelHeight(GA.spec_pose.wheel_centre[2]);
  near(p3.sai, fp.sai, 0.001, 'unchecked: SAI matches the factory arm');
  near(p3.caster, fp.caster, 0.001, 'unchecked: caster matches the factory arm');
  near(p3.camber, fp.camber, 0.001, 'unchecked: camber matches the factory arm');
  near(p3.toe, fp.toe, 0.001, 'unchecked: toe matches the factory arm');
  CHK.checked = true; CHK.onchange();
  ok(U.adj.uf() === 0 && U.adj.ur() === 0 && !U.adj.shifted(),
    're-checking starts from zero instead of restoring discarded offsets');

  /* Values past ±20 mm are clamped. */
  UF.value = '50'; UF.oninput();
  UR.value = '-50'; UR.oninput();
  near(U.adj.uf(), 20, 0, 'a UCA front value past +20 mm is clamped to +20 mm');
  near(U.adj.ur(), -20, 0, 'a UCA rear value past -20 mm is clamped to -20 mm');
  ok(S.byId('adjUFv').textContent === '+20.00 mm' && S.byId('adjURv').textContent === '−20.00 mm',
    'the UCA readouts show the clamped positions');

  /* At 2.0″ lift the adjustable upper arm can claw caster back. */
  S.byId('lifts').children[2].onclick();
  S.sb.flushRaf();
  near(U.rel(), -50.8, 0.05, 'pressing 2.0″ lands the wheel at -50.8 mm');
  UF.value = '-20'; UF.oninput();
  UR.value = '20'; UR.oninput();
  const p4 = U.wb.solve(U.st.th);
  near(p4.travel - GA.factory_travel_mm, -50.8, 0.05, 'UCA offsets keep the 2.0″ ride height');
  near(p4.sai, 14.2914, 0.01, '2.0″ with UCA -20/+20: SAI');
  near(p4.caster, 5.1720, 0.01, '2.0″ with UCA -20/+20: caster');
  near(p4.camber, -0.2140, 0.01, '2.0″ with UCA -20/+20: camber');
  near(p4.toe, -0.4943, 0.01, '2.0″ with UCA -20/+20: toe');

  /* ---- lower-arm checkbox widens the slot range to ±20 mm and back ---- */
  LCHK.checked = true; LCHK.onchange();
  ok(U.adj.lcaOn() && AF.min === '-20.00' && AF.max === '20.00' &&
     AR.min === '-20.00' && AR.max === '20.00' &&
     S.byId('adjFr').textContent === '±20 mm' && S.byId('adjRr').textContent === '±20 mm',
    'checking 使用可调下控制臂 expands both lower sliders to ±20 mm');
  near(U.adj.sf(), 5.02, 0.001, 'expanding the range keeps the current lower front value');
  near(U.adj.sr(), -0.65, 0.001, 'expanding the range keeps the current lower rear value');
  AF.value = '15'; AF.oninput();
  near(U.adj.sf(), 15, 0, 'lower front reaches +15 mm while the adjustable lower arm is selected');
  ok(S.byId('adjFv').textContent === '+15.00 mm', 'the lower front readout shows +15.00 mm');
  near(U.wb.solve(U.st.th).travel - GA.factory_travel_mm, -50.8, 0.05,
    'expanded lower travel keeps the 2.0″ ride height');
  const p15 = U.wb.solve(U.st.th);
  const w15 = new S.sb.Wishbone(GA, { front: 15, rear: -0.65 },
    { front: U.adj.uf(), rear: U.adj.ur() }).solveWheelHeight(
    GA.spec_pose.wheel_centre[2] - 50.8);
  near(p15.sai, w15.sai, 0.001, 'lower +15 mm pose matches the solver at that mount position');
  near(p15.caster, w15.caster, 0.001, 'lower +15 mm caster matches the solver');
  LCHK.checked = false; LCHK.onchange();
  ok(!U.adj.lcaOn() && AF.min === '-9.39' && AF.max === '9.39' &&
     AR.min === '-9.26' && AR.max === '9.26' &&
     S.byId('adjFr').textContent === '±9.39 mm' && S.byId('adjRr').textContent === '±9.26 mm',
    'unchecking restores the stock lower-slot ranges');
  near(U.adj.sf(), 9.39, 0.001, 'unchecking clamps lower front to the stock +9.39 mm limit');
  ok(S.byId('adjFv').textContent === '+9.39 mm', 'the clamped lower readout follows');
  LCHK.checked = true; LCHK.onchange();
  AF.value = '50'; AF.oninput();
  AR.value = '-50'; AR.oninput();
  near(U.adj.sf(), 20, 0, 'a lower front value past +20 mm is clamped to +20 mm');
  near(U.adj.sr(), -20, 0, 'a lower rear value past -20 mm is clamped to -20 mm');
  ok(S.byId('adjFv').textContent === '+20.00 mm' && S.byId('adjRv').textContent === '−20.00 mm',
    'clamped lower readouts show ±20.00 mm');

  /* ---- one-click alignment: respects the checkboxes, bounds and ride height ---- */
  const target = GA.align;
  const err3 = (p) => {
    const ds = [p.sai - target.sai_deg.target_deg,
                p.caster - target.caster_deg.target_deg,
                p.camber - target.camber_deg.target_deg];
    return Math.sqrt(ds[0] * ds[0] + ds[1] * ds[1] + ds[2] * ds[2]);
  };
  const setCheck = (el, on) => { if (el.checked !== on) { el.checked = on; el.onchange(); } };

  /* 2.0″ with both boxes off: lower stays inside the stock slot. */
  setCheck(LCHK, false);
  CHK.checked = false; CHK.onchange();
  S.byId('adjReset').onclick();
  near(U.rel(), -50.8, 0.05, 'reset before the lower-only fit keeps 2.0″');
  const preOff = U.wb.solve(U.st.th), errOff0 = err3(preOff);
  ALIGN.onclick();
  const postOff = U.wb.solve(U.st.th), errOff1 = err3(postOff);
  near(postOff.travel - GA.factory_travel_mm, -50.8, 0.05,
    'one-click (both off) keeps the 2.0″ wheel height');
  ok(U.adj.sf() <= GA_LIM_F + 1e-6 && U.adj.sf() >= -GA_LIM_F - 1e-6 &&
     U.adj.sr() <= GA_LIM_R + 1e-6 && U.adj.sr() >= -GA_LIM_R - 1e-6,
    'one-click (both off) keeps the lower mounts inside the stock slot');
  ok(U.adj.uf() === 0 && U.adj.ur() === 0 && !U.adj.ucaOn() && UF.disabled === true,
    'one-click (both off) leaves the frozen upper mounts at zero');
  ok(errOff1 < errOff0 - 0.5,
    'one-click (both off) lowers the three-angle error: ' + errOff0.toFixed(3) + ' -> ' + errOff1.toFixed(3));
  ok(errOff1 < 1.3 &&
     Math.abs(postOff.sai - target.sai_deg.target_deg) < 0.8 &&
     Math.abs(postOff.caster - target.caster_deg.target_deg) < 0.8,
    'one-click (both off) gets as close as the stock slot allows: ' +
    postOff.sai.toFixed(2) + '° / ' + postOff.caster.toFixed(2) + '°');
  near(parseFloat(AF.value), U.adj.sf(), 0.005, 'the lower front slider follows the one-click solution');
  near(parseFloat(AR.value), U.adj.sr(), 0.005, 'the lower rear slider follows the one-click solution');
  ok(S.byId('adjFv').textContent === (U.adj.sf() >= 0 ? '+' : '−') +
     Math.abs(U.adj.sf()).toFixed(2) + ' mm',
    'the lower front readout follows the one-click solution: ' + S.byId('adjFv').textContent);

  /* 2.0″ with lower adjustable only: ±20 mm on the lower mounts, upper frozen. */
  S.byId('adjReset').onclick();
  setCheck(LCHK, true);
  const preL = U.wb.solve(U.st.th), errL0 = err3(preL);
  ALIGN.onclick();
  const postL = U.wb.solve(U.st.th), errL1 = err3(postL);
  near(postL.travel - GA.factory_travel_mm, -50.8, 0.05,
    'one-click (lower only) keeps the 2.0″ wheel height');
  ok(Math.abs(U.adj.sf()) <= 20 + 1e-6 && Math.abs(U.adj.sr()) <= 20 + 1e-6 &&
     (Math.abs(U.adj.sf()) > GA_LIM_F + 1e-6 || Math.abs(U.adj.sr()) > GA_LIM_R + 1e-6),
    'one-click (lower only) uses the expanded ±20 mm lower range');
  ok(U.adj.uf() === 0 && U.adj.ur() === 0 && UF.disabled === true,
    'one-click (lower only) leaves the frozen upper mounts at zero');
  ok(errL1 < errL0 - 1.0 && errL1 < 0.7,
    'one-click (lower only) lowers the error: ' + errL0.toFixed(3) + ' -> ' + errL1.toFixed(3));
  near(U.adj.sf(), parseFloat(AF.value), 0.005, 'the lower front slider follows the expanded fit');
  near(U.adj.sr(), parseFloat(AR.value), 0.005, 'the lower rear slider follows the expanded fit');

  /* 2.0″ with upper adjustable only: upper ±20 mm, lower back in the stock slot. */
  S.byId('adjReset').onclick();
  setCheck(LCHK, false);
  setCheck(CHK, true);
  const preU = U.wb.solve(U.st.th), errU0 = err3(preU);
  ALIGN.onclick();
  const postU = U.wb.solve(U.st.th), errU1 = err3(postU);
  near(postU.travel - GA.factory_travel_mm, -50.8, 0.05,
    'one-click (upper only) keeps the 2.0″ wheel height');
  ok(Math.abs(U.adj.sf()) <= GA_LIM_F + 1e-6 && Math.abs(U.adj.sr()) <= GA_LIM_R + 1e-6,
    'one-click (upper only) keeps the lower mounts inside the stock slot');
  ok(Math.abs(U.adj.uf()) <= 20 + 1e-6 && Math.abs(U.adj.ur()) <= 20 + 1e-6 &&
     (Math.abs(U.adj.uf()) > 1e-6 || Math.abs(U.adj.ur()) > 1e-6),
    'one-click (upper only) moves the enabled upper mounts within ±20 mm');
  ok(errU1 < errU0 - 1.0 && errU1 < 0.7,
    'one-click (upper only) lowers the error: ' + errU0.toFixed(3) + ' -> ' + errU1.toFixed(3));
  near(U.adj.uf(), parseFloat(UF.value), 0.005, 'the upper front slider follows the fit');
  near(U.adj.ur(), parseFloat(UR.value), 0.005, 'the upper rear slider follows the fit');
  ok(UF.disabled === false && UFR.className === 'ar' && U.adj.ucaOn(),
    'the upper sliders stay enabled after the upper-only fit');

  /* 2.0″ with both adjustable: all four mounts may use ±20 mm. */
  S.byId('adjReset').onclick();
  setCheck(LCHK, true);
  const preB = U.wb.solve(U.st.th), errB0 = err3(preB);
  ALIGN.onclick();
  const postB = U.wb.solve(U.st.th), errB1 = err3(postB);
  near(postB.travel - GA.factory_travel_mm, -50.8, 0.05,
    'one-click (both on) keeps the 2.0″ wheel height');
  ok(Math.abs(U.adj.sf()) <= 20 + 1e-6 && Math.abs(U.adj.sr()) <= 20 + 1e-6 &&
     Math.abs(U.adj.uf()) <= 20 + 1e-6 && Math.abs(U.adj.ur()) <= 20 + 1e-6,
    'one-click (both on) respects the ±20 mm range on every mount');
  ok(errB1 < errB0 - 1.0 && errB1 < 0.7 &&
     Math.abs(postB.sai - target.sai_deg.target_deg) < 0.1 &&
     Math.abs(postB.caster - target.caster_deg.target_deg) < 0.1,
    'one-click (both on) lands SAI/caster near factory: ' +
    postB.sai.toFixed(2) + '° / ' + postB.caster.toFixed(2) + '°, error ' + errB1.toFixed(3));
  near(U.adj.sf(), parseFloat(AF.value), 0.005, 'lower front slider syncs after the four-mount fit');
  near(U.adj.sr(), parseFloat(AR.value), 0.005, 'lower rear slider syncs after the four-mount fit');
  near(U.adj.uf(), parseFloat(UF.value), 0.005, 'upper front slider syncs after the four-mount fit');
  near(U.adj.ur(), parseFloat(UR.value), 0.005, 'upper rear slider syncs after the four-mount fit');
  ok(U.adj.lcaOn() && U.adj.ucaOn() && LCHK.checked && CHK.checked,
    'one-click preserves both checkbox selections');

  /* Reset clears every mount while keeping the arm selections and ride height. */
  S.byId('adjReset').onclick();
  near(U.adj.sf(), 5.02, 0.001, 'reset restores the lower front mount to +5.02 mm');
  near(U.adj.sr(), -0.65, 0.001, 'reset restores the lower rear mount to -0.65 mm');
  near(U.adj.uf(), 0, 0.001, 'reset restores the upper front mount to 0 mm');
  near(U.adj.ur(), 0, 0.001, 'reset restores the upper rear mount to 0 mm');
  ok(!U.adj.shifted() && U.adj.lcaOn() && U.adj.ucaOn() && UF.disabled === false,
    'reset keeps both selections and clears the offset flag');
  near(U.rel(), -50.8, 0.05, 'reset keeps the 2.0″ ride height');
  near(parseFloat(AF.value), 5.02, 0.005, 'lower front slider snaps back');
  near(parseFloat(AR.value), -0.65, 0.005, 'lower rear slider snaps back');
  near(parseFloat(UF.value), 0, 0.005, 'upper front slider snaps back');
  near(parseFloat(UR.value), 0, 0.005, 'upper rear slider snaps back');
  ok(S.byId('adjFv').textContent === '+5.02 mm' && S.byId('adjRv').textContent === '−0.65 mm' &&
     S.byId('adjUFv').textContent === '+0.00 mm' && S.byId('adjURv').textContent === '+0.00 mm',
    'all four readouts snap back to factory');

  /* Factory-height one-click with both boxes off still finds a useful stock-slot setting. */
  S.byId('lifts').children[0].onclick();
  S.sb.flushRaf();
  setCheck(LCHK, false); setCheck(CHK, false);
  S.byId('adjReset').onclick();
  const p0h = U.wb.solve(U.st.th), err0h = err3(p0h);
  ALIGN.onclick();
  const p1h = U.wb.solve(U.st.th);
  near(p1h.travel - GA.factory_travel_mm, 0, 0.02, 'factory-height one-click keeps wheel height');
  ok(err3(p1h) < err0h - 0.005 && err3(p1h) < 0.12,
    'factory-height one-click improves the angles: ' + err0h.toFixed(3) + ' -> ' + err3(p1h).toFixed(3));

  /* Deep links carry both checkboxes and respect their ranges. */
  const D = boot('?dbg=1&lca=1&sf=15&sr=-15&uca=1&uf=20&ur=-20&lift=2.0'), W = D.sb.__app;
  ok(W.adj.lcaOn() && D.byId('adjLca').checked &&
     D.byId('adjF').min === '-20.00' && D.byId('adjR').max === '20.00' &&
     D.byId('adjFr').textContent === '±20 mm' && D.byId('adjRr').textContent === '±20 mm',
    '?lca=1 reopens the expanded lower range and checks its box');
  near(W.adj.sf(), 15, 0.001, '?sf=15 is kept when the lower arm is adjustable');
  near(W.adj.sr(), -15, 0.001, '?sr=-15 is kept when the lower arm is adjustable');
  ok(W.adj.ucaOn() && D.byId('adjUca').checked && D.byId('adjUF').disabled === false &&
     D.byId('adjUF').value === '20.00' && D.byId('adjUR').value === '-20.00',
    '?uca=1&uf=20&ur=-20 reopens the adjustable upper sliders');
  near(W.adj.uf(), 20, 0.001, '?uf=20 reopens the upper front mount');
  near(W.adj.ur(), -20, 0.001, '?ur=-20 reopens the upper rear mount');
  near(W.rel(), -50.8, 0.05, 'deep-linked four-mount state keeps lift=2.0');
  const E = boot('?dbg=1&lca=1&sf=99&sr=-99&uca=1&uf=99&ur=-99'), V = E.sb.__app;
  near(V.adj.sf(), 20, 0.001, '?sf past +20 mm clamps to +20 mm with lca=1');
  near(V.adj.sr(), -20, 0.001, '?sr past -20 mm clamps to -20 mm with lca=1');
  near(V.adj.uf(), 20, 0.001, '?uf past +20 mm clamps to +20 mm');
  near(V.adj.ur(), -20, 0.001, '?ur past -20 mm clamps to -20 mm');
  const F = boot('?dbg=1&sf=15&sr=-15'), X = F.sb.__app;
  near(X.adj.sf(), 9.39, 0.001, 'without lca=1 ?sf clamps to the factory +9.39 mm slot');
  near(X.adj.sr(), -9.26, 0.001, 'without lca=1 ?sr clamps to the factory -9.26 mm slot');
  ok(X.adj.ucaOn() === false && F.byId('adjUF').disabled === true &&
     F.byId('adjUFRow').className === 'ar frozen',
    'without uca=1 the upper sliders start frozen');
  ok(S.stage.rec.bad.length === 0 && S.soft.rec.bad.length === 0 &&
     S.plots.every((c) => c.rec.bad.length === 0) &&
     D.stage.rec.bad.length === 0 && D.soft.rec.bad.length === 0 &&
     E.stage.rec.bad.length === 0 && F.stage.rec.bad.length === 0,
    'no canvas colour goes invalid across the four-mount controls and one-click fit');
})();

/* ---- 13. the package stays legal for the 小红书 小工具 container ---- */
{
  /* Comments talk about the capabilities the code must not call, so scan the code without them. */
  const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const libs = ['geometry.js', 'kinematics.js', 'geometry_rear.js', 'kinematics_rear.js',
    'meshes.js', 'meshes_rear.js', 'mesh3d.js', 'charts.js', 'app.js']
    .map((f) => code(fs.readFileSync(p.join(dir, f), 'utf8'))).join('\n');
  const all = code(html) + '\n' + libs;

  const inline = html.match(/<script(?![^>]*\ssrc=)[^>]*>/g) || [];
  ok(inline.length === 0, 'no inline <script>: the container CSP has no unsafe-inline' +
    (inline.length ? ' -> ' + inline.join(' ') : ''));
  const tags = html.match(/<script[^>]*>/g) || [];
  const tagSrc = tags.map((t) => (t.match(/src="\.\/([\w.]+)"/) || [])[1]);
  ok(tags.length === 9 && tagSrc.join() ===
     'geometry.js,kinematics.js,geometry_rear.js,kinematics_rear.js,meshes.js,meshes_rear.js,mesh3d.js,charts.js,app.js',
    'all nine scripts are same-origin relative files in load order: ' + tagSrc.join(' '));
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
  ok(liveRows === 4, 'the angle chip is written out statically, not left to JS: ' + liveRows + ' rows');
  ok(/<canvas id="plot" class="plot"><\/canvas>/.test(bodyHTML) &&
     /<div class="soon">更多车型待开发<\/div>/.test(bodyHTML),
    'the chart card is one stacked canvas with its closing note statically present');
  ok(/<h1>悬架改装计算器<\/h1>/.test(bodyHTML), 'the title is in the HTML before any script runs');
}

console.log(fails ? '\n' + fails + ' FAILED' : '\nall app checks passed');
process.exit(fails ? 1 : 0);
