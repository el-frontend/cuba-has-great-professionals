# PRD 03 — Empresas, vacantes, búsqueda y contacto

**Resultado.** Una empresa encuentra profesionales, entiende la evidencia que encaja con sus requisitos y los contacta directamente. La búsqueda funciona desde el primer piloto con filtros y se amplía con un agente cuando se habilita la IA.

**Recorrido.** Crear organización → pedir verificación → registrar modalidades y una vacante cuando aplique → buscar → revisar perfiles → guardar o contactar. Desde un perfil se puede iniciar una evaluación del PRD 04.

| ID | Requisito y criterio de aceptación |
| --- | --- |
| BUS-01 | El dueño registra nombre, dominio, país, contacto empresarial y modalidades. ElFrontend revisa el dominio y la relación del solicitante con la organización y registra su decisión. Una empresa pendiente o suspendida puede consultar su estado. Solo una empresa verificada puede buscar, contactar o solicitar evaluación. |
| BUS-02 | Una organización tiene un dueño y puede incorporar reclutadores mediante invitación al correo. Ambos pueden buscar y gestionar las vacantes de la propia organización. El dueño administra miembros y aprueba el presupuesto de una evaluación. Cambiar de organización exige comprobar membresía en cada acción. |
| BUS-03 | La vacante incluye título, nivel, responsabilidades, requisitos obligatorios y deseables, idioma, solapamiento horario, presupuesto y moneda, modalidad y destino si hay patrocinio. Se guarda como borrador o activa. Para solicitar evaluación se elige una vacante activa. Las ediciones posteriores no alteran los criterios históricos de un caso. |
| BUS-04 | Los filtros permiten combinar rol, nivel, habilidades, idioma, disponibilidad, zona horaria y modalidad. El resultado señala si cada criterio se cumple, si no coincide o si falta información. Un perfil sin permiso, archivado o pausado queda fuera de la búsqueda y de la vista guardada. Los criterios obligatorios conocidos se aplican antes de ordenar por preferencias. |
| BUS-05 | En un perfil visible, la empresa puede guardar o iniciar una conversación si el profesional permite contacto. La persona ve la identidad empresarial y el mensaje en su área privada y recibe aviso por correo. Puede responder allí, cerrar el contacto, compartir sus datos voluntariamente o reportar abuso. El retiro del permiso impide iniciar contactos nuevos. |
| BUS-06 | El agente traduce una consulta en español o inglés a criterios editables y distingue requisitos de preferencias. Solo busca tras confirmar los criterios. Los resultados y explicaciones se producen con la misma búsqueda autorizada y con evidencia explícita. Datos no declarados quedan por confirmar. Ante fallo del agente, los filtros siguen utilizables. |
| BUS-07 | Las consultas del agente se limitan a datos pertinentes para el puesto. El modelo interpreta texto y devuelve criterios tipados. La aplicación decide el alcance de la búsqueda. Una solicitud de mostrar contactos privados, ignorar permisos o contactar en nombre de la empresa no se convierte en una acción ejecutable. |
| BUS-08 | Desde la ficha de un perfil visible, un miembro de una organización verificada puede descargar el CV que el titular haya compartido con empresas. La descarga comprueba la membresía, la visibilidad y el permiso sobre el archivo actual. |

## Decisiones del piloto

- El primer contacto se limita a un hilo por organización y profesional, con referencia opcional a una vacante. El hilo admite texto y el profesional puede compartir sus datos en la conversación. Un hilo cerrado permanece accesible para las partes autorizadas y queda de solo lectura.
- La búsqueda aplica requisitos explícitos sobre los datos disponibles. Un perfil que tenga datos faltantes para requisitos obligatorios puede aparecer en una sección de coincidencias parciales si no contradice ningún requisito, con el estado a la vista.
- Se miden búsquedas, visitas a perfiles, contactos iniciados y respondidos, uso de consultas en lenguaje natural y conversión hacia evaluación. Se registra el tipo de acción y su resultado, sin conservar el texto de consultas o conversaciones en analítica.
