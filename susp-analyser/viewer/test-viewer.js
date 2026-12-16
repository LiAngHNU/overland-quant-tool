/* Headless smoke test for the viewer. Extracts the inline script from index.html,
   stubs the DOM/canvas, boots the page, then checks the JS solver against the
   Python numbers carried in geometry.js.  Run: node test-viewer.js */
const fs = require('fs');
const p = require('path');
const vm = require('vm');

const dir = __dirname;
const html = fs.readFileSync(p.join(dir, 'index.html'), 'utf8');
const inline = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));

const drawn = { text: 0, stroke: 0, fill: 0, arc: 0 };
const texts = [];
const NOOP = ['setTransform', 'setLineDash', 'save', 'restore', 'beginPath', 'moveTo', 'lineTo',
  'closePath', 'clearRect', 'fillRect', 'strokeRect', 'rect', 'clip', 'translate', 'rotate',
  'scale', 'ellipse', 'arcTo', 'quadraticCurveTo', 'bezierCurveTo', 'drawImage', 'transform',
  'resetTransform'];
function ctx2d() {
  const t = {};
  return new Proxy(t, {
    get(o, k) {
      if (k === 'measureText') return () => ({ width: 10 });
      if (k === 'fillText') return (t) => { drawn.text++; texts.push(String(t)); };
      if (k === 'stroke') return () => { drawn.stroke++; };
      if (k === 'fill') return () => { drawn.fill++; };
      if (k === 'arc') return () => { drawn.arc++; };
      if (NOOP.indexOf(k) >= 0) return () => {};
      return o[k];
    },
    set(o, k, v) { o[k] = v; return true; }
  });
}
function el(id) {
  const e = {
    id, style: {}, dataset: {}, children: [], value: 0, checked: true,
    textContent: '', innerHTML: '', clientWidth: 320, clientHeight: 152,
    getContext: ctx2d,
    addEventListener(type, fn) { (this._h || (this._h = {}))[type] = fn; },
    closest(sel) { return this.dataset && Object.keys(this.dataset).length ? this : null; },
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    getBoundingClientRect: () => ({ width: 1180, height: 780 }),
    setPointerCapture: () => {}
  };
  return e;
}
const nodes = {};
const byId = (i) => (nodes[i] || (nodes[i] = el(i)));
const win = { devicePixelRatio: 2, addEventListener: () => {} };
const sandbox = {
  window: win, console, Math, JSON, setTimeout, Proxy,
  document: { getElementById: byId, querySelectorAll: () => [], body: el('body') }
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(p.join(dir, 'geometry.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(p.join(dir, 'kinematics.js'), 'utf8'), sandbox);
vm.runInContext(inline, sandbox);           // throws if the page code is broken

const G = win.GEO, K = win.kin, wb = new win.Wishbone(G);
const ref = wb.solve(0), py = G.reference;
const bad = [];
const report = (title) => {
  console.log(bad.length ? 'FAIL  ' + title + ': ' + bad.join(' | ') : 'PASS  ' + title);
  bad.length = 0;
};
const cmp = (name, got, want, tol) => {
  if (!(Math.abs(got - want) <= tol)) bad.push(name + ' got ' + got + ' want ' + want);
  return got;
};
const mm = (a, b) => K.len(K.sub(a, b));

console.log('--- JS solver vs Python (reference pose carried in geometry.js) ---');
cmp('wheel_centre', mm(ref.wheelCentre, py.wheel_centre), 0, 1e-6);
cmp('ball_upper', mm(ref.ballUpper, py.ball_upper), 0, 1e-6);
cmp('ball_lower', mm(ref.ballLower, py.ball_lower), 0, 1e-6);
cmp('shock_lower', mm(ref.shockLower, py.shock_lower), 0, 1e-6);
cmp('shock_length', ref.shockLength, py.shock_length, 1e-5);
cmp('SAI', ref.sai, py.sai_deg, 1e-5);
cmp('caster', ref.caster, py.caster_deg, 1e-5);
cmp('camber', ref.camber, py.camber_deg, 1e-5);
cmp('toe', ref.toe, py.toe_deg, 1e-5);
report('all 9 solver outputs reproduce the Python solve');

const w = wb.angleWindow();
console.log('reachable lower-arm window: ' + (w[0] * K.DEG).toFixed(2) + ' .. ' + (w[1] * K.DEG).toFixed(2) +
  ' deg   (Python: ' + G.window_deg[0] + ' .. ' + G.window_deg[1] + ')');
console.log(Math.abs(w[0] * K.DEG - G.window_deg[0]) < 0.02 && Math.abs(w[1] * K.DEG - G.window_deg[1]) < 0.02
  ? 'PASS  window matches Python' : 'FAIL  window mismatch');

console.log('--- rigidity across the whole travel window ---');
let worst = 0;
for (let i = 0; i <= 400; i++) {
  const s = wb.solve(w[0] + (w[1] - w[0]) * i / 400);
  if (!s) { console.log('FAIL  pose ' + i + ' did not close inside the reported window'); break; }
  worst = Math.max(worst,
    Math.abs(mm(s.ballUpper, s.ballLower) - wb.kLen),
    Math.abs(mm(s.ballLower, wb.lf) - mm(ref.ballLower, wb.lf)),
    Math.abs(mm(s.ballUpper, wb.uf) - mm(ref.ballUpper, wb.uf)),
    Math.abs(s.kingpin[0] * s.kingpin[0] + s.kingpin[1] * s.kingpin[1] + s.kingpin[2] * s.kingpin[2] - 1),
    Math.abs(mm(s.wheelCentre, s.ballLower) - mm(ref.wheelCentre, ref.ballLower)));
}
console.log(worst < 1e-6 ? 'PASS  401 poses: kingpin, both arm radii, knuckle rigidity conserved (max drift '
  + worst.toExponential(1) + ' mm)' : 'FAIL  rigidity drift ' + worst);

console.log('--- factory height and lift presets (wheel-end travel, not damper length) ---');
const zRef = ref.wheelCentre[2], facTravel = G.factory_travel_mm;
const fac = wb.solveWheelHeight(zRef + facTravel);
cmp('factory travel', fac && fac.travel, facTravel, 0.02);
Object.keys(G.align).forEach((k) => {
  const a = G.align[k], key = k.replace('_deg', '');
  cmp('factory ' + key, fac && fac[key], a.target_deg, a.tol_deg);
});
console.log(bad.length ? 'FAIL ' + bad.join(' | ')
  : 'PASS  the equal-weight fit puts all four angles inside their tolerance bands');
Object.keys(G.lifts).forEach((inch) => {
  const want = G.lifts[inch];
  const got = wb.solveWheelHeight(zRef + facTravel - want.lift_mm);
  if (!got) { bad.push('+' + inch + '" unreachable in JS'); return; }
  cmp('+' + inch + '" travel', got.travel, facTravel - want.lift_mm, 0.05);
  cmp('+' + inch + '" caster', got.caster, want.caster_deg, 0.01);
  cmp('+' + inch + '" SAI', got.sai, want.sai_deg, 0.01);
  cmp('+' + inch + '" toe', got.toe, want.toe_deg, 0.01);
  cmp('+' + inch + '" damper', got.shockLength, want.shock_length, 0.05);
});
console.log(bad.length ? 'FAIL ' + bad.join(' | ')
  : 'PASS  all 7 lift presets match the Python table (damper length reported as an output)');

const drag = wb.solveWheelPoint([ref.wheelCentre[0] + 40, ref.wheelCentre[1] - 120, ref.wheelCentre[2] - 60]);
console.log(drag ? 'PASS  solveWheelPoint -> theta ' + drag.thetaDeg.toFixed(2) + ' deg, wheel ' +
  drag.wheelCentre.map(v => v.toFixed(1)).join(',') : 'FAIL  solveWheelPoint returned null');

console.log('--- page wiring ---');
const wired = ['lift', 'arm', 'cGround', 'cTrace', 'cGhosts', 'cAxis', 'cLabel', 'views', 'lifts']
  .filter((i) => byId(i)._h && Object.keys(byId(i)._h).length);
console.log(wired.length === 9 ? 'PASS  9 controls have listeners' : 'FAIL  wired only ' + wired.join(','));
const liftHi = +byId('lift').max, liftLo = +byId('lift').min;
console.log('lift slider range ' + liftLo.toFixed(1) + ' .. ' + liftHi.toFixed(1) + ' mm, value ' + byId('lift').value);
console.log('arm slider range ' + (+byId('arm').min).toFixed(2) + ' .. ' + (+byId('arm').max).toFixed(2) + ' deg, value ' + byId('arm').value);
console.log('first readout row: ' + (byId('read').innerHTML.match(/<td>([^<]+)<\/td><td>([^<]+)/) || []).slice(1).join(' = '));
console.log('fnote: ' + byId('fnote').innerHTML.replace(/<[^>]+>/g, ''));
console.log('canvas ops during boot: ' + JSON.stringify(drawn));

/* now exercise the handlers the UI actually fires */
byId('lift').value = '50.8';                 // +2.0" of ride height over factory
byId('lift')._h.input();
const row = byId('read').innerHTML.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
console.log('after setting the lift slider to +2.0": readout lift ' +
  (row.match(/车身升程（相对原厂）\s*([-\d.]+)/) || [, 'missing'])[1] + ' mm, damper ' +
  (row.match(/减振器长度\s*([-\d.]+)/) || [, 'missing'])[1] + ' mm, ' + byId('liftVal').textContent);
byId('arm').value = String(w[0] * K.DEG);
byId('arm')._h.input();
console.log('at the bump limit: caster ' + wb.solve(st_th()).caster.toFixed(2) + ' / ' +
  wb.solve(w[0]).caster.toFixed(2) + ' (Python sweep 11.38)');
byId('cGround').checked = false; byId('cGround')._h.change();
byId('cGhosts').checked = true; byId('cGhosts')._h.change();
byId('cTrace').checked = false; byId('cTrace')._h.change();
byId('views').children = [];
console.log('toggles + re-anchor redraw survived: ' + JSON.stringify(drawn));

function st_th() { return +byId('arm').value / K.DEG; }

/* the protractor only speaks in the two aligned views, and must name the right angle */
console.log('--- protractor label per view ---');
const views = byId('views');
views.children = ['side', 'front', 'iso'].map((v) => {
  const b = { dataset: { v }, classList: { toggle() {} } };
  b.closest = () => b;
  return b;
});
[['side', '主销后倾'], ['front', '主销内倾'], ['iso', null]].forEach(([v, want]) => {
  texts.length = 0;
  views._h.click.call(views, { target: views.children.find((b) => b.dataset.v === v) });
  const hit = texts.filter((t) => /主销(后倾|内倾)/.test(t));
  const ok = want === null ? hit.length === 0 : hit.length === 1 && hit[0].startsWith(want);
  console.log((ok ? 'PASS  ' : 'FAIL  ') + v + ' view -> ' +
    (hit.length ? hit.join(', ') : '(no angle badge)') + (want ? ', expected ' + want : ', expected none'));
});
