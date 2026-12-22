import { parseStreamLine, promptTokensOf, type Usage, type Versions } from '../../relay.ts';
import { NO_CONTEXT, withCompaction, withPrompt, withWindow, type ContextSize } from './context-size.ts';

export type ProcessEnd = {
  stoppedByWatcher: boolean;
  resultIsError: boolean | null;
  errorText: string;
  apiError: string | null;
  apiStatus: number | null;
  rateLimit: { status: string; resetsAt: number | null; errorCode: string | null } | null;
};

export type OutputReader = {
  line(text: string): { activity: boolean };
  context(): ContextSize;
  usage(): Usage | null;
  versions(): Versions | null;
  end(of: { stoppedByWatcher: boolean; lastErrorLine: string | null }): ProcessEnd;
};

type ClaudeEvent = {
  type?: unknown;
  subtype?: unknown;
  model?: unknown;
  parent_tool_use_id?: unknown;
  error?: unknown;
  message?: {
    usage?: { input_tokens?: unknown; cache_read_input_tokens?: unknown; cache_creation_input_tokens?: unknown };
  };
  compact_metadata?: { pre_tokens?: unknown };
  rate_limit_info?: { status?: unknown; resetsAt?: unknown; errorCode?: unknown };
  modelUsage?: Record<string, { contextWindow?: unknown } | undefined>;
  is_error?: unknown;
  api_error_status?: unknown;
  result?: unknown;
  errors?: unknown;
};

type ReadSoFar = {
  context: ContextSize;
  usage: Usage | null;
  versions: Versions | null;
  mainModel: string | null;
  resultIsError: boolean | null;
  resultError: string;
  strayLine: string;
  apiError: string | null;
  apiStatus: number | null;
  rateLimit: ProcessEnd['rateLimit'];
};

const textOrNull = (value: unknown) => (typeof value === 'string' ? value : null);
const numberOrNull = (value: unknown) => (typeof value === 'number' ? value : null);

const NO_RESULT = { resultIsError: null, resultError: '', apiStatus: null };

// A session can start another turn after a result, which then says nothing about how the session ended.
function forgetEarlierResult(soFar: ReadSoFar): void {
  Object.assign(soFar, NO_RESULT);
}

function readAssistant(soFar: ReadSoFar, event: ClaudeEvent): void {
  if (event.parent_tool_use_id !== null) return;
  forgetEarlierResult(soFar);
  soFar.apiError = textOrNull(event.error);
  soFar.context = withPrompt(soFar.context, promptTokensOf(event.message?.usage ?? {}) ?? 0);
}

function readSystem(soFar: ReadSoFar, event: ClaudeEvent): void {
  if (event.subtype === 'init') {
    forgetEarlierResult(soFar);
    soFar.mainModel = textOrNull(event.model);
  }
  const tokensBefore = numberOrNull(event.compact_metadata?.pre_tokens);
  if (event.subtype === 'compact_boundary' && tokensBefore !== null) {
    soFar.context = withCompaction(soFar.context, tokensBefore);
  }
}

function readRateLimit(soFar: ReadSoFar, event: ClaudeEvent): void {
  const info = event.rate_limit_info;
  const status = textOrNull(info?.status);
  if (status === null) return;
  soFar.rateLimit = { status, resetsAt: numberOrNull(info?.resetsAt), errorCode: textOrNull(info?.errorCode) };
}

function errorTextOf(event: ClaudeEvent): string {
  if (!event.is_error) return '';
  const errors = Array.isArray(event.errors) ? event.errors.filter((error) => typeof error === 'string') : [];
  return textOrNull(event.result) || errors.join('; ');
}

function readResult(soFar: ReadSoFar, event: ClaudeEvent): void {
  soFar.resultIsError = Boolean(event.is_error);
  soFar.resultError = errorTextOf(event);
  soFar.apiStatus = numberOrNull(event.api_error_status);
  const window = soFar.mainModel === null ? null : numberOrNull(event.modelUsage?.[soFar.mainModel]?.contextWindow);
  if (window !== null) soFar.context = withWindow(soFar.context, window);
}

const EVENT_READERS = new Map<unknown, (soFar: ReadSoFar, event: ClaudeEvent) => void>([
  ['assistant', readAssistant],
  ['system', readSystem],
  ['rate_limit_event', readRateLimit],
  ['result', readResult],
]);

function readLine(soFar: ReadSoFar, text: string): { activity: boolean } {
  const { activity, usage, versions } = parseStreamLine(text, '');
  if (!activity) {
    soFar.strayLine = text.trim() || soFar.strayLine;
    return { activity };
  }
  const event: ClaudeEvent = JSON.parse(text);
  soFar.usage = usage ?? soFar.usage;
  soFar.versions = versions ?? soFar.versions;
  EVENT_READERS.get(event.type)?.(soFar, event);
  return { activity };
}

export function readOutput(): OutputReader {
  const soFar: ReadSoFar = {
    context: NO_CONTEXT,
    usage: null,
    versions: null,
    mainModel: null,
    ...NO_RESULT,
    strayLine: '',
    apiError: null,
    rateLimit: null,
  };
  return {
    line: (text) => readLine(soFar, text),
    context: () => soFar.context,
    usage: () => soFar.usage,
    versions: () => soFar.versions,
    end: ({ stoppedByWatcher, lastErrorLine }) => ({
      stoppedByWatcher,
      resultIsError: soFar.resultIsError,
      errorText: soFar.resultError || lastErrorLine || soFar.strayLine,
      apiError: soFar.apiError,
      apiStatus: soFar.apiStatus,
      rateLimit: soFar.rateLimit,
    }),
  };
}
