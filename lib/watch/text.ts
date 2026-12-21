export const firstLine = (err: unknown) =>
  String((err as Failure | undefined)?.stderr || (err as Failure | undefined)?.message || err)
    .trim()
    .split('\n')[0];
type Failure = { stderr?: unknown; message?: unknown };

export const oneLine = (text: string) =>
  String(text)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join(' ');
