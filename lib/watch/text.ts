export const unredactedFailureText = (err: unknown) =>
  String((err as Failure | undefined)?.stderr || (err as Failure | undefined)?.message || err).trim();
type Failure = { stderr?: unknown; message?: unknown };

export const firstLine = (err: unknown) => unredactedFailureText(err).split('\n')[0];

export const listInWords = (items: readonly string[]) => new Intl.ListFormat('en-GB').format(items);

export const oneLine = (text: string) =>
  String(text)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join(' ');
