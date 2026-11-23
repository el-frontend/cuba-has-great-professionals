import { auditStatement } from "../../operations/audit.ts";
import { activeOperator, casePermission, type CasePredicate, type SqlBinding } from "./access.ts";
import { conflict, invalid, readExpectedVersion, type CaseAccess, type CaseRow, type CommandReceipt } from "./model.ts";

export type { CommandReceipt } from "./model.ts";

type CaseChanges = Partial<Pick<CaseRow,
  "case_status" | "participation" | "invitation_expires_at" | "evaluator_user_id" | "candidate_user_id"
>>;
type CommandContext = { commandId: string; at: string; nextVersion: number };

export type CaseCommand = {
  access: CaseAccess;
  key: string;
  input: unknown;
  action: string;
  expectedVersion: number;
  changes?: CaseChanges;
  where?: CasePredicate;
  statements?: D1PreparedStatement[] |
    ((context: CommandContext) => D1PreparedStatement[] | Promise<D1PreparedStatement[]>);
  ownerOnly?: boolean;
  claimUnassigned?: boolean;
  at?: Date;
};

type StoredReceipt = {
  scope: string;
  key: string;
  hash: string;
  receipt: CommandReceipt;
  at: string;
};

const changeColumns = [
  "case_status", "participation", "invitation_expires_at", "evaluator_user_id", "candidate_user_id",
] as const;

export function requireCommandKey(key: string | undefined): string {
  if (!key || !/^[A-Za-z0-9._:-]{1,128}$/.test(key)) {
    throw invalid("Envía una clave de idempotencia válida.");
  }
  return key;
}

export async function commandInputHash(input: unknown): Promise<string> {
  const json = JSON.stringify(input, (_key, value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]));
  });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(json));
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
}

export function receiptStatement(db: D1Database, { scope, key, hash, receipt, at }: StoredReceipt): D1PreparedStatement {
  return db.prepare(`
    INSERT INTO evaluation_command_receipt (command_id, case_id, scope, idempotency_key, input_hash, version, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).bind(receipt.commandId, receipt.caseId, scope, key, hash, receipt.version, at);
}

export async function readCommandReceipt(
  db: D1Database, request: Pick<StoredReceipt, "scope" | "key" | "hash">, permission: CasePredicate,
): Promise<CommandReceipt | null> {
  const prior = await db.prepare(`
    SELECT r.case_id AS caseId, r.command_id AS commandId, r.version, r.input_hash AS hash
    FROM evaluation_command_receipt r
    JOIN evaluation_case ON evaluation_case.id = r.case_id
    WHERE r.scope = ? AND r.idempotency_key = ? AND (${permission.sql})
  `).bind(request.scope, request.key, ...(permission.bindings ?? [])).first<CommandReceipt & { hash: string }>();
  if (!prior) return null;
  if (prior.hash !== request.hash) throw conflict("La clave de idempotencia ya corresponde a otra acción.");
  const { caseId, commandId, version } = prior;
  return { caseId, commandId, version };
}

export function isCommandRace(error: unknown): boolean {
  return error instanceof Error && /evaluation_command_not_applied|evaluation_command_receipt\.scope, evaluation_command_receipt\.idempotency_key/.test(error.message);
}

function commandScope(access: CaseAccess): string {
  const actor = access.audience === "candidate" ? "participant" : access.actor.userId;
  return JSON.stringify([access.case.id, access.audience, actor]);
}

export async function commitCaseCommand(env: Env, command: CaseCommand): Promise<CommandReceipt> {
  const { access, action, where, statements, changes, ownerOnly } = command;
  const expectedVersion = readExpectedVersion(command.expectedVersion);
  const key = requireCommandKey(command.key);
  const hash = await commandInputHash({ action, expectedVersion, input: command.input });
  const scope = commandScope(access);
  const at = (command.at ?? new Date()).toISOString();
  const receipt = { caseId: access.case.id, version: expectedVersion + 1, commandId: crypto.randomUUID() };
  const permission = casePermission(access, ownerOnly);
  const replay = () => readCommandReceipt(env.DB, { scope, key, hash }, permission);
  const existing = await replay();
  if (existing) return existing;

  const updatePermission: CasePredicate = command.claimUnassigned && access.audience === "evaluator"
    ? { sql: `evaluator_user_id IS NULL AND case_status = 'open' AND ${activeOperator}`, bindings: [access.actor.userId] }
    : permission;
  const columns = changeColumns.filter((column) => changes?.[column] !== undefined);
  const assignments = columns.map((column) => column + " = ?");
  const values = columns.map((column): SqlBinding => changes?.[column] ?? null);
  const sets = [...assignments, "version = version + 1", "last_command_id = ?", "updated_at = ?"];
  const update = env.DB.prepare(`
    UPDATE evaluation_case SET ${sets.join(", ")}
    WHERE id = ? AND version = ? AND (${updatePermission.sql}) AND (${where?.sql ?? "1"})
  `).bind(
    ...values, receipt.commandId, at, receipt.caseId, expectedVersion,
    ...(updatePermission.bindings ?? []), ...(where?.bindings ?? []),
  );
  const domain = typeof statements === "function"
    ? await statements({ commandId: receipt.commandId, at, nextVersion: receipt.version })
    : statements ?? [];

  try {
    await env.DB.batch([
      update,
      receiptStatement(env.DB, { scope, key, hash, receipt, at }),
      ...domain,
      auditStatement(env.DB, { actorId: access.actor?.userId ?? null, action, entityType: "evaluation_case", entityId: receipt.caseId, at }),
    ]);
  } catch (error) {
    if (!isCommandRace(error)) throw error;
    const concurrent = await replay();
    if (concurrent) return concurrent;
    throw conflict();
  }
  return receipt;
}
