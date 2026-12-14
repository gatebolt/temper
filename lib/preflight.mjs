// Card sessions run unsandboxed, with the user's rights: an unattended run belongs on a dedicated Linux VM.
export const PLATFORM_REFUSAL = 'temper:auto runs cards unattended and unsandboxed: it is Linux-only, on a dedicated VM. macOS is refused.';

export function checkPlatform(platform) {
  return platform === 'darwin' ? { ok: false, message: PLATFORM_REFUSAL } : { ok: true };
}

export function checkNode(version) {
  const found = String(version).replace(/^v/, '');
  const [major, minor] = found.split('.').map(Number);
  // NODE_USE_ENV_PROXY, which lets Node's fetch reach Kaneo through a proxy, arrived in 22.21 and 24; 23 never had it.
  if ((major === 22 && minor >= 21) || major >= 24) return { ok: true };
  return { ok: false, message: `temper:auto needs Node 22.21+ or 24+; found v${found}.` };
}
