# Plan de implementación 02 — Empresas, búsqueda y contacto

> **Para subagentes ejecutores.** Usar `superpowers:subagent-driven-development` para ejecutar las tareas. Cada casilla representa una acción verificable.

**Objetivo.** Permitir que una empresa verificada gestione vacantes, encuentre perfiles que dieron su permiso, los guarde y contacte directamente a sus titulares.

**Arquitectura.** Un módulo gestiona organizaciones y vacantes. El buscador aplica criterios en D1 sobre la proyección visible de perfiles y devuelve evidencia estructurada. El contacto mantiene conversaciones privadas y encola el aviso junto con la escritura del mensaje.

**Stack.** React Router, Hono, TypeScript, Zod, D1, Resend, Vitest para Workers y Playwright.

**Especificación.** [PRD 03](../../prd/03-busqueda-y-contacto.md), [diseño aprobado](../specs/2026-11-21-plataforma-talento-cubano-design.md), [vista aprobada de Portafolios](../../diseno/ver-portafolios-detalle.html) y [contratos de fundación](2026-11-22-00-fundacion.md#restricciones-y-contratos-compartidos). La fase 04 implementa BUS-06 y BUS-07.

## Verificación local

La etapa 02 está integrada en la aplicación. Pasaron 86 pruebas de Vitest en Workers con D1 y 16 pruebas de Playwright en Chromium. El recorrido de la etapa registra y verifica una empresa, busca un proyecto con evidencia consentida, lo guarda, intercambia mensajes y comprueba que una pausa del perfil lo retira de Guardados. También pasaron la comprobación de tipos y la compilación. Las pruebas usan credenciales de prueba para las integraciones externas.

## Restricciones y mapa de archivos

- Se requiere una cuenta verificada. El guard comprueba membresía y estado en cada acción, incluidos cambios de empresa y accesos a recursos guardados. El operador entra por sus rutas y su permiso propio.
- Cada módulo valida DTO y devuelve respuestas privadas sin caché. Las mutaciones autorizadas son condicionales a la membresía y al estado vigentes. La búsqueda y el agente comparten la función `searchProfiles`.

| Tarea | Archivos propios |
| --- | --- |
| F2.1 | `workers/modules/companies/{access,organizations,http}.ts`, `migrations/0030_companies.sql`, `app/routes/employer/{organizations,organization,review}.tsx`, `tests/companies/organizations.test.ts` |
| F2.2 | `workers/modules/companies/{vacancies,vacancies-http}.ts`, `migrations/0031_vacancies.sql`, `app/routes/employer/vacancies.tsx`, `tests/companies/vacancies.test.ts` |
| F2.3 | `workers/modules/search/{search,criteria,http}.ts`, `migrations/0032_saved_profiles.sql`, `app/routes/employer/talent.tsx`, `tests/search/search.test.ts` |
| F2.4 | `workers/modules/contact/{threads,http}.ts`, `migrations/0033_contact.sql`, `app/routes/employer/contact-*.tsx`, `tests/contact/threads.test.ts`, `tests/e2e/contact.spec.ts` |

Los routers de cada módulo se montan en `workers/api.ts` y `app/routes.ts` al integrar su lote. F2.2 y F2.3 pueden construirse en paralelo después de F2.1. F2.4 usa ambas interfaces.

La interfaz usa los [componentes de Portafolios](../../diseno/componentes-portafolios.md). Las búsquedas se comparten entre el formulario GET y el endpoint JSON. La ficha seleccionada vive en el parámetro `perfil` de Portafolios. La empresa y el profesional acceden a sus conversaciones desde sus respectivas áreas.

**Cobertura.** F2.1 implementa BUS-01 y BUS-02. F2.2 implementa BUS-03. F2.3 implementa BUS-04. F2.4 implementa BUS-05.

## Foco de revisión

- Un reclutador cambia el `orgId` por el de otra empresa y conserva una respuesta privada sin datos. Prueba en F2.1.
- Una empresa permite patrocinio y omite el país de destino al activar. La API señala el campo y conserva el borrador. Prueba en F2.2.
- Dos páginas con criterios faltantes conservan el orden de coincidencia y nunca incluyen perfiles que contradigan requisitos. Prueba en F2.3.
- Un perfil guardado se pausa antes de volver a abrirlo. La aplicación retira sus datos de la vista y de las respuestas siguientes. Prueba en F2.3.
- Dos solicitudes simultáneas de primer contacto para el mismo profesional mantienen un solo hilo y un solo aviso por mensaje. Prueba en F2.4.

### F2.1 — Organización, verificación y miembros

**Interfaces.** `readCompanyAccess(env: Env, actor: Actor, orgId: string): Promise<CompanyAccess | null>`. Crear una organización mediante `POST /api/empresas`, leerla con `GET /api/empresas/:orgId`, invitar mediante `POST /api/empresas/:orgId/miembros/invitaciones` y aceptar mediante `POST /api/empresas/invitaciones/:inviteId/aceptar`. La revisión se hace en `PATCH /api/operaciones/empresas/:orgId/estado`. La ficha pública se vincula mediante `readPublishedCompany` solo desde operación.

- [ ] En `organizations.test.ts`, probar creación con dueño y estado `pending`, acceso desde otra organización → `null` y HTTP 404, acción de búsqueda desde estado `pending` → 403, revisión de operador → `verified`, suspensión → acceso de búsqueda revocado, e invitación que solo puede aceptar una cuenta verificada con el mismo correo y antes del vencimiento. Probar que un reclutador no puede invitar ni retirar miembros y que el dueño conserva su rol al repetir la acción.
- [ ] Ejecutar `pnpm test tests/companies/organizations.test.ts` y esperar fallo por módulo ausente.
- [ ] Implementar el módulo con tablas `organization`, `organization_member`, `organization_invite` y revisión auditada. La invitación expira en siete días y la aceptación se aplica una sola vez conservando el rol de miembro existente. La organización guarda dominio, país, contacto empresarial y condiciones de remoto o patrocinio, cada una con estado `pending` o `confirmed`. Documentar entrada del operador en el panel y mostrar el motivo de revisión solo a miembros autorizados.
- [ ] Ejecutar `pnpm test tests/companies/organizations.test.ts` y esperar que pasen cambios de estado, permisos y aceptación de invitación, incluidos los casos de otro tenant.
- [ ] Registrar como `feat: onboard and verify employer organizations`.

### F2.2 — Vacantes y contrato de evaluación

**Interfaces.** `readActiveVacancy(env: Env, orgId: string, vacancyId: string): Promise<VacancySnapshot | null>` en `companies/vacancies.ts`. `VacancySnapshot` contiene `id`, `title`, `level`, `responsibilities`, `required: string[]`, `preferred: string[]`, `language`, `overlapHours`, `budgetMinMinor`, `budgetMaxMinor`, `currency`, `modality` y `visaDestination`. Servir listado y creación en `GET|POST /api/empresas/:orgId/vacantes`, edición y cambio de estado en `PATCH /api/empresas/:orgId/vacantes/:vacancyId`.

- [ ] En `vacancies.test.ts`, crear un borrador sin destino y comprobar que activar `visa_sponsorship` sin destino → 400 y conserva borrador. Comprobar que una vacante activa ajena o un borrador retornan `null`, y que una vacante válida devuelve todos los campos de snapshot. Añadir que un rango de presupuesto invertido no se guarda y que un PATCH de versión anterior devuelve 409.
- [ ] Ejecutar `pnpm test tests/companies/vacancies.test.ts` y esperar fallo por rutas y contrato ausentes.
- [ ] Implementar `vacancy` con pertenencia a organización, revisión, `draft` y `active`. Proteger cada mutación, conservar requisitos ordenados, exigir moneda y rango válidos en una activa, destino para patrocinio y un valor de solapamiento de 0 a 24 horas. Usar `readActiveVacancy` como lectura fresca para que la fase 03 congele su propia copia al crear un caso.
- [ ] Ejecutar `pnpm test tests/companies/vacancies.test.ts` y comprobar activación válida y rechazo de las operaciones inválidas.
- [ ] Registrar como `feat: add scoped company vacancies`.

### F2.3 — Filtros, explicación y perfiles guardados

**Interfaces.** Exportar `searchProfiles(env: Env, access: CompanyAccess, criteria: SearchCriteria, page: SearchPage): Promise<SearchResults>` desde `search/search.ts` y `searchCriteriaSchema` desde `search/criteria.ts`. Usar los contratos compartidos de la fase 00. `SearchCriterion.value` es un `string` normalizado. Para `modality` usar `remote_cuba|visa_sponsorship`, para `available_by` fecha `YYYY-MM-DD`, para `language` un código de idioma normalizado y para `time_zone` un ID IANA. El nivel usa los valores normalizados de perfiles. `SearchResults` usa un cursor opaco ligado a criterios y página, así como listas `complete` y `partial`. Hono sirve `POST /api/empresas/:orgId/talento/buscar`, `GET /api/empresas/:orgId/talento/:profileId`, `GET|POST /api/empresas/:orgId/guardados` y `DELETE /api/empresas/:orgId/guardados/:profileId`.

- [ ] En `search.test.ts`, combinar React, nivel `senior` e inglés obligatorios y disponibilidad deseable. Verificar que un perfil que declara los tres criterios aparece en `complete`, que uno con inglés sin declarar aparece en `partial` y que un perfil que declaró nivel `junior` se excluye. Un perfil que cumple más preferencias aparece primero dentro de su grupo y los empates se ordenan por ID. Verificar páginas sin duplicados con el mismo conjunto de datos, cursor inválido → 400, perfil guardado pausado → sin datos visibles y empresa suspendida → 403.
- [ ] Ejecutar `pnpm test tests/search/search.test.ts` y confirmar fallo por búsqueda ausente.
- [ ] Implementar esquema Zod y filtro SQL parametrizado contra `searchable_profile_fields`. Calcular en SQL grupo, número de preferencias cumplidas y cursor por grupo, puntuación e ID antes de hidratar con `readSearchableProfiles`. Revalidar visibilidad al devolver la página. Conservar el cursor de avance aunque se revoquen todos los perfiles de la página. Una fecha posterior, un nivel o zona distintos y una modalidad excluida de las expresamente habilitadas se explican como `mismatch`. Una habilidad o un idioma ausente se explica como `unknown`. Acotar a 20 resultados por página como valor predeterminado y 50 como máximo. Guardar la relación de manera idempotente con clave única de organización y perfil.
- [ ] Ejecutar `pnpm test tests/search/search.test.ts` y comprobar permisos, orden, explicación, guardado y paginación.
- [ ] Registrar como `feat: search and save visible talent profiles`.

### F2.4 — Contacto directo y moderación

**Interfaces.** `startThread(env: Env, access: CompanyAccess, input: StartThreadInput): Promise<ThreadSummary>` en `contact/threads.ts`. `StartThreadInput` contiene `profileId`, `vacancyId?: string`, `body` y `requestId`. Consume `readProfileContactTarget` y `readActiveVacancy`. Usar `/api/empresas/:orgId/contactos` para la empresa, `/api/talento/contactos` para el profesional y `/api/operaciones/reportes-contacto` para moderación.

- [ ] En `threads.test.ts`, crear el mismo contacto en paralelo con igual `requestId` y comprobar un hilo, un mensaje y un evento de correo. Con permiso de contacto retirado, una empresa nueva recibe 404 al intentar contacto. Verificar que un tercero no lee el hilo y que una respuesta en hilo cerrado recibe 409. En `contact.spec.ts`, enviar un primer mensaje desde una empresa verificada, responder como profesional y cerrar el hilo.
- [ ] Ejecutar `pnpm test tests/contact/threads.test.ts` y esperar fallo por operaciones ausentes.
- [ ] Implementar las tablas de hilos, mensajes y reportes. Un hilo por organización y perfil. Admitir solo texto, de 1 a 2000 caracteres, y volver a comprobar permiso de contacto para iniciar. Guardar el mensaje y su aviso de correo mínimo en un lote. Aplicar un límite piloto de 10 nuevos contactos por organización y día y permitir a operación revisar reportes y suspender la empresa. El aviso no contiene el cuerpo del mensaje ni datos de contacto del profesional. Los avisos se limitan a uno cada 15 minutos por hilo y dirección. Las respuestas guardadas quedan disponibles en la conversación.
- [ ] Ejecutar `pnpm test tests/companies tests/search tests/contact` y `pnpm test:e2e tests/e2e/contact.spec.ts`. Esperar flujo autoservicio y rechazos por permisos aprobados.
- [ ] Registrar como `feat: enable direct consent-based employer contact`.
