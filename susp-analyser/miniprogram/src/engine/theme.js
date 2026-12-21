/* The canvas half of the palette.
 *
 * In viewer/app.html the colours are CSS custom properties, and app.js pulls them back out with
 * getComputedStyle - which has no equivalent here. So the numbers are written down once, in this
 * file, for the canvas; app.wxss carries the same values again as .t-gold / .t-green classes for
 * the views. build.py fails the build if either one drifts from viewer/app.html, so the pair
 * cannot go out of sync quietly.
 */

/* viewer/app.html :root[data-theme="gold"] / ["green"] */
var PALETTES = {
  gold: {
    bg: '#0b0b0e', bg2: '#121219', card: '#17171d', card2: '#1e1e26', line: '#2c2c38',
    txt: '#ece7db', dim: '#8d8977', accent: '#d9a441', alt: '#68b0ff',
    good: '#6fd08c', bad: '#e8705f',
    shell: '160,168,182', rubber: '92,96,110', alpha: .30
  },
  green: {
    bg: '#e7eee8', bg2: '#f3f7f3', card: '#fbfdfb', card2: '#edf3ee', line: '#ccdad1',
    txt: '#15241c', dim: '#62756a', accent: '#1d7a5b', alt: '#1556aa',
    good: '#177a52', bad: '#b8402f',
    shell: '74,90,100', rubber: '118,128,136', alpha: .24
  }
};

/* viewer/app.html :root - the rail column, the pill column, and what fit() reserves up top. */
var LAYOUT = { rail: 112, pres: 46, inset: 134 };

/* viewer/app.js readPal() - the three overlay hues, held apart in both palettes. */
var OVERLAY = {
  arm: { line: ['rgba(21,86,170,.95)', 'rgba(104,176,255,.95)'],
         fill: ['rgba(21,86,170,.13)', 'rgba(104,176,255,.13)'], w: 2 },
  tube: { line: ['rgba(176,124,10,.95)', 'rgba(240,200,110,.95)'],
          fill: ['rgba(176,124,10,.16)', 'rgba(240,200,110,.15)'], w: 2 },
  /* the piston rod: same hue, thinner wall, so the two halves of the damper tell each other apart */
  rod: { fill: ['rgba(176,124,10,.09)', 'rgba(240,200,110,.09)'], w: 1.4 },
  knu: { line: ['rgba(182,52,44,.95)', 'rgba(255,112,106,.95)'],
         fill: ['rgba(182,52,44,.12)', 'rgba(255,112,106,.12)'], w: 2 }
};

/* Same light direction the web page shades the castings with. */
var LIGHT_VEC = [0.38, 0.44, 0.81];

/** '#rrggbb' | '#rgb' | 'r,g,b' -> [r, g, b]; anything else is mid grey rather than NaN. */
function nums(s) {
  s = String(s).trim();
  var h = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (h) {
    var t = h[1];
    if (t.length === 3) t = t[0] + t[0] + t[1] + t[1] + t[2] + t[2];
    return [parseInt(t.substr(0, 2), 16), parseInt(t.substr(2, 2), 16), parseInt(t.substr(4, 2), 16)];
  }
  var m = s.match(/[\d.]+/g) || [];
  return m.length >= 3 ? [Number(m[0]), Number(m[1]), Number(m[2])] : [128, 128, 128];
}

function fade(color, a) { return 'rgba(' + nums(color).join(',') + ',' + a + ')'; }

var CACHE = {};

/** name -> { light, bg..bad, shell[], rubber[], alpha, arm..frame, nav } */
function palette(name) {
  if (name !== 'green' && name !== 'gold') name = 'gold';
  if (CACHE[name]) return CACHE[name];
  var p = PALETTES[name], light = name === 'green', i = light ? 0 : 1, out = {}, k;
  for (k in p) if (p.hasOwnProperty(k)) out[k] = p[k];
  out.name = name;
  out.light = light;
  out.shell = nums(p.shell);
  out.rubber = nums(p.rubber);
  out.lightVec = LIGHT_VEC;
  for (k in OVERLAY) {
    if (!OVERLAY.hasOwnProperty(k)) continue;
    var o = OVERLAY[k];
    out[k] = { line: o.line ? o.line[i] : null, fill: o.fill[i], w: o.w };
  }
  out.rod.line = out.tube.line;
  out.frame = { line: fade(p.dim, light ? .6 : .55), w: 1.4 };
  /* wx.setNavigationBarColor only takes the two greys it will accept, not our palette directly. */
  out.nav = { backgroundColor: p.bg2, frontColor: light ? '#000000' : '#ffffff' };
  return (CACHE[name] = out);
}

module.exports = { palette: palette, nums: nums, fade: fade,
                   PALETTES: PALETTES, LAYOUT: LAYOUT, OVERLAY: OVERLAY };
