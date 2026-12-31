import { commandInFolder } from './own-result.ts';

type Statement = { text: string; masked: string; startsChain: boolean };
// `mayBeCutOff`: when the call failed, zsh can have given up before it.
export type Piece = { isReached: boolean; isInLastChain: boolean; mayBeCutOff: boolean };

const QUOTED = /'[^']*'|"(?:\\[\s\S]|[^"\\])*"/g;
const RUNS_IN_QUOTES = /^"[\s\S]*(?:`|\$[({])/;
const JOINED_REDIRECTION = /\d*[<>]&/g;
const UNUSUAL_SIGN = /[\\`(){}&]|\|\||<<|\$'|(?:^|[ \t\n;|&])#/;
const ZSH_CAN_GIVE_UP = /\*|\[(?![ \t])|(?<!\$)\?|(?:^|[ \t])(?:=[^ \t]|~\w)/;
const UNUSUAL_COMMANDS = [
  'if then elif else fi for foreach while until repeat select do done end case esac function coproc',
  'exit return break continue bye logout suspend exec set setopt shopt emulate ulimit trap timeout gtimeout',
  'eval source command builtin noglob nocorrect readonly declare typeset local export integer float unset alias',
  'shift history \\. ! \\[\\[ \\]\\]',
].flatMap((words) => words.split(' '));
const VALUE_OR_TIME = '(?:\\w+(?:\\[\\S*\\])?\\+?=\\S*|time)[ \\t]+';
const HIDDEN_NAME = '[^ \\t\\n=;|&]*["\'$<>]';
const UNUSUAL_COMMAND = new RegExp(
  `(?:^|[;\\n|]|&&)[ \\t]*(?:${VALUE_OR_TIME})*(?:${HIDDEN_NAME}|(?:${UNUSUAL_COMMANDS.join('|')})(?=[ \\t\\n;|&<>]|$))`,
);
const JOINT = /&&[ \t\n]*|;[ \t]*\n[ \t\n]*|;|\n[ \t\n]*/g;
const LACKS_A_WORD = /^\||[|<>]$|[|<>][ \t]+[|<>]/;
const OUTER_BLANKS = /^[ \t\n]+|[ \t\n]*;?[ \t\n]*$/g;
const ERRORS_WITH_OUTPUT = /[ \t]+2>&1$/;
const TO_FILES = /(?:[ \t]+(?:2>&1|\d?>>?[ \t]*(?!["']?\/dev\/)(?:"[^"]*"|'[^']*'|[^\s"'&;|<>]+)))+$/;
const MKDIR = /^mkdir[ \t][^|]*$/;
const SETUP = /^(?:(?:cd|mkdir)(?:[ \t][^|]*)?|(?:\w+=[^\s|<>]*[ \t]*)+)$/;

// The named statements in a call that is a plain list of commands. What else a call can hold is not read here.
export function piecesOf(written: string, logged: string): Piece[] {
  const named = statementsOf(commandInFolder(written, '').text);
  const call = statementsOf(logged);
  const namesMkdir = named.some(({ masked }) => MKDIR.test(masked));
  const kept = namesMkdir ? call : call.filter(({ masked }) => !MKDIR.test(masked));
  if (named.length === 0) return [];
  return kept.flatMap((first, index) => {
    if (!isNamedBy(named, kept.slice(index, index + named.length))) return [];
    const start = call.indexOf(first);
    const before = call.slice(0, start);
    const chainStart = call.findLastIndex(({ startsChain }, at) => at <= start && startsChain);
    return {
      isReached: before.slice(chainStart).every(({ masked }) => SETUP.test(masked)),
      mayBeCutOff: before.some(({ masked }) => ZSH_CAN_GIVE_UP.test(masked)),
      isInLastChain: !call.slice(start + 1).some(({ startsChain }) => startsChain),
    };
  });
}

// Empty for a call that is not plain. A shell may never run a statement of it, or refuse it as a whole.
function statementsOf(call: string): Statement[] {
  const text = call.replace(OUTER_BLANKS, '');
  const withoutQuoted = text.replace(QUOTED, (quoted) =>
    RUNS_IN_QUOTES.test(quoted) ? quoted : `${quoted[0]}${'q'.repeat(quoted.length - 2)}${quoted[0]}`,
  );
  const masked = withoutQuoted.replace(JOINED_REDIRECTION, (found) => 'q'.repeat(found.length));
  const hasOpenQuote = /["']/.test(text.replace(QUOTED, ''));
  const signs = masked.replaceAll('&&', ';;');
  if (hasOpenQuote || UNUSUAL_SIGN.test(signs) || UNUSUAL_COMMAND.test(withoutQuoted)) return [];
  const statements = splitAtJoints(text, masked);
  return statements.some((one) => one.masked === '' || LACKS_A_WORD.test(one.masked)) ? [] : statements;
}

function splitAtJoints(text: string, masked: string): Statement[] {
  const joints = [...masked.matchAll(JOINT)].map(({ 0: sign, index }) => ({ sign, start: index }));
  const ends = [...joints.map(({ start }) => start), text.length];
  return ends.map((end, index) => {
    const before = index === 0 ? null : joints[index - 1];
    const start = before === null ? 0 : before.start + before.sign.length;
    const part = (from: string) => from.slice(start, end).replace(/^[ \t]+|[ \t]+$/g, '');
    return { text: part(text), masked: part(masked), startsChain: !before?.sign.startsWith('&&') };
  });
}

function isNamedBy(named: readonly Statement[], ran: readonly Statement[]): boolean {
  if (ran.length < named.length) return false;
  return named.every(({ text, startsChain }, index) => {
    if (index > 0 && ran[index].startsChain !== startsChain) return false;
    const plain = text.replace(ERRORS_WITH_OUTPUT, '');
    return [ERRORS_WITH_OUTPUT, TO_FILES].some((ending) => ran[index].text.replace(ending, '') === plain);
  });
}
