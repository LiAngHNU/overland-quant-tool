/* The one place that decides what "global" means.
 *
 * viewer/kinematics.js and viewer/mesh3d.js are IIFEs that publish onto a global object, and
 * mesh3d reads kin back off it at call time. A mini program has no window, and relying on
 * globalThis there is a documented-but-unclear guarantee, so both modules take this object
 * instead: require('./env') always hands back the same one, so M3D sees kin no matter which
 * engine (JavaScriptCore on iOS, V8 on Android) the host runs.
 */
var env;
if (typeof globalThis !== 'undefined' && globalThis) env = globalThis;
else if (typeof window !== 'undefined' && window) env = window;
else if (typeof self !== 'undefined' && self) env = self;
else env = {};

module.exports = env;
