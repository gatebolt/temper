export function fileName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

export function pathFrom(absoluteFolder: string, path: string): string {
  const whole = path.startsWith('/') ? path : `${absoluteFolder}/${path}`;
  const parts: string[] = [];
  for (const part of whole.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '' && part !== '.') parts.push(part);
  }
  return `/${parts.join('/')}`;
}

export function isPathInRepo(path: string): boolean {
  return path !== '' && pathFrom('', path) === `/${path}`;
}
