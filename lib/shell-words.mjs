// Quoting for the shell commands temper writes into settings and wrappers.
export const shellWord = (s) => `"${String(s).replace(/[\\"$`]/g, '\\$&')}"`;

// How temper starts one of its own scripts: the Node it is running on, by absolute path, never a `node`
// or `#!/usr/bin/env node` looked up on PATH, which a version manager (fnm, nvm, volta) may not provide.
export const nodeCommand = (script, nodePath = process.execPath) => `${shellWord(nodePath)} ${shellWord(script)}`;
