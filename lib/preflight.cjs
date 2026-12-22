// CommonJS in old-Node syntax, so bin/temper and bin/temper-preflight can require it on the Node it is there to refuse.
'use strict';

var PLATFORM_REFUSAL = 'temper runs cards unattended and unsandboxed: it is Linux-only, on a dedicated VM. macOS is refused.';

function checkPlatform(platform) {
  return platform === 'darwin' ? { ok: false, message: PLATFORM_REFUSAL } : { ok: true };
}

function checkNode(version) {
  var found = String(version).replace(/^v/, '');
  var parts = found.split('.').map(Number);
  if (parts[0] >= 26) return { ok: true };
  return { ok: false, message: 'temper needs Node 26+; found v' + found + '.' };
}

// The oldest gh the watcher is tested with. Ubuntu's own package (2.45 on 24.04) is older.
var GH_MIN = [2, 50, 0];
var GH_UPGRADE = 'Install the current gh from GitHub\'s apt repository (Ubuntu\'s own package is too old): ' +
  'https://github.com/cli/cli/blob/trunk/docs/install_linux.md, then check with `gh --version`.';

// A marketplace pinned to a full commit SHA needs this Claude Code or a newer one.
var CLAUDE_MIN = [2, 1, 324];

function isOlder(found, min) {
  for (var i = 0; i < 3; i++) {
    if (found[i] !== min[i]) return found[i] < min[i];
  }
  return false;
}

function versionOf(match) {
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

// `versionOutput` is what `gh --version` printed, or '' when gh could not be run.
function checkGh(versionOutput) {
  var want = GH_MIN.join('.');
  var m = /gh version (\d+)\.(\d+)\.(\d+)/.exec(String(versionOutput));
  if (!m) return { ok: false, message: 'temper needs gh ' + want + ' or newer, and found no gh on PATH. ' + GH_UPGRADE };
  var found = versionOf(m);
  if (isOlder(found, GH_MIN)) {
    return { ok: false, message: 'temper needs gh ' + want + ' or newer; found ' + found.join('.') + '. ' + GH_UPGRADE };
  }
  return { ok: true, version: found.join('.') };
}

// `versionOutput` is what `claude --version` printed, such as "2.1.351 (Claude Code)".
function checkClaude(versionOutput) {
  var want = 'temper needs Claude Code ' + CLAUDE_MIN.join('.') + ' or newer';
  var m = /^\s*(\d+)\.(\d+)\.(\d+)/.exec(String(versionOutput));
  if (!m) return { ok: false, message: want + ', and found no version it could read.' };
  var found = versionOf(m);
  if (isOlder(found, CLAUDE_MIN)) return { ok: false, message: want + '; found ' + found.join('.') + '.' };
  return { ok: true, version: found.join('.') };
}

exports.GH_MIN = GH_MIN;
exports.checkGh = checkGh;
exports.CLAUDE_MIN = CLAUDE_MIN;
exports.checkClaude = checkClaude;
exports.PLATFORM_REFUSAL = PLATFORM_REFUSAL;
exports.checkPlatform = checkPlatform;
exports.checkNode = checkNode;
