import { z } from "zod";
import { prepareMail } from "../../operations/mail.ts";
import { casePermission, type CasePredicate } from "./access.ts";
import { commitCaseCommand } from "./commands.ts";
import { EvaluationError, invalid, type CaseAccess, type CommandReceipt } from "./model.ts";

const text = (max: number) => z.string().trim().min(1).max(max).refine((value) => !value.includes("\0"));
const version = z.int().positive();
const currencies = new Set(Intl.supportedValuesOf("currency"));
const currency = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).refine((value) => currencies.has(value));
const deliveryDate = z.iso.date();
const reference = text(200);
const expectedVersion = version;
const billingSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("offer"), expectedVersion, scope: text(4000),
    amountMinor: z.int().positive(), currency, deliveryTarget: deliveryDate,
  }),
  z.strictObject({ action: z.literal("approve"), expectedVersion, offerVersion: version }),
  z.strictObject({
    action: z.literal("request_payment"), expectedVersion, invoiceReference: reference.nullable().default(null),
  }),
  z.strictObject({ action: z.literal("record_payment"), expectedVersion, offerVersion: version, paymentReference: reference }),
  z.strictObject({ action: z.literal("cancel"), expectedVersion, reason: text(2000) }),
  z.strictObject({
    action: z.literal("resolve_refund"), expectedVersion, resolution: z.enum(["refunded", "retained"]),
    reason: text(2000), refundReference: reference.nullable().default(null),
  }).refine(({ resolution, refundReference }) => (resolution === "refunded") === (refundReference !== null)),
]);

export type BillingCommand = z.input<typeof billingSchema>;
export type OfferInput = Omit<Extract<BillingCommand, { action: "offer" }>, "action">;
type NormalizedCommand = z.output<typeof billingSchema>;
type CommercialAccess = Exclude<CaseAccess, { audience: "candidate" }>;
type PaymentStatus = "requested" | "paid" | "refund_pending" | "refunded" | "retained" | "cancelled";

export type BillingView = {
  offer: {
    version: number;
    scope: string;
    amountMinor: number;
    currency: string;
    deliveryTarget: string;
    offeredAt: string;
    approvedAt: string | null;
  } | null;
  payment: {
    offerVersion: number;
    status: PaymentStatus;
    invoiceReference: string | null;
    requestedAt: string;
    paymentReference: string | null;
    paidAt: string | null;
    refundReference: string | null;
    resolutionReason: string | null;
    resolvedAt: string | null;
  } | null;
  cancellation: { reason: string; cancelledAt: string } | null;
};

export async function readBilling(env: Env, access: CaseAccess): Promise<BillingView | null> {
  if (access.audience === "candidate") return null;
  const permission = casePermission(access);
  const row = await env.DB.prepare(`
    SELECT
      CASE WHEN offer.case_id IS NOT NULL THEN json_object(
        'version', offer.version, 'scope', offer.scope, 'amountMinor', offer.amount_minor,
        'currency', offer.currency, 'deliveryTarget', offer.delivery_target,
        'offeredAt', offer.offered_at, 'approvedAt', offer.approved_at
      ) END AS offer,
      CASE WHEN payment.case_id IS NOT NULL THEN json_object(
        'offerVersion', payment.offer_version, 'status', payment.status, 'invoiceReference', payment.invoice_reference,
        'requestedAt', payment.requested_at, 'paymentReference', payment.payment_reference,
        'paidAt', payment.paid_at, 'refundReference', payment.refund_reference,
        'resolutionReason', payment.resolution_reason, 'resolvedAt', payment.resolved_at
      ) END AS payment,
      CASE WHEN cancellation.case_id IS NOT NULL THEN json_object(
        'reason', cancellation.reason, 'cancelledAt', cancellation.cancelled_at
      ) END AS cancellation
    FROM evaluation_case
    LEFT JOIN evaluation_offer offer ON offer.case_id = evaluation_case.id
      AND offer.version = (SELECT MAX(version) FROM evaluation_offer WHERE case_id = evaluation_case.id)
    LEFT JOIN evaluation_payment payment ON payment.case_id = evaluation_case.id
    LEFT JOIN evaluation_cancellation cancellation ON cancellation.case_id = evaluation_case.id
    WHERE evaluation_case.id = ? AND (${permission.sql})
  `).bind(access.case.id, ...(permission.bindings ?? []))
    .first<{ offer: string | null; payment: string | null; cancellation: string | null }>();
  if (!row) return null;
  return {
    offer: row.offer === null ? null : JSON.parse(row.offer),
    payment: row.payment === null ? null : JSON.parse(row.payment),
    cancellation: row.cancellation === null ? null : JSON.parse(row.cancellation),
  };
}

const open = "evaluation_case.case_status = 'open'";
const latestVersion = "(SELECT MAX(version) FROM evaluation_offer WHERE case_id = evaluation_case.id)";
const noPayment = "NOT EXISTS (SELECT 1 FROM evaluation_payment WHERE case_id = evaluation_case.id)";

function transitionGuard(command: NormalizedCommand): CasePredicate {
  switch (command.action) {
    case "offer":
      return { sql: `${open} AND ${noPayment}` };
    case "approve":
      return {
        sql: `${open} AND ${noPayment} AND EXISTS (
          SELECT 1 FROM evaluation_offer
          WHERE case_id = evaluation_case.id AND version = ${latestVersion} AND version = ? AND approved_at IS NULL
        )`,
        bindings: [command.offerVersion],
      };
    case "request_payment":
      return {
        sql: `${open} AND evaluation_case.participation = 'accepted' AND ${noPayment} AND EXISTS (
          SELECT 1 FROM evaluation_offer
          WHERE case_id = evaluation_case.id AND version = ${latestVersion} AND approved_at IS NOT NULL
        )`,
      };
    case "record_payment":
      return {
        sql: `(evaluation_case.case_status = 'cancelled'
          OR (${open} AND evaluation_case.participation IN ('accepted', 'withdrawn')))
          AND EXISTS (
            SELECT 1 FROM evaluation_payment
            WHERE case_id = evaluation_case.id AND offer_version = ? AND status IN ('requested', 'cancelled')
          )
          AND NOT EXISTS (SELECT 1 FROM evaluation_payment WHERE payment_reference = ?)`,
        bindings: [command.offerVersion, command.paymentReference],
      };
    case "cancel":
      return { sql: open };
    case "resolve_refund":
      return {
        sql: `EXISTS (
          SELECT 1 FROM evaluation_payment WHERE case_id = evaluation_case.id AND status = 'refund_pending'
        )`,
      };
  }
}

function billingStatements(db: D1Database, access: CommercialAccess, command: NormalizedCommand, at: string): D1PreparedStatement[] {
  const caseId = access.case.id;
  const actorId = access.actor.userId;

  switch (command.action) {
    case "offer":
      return [db.prepare(`
        INSERT INTO evaluation_offer (case_id, version, scope, amount_minor, currency, delivery_target, offered_at, offered_by)
        SELECT ?, COALESCE(MAX(version), 0) + 1, ?, ?, ?, ?, ?, ? FROM evaluation_offer WHERE case_id = ?
      `).bind(caseId, command.scope, command.amountMinor, command.currency, command.deliveryTarget, at, actorId, caseId)];
    case "approve":
      return [db.prepare(`
        UPDATE evaluation_offer SET approved_at = ?, approved_by = ? WHERE case_id = ? AND version = ?
      `).bind(at, actorId, caseId, command.offerVersion)];
    case "request_payment":
      return [db.prepare(`
        INSERT INTO evaluation_payment (case_id, offer_version, status, invoice_reference, requested_at, requested_by)
        SELECT case_id, version, 'requested', ?, ?, ? FROM evaluation_offer
        WHERE case_id = ? ORDER BY version DESC LIMIT 1
      `).bind(command.invoiceReference, at, actorId, caseId)];
    case "record_payment":
      return [db.prepare(`
        UPDATE evaluation_payment
        SET status = CASE WHEN EXISTS (
          SELECT 1 FROM evaluation_case WHERE id = evaluation_payment.case_id
            AND case_status = 'open' AND participation = 'accepted'
          ) THEN 'paid' ELSE 'refund_pending' END,
          payment_reference = ?, paid_at = ?, recorded_by = ?
        WHERE case_id = ?
      `).bind(command.paymentReference, at, actorId, caseId)];
    case "cancel":
      return [
        db.prepare(`
          INSERT INTO evaluation_cancellation (case_id, reason, cancelled_at, cancelled_by) VALUES (?, ?, ?, ?)
        `).bind(caseId, command.reason, at, actorId),
        db.prepare(`
          UPDATE evaluation_payment
          SET status = CASE WHEN status = 'paid' THEN 'refund_pending' ELSE 'cancelled' END
          WHERE case_id = ? AND status IN ('paid', 'requested')
        `).bind(caseId),
      ];
    case "resolve_refund":
      return [db.prepare(`
        UPDATE evaluation_payment
        SET status = ?, refund_reference = ?, resolution_reason = ?, resolved_at = ?, resolved_by = ?
        WHERE case_id = ?
      `).bind(command.resolution, command.refundReference, command.reason, at, actorId, caseId)];
  }
}

type NoticeAudience = "company" | "evaluator" | "candidate";

async function billingNotice(env: Env, access: CommercialAccess, audience: NoticeAudience, eventKey: string) {
  const row = access.case;
  let to: string | null;
  let path: string;
  if (audience === "company") {
    to = await env.DB.prepare(`
      SELECT actor.email FROM organization_member member
      JOIN organization org ON org.id = member.org_id
      JOIN "user" actor ON actor.id = member.user_id
      WHERE member.org_id = ? AND member.role = 'owner' AND org.status = 'verified'
        AND actor.emailVerified = 1 AND actor.status = 'active'
    `).bind(row.org_id).first<string>("email");
    path = `/empresas/${row.org_id}/evaluaciones/${row.id}`;
  } else if (audience === "evaluator") {
    to = row.evaluator_user_id ? await env.DB.prepare(`
      SELECT actor.email FROM platform_operator operator JOIN "user" actor ON actor.id = operator.user_id
      WHERE actor.id = ? AND actor.emailVerified = 1 AND actor.status = 'active'
    `).bind(row.evaluator_user_id).first<string>("email") : null;
    path = `/operaciones/evaluaciones/${row.id}`;
  } else {
    to = row.candidate_contact_email;
    path = row.candidate_user_id ? `/evaluaciones/${row.id}` : `/evaluaciones/invitacion/${row.id}`;
  }
  if (!to) return null;
  return prepareMail(env, {
    eventKey: `${eventKey}:${audience}`,
    to,
    template: "evaluation-update",
    data: { url: new URL(path, env.APP_ORIGIN).toString() },
  });
}

export async function updateBilling(env: Env, access: CaseAccess, command: BillingCommand, key: string): Promise<CommandReceipt> {
  const parsed = billingSchema.safeParse(command);
  if (!parsed.success) throw invalid();
  const input = parsed.data;
  const companyAction = input.action === "approve" || input.action === "cancel";
  if (access.audience === "candidate"
      || (access.audience === "company" && (!companyAction || access.role !== "owner"))
      || (access.audience === "evaluator" && input.action === "approve")) {
    throw new EvaluationError(403, "forbidden", "Esta acción no está disponible para tu cuenta.");
  }

  const notify: NoticeAudience[] = [access.audience === "company" ? "evaluator" : "company"];
  if (input.action === "cancel") notify.push("candidate");
  return commitCaseCommand(env, {
    access, key, input, action: `evaluation.billing.${input.action}`, expectedVersion: input.expectedVersion,
    ownerOnly: access.audience === "company",
    changes: input.action === "cancel" ? { case_status: "cancelled" } : undefined,
    where: transitionGuard(input),
    statements: async ({ at, commandId }) => {
      const eventKey = `evaluation-billing:${access.case.id}:${input.action}:${commandId}`;
      const mail = await Promise.all(notify.map((audience) => billingNotice(env, access, audience, eventKey)));
      return [...billingStatements(env.DB, access, input, at), ...mail.filter((statement) => statement !== null)];
    },
  });
}
