// Null for a version the session didn't say.
export type Versions = { claude: string | null; superpowers: string | null; skills: string | null };
// Per model: input counts cached input too.
export type ModelTokens = Record<string, { in: number; out: number }>;
export type Usage = { input_tokens: number | null; output_tokens: number | null; cost_usd: number | null; models?: ModelTokens };

const num = (v: unknown) => (Number.isFinite(v) ? (v as number) : 0);
// Null when none of the figures is there: unknown, not zero.
const total = (values: unknown[]) => (values.some(Number.isFinite) ? values.reduce((sum: number, v) => sum + num(v), 0) : null);

export type PromptUsage = { input_tokens?: unknown; cache_creation_input_tokens?: unknown; cache_read_input_tokens?: unknown };
export const promptTokensOf = (usage: PromptUsage) =>
  total([usage.input_tokens, usage.cache_creation_input_tokens, usage.cache_read_input_tokens]);

// modelUsage includes subagents, so sum it when present; cached input counts.
type ModelUsage = {
  inputTokens?: number; cacheReadInputTokens?: number; cacheCreationInputTokens?: number; outputTokens?: number;
  costUSD?: number;
};
type StreamEvent = {
  type?: string;
  subtype?: string;
  claude_code_version?: unknown;
  plugins?: unknown;
  modelUsage?: Record<string, ModelUsage | null>;
  usage?: { input_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number; output_tokens?: number };
  total_cost_usd?: number;
};

function resultUsage(event: StreamEvent): Usage {
  const models = event.modelUsage && typeof event.modelUsage === 'object' ? Object.values(event.modelUsage) : [];
  const u = event.usage ?? {};
  const input = models.length
    ? total(models.flatMap((m) => [m?.inputTokens, m?.cacheReadInputTokens, m?.cacheCreationInputTokens]))
    : promptTokensOf(u);
  const output = total(models.length ? models.map((m) => m?.outputTokens) : [u.output_tokens]);
  const cost = num(event.total_cost_usd) || total([event.total_cost_usd, ...models.map((m) => m?.costUSD)]);
  const perModel: ModelTokens = {};
  for (const [name, m] of Object.entries(event.modelUsage && typeof event.modelUsage === 'object' ? event.modelUsage : {})) {
    perModel[name] = { in: num(m?.inputTokens) + num(m?.cacheReadInputTokens) + num(m?.cacheCreationInputTokens), out: num(m?.outputTokens) };
  }
  return { input_tokens: input, output_tokens: output, cost_usd: cost, models: perModel };
}

const versionOf = (v: unknown) => (typeof v === 'string' ? v : null);
function initVersions(event: StreamEvent): Versions {
  const plugins: ({ name?: unknown; version?: unknown } | null)[] = Array.isArray(event.plugins) ? event.plugins : [];
  const plugin = (name: string) => versionOf(plugins.find((p) => p?.name === name)?.version);
  return {
    claude: versionOf(event.claude_code_version),
    superpowers: plugin('superpowers'),
    skills: plugin('mattpocock-skills'),
  };
}

export function parseStreamLine(jsonText: string): { activity: boolean; usage?: Usage; versions?: Versions } {
  let event: StreamEvent | null;
  try { event = JSON.parse(jsonText); } catch { return { activity: false }; }
  if (!event || typeof event !== 'object') return { activity: false };
  if (event.type === 'system' && event.subtype === 'init') return { activity: true, versions: initVersions(event) };
  if (event.type === 'result') return { activity: true, usage: resultUsage(event) };
  return { activity: true };
}
