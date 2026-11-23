import type { VacancySnapshot } from "../../../workers/modules/companies/vacancies";

export type Criterion = { id: string; kind: "required" | "preferred" | "question"; text: string };
export type Participation = "invited" | "accepted" | "declined" | "expired" | "withdrawn";
export type CaseStatus = "open" | "cancelled" | "delivered";
export type CaseContext = {
  id: string;
  orgId: string;
  companyName: string;
  vacancy: Pick<VacancySnapshot, "id" | "title" | "level" | "responsibilities">;
  criteria: Criterion[];
  caseStatus: CaseStatus;
  participation: Participation;
  invitationExpiresAt: string;
  version: number;
};
export type BusinessCase = CaseContext & {
  vacancy: VacancySnapshot;
  candidate: { origin: "profile" | "external"; name: string | null };
  assigned: boolean;
  createdAt: string;
  updatedAt: string;
};
export type CompanyCase = BusinessCase & { role: "owner" | "recruiter" };
export type CaseListItem = { id: string; vacancyTitle: string; companyName: string; candidateName?: string | null;
  caseStatus: CaseStatus; participation?: Participation; assigned?: boolean };
export type Receipt = { caseId: string; version: number; commandId: string };
export type Billing = {
  offer: { version: number; scope: string; amountMinor: number; currency: string; deliveryTarget: string; offeredAt: string; approvedAt: string | null } | null;
  payment: { offerVersion: number; status: "requested" | "paid" | "refund_pending" | "refunded" | "retained" | "cancelled"; invoiceReference: string | null; requestedAt: string; paymentReference: string | null; paidAt: string | null; refundReference: string | null; resolutionReason: string | null; resolvedAt: string | null } | null;
  cancellation: { reason: string; cancelledAt: string } | null;
};
export type Interview = { startsAt: string; timeZone: string; meetingUrl?: string | null; status: "scheduled" | "change_requested" | "completed" | "cancelled"; requestedChangeAt: string | null; completedAt: string | null };
export type Material = { id: string; kind: "pdf" | "reference" | "text" | "cv"; fileName: string | null; url: string | null; text: string | null; createdAt: string };
export type Finding =
  | { criterionId: string; status: "supported"; rating: "meets" | "partially_meets" | "does_not_meet"; evidence: string }
  | { criterionId: string; status: "pending"; detail: string };
export type Recommendation = "advance" | "clarify" | "do_not_advance";
export type ReviewableFact = { factId: string; text: string };
export type Report = {
  findings: Finding[];
  strengths: string[];
  uncertainties: string[];
  recommendation: Recommendation;
  amendments?: { text: string; recordedAt: string }[];
};
export type ReportDraft = Report & { reviewableFacts: ReviewableFact[] };
export type PrivacyRequest = { id: string; kind: "correction" | "deletion"; scope: "materials" | "case" | null; factId: string | null; reason: string | null; status: "pending" | "accepted" | "denied"; resolutionNote: string | null };
