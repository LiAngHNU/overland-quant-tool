/* base64 -> Uint8Array, because a mini program has neither atob nor Buffer.
 *
 * meshes.js carries three ~110k-character blobs and mesh3d.decode() views straight into the
 * result as Int16Array / Uint16Array, so the buffer has to be its own allocation starting at
 * byte 0 - a pooled Buffer would give a byteOffset that is not 2-byte aligned and throw.
 */
var CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
var REV = null;

function table() {
  if (!REV) {
    REV = [];
    var i;
    for (i = 0; i < 256; i++) REV.push(-1);
    for (i = 0; i < 64; i++) REV[CHARS.charCodeAt(i)] = i;
  }
  return REV;
}

/** Decodes in one pass and returns exactly the byte count the payload claims. */
function toBytes(b64) {
  var R = table(), n = b64.length, i, pad = 0;
  for (i = n - 1; i >= 0 && n - i <= 2; i--) if (b64.charAt(i) === '=') pad++; else break;
  var out = new Uint8Array(Math.floor(n * 3 / 4) - pad);
  var buf = 0, bits = 0, o = 0, c, v;
  for (i = 0; i < n; i++) {
    c = b64.charCodeAt(i);
    if (c === 61) break;                                    // '=' terminates the payload
    v = c < 256 ? R[c] : -1;
    if (v < 0) continue;                                    // tolerate line wrapping
    buf = (buf << 6) | v;
    bits += 6;
    if (bits >= 8) { bits -= 8; if (o < out.length) out[o++] = (buf >> bits) & 0xFF; }
  }
  return o === out.length ? out : out.slice(0, o);
}

module.exports = { toBytes: toBytes, CHARS: CHARS };
