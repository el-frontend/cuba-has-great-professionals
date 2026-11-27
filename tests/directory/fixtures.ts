import { env } from "cloudflare:workers";
import auth from "../../migrations/0001_auth.sql?raw";
import platform from "../../migrations/0002_platform.sql?raw";
import operations from "../../migrations/0003_operations.sql?raw";
import directory from "../../migrations/0010_directory.sql?raw";
import contributions from "../../migrations/0011_directory_contributions.sql?raw";

import referenceReview from "../../migrations/0047_directory_reference_review.sql?raw";

export { env };
export const reviewed = new Date("2026-05-01T00:00:00.000Z");
export const afterDays = (days: number) => new Date(reviewed.getTime() + days * 86_400_000);

export async function migrateDirectory() {
  await env.DB.batch([auth, platform, operations, directory, contributions, referenceReview].flatMap((migration) =>
    migration.split(";").map((sql) => sql.trim()).filter(Boolean).map((sql) => env.DB.prepare(sql)),
  ));
}

export async function resetDirectory() {
  await env.DB.batch([
    "directory_careers_click", "directory_reference_approval", "directory_contribution", "directory_vacancy", "directory_modality",
    "directory_revision", "directory_company", "audit_event", "platform_operator", '"user"',
  ].map((table) => env.DB.prepare(`DELETE FROM ${table}`)));
}

export async function createUser() {
  const id = crypto.randomUUID();
  const email = `${id}@example.test`;
  await env.DB.prepare(`
    INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, 'Operador', ?, 1, ?, ?)
  `).bind(id, email, reviewed.toISOString(), reviewed.toISOString()).run();
  return { userId: id, email };
}

export async function createOperator() {
  const actor = await createUser();
  await env.DB.prepare("INSERT INTO platform_operator (user_id, created_at) VALUES (?, ?)")
    .bind(actor.userId, reviewed.toISOString()).run();
  return actor;
}

export const remote = {
  kind: "remote_cuba",
  basis: "prior_hire",
  sourceUrl: "https://confidential.example.test/proof",
  sourcePublic: false,
  publicSummary: "Antecedente revisado en documentación del equipo.",
  reviewedAt: reviewed.toISOString(),
  roles: ["Frontend"],
  destinationCountries: [],
  vacancies: [
    { title: "Vence antes", url: "https://firma.example.test/puesto1", reviewedAt: reviewed.toISOString(), expiresAt: afterDays(12).toISOString() },
    { title: "Vence a 30 días", url: "https://firma.example.test/puesto2", reviewedAt: reviewed.toISOString(), expiresAt: null },
  ],
} as const;

export const draft = {
  name: "Firma Nube",
  countryCode: "ES",
  sector: "Tecnología",
  siteUrl: "https://firma.example.test",
  careersUrl: "https://firma.example.test/empleo",
  note: "Nota interna del moderador",
  modalities: [remote],
};
