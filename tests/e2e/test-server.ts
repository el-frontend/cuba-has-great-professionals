import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashPassword } from "better-auth/crypto";
import { fixtureAccounts, fixtureOrigin, fixturePassword } from "./fixtures.ts";

const playwrightState = process.env.ELFRONTEND_PLAYWRIGHT_STATE;
const state = playwrightState ?? mkdtempSync(join(tmpdir(), "elfrontend-e2e-"));
if (playwrightState) mkdirSync(state, { mode: 0o700 });
const cleanup = () => rmSync(state, { recursive: true, force: true });
process.once("exit", cleanup);

function sqlText(value: string) {
  return `'${value.replaceAll("'", "''")}'`;
}

const passwordHash = sqlText(await hashPassword(fixturePassword));
const now = sqlText(new Date().toISOString());
const seeds = Object.values(fixtureAccounts).flatMap(({ id, email, name }) => [
  `INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES (${sqlText(id)}, ${sqlText(name)}, ${sqlText(email)}, 1, ${now}, ${now});`,
  `INSERT INTO "account" (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt") VALUES (${sqlText(randomUUID())}, ${sqlText(id)}, 'credential', ${sqlText(id)}, ${passwordHash}, ${now}, ${now});`,
]);
seeds.push(`INSERT INTO platform_operator (user_id, created_at) VALUES (${sqlText(fixtureAccounts.operator.id)}, ${now});`);
const seedFile = join(state, "accounts.sql");
writeFileSync(seedFile, seeds.join("\n"));

const d1 = ["--local", "--env", "test", "--persist-to", state];
execFileSync("pnpm", ["exec", "wrangler", "d1", "migrations", "apply", "DB", ...d1], { stdio: "inherit" });
execFileSync("pnpm", ["exec", "wrangler", "d1", "execute", "DB", ...d1, "--file", seedFile], { stdio: "inherit" });

const { hostname, port } = new URL(fixtureOrigin);
const server = spawn("pnpm", ["dev", "--host", hostname, "--port", port, "--strictPort"], {
  env: { ...process.env, CLOUDFLARE_ENV: "test", ELFRONTEND_E2E_STATE: state },
  stdio: "inherit",
});

process.once("SIGTERM", () => server.kill("SIGTERM"));
process.once("SIGINT", () => server.kill("SIGINT"));
server.once("exit", (code, signal) => { process.exitCode = code ?? (signal === "SIGTERM" ? 0 : 1); });
