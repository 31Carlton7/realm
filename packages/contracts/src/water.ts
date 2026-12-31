/**
 * Water per token, as a range between two published figures, both for a response of a stated size.
 *
 * Low, 0.26 mL per median Gemini text prompt: Google, "Measuring the environmental impact of
 * delivering AI at Google Scale", Aug 2025, https://arxiv.org/abs/2508.15734. Counts data-centre
 * cooling water for serving the prompt (energy times fleet water use), and nothing else.
 * High, 45 mL per 400-token response: Mistral, "Our contribution to a global environmental standard
 * for AI", Jul 2025, https://mistral.ai/news/our-contribution-to-a-global-environmental-standard-for-ai.
 * Its marginal inference figure, which counts the water behind the electricity and the hardware as
 * well as cooling, and leaves training out.
 *
 * Neither is per token. Mistral's is for 400 tokens; Google states no length, so its median prompt is
 * taken as the same 400. That is the assumption, and why the low end is the less certain of the two.
 *
 * Tokens do not all cost the same work. They are weighed against an output token at the ratio list
 * prices put on them, the one public proxy for compute: uncached input (and cache writes) at a
 * quarter, a cache read at a tenth of that. An agent's turns are mostly cache reads, so counting them
 * as output would multiply the figure many times over.
 */
export const WATER_ML_PER_OUTPUT_TOKEN = { low: 0.26 / 400, high: 45 / 400 } as const;
export const WATER_TOKEN_WEIGHTS = { output: 1, input: 0.25, cacheWrite: 0.25, cacheRead: 0.025 } as const;

export const WATER_SOURCES = [
  { label: "Google, Aug 2025", url: "https://arxiv.org/abs/2508.15734" },
  { label: "Mistral, Jul 2025", url: "https://mistral.ai/news/our-contribution-to-a-global-environmental-standard-for-ai" },
] as const;

type Tokens = { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number };

/** The range in mL for these tokens, or null when there are none to estimate from. */
export function waterEstimateMl(t: Tokens): { low: number; high: number } | null {
  const w = WATER_TOKEN_WEIGHTS;
  const weighed = t.outputTokens * w.output + t.inputTokens * w.input + t.cacheWriteTokens * w.cacheWrite + t.cacheReadTokens * w.cacheRead;
  if (!(weighed > 0)) return null;
  return { low: weighed * WATER_ML_PER_OUTPUT_TOKEN.low, high: weighed * WATER_ML_PER_OUTPUT_TOKEN.high };
}

/** "40 mL", "1.2 L": two significant figures, since neither end is known closer than that. */
export function formatWater(ml: number, locale?: string): string {
  const n = (v: number) => v.toLocaleString(locale, { maximumSignificantDigits: 2 });
  return ml < 1000 ? `${n(ml)} mL` : `${n(ml / 1000)} L`;
}
