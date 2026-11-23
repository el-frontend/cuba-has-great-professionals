# Plan de implementación 03 — Evaluaciones pagadas

> **Para subagentes ejecutores.** Usar `superpowers:subagent-driven-development` y ejecutar una tarea verificable a la vez. El integrador registra las rutas compartidas al cerrar la fase.

**Objetivo.** Llevar una solicitud de evaluación de un candidato de ElFrontend o de un candidato externo hasta la entrevista, el cobro manual y la entrega de una recomendación para una vacante.

**Arquitectura.** Hono aplica los permisos y las transiciones del caso en D1. React Router presenta espacios de empresa, candidato y evaluador. R2 guarda las evidencias privadas y Resend avisa a las partes mediante la cola de correo de la fundación.

**Stack.** TypeScript, React Router, Hono, Cloudflare Workers, D1, R2, Better Auth, Resend, Vitest y Playwright.

**Especificación.** [Diseño aprobado](../specs/2026-11-21-plataforma-talento-cubano-design.md) y [PRD 04](../../prd/04-evaluaciones-pagadas.md). Aplican los [contratos de la fundación](2026-11-22-00-fundacion.md) y las interfaces de perfiles, empresas y vacantes.

## Revisión de interfaz

La [vista navegable de Evaluaciones](../../diseno/ver-evaluaciones.html) permite recorrer el mismo caso como empresa, profesional y evaluador. Los formularios usan la biblioteca de Portafolios. Incluye datos de ejemplo para revisar la propuesta, la invitación externa, la cita y el informe. Las decisiones de interfaz se detallan en el [diseño de la evaluación](../../diseno/evaluaciones.md).

## Verificación local

Las tres vistas están integradas. Las migraciones se aplicaron a la base D1 local de pruebas. Pasaron 141 pruebas con Workers, D1 y R2 y 18 pruebas de Playwright en Chromium. También pasaron `pnpm typecheck` y `pnpm build`.

El recorrido con una profesional registrada comienza en Portafolios. El recorrido con un invitado usa el correo de prueba, verifica el reintento tras una respuesta perdida, carga un PDF privado, registra el pago manual, reprograma la cita y publica la recomendación. También verifica el reacceso, la rectificación que recibe la empresa y la eliminación de materiales con el informe vigente.

Las eliminaciones aprobadas de archivos se procesan en la tarea programada. La purga por antigüedad se mantiene en previsualización hasta habilitar `EVALUATION_RETENTION_ENABLED=true` tras confirmar los plazos. La entrega de Resend y el acceso desde Cuba requieren validación con el entorno del piloto.

## Restricciones y modelo de caso

**Cobertura.** E3.1 implementa EVA-01, E3.2 implementa EVA-02, E3.3 implementa EVA-03 y cancelaciones de EVA-06, E3.4 implementa EVA-04 y retiro de EVA-08, y E3.5 implementa EVA-05, seguimiento de EVA-06 y solicitudes de EVA-08. Las guardas de cada audiencia cubren EVA-07 y se prueban de punta a punta en E3.6.

- Cada caso corresponde a una sola empresa, persona y vacante. El snapshot de la vacante y la fuente del candidato se fijan al crear el caso. Cambios posteriores en el perfil o la vacante se mantienen independientes.
- `caseStatus` admite `open`, `cancelled` y `delivered`. `participation` admite `invited`, `accepted`, `declined`, `expired` y `withdrawn`. La propuesta versionada, el pago y la cita tienen registros propios. El estado que ve cada parte se deriva de esos registros. Una invitación sin respuesta muestra `expired` desde su fecha de expiración y los comandos de respuesta comprueban ese plazo en el lote. Un caso entregado admite seguimiento y solicitudes de privacidad.
- Las mutaciones de casos aceptan `Idempotency-Key` y `expectedVersion` en el cuerpo, excepto la creación y el intercambio de credenciales, que tienen sus propios controles. El recibo de comando almacena el ámbito, la clave, un hash del comando normalizado y la versión resultante. Una repetición idéntica devuelve el recibo original. Usar la misma clave con contenido distinto o competir por una versión obsoleta devuelve `409 conflict`.
- Los cambios de estado, recibos, auditoría y correos relacionados forman un `DB.batch()`. El `UPDATE` exige la versión y los estados válidos y establece `last_command_id`. Antes de insertar el recibo del comando, un trigger aborta el lote si el caso no contiene ese `last_command_id`. Esto permite usar `auditStatement` y `prepareMail` en el mismo lote, incluso cuando un `UPDATE` perdedor afecta cero filas. Si un lote aborta por clave ya usada, releer el recibo en su ámbito para resolver la repetición.
- Una empresa verificada accede con `readCompanyAccess`. El candidato registrado se valida por ID de cuenta. Un invitado se limita al caso autorizado por su credencial. El evaluador debe ser operador activo y tener el caso asignado. Un operador activo puede reclamar un caso pendiente de asignación desde una cola de metadatos mínimos.
- Las vistas devuelven DTO explícitos por audiencia. La empresa recibe el informe publicado y su propio estado comercial. El candidato recibe el contexto, su agenda, el estado y los hechos de su experiencia habilitados para revisión. El evaluador asignado recibe información operativa y las evidencias autorizadas. Todas las respuestas privadas llevan `Cache-Control: private, no-store`.

## Mapa de archivos

| Área | Archivos de producción | Prueba principal |
| --- | --- | --- |
| Casos, autorización y comandos | `workers/modules/evaluations/{cases,access,commands,cases-http}.ts`, `migrations/0040_evaluation_cases.sql` | `tests/evaluations/cases.test.ts` |
| Invitación y participación | `workers/modules/evaluations/{invitations,candidates}.ts`, `app/routes/evaluations/invitation.tsx`, `migrations/0041_evaluation_invitations.sql` | `tests/evaluations/invitations.test.ts` |
| Propuesta y pago | `workers/modules/evaluations/billing.ts`, `migrations/0042_evaluation_billing.sql` | `tests/evaluations/billing.test.ts` |
| Agenda y evidencias | `workers/modules/evaluations/{interviews,materials}.ts`, `migrations/0043_evaluation_interviews.sql` | `tests/evaluations/interviews.test.ts` |
| Informe y seguimiento | `workers/modules/evaluations/{reports,retention,report-http}.ts`, `migrations/0044_evaluation_reports.sql`, `migrations/0045_evaluation_deletion_scope.sql` | `tests/evaluations/reports.test.ts` |
| Recorrido integrado | `app/routes/evaluations/{company,candidate,operations}.tsx`, `workers/api.ts`, `workers/app.ts`, `app/routes.ts` | `tests/e2e/evaluations.spec.ts` |

## Foco de revisión

- Un escáner de correo puede abrir el enlace antes que la persona. El `GET` no consume credenciales, y los `POST` simultáneos tienen un solo ganador. E3.2.
- La empresa puede aprobar un presupuesto mientras el evaluador lo sustituye. Solo una aprobación de la versión vigente habilita el pago. E3.3.
- Reintentos tras perder conexión pueden duplicar cobros, citas o entregas. La referencia de pago, el control de versión y el recibo de comando impiden el segundo efecto. E3.3, E3.4 y E3.5.
- Un adjunto subido durante un retiro de consentimiento no puede quedar accesible al evaluador. El permiso se comprueba al confirmar la carga y al leerla. E3.4.
- Un reclutador de otra empresa o un candidato pueden conocer el identificador de un informe. La lectura requiere el propósito y los permisos del caso, incluso después de haberlo abierto legítimamente otro usuario. E3.5.

### E3.1 — Crear, reclamar y consultar casos

**Archivos.** Implementar la primera fila del mapa y las rutas base. El montaje compartido corresponde al integrador.

**Interfaces.** `CreateCaseInput` contiene `vacancyId: string`, `questions: string[]` con al menos una pregunta y `candidate` con `{ origin: 'profile'; profileId: string }` o `{ origin: 'external'; email: string; name?: string; referenceUrl?: string }`. `createCase(env: Env, actor: Actor, orgId: string, input: CreateCaseInput, key: string): Promise<CommandReceipt>` consume `readCompanyAccess`, `readActiveVacancy` y `readProfileContactTarget`. `CommandReceipt` contiene `caseId: string`, `version: number` y `commandId: string`. `caseAccess(env: Env, headers: Headers, caseId: string, audience: 'company' | 'candidate' | 'evaluator', orgId?: string): Promise<CaseAccess | null>` devuelve audiencia, identidad y permisos para el caso. `commitCaseCommand(env: Env, command: CaseCommand): Promise<CommandReceipt>` recibe un ámbito, clave, hash de entrada, versión esperada, cambio de estado y sentencias de dominio para el lote.

**HTTP.** `POST /api/empresas/:orgId/evaluaciones` crea, `GET /api/empresas/:orgId/evaluaciones` lista, `GET /api/empresas/:orgId/evaluaciones/:caseId` consulta y `POST /api/operaciones/evaluaciones/:caseId/reclamar` asigna al operador que lo reclama. La lista de operación es `GET /api/operaciones/evaluaciones`.

- [ ] Escribir `rejectsUnverifiedCompanyOrWrongVacancy`, `requiresContactableProfile`, `snapshotsVacancy`, `replaysSameCreationOnly` y `concurrentClaimsHaveOneWinner`. Afirmar `403` para empresa pendiente, `404` para vacante ajena o perfil inaccesible, igualdad del snapshot tras editar la vacante, una fila ante reintento idéntico y un asignado ante dos reclamos simultáneos.
- [ ] Ejecutar `pnpm test tests/evaluations/cases.test.ts`. Confirmar que los casos fallan por las rutas o transiciones ausentes.
- [ ] Crear la migración, el guard y el servicio. Persistir `VacancySnapshot` y generar identificadores estables de criterio para requisitos obligatorios y deseables y preguntas propias. Guardar el contacto interno para la invitación fuera de los DTO de empresa y operación. Validar el correo y URL opcional del externo sin resolver el enlace. El primer caso nace abierto e invitado. Registrar creación y asignación con el recibo y la auditoría.
- [ ] Ejecutar `pnpm db:local`, `pnpm test tests/evaluations/cases.test.ts` y `pnpm typecheck`. Esperar éxito.
- [ ] Registrar como `feat: create and assign evaluation cases`.

### E3.2 — Invitar, verificar y responder sin cuenta nueva

**Archivos.** Implementar la segunda fila del mapa, ampliar `cases.ts`, `access.ts` y `router.ts`, y añadir la bandeja del candidato a su área privada.

**Interfaces.** `prepareInitialInvite(env: Env, caseId: string, recipient: { origin: 'profile' | 'external'; email: string }, at: Date): Promise<D1PreparedStatement[]>` prepara el correo cifrado para el lote de creación. Si la persona es externa, añade el hash de un token criptográfico y enlaza a `/evaluaciones/invitacion/:caseId#token=…`. `redeemInvite(env: Env, caseId: string, token: string, at: Date): Promise<{ sessionToken: string; expiresAt: string } | null>` consume el token y crea la sesión de caso en un mismo lote. `respondToInvitation(env: Env, access: CaseAccess, response: 'accept' | 'decline', expectedVersion: number, key: string): Promise<CommandReceipt>` registra la decisión, la versión de la información de consentimiento y la fecha.

**HTTP.** `GET /api/evaluaciones/candidato` lista las invitaciones de una cuenta registrada. Bajo `/api/evaluaciones/:caseId/candidato`, `GET /` consulta, `POST /verificar` intercambia `{token}`, `POST /respuesta` recibe `{response, expectedVersion}`, `POST /reacceso` recibe `{email}` y `POST /vincular` vincula un caso externo a una sesión Better Auth verificada que pertenezca al mismo correo. `POST /api/operaciones/evaluaciones/:caseId/reenviar` reemite una invitación aún sin respuesta.

- [ ] Escribir `prefetchIsInert`, `rotatesAndConsumesInviteOnce`, `recoversLostExchangeResponse`, `reaccessKeepsConsent`, `cannotUseCredentialOnAnotherCase` y `canLinkOnlyToVerifiedMatchingAccount`. Afirmar que `GET` o `HEAD` dejan el token sin consumir, dos intercambios simultáneos producen una sesión, el token anterior falla tras reemisión, la credencial no autoriza otro caso y el reacceso permite continuar tras perder la respuesta de intercambio sin extender el plazo original. Para un candidato aceptado, afirmar que el reacceso conserva persona y consentimiento.
- [ ] Ejecutar `pnpm test tests/evaluations/invitations.test.ts` y confirmar falta del acceso y los guardas.
- [ ] Implementar invitación de siete días. El enlace inicial lleva el secreto en el fragmento. La página evita recursos de terceros y usa `Referrer-Policy: no-referrer`. Tras una acción de confirmación, la UI lo envía en un `POST` del mismo origen y limpia el fragmento. Guardar solo hashes de tokens y sesiones. La cookie de caso usa nombre dependiente del caso, ruta de la API del candidato, `HttpOnly`, `Secure`, `SameSite=Lax` y expiración máxima de 24 horas. Invalidar credenciales anteriores al reemitir un enlace, al vincular cuenta o al retirar participación. Un reenvío operativo sin respuesta reinicia los siete días con el mismo correo y vacante. El reacceso emite un token de hasta 15 minutos para un caso con respuesta o una invitación aún vigente y conserva el plazo y la respuesta. Para invitaciones vencidas, el evaluador puede reenviar. Tras un retiro, el reacceso habilita la vista de cierre y las acciones de privacidad. Pedir correo y limitar frecuencia en reacceso, con respuesta genérica. Para un candidato registrado, el correo enlaza a su área privada y se usa la sesión de cuenta.
- [ ] Ejecutar `pnpm test tests/evaluations/cases.test.ts tests/evaluations/invitations.test.ts` y `pnpm typecheck`. Verificar que reintentar la creación no duplica la invitación ni el correo.
- [ ] Registrar como `feat: verify registered and external evaluation participants`.

### E3.3 — Cotizar y registrar pago manual

**Archivos.** Implementar la tercera fila del mapa y ampliar `router.ts` con los comandos de la tabla de transiciones.

**Interfaces.** `OfferInput` contiene `scope: string`, `amountMinor: number` entero positivo, `currency: string` ISO 4217, `deliveryTarget: string` en `YYYY-MM-DD` y `expectedVersion: number`. `BillingCommand` usa `action: 'offer' | 'approve' | 'request_payment' | 'record_payment' | 'cancel' | 'resolve_refund'` y `expectedVersion`. `approve` requiere `offerVersion`. `record_payment` requiere `offerVersion` y `paymentReference`. `cancel` requiere `reason`. `resolve_refund` recibe `resolution: 'refunded' | 'retained'`, `reason` y la referencia si hubo devolución. `updateBilling(env: Env, access: CaseAccess, command: BillingCommand, key: string): Promise<CommandReceipt>` aplica las guardas mediante E3.1.

| Acción | Ruta y precondición |
| --- | --- |
| Cotizar o sustituir | `POST /api/operaciones/evaluaciones/:caseId/propuesta` por evaluador, caso abierto y pago aún sin solicitar. Aumenta la versión de propuesta e invalida la aprobación anterior. |
| Aprobar | `POST /api/empresas/:orgId/evaluaciones/:caseId/aprobacion` por el dueño, caso abierto y versión exacta. El consentimiento puede llegar antes o después. |
| Solicitar y confirmar pago | `POST /api/operaciones/evaluaciones/:caseId/pago/solicitar` y `POST /api/operaciones/evaluaciones/:caseId/pago/confirmar` por evaluador. Solicitar exige participación aceptada y una aprobación vigente. Confirmar exige un pago previamente solicitado para esa versión y una referencia única. Si la empresa transfirió al cancelar el caso o al retirarse el candidato, conciliar el pago tardío como devolución pendiente y bloquear la agenda. |
| Cancelar y resolver | `POST /api/empresas/:orgId/evaluaciones/:caseId/cancelar` por dueño o `POST /api/operaciones/evaluaciones/:caseId/cancelar` por evaluador, caso abierto. Si se registró pago, pasa a devolución pendiente. El evaluador resuelve vía `POST /api/operaciones/evaluaciones/:caseId/pago/resolucion`. |

- [ ] Escribir `approvesOnlyCurrentOffer`, `requiresBothConfirmations`, `rejectsRepricingAnInvoicedCase`, `concurrentPaymentCreatesOneRecord`, `rejectsReusedPaymentReference`, `cancellationPreservesPaymentHistory` y `reconcilesLatePaymentWithoutOpeningScheduling`. Afirmar `409` al aprobar una propuesta sustituida o editar la que tiene un pago solicitado, dos órdenes válidos de aceptación, un pago y un aviso al competir, y un historial de pago y resolución al cancelar antes o después de cobrar.
- [ ] Ejecutar `pnpm test tests/evaluations/billing.test.ts` y confirmar fallo de la transición esperada.
- [ ] Implementar el registro de propuesta, aprobación, solicitud, confirmación y resolución en unidades menores y con versión. La pantalla de operación muestra moneda, monto y fecha de la propuesta al registrar un pago. Guardar la referencia de la factura o del medio de pago, con acceso limitado a las partes comerciales autorizadas. El evaluador resuelve cancelaciones después del pago con devolución confirmada o decisión fundada de retención. Los correos muestran enlaces de acceso y estado mínimo.
- [ ] Ejecutar `pnpm test tests/evaluations` y `pnpm typecheck`. Esperar un solo pago y una sola devolución por decisión efectiva.
- [ ] Registrar como `feat: quote and reconcile manual evaluation payments`.

### E3.4 — Agendar, completar entrevista y compartir evidencias

**Archivos.** Implementar la cuarta fila del mapa y ampliar `router.ts`.

**Interfaces.** `ScheduleInput` contiene `startsAt: string` en UTC, `timeZone: string` IANA, `meetingUrl?: string` HTTPS y `expectedVersion: number`. `setInterview(env: Env, access: CaseAccess, input: ScheduleInput, key: string): Promise<CommandReceipt>` crea o sustituye una cita vigente. `shareCaseMaterial(env: Env, access: CaseAccess, input: MaterialInput): Promise<CaseMaterialView>` admite PDF de hasta 5 MiB, referencia HTTPS, aporte escrito o copia del CV propio mediante `readOwnedCv(env, userId)`. `readCaseMaterial(env: Env, access: CaseAccess, materialId: string): Promise<Response | null>` exige vínculo al caso y permiso vigente. `withdrawParticipation(env: Env, access: CaseAccess, expectedVersion: number, key: string): Promise<CommandReceipt>` bloquea nuevos accesos del evaluador a materiales y acciones sobre la entrevista.

**HTTP.** Bajo `/api/operaciones/evaluaciones/:caseId`, `POST /entrevista` agenda o cambia la cita, `POST /entrevista/completar` cierra la entrevista y `GET /materiales/:materialId` lee evidencia propia del caso. Bajo `/api/evaluaciones/:caseId/candidato`, `POST /entrevista/reagendar` pide un cambio, `POST /materiales` permite compartir, `GET /materiales/:materialId` lee material propio y `POST /retirar` retira la participación.

- [ ] Escribir `cannotScheduleUnpaidCase`, `rescheduleKeepsOneActiveMeeting`, `candidateCanRequestChange`, `interviewerMustCompleteScheduledInterview`, `sharedCvIsVersionedAndPrivate` y `withdrawalWinsOverUploadFinalization`. Afirmar una cita vigente y el historial anterior, una solicitud de cambio sin reemplazo automático, acceso `404` al objeto desde otra audiencia y ninguna evidencia disponible tras retirar la participación en medio de la carga.
- [ ] Ejecutar `pnpm test tests/evaluations/interviews.test.ts`. Confirmar fallo de los nuevos comportamientos.
- [ ] Implementar una cita vigente por caso, la zona de referencia y estados de solicitud de cambio, cancelación y entrevista completada. Solo se agenda con pago registrado y consentimiento vigente. La persona puede solicitar cambio y el evaluador confirma la nueva cita. Para adjuntos, reservar un registro de carga y una clave R2 de servidor, escribir el objeto y publicar la evidencia mediante una actualización condicional que vuelve a verificar caso, propósito y consentimiento. Un fallo deja el objeto inaccesible y elegible para limpieza. Una copia del CV mantiene su propia referencia y versión del consentimiento. Entregar PDF como adjunto desde el Worker y mantener confidencialidad de enlaces de reunión y objetos R2.
- [ ] Ejecutar `pnpm test tests/evaluations` y `pnpm typecheck`. Verificar las transiciones y que el pago histórico siga visible después de retirar participación.
- [ ] Registrar como `feat: schedule evaluations and share private case evidence`.

### E3.5 — Entregar el informe, seguir resultados y aplicar retención

**Archivos.** Implementar la quinta fila del mapa, ampliar `router.ts` y declarar el trabajo de purga en el `scheduled` compartido al integrar.

**Interfaces.** `ReportDraft` contiene `findings: CriterionFinding[]`, `strengths: string[]`, `uncertainties: string[]`, `recommendation: 'advance' | 'clarify' | 'do_not_advance'` y `reviewableFacts: { factId: string; text: string }[]`. Cada `CriterionFinding` enlaza un `criterionId` inmutable y usa `{ status: 'supported'; rating: 'meets' | 'partially_meets' | 'does_not_meet'; evidence: string }` o `{ status: 'pending'; detail: string }`. `publishReport(env: Env, access: CaseAccess, draft: ReportDraft, expectedVersion: number, key: string): Promise<CommandReceipt>` exige caso abierto, consentimiento vigente, entrevista completada y un hallazgo por criterio. `readPublishedReport(env: Env, access: CaseAccess): Promise<PublishedReport | null>` autoriza a miembros verificados de la empresa correspondiente y audita la apertura. `applyRetention(env: Env, at: Date, enabled: boolean): Promise<RetentionSummary>` selecciona vencidos en lotes. El modo desactivado calcula el alcance sin borrar.

**HTTP.** `PUT /api/operaciones/evaluaciones/:caseId/informe` guarda borrador, `POST /api/operaciones/evaluaciones/:caseId/informe/publicar` publica y `GET /api/empresas/:orgId/evaluaciones/:caseId/informe` lee el publicado. `POST /api/empresas/:orgId/evaluaciones/:caseId/resultados` añade `next_round`, `offer` o `hired`. Bajo `/api/evaluaciones/:caseId/candidato`, `GET /hechos` devuelve hechos revisables y `POST /privacidad` crea una solicitud de corrección o eliminación. El evaluador autorizado opera esas solicitudes bajo `/api/operaciones/evaluaciones/:caseId/privacidad`.

- [ ] Escribir `requiresEverySnapshotCriterion`, `publishOnceAndAuditRead`, `blocksPublicationAfterWithdrawal`, `separatesDraftNotesCandidateFactsAndCompanyReport`, `deniesCrossOrgRead` y `purgesExpiredRecordsWithRetry`. Afirmar `400` con criterios ausentes o repetidos, `409` antes de completar la entrevista o al retirar el consentimiento, una versión publicada y un aviso ante repetición, `404` para empresa ajena e invitado, y conservación de registros vigentes y del mínimo comercial aprobado.
- [ ] Ejecutar `pnpm test tests/evaluations/reports.test.ts`. Confirmar fallo de la validación y los permisos nuevos.
- [ ] Implementar borrador, notas internas y proyección del informe como registros distintos. La entrega marca el caso como `delivered` y notifica a la empresa y al candidato con datos acordes a su audiencia. La empresa puede añadir resultados después de la entrega. La persona puede señalar un hecho concreto y pedir su corrección. Registrar la resolución del operador y conservar la trazabilidad de una rectificación posterior a la entrega. Implementar purga idempotente con valores de 30 días para invitaciones sin respuesta desde su vencimiento, 90 días para materiales desde el cierre y 180 días para informes desde el cierre. Revocar la lectura al vencer y confirmar la eliminación del objeto R2 antes de considerar la purga completa. Registrar métricas de solicitud por origen, aceptación, pago, tiempo hasta entrevista, entrega en fecha y avance usando estados y fechas, sin contenido de entrevista.
- [ ] Ejecutar `pnpm test tests/evaluations` y `pnpm typecheck`. Esperar éxito de permisos, corrección y retención en runtime de Workers.
- [ ] Registrar como `feat: publish and retain scoped evaluation reports`.

### E3.6 — Integrar las tres vistas y verificar el recorrido

**Archivos.** Implementar la última fila del mapa, registrando los routers de UI, API y el cron de retención. Integrar la vista de invitación de E3.2.

**Interfaces.** `/organizaciones/:orgId/evaluaciones/:caseId` muestra gestión empresarial. `/empresas/:orgId/evaluaciones/:caseId` redirige allí, `/evaluaciones/:caseId` muestra la vista de candidato, `/evaluaciones/invitacion/:caseId` abre la invitación y `/operaciones/evaluaciones/:caseId` muestra la vista del evaluador. La página de candidato invitado carga un shell neutro y solicita su DTO desde el navegador al endpoint del caso, dentro de la ruta de la cookie privada. Consumir los endpoints y los recibos de E3.1–E3.5. Conservar la clave de cada acción mientras el intento esté pendiente de confirmación.

- [ ] Escribir Playwright para dos recorridos con correo de prueba. En el registrado, solicitar desde un perfil y responder desde su cuenta. En el externo, invitar, devolver al candidato al caso sin perfil, confirmar, registrar el pago, reprogramar, publicar y registrar avance. Afirmar qué ve cada audiencia y que recuperación tras un fallo de red reutiliza el comando inicial.
- [ ] Ejecutar `pnpm test:e2e tests/e2e/evaluations.spec.ts`. Confirmar fallo por vistas o acciones aún sin cablear.
- [ ] Implementar el acceso desde perfil y vacante, formularios, estado visible, contacto de agenda, acciones de auditoría y resolución de solicitudes de privacidad. Coordinar el piloto con correo transaccional de pruebas y una comprobación móvil desde Cuba. Verificar que cada documento permitido se lea con el rol que corresponde y que el estado represente rechazo, vencimiento, cancelación o entrevista reagendada.
- [ ] Ejecutar `pnpm test tests/evaluations`, `pnpm test:e2e tests/e2e/evaluations.spec.ts`, `pnpm typecheck` y `pnpm build`. Esperar ambos recorridos completos.
- [ ] Registrar como `feat: integrate evaluation journeys for the pilot`.

## Cierre antes de vender

- ElFrontend confirma medios de pago y facturación, fecha objetivo comercial, política de devoluciones y términos que recibe la empresa antes de aprobar. Las propuestas de piloto mantienen el precio por caso y el cobro manual.
- ElFrontend confirma los plazos de retención y los datos mínimos de cobro, devolución y auditoría que deben conservarse. Activar borrado solo después de esa revisión y de comprobar la previsualización de la purga en el ambiente de pruebas.
- Verificar una invitación externa, el reacceso y el correo de cierre desde un móvil en Cuba. El equipo registra método, fecha y resultado de la prueba.
