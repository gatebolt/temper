export type ContextSize = {
  peakTokens: number;
  windowTokens: number | null;
  compactions: readonly { tokensBefore: number | null }[];
};

export const NO_CONTEXT: ContextSize = { peakTokens: 0, windowTokens: null, compactions: [] };

export function withPrompt(size: ContextSize, tokens: number): ContextSize {
  return { ...size, peakTokens: Math.max(size.peakTokens, tokens) };
}

export function withCompaction(size: ContextSize, tokensBefore: number | null): ContextSize {
  return { ...withPrompt(size, tokensBefore ?? 0), compactions: [...size.compactions, { tokensBefore }] };
}

export function withWindow(size: ContextSize, tokens: number): ContextSize {
  return { ...size, windowTokens: tokens };
}
