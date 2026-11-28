import { env } from "cloudflare:workers";
import auth from "../../migrations/0001_auth.sql?raw";
import platform from "../../migrations/0002_platform.sql?raw";
import operations from "../../migrations/0003_operations.sql?raw";
import profiles from "../../migrations/0020_profiles.sql?raw";
import documents from "../../migrations/0021_profile_documents.sql?raw";
import privacy from "../../migrations/0022_profile_privacy.sql?raw";
import portfolios from "../../migrations/0023_public_portfolios.sql?raw";
import portfolioReviews from "../../migrations/0046_portfolio_review.sql?raw";
import cvSharing from "../../migrations/0048_profile_cv_company_access.sql?raw";
export async function migrate() {
  for (const migration of [auth, platform, operations, profiles, documents, privacy, portfolios, portfolioReviews, cvSharing]) {
    await env.DB.batch(
      migration
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => env.DB.prepare(s)),
    );
  }
}
export async function account(operator = false) {
  const userId = crypto.randomUUID();
  const email = userId + "@example.test";
  await env.DB.prepare(
    "INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt) VALUES(?,?,?,1,0,0)",
  )
    .bind(userId, "Persona", email)
    .run();
  if (operator)
    await env.DB.prepare("INSERT INTO platform_operator VALUES (?,?)")
      .bind(userId, new Date().toISOString())
      .run();
  return { userId, email };
}
export const minimum = {
  displayName: "Sol",
  primaryRole: "Ingeniera de Datos",
  skills: ["SQL"],
  visibility: "visible" as const,
  contactAllowed: true,
};
export function upload(expectedProfileId: string, expectedVersion: number, content = "%PDF-1.7 contenido") {
  return {
    expectedProfileId,
    expectedVersion,
    uploadId: crypto.randomUUID(),
    fileName: "mi CV.pdf",
    contentType: "application/pdf",
    body: new Blob([content]).stream(),
  };
}
