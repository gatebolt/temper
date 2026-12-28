export type Machine = { home: string; hostName: string };

const A_HOME = '/home/temper';
// From the start of a word only, as a long word would else be read again from each of its letters.
const TO_A_REPO_FILE =
  /(?<![^\s`'"<>()[\]{},;|])[^\s`'"<>()[\]{},;|]*\/(?:\.claude\/worktrees\/[\w.-]+|temper-watch\/repos\/[\w.-]+\/[\w.-]+)\/(?!\.claude\/worktrees\/)(?=\.?\w)/g;
// Known by its first folder, so that a route such as /settings stays.
const PATH_ON_MACHINE =
  /(?<![\w.~}-])(?:file:\/\/)?(?:~[\w-]*|\$\{?(?:HOME|TMPDIR)\}?|\/(?:home|Users|root|tmp|private|var|opt|srv|mnt|run|Volumes))\/(?:[^\s`'"<>()[\]{},;|]*[^\s`'"<>()[\]{},;|.:?!])?/g;
// Not a range such as 10.0.0.0/8.
const PRIVATE_ADDRESS =
  /(?<![\w.])(?:10(?:\.\d{1,3}){3}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|192\.168(?:\.\d{1,3}){2})(?!\w|\/\d{1,2}(?![\w/])|\.\d)/g;
const MAYBE_HOST = /(?:(?<![\w.-])([\w.-]+)@)?([\w-]+)(?:\.[\w-]+)*/g;
const UNLIKE_A_WORD = /[\d-]/;

// The secrets must be out already, and nothing may be cut yet: half a path or half a secret is not known.
export function inPublicWords(text: string, { home, hostName }: Machine): string {
  const withKnownHome = home.length > 1 ? text.split(home).join(A_HOME) : text;
  const withoutPlaces = withKnownHome
    .replace(TO_A_REPO_FILE, '')
    .replace(PATH_ON_MACHINE, "<a folder on temper's machine>")
    .replace(PRIVATE_ADDRESS, '<a private address>');
  return withoutHost(withoutPlaces, hostName);
}

function withoutHost(text: string, hostName: string): string {
  const [ownName] = hostName.toLowerCase().split('.');
  return text.replace(MAYBE_HOST, (found: string, user: string | undefined, name: string) => {
    const isSure = user !== undefined || UNLIKE_A_WORD.test(name);
    return isSure && name.toLowerCase() === ownName ? "<temper's machine>" : found;
  });
}
