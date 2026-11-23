# PRD 01 — Directorio público de empresas

**Resultado.** Un profesional que llega desde LinkedIn puede encontrar empresas relevantes, entender qué se sabe de su contratación y consultar sus canales oficiales. Cualquier persona puede aportar una referencia sin registrarse.

**Recorrido.** Visitar `/empresas` → filtrar → abrir una ficha → consultar la fuente o el enlace de empleo. Para aportar, abrir `/aportar` → enviar → recibir confirmación. ElFrontend revisa el aporte y decide si crea, actualiza o archiva una ficha.

| ID | Requisito y criterio de aceptación |
| --- | --- |
| DIR-01 | La lista y las fichas publicadas son accesibles sin cuenta. Se puede combinar país de la empresa, sector y modalidad `remote_cuba` o `visa_sponsorship`. Una ficha archivada desaparece de la lista y su URL responde 404. Los filtros quedan en la URL y funcionan desde móvil. |
| DIR-02 | Una ficha indica nombre, país, sector, sitio y enlace de empleo cuando existe. Cada modalidad registra fuente, fecha de revisión, roles relacionados y destino si hay patrocinio. Distinguir disposición declarada de antecedente de contratación. Una vacante activa requiere un puesto, un enlace y validación separada. |
| DIR-03 | El formulario admite nombre de empresa, modalidad y una referencia o explicación. El correo de seguimiento es opcional. Intenta conservar el borrador local ante errores, sin guardar el correo opcional en el navegador. Reintentar el mismo envío no genera un segundo aporte. |
| DIR-04 | En el panel, un operador puede abrir la cola, agrupar aportes, crear o actualizar una ficha en borrador, publicar y archivar. Se preserva la procedencia de cada aporte. Se muestra al operador la fecha de revisión y si hay una coincidencia de dominio, sin fusionar automáticamente empresas del mismo dominio. |
| DIR-05 | El DTO y la página pública exponen solo material aprobado para publicar. Un correo del informante, nota de moderación o referencia confidencial no aparece en ninguna respuesta pública. Los cambios de publicación quedan en el historial del operador. |
| DIR-06 | Cada publicación requiere fuente revisada y fecha. El panel marca para revalidación registros con más de 90 días desde su última revisión. Las vacantes enlazadas dejan de presentarse como activas al llegar a su vencimiento o a 30 días sin reconfirmación, lo que ocurra primero. |

## Decisiones del piloto

- Las fases de una ficha son `draft`, `published` y `archived`. Un aporte se puede aceptar, agrupar o descartar con una nota del operador.
- La verificación de una cuenta de empresa se gestiona en el PRD 03. Vincular una cuenta y una ficha es una operación del equipo de ElFrontend.
- El correo opcional del aporte se elimina a los 30 días de cerrada la revisión. La evidencia que se conserva debe excluirlo.
- Se medirán envíos válidos, porcentaje de aportes que se convierten en fichas o actualizaciones y clics a páginas oficiales de empleo. El directorio prioriza información pública y páginas livianas.
