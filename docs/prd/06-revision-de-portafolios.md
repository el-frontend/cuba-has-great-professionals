# PRD 06 — Revisión y publicación de portafolios

**Estado.** Propuesta para implementación.

**Resultado.** Un profesional puede preparar su portafolio, decidir qué comparte y solicitar su publicación. Tras la aprobación de un operador de ElFrontend, cualquier persona puede ver la versión aprobada sin iniciar sesión.

**Alcance.** La decisión de publicación se aplica a la portada, la galería, el contador de perfiles públicos y la ficha abierta. La búsqueda y el contacto de empresas verificadas se rigen por el [PRD 03](03-busqueda-y-contacto.md). El CV y las comprobaciones profesionales consentidas se gestionan en el [PRD 02](02-perfiles-profesionales.md).

## Punto de partida

Hoy el guardado del perfil puede activar la publicación con `publishPublic`. La galería y la ficha leen los datos actuales del perfil. `/admin/perfiles` gestiona comprobaciones y solicitudes de eliminación. Este PRD añade una cola de publicación, una copia de la versión enviada para revisión y una referencia a la versión aprobada que usa la web abierta. [Guardado actual](../../workers/modules/profiles/profiles.ts) · [Lectura pública](../../workers/modules/profiles/public-portfolios.ts)

## Recorrido de la persona

1. En **Mi perfil → Portafolio público**, guarda un borrador y abre **Vista previa pública**. La vista previa es privada y usa los campos que se compartirían al aprobarse.
2. Pulsa **Enviar a revisión** y confirma qué proyectos y enlaces quiere compartir. Puede ver cuándo se envió la solicitud y su estado.
3. Al aprobarse, aparece **Ver mi portafolio público**. Si el operador pide cambios o rechaza la solicitud, la persona ve el motivo y puede preparar una nueva versión.
4. Para actualizar un portafolio, edita el borrador y vuelve a enviarlo. Puede retirar la ficha abierta en cualquier momento.

## Recorrido de administración

1. Desde **Mi cuenta → Administración → Portafolios**, el operador abre la bandeja propuesta `/admin/portafolios`. La lista muestra nombre profesional, fecha de envío, estado y si se trata de un alta o de una actualización. Se puede buscar por nombre y filtrar por estado.
2. Al abrir una solicitud, ve la copia exacta enviada y, para actualizaciones, las diferencias con la versión publicada. La revisión comprueba que el contenido esté completo, que las URLs sean válidas, que la contribución esté descrita en los proyectos compartidos y que no se expongan datos personales ajenos o contenido claramente engañoso.
3. Puede **Aprobar y publicar**, **Solicitar cambios** o **Rechazar**. Las dos últimas acciones exigen un motivo visible para el titular. La revisión editorial no certifica experiencia ni autoría.
4. Para una ficha ya abierta, el operador puede **Retirar publicación** con motivo, conservando el historial de las decisiones.

| Estado de la solicitud | Efecto |
| --- | --- |
| Borrador | La persona puede editar y previsualizar. La versión preparada aún no entra en la cola. |
| En revisión | La versión enviada espera decisión. Si hay una versión aprobada anterior, sigue disponible mientras tenga permiso de publicación. |
| Cambios solicitados | El titular ve qué corregir y puede enviar una nueva versión. |
| Rechazada | La solicitud se cierra y el titular ve el motivo. Puede presentar una nueva versión. |
| Aprobada | La versión revisada pasa a ser la publicación vigente y obtiene una fecha de publicación. |
| Retirada o sustituida | La solicitud sale de la cola activa y deja de ser elegible para aprobación. El historial indica quién la retiró o qué versión la sustituyó. |

El estado de la solicitud y la visibilidad pública se muestran por separado. Ejemplo para una actualización en curso: **Publicado · Actualización en revisión**.

## Requisitos y criterios de aceptación

| ID | Requisito y criterio de aceptación |
| --- | --- |
| POR-01 | Guardar ediciones del perfil actualiza el borrador. Enviar a revisión exige una cuenta verificada, perfil visible, consentimiento explícito y el mínimo actual de nombre profesional, rol y una habilidad. Los proyectos y enlaces son opcionales. Un envío repetido de la misma versión pendiente genera una sola solicitud. |
| POR-02 | Cada envío conserva una copia exacta de los campos públicos consentidos, con ID, fecha y revisión de origen. Un cambio posterior en los campos públicos sustituye la solicitud pendiente y pide al titular reenviar desde el borrador actualizado. Una edición de datos privados, como la expectativa salarial, no invalida la revisión. |
| POR-03 | Solo un operador de plataforma con cuenta activa y correo verificado puede consultar la cola, revisar una versión o decidir. El titular puede consultar su propio estado y sus motivos. La comprobación de permisos se ejecuta en el servidor para la interfaz y la API. Una cuenta ordinaria no puede aprobar ni consultar el expediente de otro titular. |
| POR-04 | **Aprobar y publicar** comprueba que la solicitud y el permiso sigan vigentes. Guarda una sola decisión, publica esa versión exacta y deja trazabilidad de operador, fecha, revisión y motivo cuando aplica. Si dos operadores deciden a la vez, o el titular cambió o retiró la solicitud, la acción obsoleta no publica y pide recargar el expediente. |
| POR-05 | Antes de la primera aprobación, el portafolio no aparece en la portada, galería ni contador y el enlace público responde 404. Tras aprobar, aparece en las superficies públicas y se abre sin cuenta. Las consultas leen únicamente los campos de la versión aprobada que sigan autorizados. La ficha pública excluye el CV, correos, datos privados y notas de moderación. |
| POR-06 | Guardar o rechazar una actualización conserva la versión pública anterior, si sigue autorizada. Aprobar la actualización sustituye esa versión en la misma URL. El orden de **Portafolios recientes** usa la fecha de la última publicación aprobada, no la fecha en que se guardó un borrador. |
| POR-07 | Si el titular retira su portafolio, pausa u oculta el perfil o solicita su eliminación, la ficha deja de estar disponible inmediatamente, desaparece de listas y métricas y se cancela cualquier solicitud activa. Quitar un proyecto o enlace publicado, o desactivar su permiso de publicación, oculta de inmediato el contenido afectado. Para volver a publicar una ficha o un elemento retirado se requiere un nuevo envío y aprobación. El operador también puede retirar una ficha completa con motivo registrado. |
| POR-08 | El estado y el motivo de cada decisión aparecen en el área privada del titular. La cola y las vistas previas de moderación excluyen el CV y la información privada que el operador no necesita para esta revisión. El historial registra ID de solicitud, resultado, versión y fecha. Al eliminar el perfil, el contenido de borradores y copias de revisión se trata con el mismo proceso de eliminación del perfil. |
| POR-09 | El guardado antiguo con `publishPublic: true` no puede activar la publicación, incluso si se envía directamente a la API. El servidor distingue guardar, solicitar revisión y retirar. Deben pasar pruebas de alta, rechazo, corrección, aprobación, actualización pendiente, retiro, concurrencia y acceso a una URL por alguien sin sesión. |

## Activación y seguimiento

- Identificar los portafolios públicos existentes y preparar su versión para la cola de transición con el consentimiento vigente. Revisarlos antes del corte cuando sea posible. Al activar el requisito, los que sigan pendientes salen temporalmente de la web abierta y conservan su URL para cuando se aprueben. La activación no genera aprobaciones automáticas.
- Activar en conjunto la cola, las acciones de titular y operador y la lectura de versiones aprobadas en portada, galería, ficha y contador. Validar los resultados con portafolios pendientes, aprobados y retirados, además de cambios de permisos, antes de activar en producción.
- Medir solicitudes en cola y su antigüedad, tiempo hasta decisión, aprobaciones, solicitudes de cambios y retiros. La señal principal es que cada portafolio disponible al público corresponda a una aprobación registrada.
