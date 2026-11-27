# PRD 05 — Revisión y aprobación de referencias del directorio

**Estado.** Propuesta para implementación.

**Resultado.** Los visitantes de `/empresas` pueden consultar referencias de contratación que un operador de ElFrontend revisó y aprobó. Cualquier persona puede enviar una referencia nueva o una corrección desde `/aportar`.

**Alcance.** «Referencia» significa aquí un aporte sobre trabajo remoto desde Cuba o patrocinio de visa en el directorio de empresas. La verificación de organizaciones y las comprobaciones de experiencia de un profesional tienen sus propios flujos.

## Punto de partida

El directorio ya recibe aportes en estado pendiente. Desde `/admin/directorio`, un operador puede incorporar, agrupar o descartar un aporte, editar un borrador y publicar una revisión de la ficha. La vista pública lee la revisión publicada. Este PRD añade un paso de verificación explícito al aprobar una referencia y vincula la evidencia aprobada con la revisión de la ficha que puede publicarse. [PRD 01](01-directorio-publico.md) · [Moderación actual](../../workers/modules/directory/contributions.ts)

## Recorrido

1. La persona envía la referencia y ve «Recibimos tu aporte. Está pendiente de revisión».
2. El operador abre **Mi cuenta → Administración → Referencias**. La cola abre en pendientes y permite filtrar por modalidad y estado, buscar por empresa y consultar decisiones previas.
3. En el detalle, el operador ve el aporte original, las posibles coincidencias, la última versión pública y un borrador editable. Comprueba la fuente y el alcance de la afirmación.
4. Puede **Aprobar e incorporar al borrador**, **Agrupar con otro aporte** o **Descartar**. El panel confirma la decisión y muestra quién la tomó y cuándo.
5. Cuando el borrador está listo, el operador ve una vista previa pública y pulsa **Publicar revisión**. La ficha nueva aparece en el directorio o sustituye la versión anterior en su misma URL.

| Estado del aporte | Regla |
| --- | --- |
| Pendiente | Permanece en la cola hasta que un operador tome una decisión. |
| Aprobado e incorporado | La referencia verificada queda vinculada a la revisión del borrador. La ficha aún requiere la acción de publicación. |
| Agrupado | Conserva su ID y contenido original y apunta a un aporte principal. Su evidencia requiere revisión antes de utilizarse. |
| Descartado | Sale de la cola de pendientes con motivo registrado. Si llega evidencia nueva, se registra un aporte nuevo. |

## Requisitos y criterios de aceptación

| ID | Requisito y criterio de aceptación |
| --- | --- |
| REF-01 | Una persona sin sesión puede enviar empresa, modalidad y enlace o explicación, con correo opcional. Dado un envío válido, se crea exactamente un aporte pendiente aunque se repita la solicitud con el mismo identificador. El envío no aparece en el directorio, sus filtros ni su API pública. |
| REF-02 | El rol de administrador de moderación reutiliza el permiso de operador de plataforma con cuenta activa y correo verificado. La cuenta ve las colas autorizadas. Una sesión ausente o una cuenta ordinaria no puede leer los aportes, abrir vistas previas privadas ni publicar mediante las rutas web o la API. Revocar el rol bloquea la siguiente acción de una pestaña que ya estaba abierta. |
| REF-03 | Para aprobar, el operador registra la fuente comprobada, la fecha efectiva de revisión, la modalidad y el tipo de evidencia: disposición declarada o antecedente de contratación. En patrocinio indica al menos un país de destino. Una explicación aportada puede orientar la búsqueda de una fuente. Si no se puede comprobar la afirmación, el aporte permanece pendiente o se descarta con motivo. |
| REF-04 | El operador selecciona o crea la ficha y confirma la incorporación a una revisión del borrador. Se registra el vínculo entre el aporte, la modalidad y esa revisión. Si el equipo editorial crea una ficha directamente, registra y aprueba la evidencia con los mismos campos antes de publicar. Agrupar exige elegir un aporte principal válido y descartar exige un motivo. |
| REF-05 | La publicación verifica en el servidor que cada modalidad de la revisión tiene evidencia aprobada aplicable. Si se cambia la fuente, la afirmación, el tipo de evidencia o el país de destino, la modalidad necesita una nueva verificación. Una modalidad sin cambios puede conservar su aprobación si el vínculo con su evidencia es comprobable. Guardar el borrador conserva la versión pública anterior. |
| REF-06 | La vista previa usa la misma selección de campos que el directorio y su API. La fuente se muestra si el operador la marcó como pública. Para una fuente confidencial se exige un resumen público revisado. El correo del informante, las explicaciones originales y las notas internas permanecen en el área de administración. Se conserva la purga del correo de seguimiento a los 30 días de cerrar el aporte. |
| REF-07 | Cada decisión registra operador, fecha, acción, motivo cuando aplica, aporte y revisión afectados. Si dos operadores resuelven el mismo aporte o publican desde una revisión obsoleta, solo se guarda la primera decisión válida. La otra pantalla indica que debe actualizarse. La decisión, su historial y el cambio de publicación se guardan de forma consistente ante reintentos. |
| REF-08 | El operador puede retirar una ficha publicada con motivo. Al confirmar se retira del directorio, los filtros y la API, y su URL pública responde 404. Se conserva el historial de la decisión. Una nueva publicación exige una revisión con evidencia vigente y confirmación del operador. |

## Activación y seguimiento

- Mantener visibles las revisiones publicadas que ya cuentan con historial de publicación por un operador. Identificar por separado los registros cuyo historial o evidencia requiera revisión. Las publicaciones nuevas y las actualizaciones pasan por las reglas de este PRD.
- Reutilizar las colas, el historial y las reglas de revalidación y vencimiento del [PRD 01](01-directorio-publico.md). Probar el flujo completo desde un envío anónimo hasta la ficha pública, el bloqueo de una actualización con evidencia pendiente y el retiro de una ficha ya publicada.
- Medir aportes pendientes, antigüedad del pendiente más antiguo, tiempo hasta la primera decisión y conversión a fichas publicadas. Registrar el estado y las fechas en analítica, con fuentes y correos reservados al expediente.
