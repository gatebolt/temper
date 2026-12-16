// CommonJS in old-Node syntax, so bin/temper-preflight can require it on the Node it is there to refuse.
'use strict';

var PLATFORM_REFUSAL = 'temper-watch runs cards unattended and unsandboxed: it is Linux-only, on a dedicated VM. macOS is refused.';

function checkPlatform(platform) {
  return platform === 'darwin' ? { ok: false, message: PLATFORM_REFUSAL } : { ok: true };
}

function checkNode(version) {
  var found = String(version).replace(/^v/, '');
  var parts = found.split('.').map(Number);
  // NODE_USE_ENV_PROXY, which lets Node's fetch reach Kaneo through a proxy, arrived in 22.21 and 24; 23 never had it.
  if ((parts[0] === 22 && parts[1] >= 21) || parts[0] >= 24) return { ok: true };
  return { ok: false, message: 'temper-watch needs Node 22.21+ or 24+; found v' + found + '.' };
}

// The oldest gh the watcher is tested with. Ubuntu's own package (2.45 on 24.04) is older.
var GH_MIN = [2, 50, 0];
var GH_UPGRADE = 'Install the current gh from GitHub\'s apt repository (Ubuntu\'s own package is too old): ' +
  'https://github.com/cli/cli/blob/trunk/docs/install_linux.md, then check with `gh --version`.';

// `versionOutput` is what `gh --version` printed, or '' when gh could not be run.
function checkGh(versionOutput) {
  var want = GH_MIN.join('.');
  var m = /gh version (\d+)\.(\d+)\.(\d+)/.exec(String(versionOutput));
  if (!m) return { ok: false, message: 'temper-watch needs gh ' + want + ' or newer, and found no gh on PATH. ' + GH_UPGRADE };
  var found = [Number(m[1]), Number(m[2]), Number(m[3])];
  for (var i = 0; i < 3; i++) {
    if (found[i] > GH_MIN[i]) break;
    if (found[i] < GH_MIN[i]) {
      return { ok: false, message: 'temper-watch needs gh ' + want + ' or newer; found ' + found.join('.') + '. ' + GH_UPGRADE };
    }
  }
  return { ok: true, version: found.join('.') };
}

exports.GH_MIN = GH_MIN;
exports.checkGh = checkGh;
exports.PLATFORM_REFUSAL = PLATFORM_REFUSAL;
exports.checkPlatform = checkPlatform;
exports.checkNode = checkNode;
