import { parseStreamLine, type Usage, type Versions } from '../../relay.ts';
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

type Heard = {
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

const textOr = (value: unknown) => (typeof value === 'string' ? value : null);
const numberOr = (value: unknown) => (typeof value === 'number' ? value : null);

function promptTokens(event: ClaudeEvent): number {
  const usage = event.message?.usage;
  const parts = [usage?.input_tokens, usage?.cache_read_input_tokens, usage?.cache_creation_input_tokens];
  return parts.reduce<number>((sum, part) => sum + (numberOr(part) ?? 0), 0);
}

function hearAssistant(heard: Heard, event: ClaudeEvent): void {
  heard.apiError = textOr(event.error) ?? heard.apiError;
  if (event.parent_tool_use_id === null) heard.context = withPrompt(heard.context, promptTokens(event));
}

function hearSystem(heard: Heard, event: ClaudeEvent): void {
  if (event.subtype === 'init') heard.mainModel = textOr(event.model);
  const tokensBefore = numberOr(event.compact_metadata?.pre_tokens);
  if (event.subtype === 'compact_boundary' && tokensBefore !== null) {
    heard.context = withCompaction(heard.context, tokensBefore);
  }
}

function hearRateLimit(heard: Heard, event: ClaudeEvent): void {
  const info = event.rate_limit_info;
  const status = textOr(info?.status);
  if (status === null) return;
  heard.rateLimit = { status, resetsAt: numberOr(info?.resetsAt), errorCode: textOr(info?.errorCode) };
}

function errorTextOf(event: ClaudeEvent): string {
  if (!event.is_error) return '';
  const errors = Array.isArray(event.errors) ? event.errors.filter((error) => typeof error === 'string') : [];
  return textOr(event.result) || errors.join('; ');
}

function hearResult(heard: Heard, event: ClaudeEvent): void {
  heard.resultIsError = Boolean(event.is_error);
  heard.resultError = errorTextOf(event);
  heard.apiStatus = numberOr(event.api_error_status);
  const window = heard.mainModel === null ? null : numberOr(event.modelUsage?.[heard.mainModel]?.contextWindow);
  if (window !== null) heard.context = withWindow(heard.context, window);
}

const HEARERS = new Map<unknown, (heard: Heard, event: ClaudeEvent) => void>([
  ['assistant', hearAssistant],
  ['system', hearSystem],
  ['rate_limit_event', hearRateLimit],
  ['result', hearResult],
]);

function hearLine(heard: Heard, text: string): { activity: boolean } {
  const { activity, usage, versions } = parseStreamLine(text, '');
  if (!activity) {
    heard.strayLine = text.trim() || heard.strayLine;
    return { activity };
  }
  const event: ClaudeEvent = JSON.parse(text);
  heard.usage = usage ?? heard.usage;
  heard.versions = versions ?? heard.versions;
  HEARERS.get(event.type)?.(heard, event);
  return { activity };
}

export function readOutput(): OutputReader {
  const heard: Heard = {
    context: NO_CONTEXT,
    usage: null,
    versions: null,
    mainModel: null,
    resultIsError: null,
    resultError: '',
    strayLine: '',
    apiError: null,
    apiStatus: null,
    rateLimit: null,
  };
  return {
    line: (text) => hearLine(heard, text),
    context: () => heard.context,
    usage: () => heard.usage,
    versions: () => heard.versions,
    end: ({ stoppedByWatcher, lastErrorLine }) => ({
      stoppedByWatcher,
      resultIsError: heard.resultIsError,
      errorText: heard.resultError || lastErrorLine || heard.strayLine,
      apiError: heard.apiError,
      apiStatus: heard.apiStatus,
      rateLimit: heard.rateLimit,
    }),
  };
}
