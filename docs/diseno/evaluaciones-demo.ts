export const vacancies = [
  { value: "frontend", label: "Frontend Senior", criteria: ["Experiencia con React y TypeScript", "Navegación accesible por teclado"] },
  { value: "fullstack", label: "Full-stack Developer", criteria: ["Diseño de APIs con Node.js", "Consultas y migraciones en PostgreSQL"] },
];

export const candidates = [
  { value: "ana", label: "Ana Cabrera", detail: "Frontend Developer · La Habana", project: "Aula Abierta" },
  { value: "mateo", label: "Mateo Peña", detail: "Full-stack Developer · Santa Clara", project: "Faro Retail" },
];

export const recommendations = [
  { value: "advance", label: "Avanzar a la siguiente ronda" },
  { value: "clarify", label: "Aclarar puntos antes de avanzar" },
  { value: "do_not_advance", label: "Cerrar la evaluación para esta vacante" },
];
export const findings = [
  { value: "meets", label: "Cumple" },
  { value: "partially_meets", label: "Cumple parcialmente" },
  { value: "does_not_meet", label: "No cumple" },
  { value: "pending", label: "Por confirmar" },
];
export const outcomes = [
  { value: "next_round", label: "Pasó a otra ronda" },
  { value: "offer", label: "Recibió una oferta" },
  { value: "hired", label: "Fue contratado" },
];

export type Report = {
  items: { status: string; note: string }[];
  strengths: string;
  uncertainties: string;
  fact: string;
  recommendation: string;
};

type Proposal = { version: number; scope: string; amount: number; currency: string; delivery: string };
type Appointment = { date: string; time: string; zone: string };
export type EvaluationCase = {
  id: string;
  name: string;
  vacancyId: string;
  origin: "profile" | "external";
  profile?: (typeof candidates)[number];
  email?: string;
  reference?: string;
  questions: string[];
  claimed: boolean;
  participation: "invited" | "accepted" | "declined" | "expired" | "withdrawn";
  inviteOpened: boolean;
  reinviteRequested: boolean;
  proposal: Proposal | null;
  approved: number | null;
  paymentRequested: boolean;
  paymentRef: string | null;
  appointment: Appointment | null;
  changeRequested: string;
  completed: boolean;
  material: string | null;
  draft: Report | null;
  report: Report | null;
  outcome: string;
  cancelled: boolean;
  cancellationRequested: boolean;
  refund: { ref: string; amount: number } | null;
  privacy: { kind: "correction" | "deletion"; detail: string; resolution?: string }[];
};

export const scenarios = [
  { value: "proposal", label: "Propuesta por aprobar" },
  { value: "new", label: "Nueva solicitud" },
  { value: "expired", label: "Invitación vencida" },
  { value: "delivered", label: "Informe entregado" },
];

export const sampleProposal: Proposal = {
  version: 1,
  scope: "Revisión del portafolio y entrevista técnica de 45 minutos. Informe con evidencia por criterio.",
  amount: 180,
  currency: "EUR",
  delivery: "2027-01-22",
};

export function exampleCase(scenario: string): EvaluationCase | null {
  if (scenario === "new") return null;
  const expired = scenario === "expired";
  const delivered = scenario === "delivered";
  return {
    id: "EV-024",
    name: expired ? "Daniel Reyes" : "Ana Cabrera",
    vacancyId: "frontend",
    origin: expired ? "external" : "profile",
    profile: expired ? undefined : candidates[0],
    email: expired ? "daniel@example.test" : undefined,
    questions: ["¿Cómo decidió qué pruebas automatizar en su último proyecto?"],
    claimed: true,
    participation: expired ? "expired" : delivered ? "accepted" : "invited",
    inviteOpened: !expired,
    reinviteRequested: false,
    proposal: sampleProposal,
    approved: delivered ? 1 : null,
    paymentRequested: delivered,
    paymentRef: delivered ? "FACT-024" : null,
    appointment: delivered ? { date: "2027-01-19", time: "11:30", zone: "America/Havana" } : null,
    changeRequested: "",
    completed: delivered,
    material: delivered ? "resumen-aula-abierta.pdf" : null,
    draft: null,
    report: delivered ? {
      items: [
        { status: "meets", note: "Explicó cómo implementó el catálogo en React y compartió una muestra de sus tipos para los filtros." },
        { status: "meets", note: "Demostró el recorrido por teclado y explicó cómo devuelve el foco al cerrar el selector." },
        { status: "pending", note: "Comentó los flujos que priorizó. Falta revisar las pruebas de integración." },
      ],
      strengths: "Justifica sus decisiones técnicas con ejemplos del proyecto Aula Abierta.",
      uncertainties: "Queda por revisar la cobertura de las pruebas de integración.",
      fact: "Implementó el catálogo y la navegación por teclado en Aula Abierta.",
      recommendation: "advance",
    } : null,
    outcome: "",
    cancelled: false,
    cancellationRequested: false,
    refund: null,
    privacy: [],
  };
}

export function caseStatus(item: EvaluationCase) {
  if (item.cancelled) return "Cancelada";
  if (item.report) return "Informe entregado";
  if (item.participation === "declined") return "Participación rechazada";
  if (item.participation === "withdrawn") return "Participación retirada";
  if (item.participation === "expired") return "Invitación vencida";
  if (item.completed) return "Informe en preparación";
  if (item.changeRequested) return "Cambio de cita solicitado";
  if (item.appointment) return "Entrevista agendada";
  if (item.paymentRef) return "Pago registrado";
  if (item.paymentRequested) return "Pago pendiente";
  if (item.proposal && !isApproved(item)) return "Propuesta por aprobar";
  if (item.participation === "invited") return "Consentimiento pendiente";
  return item.proposal ? "Listo para solicitar pago" : "Solicitud en revisión";
}

export function isApproved(item: EvaluationCase) {
  return !!item.proposal && item.approved === item.proposal.version;
}

export function isUnavailable(item: EvaluationCase) {
  return item.cancelled || ["expired", "declined", "withdrawn"].includes(item.participation);
}

export function criteriaFor(item: EvaluationCase) {
  const vacancy = vacancies.find((entry) => entry.value === item.vacancyId) ?? vacancies[0];
  return [...vacancy.criteria, ...item.questions];
}

export function labelFor(items: readonly { value: string; label: string }[], value: string) {
  return items.find((item) => item.value === value)?.label ?? "";
}

const dateFormat = new Intl.DateTimeFormat("es", { dateStyle: "long", timeZone: "UTC" });
export const formatDate = (date: string) => dateFormat.format(new Date(date + "T12:00:00Z"));
export const formatMoney = (value: number, currency: string) =>
  new Intl.NumberFormat("es", { style: "currency", currency, currencyDisplay: "code" }).format(value);
