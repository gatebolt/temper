const PROGRESS = /^[a-z][\w-]*: .+ — .+$/;

const num = (v) => (Number.isFinite(v) ? v : 0);

// modelUsage includes subagents, so sum it when present; cached input counts.
function resultUsage(event) {
  const models = event.modelUsage && typeof event.modelUsage === 'object' ? Object.values(event.modelUsage) : [];
  let input = 0;
  let output = 0;
  if (models.length) {
    for (const m of models) {
      input += num(m?.inputTokens) + num(m?.cacheReadInputTokens) + num(m?.cacheCreationInputTokens);
      output += num(m?.outputTokens);
    }
  } else {
    const u = event.usage ?? {};
    input = num(u.input_tokens) + num(u.cache_creation_input_tokens) + num(u.cache_read_input_tokens);
    output = num(u.output_tokens);
  }
  const cost = num(event.total_cost_usd) || models.reduce((sum, m) => sum + num(m?.costUSD), 0);
  return { input_tokens: input, output_tokens: output, cost_usd: cost };
}

// `ticket` starts each relayed line, as in `KAN-3 build: task 1/3 — add the table`.
export function parseStreamLine(jsonText, ticket) {
  let event;
  try { event = JSON.parse(jsonText); } catch { return { lines: [] }; }
  if (!event || typeof event !== 'object') return { lines: [] };

  if (event.type === 'assistant') {
    const texts = (event.message?.content ?? []).filter((c) => c?.type === 'text').map((c) => String(c.text));
    const lines = texts.flatMap((t) => t.split('\n')).map((l) => l.trim()).filter((l) => PROGRESS.test(l));
    return { lines: lines.map((l) => `${ticket} ${l}`) };
  }

  if (event.type === 'result') return { lines: [], usage: resultUsage(event), done: { exitOk: !event.is_error } };

  return { lines: [] };
}
