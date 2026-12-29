import { STOPWORDS } from "./stopwords.js";

export interface SuggestInput {
  url: string;
  title?: string;
  description?: string;
  existingTags: Record<string, number>;
  currentTags: string[];
  max: number;
}

export interface TagSuggestion {
  tag: string;
  score: number;
  count: number;
}

const WEIGHTS = { title: 3, description: 2, url: 1 } as const;

/** Lowercase, NFKD-fold and strip combining marks. */
function fold(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}

function singular(word: string): string {
  return word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word;
}

function tokenize(text: string): string[] {
  return fold(text)
    .split(/[^a-z0-9+#]+/)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

function urlText(url: string): string {
  try {
    const parsed = new URL(url);
    const labels = parsed.hostname.replace(/^www\./, "").split(".");
    const host = labels.length > 1 ? labels.slice(0, -1).join(".") : labels.join(".");
    return `${host} ${parsed.pathname.split("/").join(" ")}`;
  } catch {
    return "";
  }
}

/** Every form a source can match: single tokens and adjacent pairs, as written and singular. */
function matchForms(text: string): Set<string> {
  const tokens = tokenize(text);
  const pairs = tokens.slice(1).map((t, i) => `${tokens[i]}${t}`);
  return new Set([...tokens, ...pairs].flatMap((w) => [w, singular(w)]));
}

function tagKey(tag: string): string {
  return fold(tag).replace(/[-_.]/g, "");
}

function compareName(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** Suggests tags the user already has, scored by where they appear (shared rules with the Ruby gem). */
export function suggestTags(input: SuggestInput): TagSuggestion[] {
  const sources = [
    { weight: WEIGHTS.title, forms: matchForms(input.title ?? "") },
    { weight: WEIGHTS.description, forms: matchForms(input.description ?? "") },
    { weight: WEIGHTS.url, forms: matchForms(urlText(input.url)) },
  ];
  const current = new Set(input.currentTags.map((t) => t.toLowerCase()));
  return Object.entries(input.existingTags)
    .filter(([tag]) => !tag.startsWith(".") && !current.has(tag.toLowerCase()))
    .map(([tag, count]) => {
      const key = tagKey(tag);
      const score = key
        ? sources.reduce((sum, s) => (s.forms.has(key) || s.forms.has(singular(key)) ? sum + s.weight : sum), 0)
        : 0;
      return { tag, score, count };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || b.count - a.count || compareName(a.tag, b.tag))
    .slice(0, Math.max(0, input.max));
}
