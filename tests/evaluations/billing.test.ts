import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import directory from "../../migrations/0010_directory.sql?raw";
import companies from "../../migrations/0030_companies.sql?raw";
import vacancies from "../../migrations/0031_vacancies.sql?raw";
import cases from "../../migrations/0040_evaluation_cases.sql?raw";
import invitations from "../../migrations/0041_evaluation_invitations.sql?raw";
import billing from "../../migrations/0042_evaluation_billing.sql?raw";
import invitationUsage from "../../migrations/0049_evaluation_invitation_usage.sql?raw";
import { createOrganization, reviewOrganization } from "../../workers/modules/companies/organizations.ts";
import { createVacancy } from "../../workers/modules/companies/vacancies.ts";
import { readBilling, updateBilling, type BillingCommand } from "../../workers/modules/evaluations/billing.ts";
import { respondToInvitation } from "../../workers/modules/evaluations/candidates.ts";
import { claimCase, createCase } from "../../workers/modules/evaluations/cases.ts";
import { commitCaseCommand } from "../../workers/modules/evaluations/commands.ts";
import type { CaseAccess, CaseRow } from "../../workers/modules/evaluations/model.ts";
import { saveOwnProfile } from "../../workers/modules/profiles/profiles.ts";
import { account, migrate, minimum } from "../profiles/fixture.ts";

beforeAll(async () => {
  await migrate();
  for (const migration of [directory, companies, vacancies, cases, invitations, billing, invitationUsage]) {
    const statements = migration.match(/\s*CREATE TRIGGER[\s\S]*?\nEND;|[^;]+;/gi) ?? [];
    await env.DB.batch(statements.map((sql) => env.DB.prepare(sql.trim())));
  }
});

async function assignedCase() {
  const [owner, evaluator, candidate] = await Promise.all([account(), account(true), account()]);
  const domain = owner.email.replace("@example.test", ".example.test");
  const organization = await createOrganization(env, owner, {
    name: "Empresa", domain, countryCode: "CA", contactEmail: `contacto@${domain}`,
  });
  await reviewOrganization(env, evaluator, organization.id, {
    status: "verified", reason: "Dominio confirmado", revision: organization.revision,
  });
  const [vacancy, profile] = await Promise.all([
    createVacancy(env, owner, organization.id, {
      title: "Ingeniera de datos", status: "active", level: "senior", responsibilities: "Mantener los pipelines.",
      overlapHours: 4, language: "es", budgetMinMinor: 100, budgetMaxMinor: 200, currency: "USD", modality: "remote_cuba",
    }),
    saveOwnProfile(env, candidate.userId, 0, minimum),
  ]);
  const created = await createCase(env, owner, organization.id, {
    vacancyId: vacancy.id, questions: ["¿Cómo mantendría el pipeline?"],
    candidate: { origin: "profile", profileId: profile.id },
  }, crypto.randomUUID());
  await claimCase(env, evaluator, created.caseId, created.version, crypto.randomUUID());
  const caseId = created.caseId;
  async function readCase() {
    const row = await env.DB.prepare("SELECT * FROM evaluation_case WHERE id = ?").bind(caseId).first<CaseRow>();
    if (!row) throw new Error("Missing evaluation fixture");
    return row;
  }
  async function company(): Promise<CaseAccess> {
    return { audience: "company", case: await readCase(), actor: owner, role: "owner" };
  }
  async function operator(): Promise<CaseAccess> {
    return { audience: "evaluator", case: await readCase(), actor: evaluator };
  }
  async function participant(): Promise<CaseAccess> {
    return { audience: "candidate", case: await readCase(), actor: candidate, sessionHash: null };
  }
  async function accept() {
    const access = await participant();
    await respondToInvitation(env, access, "accept", access.case.version, crypto.randomUUID());
  }
  return { caseId, company, operator, participant, accept, owner, organization };
}

type Fixture = Awaited<ReturnType<typeof assignedCase>>;

const quote = { scope: "Ejercicio y entrevista", amountMinor: 12500, currency: "usd", deliveryTarget: "2026-12-15" };

function apply(access: CaseAccess, command: Omit<BillingCommand, "expectedVersion"> & Record<string, unknown>, key = crypto.randomUUID()) {
  return updateBilling(env, access, { ...command, expectedVersion: access.case.version } as BillingCommand, key);
}

async function readyToPay(fixture: Fixture) {
  await apply(await fixture.operator(), { action: "offer", ...quote });
  await apply(await fixture.company(), { action: "approve", offerVersion: 1 });
  await fixture.accept();
  await apply(await fixture.operator(), { action: "request_payment", invoiceReference: "FACT-12" });
}

it("conserva la propuesta sustituida y exige aprobación de la versión vigente", async () => {
  const fixture = await assignedCase();
  await apply(await fixture.operator(), { action: "offer", ...quote });
  await apply(await fixture.company(), { action: "approve", offerVersion: 1 });
  await apply(await fixture.operator(), { action: "offer", ...quote, amountMinor: 15001 });
  await expect(apply(await fixture.company(), { action: "approve", offerVersion: 1 }))
    .rejects.toMatchObject({ status: 409 });
  const { results } = await env.DB.prepare("SELECT version, approved_at FROM evaluation_offer WHERE case_id = ? ORDER BY version")
    .bind(fixture.caseId).all<{ version: number; approved_at: string | null }>();
  expect(results).toEqual([
    { version: 1, approved_at: expect.any(String) },
    { version: 2, approved_at: null },
  ]);
  await expect(readBilling(env, await fixture.company())).resolves.toMatchObject({
    offer: { version: 2, amountMinor: 15001, currency: "USD", approvedAt: null },
  });
});

it.each(["approve", "accept"] as const)("exige consentimiento y aprobación cuando llega primero %s", async (first) => {
  const fixture = await assignedCase();
  await apply(await fixture.operator(), { action: "offer", ...quote });
  const approve = async () => apply(await fixture.company(), { action: "approve", offerVersion: 1 });
  await (first === "approve" ? approve() : fixture.accept());
  await expect(apply(await fixture.operator(), { action: "request_payment" })).rejects.toMatchObject({ status: 409 });
  await (first === "approve" ? fixture.accept() : approve());
  await apply(await fixture.operator(), { action: "request_payment" });
  await expect(readBilling(env, await fixture.company())).resolves.toMatchObject({
    payment: { offerVersion: 1, status: "requested" },
  });
});

it("bloquea la sustitución de la propuesta con factura solicitada", async () => {
  const fixture = await assignedCase();
  await readyToPay(fixture);
  await expect(apply(await fixture.operator(), { action: "offer", ...quote, amountMinor: 10000 }))
    .rejects.toMatchObject({ status: 409 });
  await expect(readBilling(env, await fixture.company())).resolves.toMatchObject({
    offer: { version: 1, amountMinor: 12500 },
    payment: { offerVersion: 1, invoiceReference: "FACT-12" },
  });
});

it("concilia un pago concurrente y repite únicamente el recibo del mismo comando", async () => {
  const fixture = await assignedCase();
  await readyToPay(fixture);
  const operator = await fixture.operator();
  const key = crypto.randomUUID();
  const command = { action: "record_payment", offerVersion: 1, paymentReference: "PAGO-CONCURRENTE" } as const;
  const [first, retry] = await Promise.all([apply(operator, command, key), apply(operator, command, key)]);
  expect(retry).toEqual(first);
  await expect(apply(operator, { ...command, paymentReference: "OTRO-PAGO" }, key))
    .rejects.toMatchObject({ status: 409 });
  await expect(apply(operator, command)).rejects.toMatchObject({ status: 409 });
  await expect(readBilling(env, await fixture.company())).resolves.toMatchObject({
    payment: { status: "paid", paymentReference: "PAGO-CONCURRENTE" },
  });
  expect(await env.DB.prepare(
    "SELECT count(*) AS total FROM audit_event WHERE entity_id = ? AND action = 'evaluation.billing.record_payment'",
  ).bind(fixture.caseId).first("total")).toBe(1);
  const { results: mail } = await env.DB.prepare(
    "SELECT id, iv, ciphertext FROM mail_outbox WHERE instr(event_key, ?) = 1",
  ).bind(`evaluation-billing:${fixture.caseId}:record_payment:`)
    .all<{ id: string; iv: string; ciphertext: string }>();
  expect(mail).toHaveLength(1);
  const bytes = (encoded: string) => Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
  const mailKey = await crypto.subtle.importKey("raw", bytes(env.MAIL_ENCRYPTION_KEY), "AES-GCM", false, ["decrypt"]);
  const plaintext = await crypto.subtle.decrypt({
    name: "AES-GCM", iv: bytes(mail[0].iv), additionalData: new TextEncoder().encode(mail[0].id),
  }, mailKey, bytes(mail[0].ciphertext));
  expect(JSON.parse(new TextDecoder().decode(plaintext))).toMatchObject({
    to: [fixture.owner.email],
    text: `Abre Talento Cubano para revisar el estado de la evaluación.\n\n${env.APP_ORIGIN}/empresas/${fixture.organization.id}/evaluaciones/${fixture.caseId}`,
  });
});

it("rechaza usar la misma referencia de pago en dos casos", async () => {
  const [first, second] = await Promise.all([assignedCase(), assignedCase()]);
  await Promise.all([readyToPay(first), readyToPay(second)]);
  const command = { action: "record_payment", offerVersion: 1, paymentReference: "PAGO-ÚNICO" } as const;
  await apply(await first.operator(), command);
  await expect(apply(await second.operator(), command)).rejects.toMatchObject({ status: 409 });
  await expect(readBilling(env, await second.company())).resolves.toMatchObject({ payment: { status: "requested" } });
});

it("cancela antes de solicitar el pago sin crear un registro de cobro", async () => {
  const fixture = await assignedCase();
  await apply(await fixture.company(), { action: "cancel", reason: "La vacante se cerró." });
  await expect(readBilling(env, await fixture.operator())).resolves.toMatchObject({
    payment: null, cancellation: { reason: "La vacante se cerró." },
  });
  await expect(apply(await fixture.operator(), {
    action: "record_payment", offerVersion: 1, paymentReference: "SIN-FACTURA",
  })).rejects.toMatchObject({ status: 409 });
});

it("conserva el pago y la referencia de devolución de un caso cancelado", async () => {
  const fixture = await assignedCase();
  await readyToPay(fixture);
  await apply(await fixture.operator(), { action: "record_payment", offerVersion: 1, paymentReference: "PAGO-CANCELADO" });
  await apply(await fixture.company(), { action: "cancel", reason: "Cambió la vacante." });
  await expect(readBilling(env, await fixture.company())).resolves.toMatchObject({
    payment: { status: "refund_pending", paymentReference: "PAGO-CANCELADO" },
    cancellation: { reason: "Cambió la vacante." },
  });
  await apply(await fixture.operator(), {
    action: "resolve_refund", resolution: "refunded", reason: "Transferencia devuelta.", refundReference: "DEV-123",
  });
  const state = {
    status: "refunded", paymentReference: "PAGO-CANCELADO", refundReference: "DEV-123", resolvedAt: expect.any(String),
  };
  await expect(readBilling(env, await fixture.company())).resolves.toMatchObject({ payment: state });
  await expect(apply(await fixture.operator(), { action: "resolve_refund", resolution: "retained", reason: "Otro motivo" }))
    .rejects.toMatchObject({ status: 409 });
  await expect(readBilling(env, await fixture.participant())).resolves.toBeNull();
});

it.each(["cancelled", "withdrawn"] as const)("concilia el pago tardío en devolución pendiente tras %s", async (closedBy) => {
  const fixture = await assignedCase();
  await readyToPay(fixture);
  if (closedBy === "cancelled") {
    await apply(await fixture.company(), { action: "cancel", reason: "Cambió la vacante." });
    await expect(readBilling(env, await fixture.company())).resolves.toMatchObject({ payment: { status: "cancelled", paidAt: null } });
  } else {
    const access = await fixture.participant();
    await commitCaseCommand(env, {
      access, key: crypto.randomUUID(), input: "withdrawn", action: "evaluation.test.withdraw",
      expectedVersion: access.case.version, changes: { participation: "withdrawn" },
    });
  }
  await apply(await fixture.operator(), { action: "record_payment", offerVersion: 1, paymentReference: `late-${closedBy}` });
  await expect(readBilling(env, await fixture.company())).resolves.toMatchObject({
    payment: { status: "refund_pending", paymentReference: `late-${closedBy}`, paidAt: expect.any(String) },
  });
  expect(await env.DB.prepare("SELECT 1 FROM evaluation_payment WHERE case_id = ? AND status = 'paid'")
    .bind(fixture.caseId).first()).toBeNull();
});

it("comprueba el rol del dueño dentro del lote de aprobación", async () => {
  const fixture = await assignedCase();
  await apply(await fixture.operator(), { action: "offer", ...quote });
  const company = await fixture.company();
  const racingEnv = {
    ...env,
    DB: {
      prepare: env.DB.prepare.bind(env.DB),
      batch: async (statements) => {
        await env.DB.prepare("UPDATE organization_member SET role = 'recruiter' WHERE org_id = ? AND user_id = ?")
          .bind(fixture.organization.id, fixture.owner.userId).run();
        return env.DB.batch(statements);
      },
    } as D1Database,
  };
  await expect(updateBilling(racingEnv, company, {
    action: "approve", expectedVersion: company.case.version, offerVersion: 1,
  }, crypto.randomUUID())).rejects.toMatchObject({ status: 409 });
  await expect(readBilling(env, await fixture.company())).resolves.toMatchObject({ offer: { approvedAt: null } });
});
