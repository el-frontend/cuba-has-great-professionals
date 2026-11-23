import { z } from "zod";

export const searchCriterionKind = z.enum([
  "role", "level", "skill", "language", "available_by", "time_zone", "modality",
]);

const languageCode = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/;

export function normalizeSearchTimeZone(value: string): string | null {
  if (!value || value.length > 80 || /^[+-]/.test(value)) return null;
  try {
    return new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

const invalidCriterion = "Revisa el valor de este criterio.";

const criterionSchema = z.strictObject({
  kind: searchCriterionKind,
  value: z.string().trim().min(1).max(120),
}).transform(({ kind, value }, context) => {
  const normalized = kind === "time_zone" ? normalizeSearchTimeZone(value) : value.toLowerCase();
  if (normalized === null) {
    context.addIssue({ code: "custom", path: ["value"], message: invalidCriterion });
    return z.NEVER;
  }
  return { kind, value: normalized };
}).refine(({ kind, value }) => {
  switch (kind) {
    case "role":
    case "time_zone": return true;
    case "skill": return value.length <= 80;
    case "level": return ["junior", "mid", "senior", "lead"].includes(value);
    case "language": return value.length <= 35 && languageCode.test(value);
    case "available_by": return z.iso.date().safeParse(value).success;
    case "modality": return ["remote_cuba", "visa_sponsorship"].includes(value);
  }
}, { path: ["value"], message: invalidCriterion });

// SQLite lower() folds ASCII. Use the same explicit folding for Spanish
// diacritics (including decomposed input) in the search query and projection.
const textFolds = Object.entries({
  "Á": "a", "á": "a", "É": "e", "é": "e", "Í": "i", "í": "i",
  "Ó": "o", "ó": "o", "Ú": "u", "ú": "u", "Ü": "u", "ü": "u",
  "Ñ": "n", "ñ": "n", "\u0301": "", "\u0303": "", "\u0308": "",
});

export function foldText(value: string): string {
  return textFolds.reduce((text, [letter, folded]) => text.replaceAll(letter, folded), value)
    .replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

export function foldTextSql(expression: string): string {
  return "lower(" + textFolds.reduce(
    (sql, [letter, folded]) => `replace(${sql}, '${letter}', '${folded}')`, expression,
  ) + ")";
}

export type SearchCriterion = z.output<typeof criterionSchema>;

function criterionKey({ kind, value }: SearchCriterion): string {
  return kind + ":" + value.toLowerCase();
}

export const searchCriteriaSchema = z.strictObject({
  required: z.array(criterionSchema).max(20),
  preferred: z.array(criterionSchema).max(20),
  q: z.string().trim().max(200).transform((value) =>
    foldText(value).replace(/\s+/g, " ").trim() || undefined
  ).optional(),
}).transform(({ required, preferred, q }) => {
  const seen = new Set<string>();
  function firstOccurrence(criterion: SearchCriterion) {
    const key = criterionKey(criterion);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }
  return { required: required.filter(firstOccurrence), preferred: preferred.filter(firstOccurrence), q };
});

export type SearchCriteria = z.input<typeof searchCriteriaSchema>;
