export type Machine = { home: string; hostName: string };

const A_FOLDER = "<a folder on temper's machine>";
// From the start of a word only, as a long word would else be read again from each of its letters.
const TO_A_REPO_FILE =
  /(?<![^\s`'"<>()[\]{},;|])[^\s`'"<>()[\]{},;|]*\/(?:\.claude\/worktrees\/[\w.-]+|temper-watch\/repos\/[\w.-]+\/[\w.-]+)\/(?!\.claude\/worktrees\/)(?=\.?\w)/g;
const REST_OF_PATH = /(?:[^\s`'"<>()[\]{},;|]*[^\s`'"<>()[\]{},;|.:?!])?/.source;
// A line end or tab that is written as \n or \t, and the flag of a command as in -I/opt/include, end in a letter.
const PATH_STARTS = /(?:(?<![\w.~}-])|(?<=\\[nrt])|(?<=(?<![\w-])-\w))/.source;
// Such as file://host and vscode://file. A web address is no path.
const URL_OF_PATH = /(?<![\w+.-])(?!https?:)[a-z][\w+.-]*:\/\/[^\s`'"<>()[\]{},;|/]*/.source;
// Known by its first folder, so that a route such as /settings stays.
const FIRST_FOLDER =
  /(?:file:\/\/)?(?:~[\w-]*|\$\{?(?:HOME|TMPDIR)\}?|\/(?:home|Users|root|tmp|private|var|opt|srv|mnt|run|Volumes))\//
    .source;
const PATH_ON_MACHINE = new RegExp(`${PATH_STARTS}${FIRST_FOLDER}${REST_OF_PATH}`, 'g');
// Also those of Tailscale, 100.64.0.0/10, and those that a machine gives itself, 169.254.0.0/16.
const PRIVATE_ADDRESS =
  /(?:(?<![\w.])|(?<=\\[nrt]))(?:10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])|192\.168|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])|169\.254)(?:\.\d{1,3}){2}(?!\w|\.\d)(?=(?:\/(\d{1,2})(?![\w/]))?)/g;
const BITS_OF_ADDRESS = 32;
const MAYBE_HOST = /(\\[nrt])?(?:(?<![\w.-])([\w.-]+)@)?([\w-]+)(?:\.[\w-]+)*/g;
const UNLIKE_A_WORD = /[\d-]/;

// The secrets must be out already, and nothing may be cut yet: half a path or half a secret is not known.
export function inPublicWords(text: string, { home, hostName }: Machine): string {
  const withoutPlaces = withoutHome(text.replace(TO_A_REPO_FILE, ''), home)
    .replace(PATH_ON_MACHINE, A_FOLDER)
    .replace(PRIVATE_ADDRESS, (address: string, prefix: string | undefined) =>
      isRange(address, prefix) ? address : '<a private address>',
    );
  return withoutHost(withoutPlaces, hostName);
}

// A home of one folder, such as /data, can be the name of a folder in the repo too: src/data.
function withoutHome(text: string, home: string): string {
  if (home.length <= 1) return text;
  const start = home.lastIndexOf('/') === 0 ? `(?:${URL_OF_PATH}|${PATH_STARTS})` : `(?:${URL_OF_PATH})?`;
  const escaped = home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(`${start}${escaped}(?![\\w-])${REST_OF_PATH}`, 'g'), A_FOLDER);
}

// Such as 10.0.0.0/8, but not 10.0.0.5/24, which is one machine in its network.
function isRange(address: string, prefix: string | undefined): boolean {
  const hostBits = BITS_OF_ADDRESS - Number(prefix ?? BITS_OF_ADDRESS);
  const asNumber = address.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);
  return hostBits > 0 && asNumber % 2 ** hostBits === 0;
}

function withoutHost(text: string, hostName: string): string {
  const [ownName] = hostName.toLowerCase().split('.');
  return text.replace(MAYBE_HOST, (found: string, lineEnd = '', user: string | undefined, name: string) => {
    const isSure = user !== undefined || UNLIKE_A_WORD.test(name);
    return isSure && name.toLowerCase() === ownName ? `${lineEnd}<temper's machine>` : found;
  });
}
