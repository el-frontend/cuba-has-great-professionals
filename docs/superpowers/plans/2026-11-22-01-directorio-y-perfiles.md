# Plan de implementación 01 — Directorio público y perfiles profesionales

> **Para subagentes ejecutores.** Usar `superpowers:subagent-driven-development` para ejecutar las tareas. Cada casilla representa una acción verificable.

**Objetivo.** Publicar y mantener un directorio consultable desde LinkedIn y habilitar perfiles profesionales voluntariamente visibles con CV privado, listos para que empresas verificadas los consulten en la siguiente etapa.

**Arquitectura.** El directorio utiliza fichas publicadas y una cola de aportes separada en D1. El perfil registra versión, visibilidad y permiso de contacto en D1 y guarda el documento PDF en R2. Los módulos comparten la autenticación, auditoría y contratos HTTP de la fundación.

**Stack.** React Router, Hono, Workers, D1 y R2 con Better Auth, Zod, Vitest y Playwright.

**Especificación.** [Diseño aprobado](../specs/2026-11-21-plataforma-talento-cubano-design.md), [PRD 01](../../prd/01-directorio-publico.md), [PRD 02](../../prd/02-perfiles-profesionales.md) y [contratos de fundación](2026-11-22-00-fundacion.md).

## Orden y propiedad

El subagente de directorio toma F1.D1 y F1.D2. El subagente de perfiles toma F1.P1, F1.P2 y F1.P3. Ambos carriles empiezan tras la fundación y trabajan en sus archivos. El integrador monta ambos routers y registra las rutas en `workers/api.ts` y `app/routes.ts`. Integra las limpiezas programadas en `workers/app.ts` tras implementar los servicios. El criterio PER-01 de acceso verificado se apoya en F0.2 y PER-05 se implementa en la etapa de IA.

| Propiedad | Archivos |
| --- | --- |
| Directorio | `workers/modules/directory/{directory,contributions,routes}.ts`, `migrations/0010_directory.sql`, `migrations/0011_directory_contributions.sql`, `app/routes/directory/{list,company,contribute,review}.tsx`, `tests/directory/`, `tests/e2e/directory.spec.ts` |
| Perfiles | `workers/modules/profiles/{profiles,cv,privacy,routes}.ts`, `migrations/0020_profiles.sql`, `migrations/0021_profile_documents.sql`, `migrations/0022_profile_privacy.sql`, `app/routes/profile/{edit,preview,privacy,review}.tsx`, `tests/profiles/`, `tests/e2e/profile.spec.ts` |

## Contratos de la etapa

Las rutas Hono de cada tarea son relativas a `/api`. `directoryRoutes` y `profileRoutes`, ambos `Hono<{ Bindings: Env }>`, se montan en la raíz de la API. Las páginas React Router del directorio usan `/empresas`, `/empresas/:slug`, `/aportar` y `/admin/directorio`. El perfil usa `/perfil`, `/perfil/vista-previa`, `/perfil/privacidad` y `/admin/perfiles`.

- `PublishedCompany` tiene `id`, `slug`, `name`, `countryCode`, `sector`, `siteUrl`, `careersUrl: string | null` y `modalities: PublishedModality[]`. `PublishedModality` tiene `kind: 'remote_cuba' | 'visa_sponsorship'`, `basis: 'declared' | 'prior_hire'`, `sourceUrl: string | null`, `reviewedAt`, `roles: string[]`, `destinationCountries: string[]` y `activeVacancies: { title: string; url: string }[]`. El operador puede citar una fuente confidencial para publicar si aprueba un resumen público revisado. La proyección pública solo lleva fuentes aprobadas.
- La proyección `SearchProfile` de `workers/modules/profiles/profiles.ts` contiene `id`, `displayName`, `primaryRole`, `level: string | null`, `skills: string[]`, `languages: { code: string; level: string }[]`, `availableFrom: string | null` como fecha ISO, `timeZone: string | null` como zona IANA, `modalities: ('remote_cuba' | 'visa_sponsorship')[]` y `contactAllowed: boolean`. Los niveles son `junior`, `mid`, `senior` y `lead`. Incluye `projects: { id: string; name: string; url: string; contribution: string; technologies: string[]; outcome: string }[]`, `evidence: { field: string; value: string; scope: string; verifiedAt: string }[]` y `links: { kind: 'linkedin' | 'github' | 'x' | 'website'; url: string }[]` cuando la persona autoriza esos datos para búsqueda. Los IDs de usuario, emails y CV son de servidor.
- `readSearchableProfile(env, profileId): Promise<SearchProfile | null>` y `readSearchableProfiles(env: Env, profileIds: string[]): Promise<SearchProfile[]>` verifican visibilidad, cuenta activa y ausencia de solicitud de eliminación vigente. La segunda hidrata una página en bloque, mantiene el orden de los IDs recibidos y omite los perfiles que perdieron visibilidad. El módulo consumidor comprueba primero la empresa verificada. La vista `searchable_profile_fields` expone solo las filas visibles y las columnas `profile_id`, `primary_role`, `level`, `skills_json`, `languages_json`, `available_from`, `time_zone` y `modalities_json` normalizadas para comparación. `languages_json` conserva objetos con `code` y `level`, con `code` en minúscula. Se conserva el nombre IANA original para la zona horaria y la fecha ISO `YYYY-MM-DD` para disponibilidad.
- `readProfileContactTarget(env, profileId): Promise<{ userId: string; email: string } | null>` sirve exclusivamente para preparar un mensaje o invitación autorizados. La cuenta tiene que estar activa, con correo verificado, y el perfil visible y con permiso de contacto. El consumidor condiciona la mutación a que las condiciones sigan vigentes al escribir.
- `OwnedCv` tiene `id`, `objectKey`, `version` y `contentType: 'application/pdf'`. `readOwnedCv(env, userId): Promise<OwnedCv | null>` devuelve solo el documento vigente para el dueño activo. El API de perfil devuelve únicamente ID, versión y nombre original validado en la vista del dueño. La evaluación hace su propia copia por caso tras consentimiento y lectura autorizada de la versión que la persona eligió.

## Foco de revisión

| Fallo | Comportamiento esperado y prueba |
| --- | --- |
| Una vacante publicada se vence antes de la revisión de la ficha | Deja de anunciarse en la primera lectura posterior al plazo. La ficha conserva la modalidad y el antecedente. F1.D1. |
| Dos envíos de un aporte se cruzan tras perder conexión | El mismo `submissionId` crea una sola fila y las dos respuestas permiten continuar. F1.D2. |
| Una sesión guarda después de que otra cambió el borrador | La API contesta 409 y el editor conserva cambios locales para comparación. F1.P1. |
| Un PDF reemplazado falla en R2 o su publicación pierde una carrera | Se mantiene el documento anterior o el ganador de la carrera y se limpia el objeto sin referencia. F1.P2. |
| Una empresa intenta ver un perfil pausado desde un resultado guardado | Se vuelve a consultar la proyección y se devuelve un 404. Si se revoca solo el contacto, el perfil sigue visible y el envío se bloquea. F1.P1. |

### F1.D1 — Lectura pública y proyección de fichas

**Archivos.** Crear `workers/modules/directory/{directory,routes}.ts`, `migrations/0010_directory.sql`, `app/routes/directory/{list,company}.tsx`, `tests/directory/public.test.ts` y la primera prueba en `tests/e2e/directory.spec.ts`. Cubre DIR-01, DIR-02, DIR-05 y la vigencia de DIR-06.

**Interfaces.** `readPublishedCompany(env: Env, directoryId: string): Promise<PublishedCompany | null>` y `listPublishedCompanies(env: Env, filters: DirectoryFilters, now: Date): Promise<{ items: PublishedCompany[]; nextCursor: string | null }>` en `directory.ts`. `DirectoryFilters` acepta `countryCode`, `sector`, `kind`, `cursor` y `limit`. El campo `kind` usa las modalidades del contrato. Rutas `GET /directory` y `GET /directory/:slug`.

- [ ] Escribir pruebas que combinen país, sector y modalidad, comprueben `404` para `draft` y `archived`, y afirmen que un correo, una nota y un enlace confidencial no aparecen en la respuesta. Fijar el reloj para comprobar la salida de una vacante a los 30 días desde la revisión o en su expiración anterior. En Playwright, verificar los filtros de la URL y la ficha con un viewport móvil.
- [ ] Ejecutar `pnpm test tests/directory/public.test.ts` y `pnpm test:e2e tests/e2e/directory.spec.ts -g 'filtrar el directorio'`. Esperar fallo por datos y rutas ausentes.
- [ ] Crear `directory_company` con identidad estable, estado `draft`, `published` o `archived` y puntero a su revisión publicada. `directory_revision`, `directory_modality` y `directory_vacancy` guardan el contenido por revisión. La consulta paginada selecciona la revisión disponible al público y forma el DTO con campos permitidos. Derivar vigencia de vacante en cada lectura. Las páginas públicas consultan la misma proyección para SSR. Mostrar enlace de empleo y estados de disposición y contratación previa.
- [ ] Ejecutar `pnpm db:local`, los mismos tests y `pnpm typecheck`. Esperar que las tres condiciones de visibilidad y los filtros funcionen.
- [ ] Registrar como `feat: browse published hiring companies`.

### F1.D2 — Aportes anónimos, moderación y revalidación

**Archivos.** Crear `workers/modules/directory/contributions.ts`, `migrations/0011_directory_contributions.sql`, `app/routes/directory/{contribute,review}.tsx` y `tests/directory/contributions.test.ts`. Ampliar el router y `tests/e2e/directory.spec.ts`. Cubre DIR-03, DIR-04, DIR-05 y la revalidación de DIR-06.

**Interfaces.** `submitContribution(env: Env, input: ContributionInput): Promise<{ id: string }>` recibe `submissionId`, `companyName`, `kind`, `sourceUrl?`, `explanation?` y `followUpEmail?`. `publishDirectoryCompany(env: Env, actor: Actor, companyId: string, revision: number, now: Date): Promise<PublishedCompany>` y `purgeClosedContributionContacts(env: Env, now: Date): Promise<number>`. Rutas `POST /directory/contributions`, `GET /admin/directory/contributions`, y `POST /admin/directory/contributions/:id/resolve` con acción `accept`, `group` o `discard`. `POST /admin/directory/companies` crea borrador, `PATCH /admin/directory/companies/:id` guarda cambios y `POST /admin/directory/companies/:id/status` publica o archiva.

- [ ] Escribir pruebas que envíen el mismo `submissionId` dos veces de forma simultánea y comprueben `202` con el mismo `id` y una sola fila. Probar aporte sin correo, `403` a moderador sin rol de operador, publicación sin revisión rechazada, evidencia agrupada preservada, coincidencia de dominio sin fusión y marca de revalidación al día 91. Guardar un cambio de borrador de una ficha publicada y comprobar que la lectura pública devuelve la revisión anterior hasta publicar el cambio. Probar eliminación del correo a los 30 días del cierre. En Playwright, simular un error de envío y comprobar la recuperación del borrador sin guardar el correo.
- [ ] Ejecutar `pnpm test tests/directory/contributions.test.ts` y `pnpm test:e2e tests/e2e/directory.spec.ts -g 'reintentar un aporte'`. Esperar fallo por cola y formularios ausentes.
- [ ] Implementar cola y formulario con clave UUID estable durante el reintento, fuente o explicación obligatoria y correo opcional. Validar enlaces HTTP(S) y acotar envíos anónimos. El panel requiere `isOperator`, sugiere coincidencias por dominio y guarda los cambios de estado con su historial y revisión esperada. Los aportes conservan su referencia y la limpieza elimina solo el correo vencido. Registrar métricas de envío, incorporación a fichas y clics sin información del aportante.
- [ ] Ejecutar `pnpm test tests/directory`, `pnpm test:e2e tests/e2e/directory.spec.ts` y `pnpm typecheck`. Esperar una sola fila por aporte y ningún dato privado en la ficha.
- [ ] Registrar como `feat: triage anonymous directory contributions`.

### F1.P1 — Borradores profesionales, visibilidad y contacto

**Archivos.** Crear `workers/modules/profiles/{profiles,routes}.ts`, `migrations/0020_profiles.sql`, `app/routes/profile/{edit,preview}.tsx`, `tests/profiles/profile.test.ts` y los casos de edición en `tests/e2e/profile.spec.ts`. Cubre PER-01, PER-02 y PER-03.

**Interfaces.** `readOwnProfile(env: Env, userId: string): Promise<ProfileDraft | null>` y `saveOwnProfile(env: Env, userId: string, revision: number, input: ProfileDraftInput): Promise<ProfileDraft>`. `ProfileDraft` incluye `id`, `revision`, campos editables, `visibility: 'private' | 'visible' | 'paused'` y `contactAllowed`. Un borrador nuevo usa revisión `0`. Exportar `readSearchableProfile`, `readSearchableProfiles` y `readProfileContactTarget` con los contratos de etapa. `GET /me/profile`, `PUT /me/profile` y `GET /me/profile/preview` requieren actor verificado. La previsualización comparte el generador de DTO del buscador y funciona con el perfil en borrador.

- [ ] Escribir pruebas con sesión ausente, verificada y no verificada, primer borrador privado, edición desde dos sesiones con revisión desactualizada y publicación válida con nombre, rol y habilidad sin CV. Probar publicación sin los mínimos, pausa inmediata de un perfil leído antes, y revocación de contacto en un perfil todavía visible. Comprobar que la vista SQL normaliza valores y omite perfiles en pausa, y que la hidratación en bloque descarta una fila pausada desde la última lectura y conserva el orden del resto. Afirmar que las proyecciones omiten campos privados. En Playwright, simular desconexión, reintento y alerta de conflicto con el borrador disponible.
- [ ] Ejecutar `pnpm test tests/profiles/profile.test.ts` y `pnpm test:e2e tests/e2e/profile.spec.ts -g 'recuperar el borrador'`. Esperar fallo por editor y persistencia ausentes.
- [ ] Crear la persistencia con usuario único, revisión monotónica, UUID de perfil y actualización condicional. Aplicar el mismo filtro de visibilidad en la vista SQL y la lectura en bloque. Implementar editor de experiencia, nivel, idiomas, disponibilidad, zona horaria, salarios opcionales, modos de trabajo, reubicación, enlaces y proyectos, con visibilidad y contacto controlados por el dueño. Conservar el borrador local en la sesión de esa cuenta hasta confirmar el guardado y limpiarlo al cerrar sesión. Si hay conflicto, recuperar la revisión actual y permitir comparación antes de reintentar. Registrar altas y cambios de estado sin contenido del perfil.
- [ ] Ejecutar `pnpm test tests/profiles/profile.test.ts`, el test de Playwright de borrador y `pnpm typecheck`. Esperar que cambiar el estado invalide inmediatamente ambas lecturas de acceso en los casos correspondientes.
- [ ] Registrar como `feat: manage searchable professional profiles`.

### F1.P2 — CV PDF privado, reemplazo y limpieza

**Archivos.** Crear `workers/modules/profiles/cv.ts`, `migrations/0021_profile_documents.sql` y `tests/profiles/cv.test.ts`. Ampliar el router, el editor y `tests/e2e/profile.spec.ts`. Cubre PER-04 hasta la cesión de una copia en evaluaciones.

**Interfaces.** Mover la persistencia a `cv.ts` y reexportar `readOwnedCv(env: Env, userId: string): Promise<OwnedCv | null>` desde `profiles.ts`. `replaceCv(env: Env, userId: string, upload: CvUpload): Promise<CvMetadata>` acepta `uploadId`, `expectedVersion`, `fileName`, `contentType` y `body: ReadableStream<Uint8Array>`. `CvMetadata` contiene `id`, `version` y `fileName`. `purgeDetachedProfileCvs(env: Env, now: Date): Promise<number>`. Exponer `PUT /me/profile/cv` con cuerpo PDF y metadatos validados, `GET /me/profile/cv` como adjunto, y `DELETE /me/profile/cv` con versión esperada.

- [ ] Escribir pruebas de máximo `5 * 1024 * 1024` bytes, cabecera PDF y tipo esperado. Afirmar que un PDF por encima del límite, un tipo incorrecto o un guardado R2 fallido conservan la versión anterior. Probar acceso sin sesión o con otro usuario, dos reemplazos desde la misma versión, borrado idempotente, y limpieza que borra solo objetos desprendidos. En Playwright, comprobar reintento separado de la carga sin perder el resto del borrador.
- [ ] Ejecutar `pnpm test tests/profiles/cv.test.ts` y `pnpm test:e2e tests/e2e/profile.spec.ts -g 'reintentar el CV'`. Esperar fallo por carga ausente.
- [ ] Limitar la lectura del cuerpo a 5 MiB aun sin `Content-Length` y comprobar `%PDF-` desde el inicio. Crear en D1 un registro de preparación por `uploadId` y dueño antes de escribir la clave privada aleatoria en R2. Tras guardar, promover la referencia actual solo si la versión vigente coincide y el perfil permite escribir. Mantener las claves sustituidas o perdedoras como removibles. Procesar las claves removibles y las cargas incompletas vencidas en una limpieza programada, con reintento y límite operativo de siete días. Servir solo al dueño con `Cache-Control: private, no-store` y `Content-Disposition: attachment`.
- [ ] Ejecutar `pnpm test tests/profiles/cv.test.ts`, el test de Playwright de CV y `pnpm typecheck`. Esperar que cada reemplazo ganador deje una sola referencia vigente.
- [ ] Registrar como `feat: keep profile CV uploads private and versioned`.

### F1.P3 — Evidencia, correcciones y retiro del perfil

**Archivos.** Crear `workers/modules/profiles/privacy.ts`, `migrations/0022_profile_privacy.sql`, `app/routes/profile/{privacy,review}.tsx` y `tests/profiles/privacy.test.ts`. Ampliar proyección y router de perfiles. Cubre PER-06 y PER-07 con las conexiones posteriores indicadas.

**Interfaces.** `recordProfileEvidence(env: Env, actor: Actor, profileId: string, input: { field: string; value: string; scope: string; profileRevision: number }): Promise<{ id: string }>` y `requestProfileRemoval(env: Env, userId: string, now: Date): Promise<{ id: string }>` en `privacy.ts`. Rutas `POST /admin/profiles/:profileId/evidence`, `PUT /me/profile/evidence/:id/consent`, `POST /me/profile/removal`, `GET /admin/profiles/removals` y `POST /admin/profiles/removals/:id/resolve`. La corrección de datos del perfil reutiliza el editor. El reporte de un contacto se conecta con el hilo y los permisos empresariales al integrar BUS-05.

- [ ] Escribir pruebas de operador autorizado, evidencia sin consentimiento excluida del DTO, publicación de la evidencia tras consentimiento y retiro por cambio del dato revisado. Probar que solicitar eliminación revoca contacto, búsqueda y lectura de CV en la misma mutación, que repetir la solicitud conserva el mismo caso y que la limpieza de perfiles solo elimina objetos registrados como propios del perfil. Al integrar evaluaciones, repetir la prueba con una copia de un caso para comprobar su flujo operativo.
- [ ] Ejecutar `pnpm test tests/profiles/privacy.test.ts`. Esperar fallo por funciones y rutas ausentes.
- [ ] Registrar evidencia con fecha, operador, dato y alcance. Al guardar perfil, invalidar las comprobaciones cuyo dato cambió en el mismo lote de la edición. Al solicitar eliminación, pausar la proyección, retirar contacto y desprender el CV dentro de un lote auditado. Mostrar al operador el progreso del retiro. Al integrar evaluaciones, mostrar los casos con copias consentidas para resolverlos desde su propio flujo.
- [ ] Ejecutar `pnpm test tests/profiles`, `pnpm test:e2e tests/e2e/profile.spec.ts` y `pnpm typecheck`. Esperar que los datos revisados cambien de visibilidad solamente mediante las acciones permitidas.
- [ ] Registrar como `feat: support profile evidence and privacy requests`.

## Cierre de etapa

- [ ] Integrar routers y páginas y ejecutar `pnpm db:local`, `pnpm test`, `pnpm test:e2e`, `pnpm typecheck` y `pnpm build`.
- [ ] Verificar el recorrido móvil directorio → aporte → publicación y cuenta → borrador → CV → vista previa. Probar cancelación de visibilidad y retirada de contacto en la API, con el documento guardado todavía privado.
- [ ] Comprobar que etapas posteriores pueden importar las interfaces públicas de los módulos y que cada respuesta pública usa su proyección, incluidas las páginas con SSR.

## Resultado de la etapa

El directorio, el editor, el CV privado y los paneles de revisión están integrados en el Worker. Pasaron el build, el typecheck y 39 pruebas con SQLite y un doble de R2. Las solicitudes directas al Worker compilado verificaron los recorridos de publicación y retiro y la limpieza programada. El editor también se probó en un DOM simulado. La ejecución de Vitest en Workers y de los 15 casos de Playwright queda pendiente en un entorno que permita abrir los puertos locales.

Las escrituras de un perfil existente pasan `expectedProfileId` junto con `revision` a `saveOwnProfile`. El primer borrador usa revisión cero e ID vacío. Las mutaciones de CV y la solicitud de retiro comprueban `X-Expected-Profile-Id`. Esto protege los perfiles recreados de peticiones pendientes de una pestaña anterior. Las comprobaciones de proyectos quedan vinculadas a su UUID.

La ficha pública incluye `publicSummary` para explicar una comprobación que usa una fuente confidencial. Publicar o archivar desde el panel exige la revisión, el estado y la versión de estado que vio el operador. El cron conserva la referencia del aporte al purgar su correo de seguimiento y elimina los CV desprendidos.
