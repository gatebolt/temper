export type ContextSize = {
  peakTokens: number;
  windowTokens: number | null;
  compactions: readonly { tokensBefore: number }[];
};

export const NO_CONTEXT: ContextSize = { peakTokens: 0, windowTokens: null, compactions: [] };

export function withPrompt(size: ContextSize, tokens: number): ContextSize {
  return { ...size, peakTokens: Math.max(size.peakTokens, tokens) };
}

export function withCompaction(size: ContextSize, tokensBefore: number): ContextSize {
  return { ...withPrompt(size, tokensBefore), compactions: [...size.compactions, { tokensBefore }] };
}

export function withWindow(size: ContextSize, tokens: number): ContextSize {
  return { ...size, windowTokens: tokens };
}
