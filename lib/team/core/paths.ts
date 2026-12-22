export function fileName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

export function pathFrom(folder: string, path: string): string {
  const whole = path.startsWith('/') ? path : `${folder}/${path}`;
  const parts: string[] = [];
  for (const part of whole.split('/')) {
    const canGoUp = parts.length > 0 && parts.at(-1) !== '..';
    if (part === '..' && canGoUp) parts.pop();
    else if (part !== '' && part !== '.') parts.push(part);
  }
  return `${whole.startsWith('/') ? '/' : ''}${parts.join('/')}`;
}
