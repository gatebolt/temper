// CommonJS in old-Node syntax, so bin/temper-preflight can require it on the Node it is there to refuse.
'use strict';

// Card sessions run unsandboxed, with the user's rights: an unattended run belongs on a dedicated Linux VM.
var PLATFORM_REFUSAL = 'temper:auto runs cards unattended and unsandboxed: it is Linux-only, on a dedicated VM. macOS is refused.';

function checkPlatform(platform) {
  return platform === 'darwin' ? { ok: false, message: PLATFORM_REFUSAL } : { ok: true };
}

function checkNode(version) {
  var found = String(version).replace(/^v/, '');
  var parts = found.split('.').map(Number);
  // NODE_USE_ENV_PROXY, which lets Node's fetch reach Kaneo through a proxy, arrived in 22.21 and 24; 23 never had it.
  if ((parts[0] === 22 && parts[1] >= 21) || parts[0] >= 24) return { ok: true };
  return { ok: false, message: 'temper:auto needs Node 22.21+ or 24+; found v' + found + '.' };
}

exports.PLATFORM_REFUSAL = PLATFORM_REFUSAL;
exports.checkPlatform = checkPlatform;
exports.checkNode = checkNode;
