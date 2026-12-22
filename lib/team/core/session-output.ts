import { parseStreamLine, promptTokensOf, type Usage, type Versions } from '../../relay.ts';
import { NO_CONTEXT, withCompaction, withPrompt, withWindow, type ContextSize } from './context-size.ts';

type FinalReport = { isError: boolean; errorText: string };

export type OutputReader = {
  readLine(text: string): { isActivity: boolean };
  context(): ContextSize;
  usage(): Usage | null;
  versions(): Versions | null;
  finalReport(): FinalReport | null;
  lastStrayLine(): string | null;
};

type ClaudeEvent = {
  type?: unknown;
  subtype?: unknown;
  model?: unknown;
  parent_tool_use_id?: unknown;
  message?: {
    usage?: { input_tokens?: unknown; cache_read_input_tokens?: unknown; cache_creation_input_tokens?: unknown };
  };
  compact_metadata?: { pre_tokens?: unknown };
  modelUsage?: Record<string, { contextWindow?: unknown } | undefined>;
  is_error?: unknown;
  result?: unknown;
  errors?: unknown;
};

type ReadSoFar = {
  context: ContextSize;
  usage: Usage | null;
  versions: Versions | null;
  mainModel: string | null;
  finalReport: FinalReport | null;
  lastStrayLine: string | null;
};

const textOrNull = (value: unknown) => (typeof value === 'string' ? value : null);
const numberOrNull = (value: unknown) => (typeof value === 'number' ? value : null);

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function readAssistant(soFar: ReadSoFar, event: ClaudeEvent): void {
  if (event.parent_tool_use_id !== null) return;
  // A session can start another turn after a result, which then says nothing about how the session ended.
  soFar.finalReport = null;
  soFar.context = withPrompt(soFar.context, promptTokensOf(event.message?.usage ?? {}) ?? 0);
}

function readSystem(soFar: ReadSoFar, event: ClaudeEvent): void {
  if (event.subtype === 'init') {
    soFar.finalReport = null;
    soFar.mainModel = textOrNull(event.model);
  }
  if (event.subtype === 'compact_boundary') {
    soFar.context = withCompaction(soFar.context, numberOrNull(event.compact_metadata?.pre_tokens));
  }
}

function errorTextOf(event: ClaudeEvent): string {
  if (!event.is_error) return '';
  const errors = Array.isArray(event.errors) ? event.errors.filter((error) => typeof error === 'string') : [];
  return textOrNull(event.result) ?? errors.join('; ');
}

function readResult(soFar: ReadSoFar, event: ClaudeEvent): void {
  soFar.finalReport = { isError: Boolean(event.is_error), errorText: errorTextOf(event) };
  const window = soFar.mainModel === null ? null : numberOrNull(event.modelUsage?.[soFar.mainModel]?.contextWindow);
  if (window !== null) soFar.context = withWindow(soFar.context, window);
}

const EVENT_READERS = new Map<unknown, (soFar: ReadSoFar, event: ClaudeEvent) => void>([
  ['assistant', readAssistant],
  ['system', readSystem],
  ['result', readResult],
]);

function readLine(soFar: ReadSoFar, text: string): { isActivity: boolean } {
  // Only the relayed progress lines carry the ticket, and they are not read here.
  const { activity, usage, versions } = parseStreamLine(text, '');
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

export function readSessionOutput(): OutputReader {
  const soFar: ReadSoFar = {
    context: NO_CONTEXT,
    usage: null,
    versions: null,
    mainModel: null,
    finalReport: null,
    lastStrayLine: null,
  };
  return {
    readLine: (text) => readLine(soFar, text),
    context: () => soFar.context,
    usage: () => soFar.usage,
    versions: () => soFar.versions,
    finalReport: () => soFar.finalReport,
    lastStrayLine: () => soFar.lastStrayLine,
  };
}
