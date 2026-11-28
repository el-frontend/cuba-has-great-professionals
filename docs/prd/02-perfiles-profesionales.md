# PRD 02 — Acceso y perfiles profesionales

**Resultado.** Un desarrollador puede crear y mantener un perfil con los datos que quiera compartir, aun si pierde conexión durante el proceso. Las empresas verificadas encuentran únicamente los perfiles que activaron su visibilidad.

**Recorrido.** Crear cuenta → acceder y verificar el correo cuando corresponda → guardar un perfil mínimo → añadir proyectos y CV → decidir visibilidad y contacto → revisar la vista que verá una empresa.

| ID | Requisito y criterio de aceptación |
| --- | --- |
| PER-01 | Better Auth permite acceso con Google y con correo y contraseña, verificación por correo y recuperación vía Resend. Una sesión con correo sin verificar no habilita funciones del perfil. Cada persona puede regresar a sus borradores desde otra sesión. |
| PER-02 | Nombre profesional, rol principal y al menos una habilidad permiten publicar el perfil. El editor admite experiencia, nivel, idiomas, disponibilidad, zona horaria, expectativas salariales opcionales, modalidades e interés en reubicarse. Se pueden añadir LinkedIn, GitHub, X, sitio personal y proyectos con URL, contribución, tecnologías y resultado. No se exige subir un CV. |
| PER-03 | El perfil empieza como privado. La persona puede activar visibilidad para empresas verificadas, activar o retirar el permiso de contacto y pausar la visibilidad. Una vez guardado el cambio, las búsquedas y los accesos posteriores aplican inmediatamente los permisos, incluso para perfiles guardados por una empresa. |
| PER-04 | La carga manual acepta un PDF de hasta 5 MiB. Un reemplazo fallido conserva el CV anterior. El titular puede compartir el archivo actual con empresas verificadas mientras su perfil sea visible y puede revocar el permiso en cualquier momento. Un archivo nuevo empieza como privado y queda fuera del portafolio abierto. Un evaluador autorizado puede recibir una copia asociada a un caso si la persona la comparte para esa evaluación. |
| PER-05 | La extracción se solicita de forma explícita. Cada sugerencia contiene una cita breve o referencia a la página de origen. Se puede editar, aceptar o descartar. Un resultado incompleto, un PDF ilegible o un fallo del proveedor deja disponible el editor manual. Los resultados de un archivo sustituido no se pueden aplicar al perfil actual. |
| PER-06 | Cuando el operador comprueba una evidencia, registra la evidencia, quién la revisó, fecha y alcance. La comprobación se muestra a empresas verificadas solo con permiso de la persona y se invalida al editar el dato al que se refiere. |
| PER-07 | El perfil permite reportar un contacto, corregir datos y solicitar eliminación. Al iniciar una eliminación se retira inmediatamente la visibilidad y se revocan nuevos accesos al CV. El panel operativo permite confirmar la limpieza y resolver material compartido previamente en una evaluación. |

## Decisiones del piloto

- Los cambios del formulario usan la versión del borrador del servidor. Después de una desconexión, se puede reintentar el guardado. Si cambió desde otra sesión, se ofrece recuperar y revisar antes de sobrescribir. El CV se reintenta por separado.
- Se propone conservar el CV actual hasta que la persona lo retire, lo reemplace o pida la eliminación. Los objetos desprendidos por reemplazo o eliminación se purgan en un máximo de siete días. Las copias consentidas para una evaluación siguen los plazos del PRD 04.
- La extracción automatizada llega en la fase de IA. El alta, la carga privada y la edición manual tienen que funcionar antes y seguir funcionando con esta función desactivada.
- Se medirán altas verificadas, perfiles que alcanzan el mínimo, perfiles visibles y sugerencias aceptadas, corregidas o descartadas. No se registrará el contenido de archivos en analítica.
