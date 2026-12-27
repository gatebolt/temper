import { parseStreamLine, promptTokensOf, type PromptUsage, type Usage, type Versions } from '../../relay.ts';
import { NO_CONTEXT, withCompaction, withPrompt, withWindow, type ContextSize } from './context-size.ts';

type FinalReport = { isError: boolean; errorText: string };
type ApiFailure = { status: number | null }; // null: the API gave no answer
export type LimitReport = { status: string; resetsAt: number | null; needsCredits: boolean }; // resetsAt in ms

export type OutputReader = {
  readLine(text: string): { isActivity: boolean };
  context(): ContextSize;
  usage(): Usage | null;
  versions(): Versions | null;
  finalReport(): FinalReport | null;
  apiError(): string | null;
  apiFailure(): ApiFailure | null;
  limit(): LimitReport | null;
  lastStrayLine(): string | null;
};

type ClaudeEvent = {
  type?: unknown;
  subtype?: unknown;
  model?: unknown;
  parent_tool_use_id?: unknown;
  message?: { usage?: PromptUsage };
  compact_metadata?: { pre_tokens?: unknown };
  modelUsage?: Record<string, { contextWindow?: unknown } | undefined>;
  is_error?: unknown;
  result?: unknown;
  errors?: unknown;
  error?: unknown;
  terminal_reason?: unknown;
  api_error_status?: unknown;
  rate_limit_info?: { status?: unknown; resetsAt?: unknown; errorCode?: unknown };
};

type ReadSoFar = {
  context: ContextSize;
  usage: Usage | null;
  versions: Versions | null;
  mainModel: string | null;
  finalReport: FinalReport | null;
  apiError: string | null;
  apiFailure: ApiFailure | null;
  limit: LimitReport | null;
  lastStrayLine: string | null;
};

const textOrNull = (value: unknown) => (typeof value === 'string' ? value : null);
const amountOrNull = (value: unknown) => (Number.isFinite(value) && (value as number) >= 0 ? (value as number) : null);
const isFromHelper = (event: ClaudeEvent) => typeof event.parent_tool_use_id === 'string';

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

// Claude went on after it, so it is not how the session ended.
function forgetStaleEnd(soFar: ReadSoFar): void {
  soFar.finalReport = null;
  soFar.apiError = null;
  soFar.apiFailure = null;
}

function readUser(soFar: ReadSoFar, event: ClaudeEvent): void {
  if (!isFromHelper(event)) forgetStaleEnd(soFar);
}

function readAssistant(soFar: ReadSoFar, event: ClaudeEvent): void {
  if (isFromHelper(event)) return;
  forgetStaleEnd(soFar);
  soFar.apiError = textOrNull(event.error);
  soFar.context = withPrompt(soFar.context, promptTokensOf(event.message?.usage ?? {}) ?? 0);
}

function readSystem(soFar: ReadSoFar, event: ClaudeEvent): void {
  if (event.subtype === 'init') {
    forgetStaleEnd(soFar);
    soFar.mainModel = textOrNull(event.model);
  }
  if (event.subtype === 'compact_boundary') {
    soFar.context = withCompaction(soFar.context, amountOrNull(event.compact_metadata?.pre_tokens));
  }
}

function errorTextOf(event: ClaudeEvent): string {
  if (!event.is_error) return '';
  const errors = Array.isArray(event.errors) ? event.errors.filter((error) => typeof error === 'string') : [];
  return textOrNull(event.result) || errors.join('; ');
}

function readResult(soFar: ReadSoFar, event: ClaudeEvent): void {
  soFar.finalReport = { isError: Boolean(event.is_error), errorText: errorTextOf(event) };
  soFar.apiFailure = event.terminal_reason === 'api_error' ? { status: amountOrNull(event.api_error_status) } : null;
  const window = soFar.mainModel === null ? null : amountOrNull(event.modelUsage?.[soFar.mainModel]?.contextWindow);
  if (window !== null) soFar.context = withWindow(soFar.context, window);
}

function readLimit(soFar: ReadSoFar, { rate_limit_info: info }: ClaudeEvent): void {
  const status = textOrNull(info?.status);
  if (status === null) return;
  const resetsAt = amountOrNull(info?.resetsAt);
  soFar.limit = {
    status,
    resetsAt: resetsAt === null ? null : resetsAt * 1000,
    needsCredits: info?.errorCode === 'credits_required',
  };
}

const EVENT_READERS = new Map<unknown, (soFar: ReadSoFar, event: ClaudeEvent) => void>([
  ['assistant', readAssistant],
  ['user', readUser],
  ['system', readSystem],
  ['result', readResult],
  ['rate_limit_event', readLimit],
]);

function readLine(soFar: ReadSoFar, text: string): { isActivity: boolean } {
  const { activity, usage, versions } = parseStreamLine(text);
  if (activity) {
    const event: ClaudeEvent = JSON.parse(text);
    soFar.usage = usage ?? soFar.usage;
    soFar.versions = versions ?? soFar.versions;
    EVENT_READERS.get(event.type)?.(soFar, event);
  } else if (!isJson(text)) {
    soFar.lastStrayLine = text.trim() || soFar.lastStrayLine;
  }
  return { isActivity: activity };
}

export function sessionOutputReader(): OutputReader {
  const soFar: ReadSoFar = {
    context: NO_CONTEXT,
    usage: null,
    versions: null,
    mainModel: null,
    finalReport: null,
    apiError: null,
    apiFailure: null,
    limit: null,
    lastStrayLine: null,
  };
  return {
    readLine: (text) => readLine(soFar, text),
    context: () => soFar.context,
    usage: () => soFar.usage,
    versions: () => soFar.versions,
    finalReport: () => soFar.finalReport,
    apiError: () => soFar.apiError,
    apiFailure: () => soFar.apiFailure,
    limit: () => soFar.limit,
    lastStrayLine: () => soFar.lastStrayLine,
  };
}
