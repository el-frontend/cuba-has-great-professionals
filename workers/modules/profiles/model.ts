import { z } from "zod";

export const activeOwner =
  "EXISTS (SELECT 1 FROM user u WHERE u.id=professional_profile.user_id AND u.status='active' AND u.emailVerified=1)";

export class ProfileError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export const invalid = (message: string) => new ProfileError(400, "invalid_input", message);
export const conflict = () =>
  new ProfileError(409, "conflict", "La versión guardada cambió. Revisa los cambios antes de reintentar.");
export const missing = () => new ProfileError(404, "not_found", "No encontramos este recurso.");
export const forbidden = () => new ProfileError(403, "forbidden", "Esta operación requiere autorización.");

const text = (max: number) => z.string().trim().max(max);
const nonempty = (max: number) => text(max).min(1);
const url = z
  .url({ protocol: /^https?$/ })
  .max(2000)
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const u = new URL(value);
    return !u.username && !u.password;
  });
const kind = z.enum(["remote_cuba", "visa_sponsorship"]);
const link = z.object({ kind: z.enum(["linkedin", "github", "x", "website"]), url });
const project = z.object({
  id: z.uuid(),
  name: nonempty(120),
  url,
  contribution: text(1200),
  technologies: z.array(nonempty(80)).max(30),
  outcome: text(1200),
});
const date = z.iso.date();
const zone = text(80).refine((value) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return !/^[+-]/.test(value);
  } catch {
    return false;
  }
});
export const profileSchema = z
  .object({
    displayName: text(120).default(""),
    primaryRole: text(120).default(""),
    skills: z.array(nonempty(80)).max(60).default([]),
    level: z.enum(["junior", "mid", "senior", "lead"]).nullable().default(null),
    experience: text(3000).default(""),
    salaryExpectation: text(160).default(""),
    relocation: z.boolean().default(false),
    languages: z
      .array(
        z.object({
          code: z
            .string()
            .trim()
            .regex(/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i)
            .max(35)
            .toLowerCase(),
          level: nonempty(32),
        }),
      )
      .max(20)
      .default([]),
    availableFrom: date.nullable().default(null),
    timeZone: zone.nullable().default(null),
    modalities: z.array(kind).max(2).default([]),
    links: z.array(link).max(4).default([]),
    projects: z.array(project).max(20).default([]),
    shareLinks: z.boolean().default(false),
    shareProjects: z.boolean().default(false),
    publishPublic: z.boolean().default(false),
    visibility: z.enum(["private", "visible", "paused"]).default("private"),
    contactAllowed: z.boolean().default(false),
  })
  .refine((v) => v.visibility !== "visible" || !!(v.displayName && v.primaryRole && v.skills.length), {
    message: "Para publicar, escribe tu nombre profesional, rol y una habilidad.",
  })
  .refine(
    (v) =>
      new Set(v.projects.map((p) => p.id)).size === v.projects.length &&
      new Set(v.links.map((l) => l.kind)).size === v.links.length,
    { message: "Usa un identificador distinto por proyecto y un enlace por tipo." },
  );
export type ProfileDraftInput = z.input<typeof profileSchema> & { expectedProfileId?: string | null };
export function requireProfileId(value: unknown): string {
  if (typeof value !== "string" || !z.uuid().safeParse(value).success)
    throw invalid("Indica el identificador del perfil guardado.");
  return value;
}
export type ProfileFields = z.output<typeof profileSchema>;
export type ProfileDraft = ProfileFields & { id: string; revision: number };
export type SearchProfile = Pick<
  ProfileFields,
  | "displayName"
  | "primaryRole"
  | "level"
  | "skills"
  | "languages"
  | "availableFrom"
  | "timeZone"
  | "modalities"
  | "contactAllowed"
  | "links"
  | "projects"
> & {
  id: string;
  evidence: { field: string; value: string; scope: string; verifiedAt: string }[];
};
export function validated(input: unknown): ProfileFields {
  const result = profileSchema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw invalid(
      issue.code === "custom" && !issue.path.length
        ? issue.message
        : "Revisa el valor de " + (fieldLabels[issue.path[0] as string] ?? "los campos del perfil") + ".",
    );
  }
  return result.data;
}
export const fieldLabels: Record<string, string> = {
  displayName: "nombre profesional",
  primaryRole: "rol principal",
  skills: "habilidades",
  level: "nivel",
  experience: "experiencia",
  salaryExpectation: "expectativas salariales",
  relocation: "reubicación",
  languages: "idiomas",
  availableFrom: "disponibilidad",
  timeZone: "zona horaria",
  modalities: "modalidades",
  links: "enlaces",
  projects: "proyectos",
  visibility: "visibilidad",
  publishPublic: "publicación abierta",
};

export function filters(input: ProfileFields) {
  return {
    primaryRole: input.primaryRole.toLowerCase(),
    level: input.level,
    skills: input.skills.map((v) => v.toLowerCase()),
    languages: input.languages.map((l) => ({ code: l.code, level: l.level.toLowerCase() })),
    availableFrom: input.availableFrom,
    timeZone: input.timeZone,
    modalities: input.modalities,
  };
}
// La instantánea de un proyecto incluye su contenido para retirar la comprobación si se edita cualquier parte.
export function evidenceValues(p: ProfileFields) {
  const values: { field: string; value: string; snapshot: string; projectId?: string }[] = [];
  function add(field: string, value: string | null, snapshot = value) {
    if (value && snapshot) values.push({ field, value, snapshot });
  }
  for (const field of ["displayName", "primaryRole", "level", "timeZone", "availableFrom"] as const)
    add(field, p[field]);
  for (const value of p.skills) add("skills", value);
  for (const language of p.languages) add("languages", language.code + " " + language.level);
  for (const project of p.projects)
    values.push({
      field: "projects",
      value: project.url,
      snapshot: JSON.stringify(project),
      projectId: project.id,
    });
  for (const link of p.links) add("links", link.url, JSON.stringify(link));
  for (const value of p.modalities) add("modalities", value);
  return values;
}
