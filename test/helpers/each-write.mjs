// What is written on the card, and not the keys that temper makes for itself.
export const isWriteOnCard = (url, init) =>
  (init?.method ?? 'GET') !== 'GET' && /\/api\/(comment|task|label)|\/s3\//.test(String(url));

// The same write made again has the same name.
function nameOfWrite(url, { method, body }) {
  const path = new URL(url).pathname;
  if (path.startsWith('/s3/')) return `storage ${/[^/-]*$/.exec(path)[0]}`;
  const { content = '', filename = '' } = JSON.parse(body ?? '{}');
  return `${method} ${path} ${content.split('\n')[0]} ${filename}`;
}

// `instead` answers each different write the first time it is made. Gives the names of those writes.
export function atEachWrite(t, instead) {
  const seen = new Set();
  t.fetch = async (url, init) => {
    if (!isWriteOnCard(url, init) || seen.has(nameOfWrite(url, init))) return globalThis.fetch(url, init);
    seen.add(nameOfWrite(url, init));
    return instead(url, init);
  };
  return seen;
}
