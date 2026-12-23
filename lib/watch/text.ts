export const failureText = (err: unknown) =>
  String((err as Failure | undefined)?.stderr || (err as Failure | undefined)?.message || err).trim();
type Failure = { stderr?: unknown; message?: unknown };

export const firstLine = (err: unknown) => failureText(err).split('\n')[0];

export const oneLine = (text: string) =>
  String(text)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join(' ');
