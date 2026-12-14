export function checkNode(version) {
  const found = String(version).replace(/^v/, '');
  const [major, minor] = found.split('.').map(Number);
  // NODE_USE_ENV_PROXY, which card sessions need on Linux, arrived in 22.21 and 24; 23 never had it.
  if ((major === 22 && minor >= 21) || major >= 24) return { ok: true };
  return { ok: false, message: `temper:auto needs Node 22.21+ or 24+; found v${found}.` };
}
