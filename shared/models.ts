// Model names as they travel on the wire: a family from this list, optionally followed by a version ("opus-5.6").
// The connector builds them from the same families, so an unknown or private model id never gets this far.

export const MODEL_FAMILIES = [
  "fable", "opus", "sonnet", "haiku",
  "astra", "sol", "terra", "luna", "gpt",
  "composer", "grok", "gemini", "muse",
] as const;
export type ModelFamily = (typeof MODEL_FAMILIES)[number];

/** Families OpenAI names after the GPT version: "GPT-6.2 Sol". */
const GPT_TIERS: readonly string[] = ["astra", "sol", "terra", "luna"];

const split = (model: unknown): { family: ModelFamily; version: string } | null => {
  const m = typeof model === "string" ? /^([a-z]+)(?:-(\d{1,2}(?:\.\d{1,2})?))?$/.exec(model) : null;
  const family = MODEL_FAMILIES.find((f) => f === m?.[1]);
  return family ? { family, version: m![2] ?? "" } : null;
};

export const isModel = (model: unknown): model is string => split(model) !== null;

export const modelFamily = (model: unknown): ModelFamily | null => split(model)?.family ?? null;

export function modelLabel(model: unknown): string {
  const m = split(model);
  if (!m) return "";
  const name = m.family[0].toUpperCase() + m.family.slice(1);
  if (m.family === "gpt") return m.version ? `GPT-${m.version}` : "GPT";
  if (GPT_TIERS.includes(m.family)) return m.version ? `GPT-${m.version} ${name}` : `GPT ${name}`;
  return m.version ? `${name} ${m.version}` : name;
}
