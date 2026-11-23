# Hoja de ruta de ElFrontend Talento

La primera entrega permite publicar el directorio y recibir perfiles. La siguiente abre el buscador a empresas verificadas. El cobro empieza con las evaluaciones de una persona para una vacante, a partir de un perfil de ElFrontend o de una invitación por correo. La IA se apoya en los permisos y los filtros que ya funcionan en el producto.

## PRD

| Documento | Alcance |
| --- | --- |
| [01 — Directorio público](../../prd/01-directorio-publico.md) | Aportes anónimos, fichas, verificación editorial y vigencia |
| [02 — Perfiles profesionales](../../prd/02-perfiles-profesionales.md) | Cuenta, visibilidad, proyectos, CV y extracción revisable |
| [03 — Búsqueda y contacto](../../prd/03-busqueda-y-contacto.md) | Organizaciones, vacantes, filtros, contacto directo y agente de IA |
| [04 — Evaluaciones pagadas](../../prd/04-evaluaciones-pagadas.md) | Casos internos y externos, consentimiento, cobro manual, entrevistas e informes |

## Implementación por etapas

| Etapa | Depende de | Responsabilidad de los subagentes | Entrega verificable |
| --- | --- | --- | --- |
| [00 — Fundación](2026-11-22-00-fundacion.md) | Diseño aprobado | Base y pruebas de arranque. Identidad y correo se trabajan tras fijar los contratos del Worker y se integran en ese orden. | Aplicación local con SSR, API, autenticación y correo transaccional simulado. |
| [01 — Directorio y perfiles](2026-11-22-01-directorio-y-perfiles.md) | 00 | Un subagente posee directorio y moderación. Otro posee perfil, CV privado y evidencia autorizada. | Un aporte puede publicarse. Un profesional puede completar su perfil y controlar la visibilidad. |
| [02 — Empresas y búsqueda](2026-11-22-02-empresas-y-busqueda.md) | 01 | Organización y permisos primero. Vacantes y búsqueda pueden avanzar en paralelo. Contacto integra sus contratos. | Una empresa verificada puede encontrar y contactar a un profesional sin contratar la evaluación. |
| [03 — Evaluaciones pagadas](2026-11-22-03-evaluaciones-pagadas.md) | 02 | Casos e identidad del invitado primero. Cobro, agenda e informe se integran sobre esas guardas según las dependencias del plan. | Ambos orígenes llegan a un informe con pago manual registrado y acceso limitado al caso. |
| [04 — IA](2026-11-22-04-ia.md) | 02 | Un subagente implementa el adaptador compartido. Después se pueden construir la extracción del CV y el agente de búsqueda en paralelo. | Un profesional puede revisar sugerencias del CV. Una empresa puede convertir una consulta en criterios y confirmar la búsqueda. |
| [05 — Piloto](2026-11-22-05-piloto.md) | 03 para piloto con filtros, 04 para activar IA | Pruebas integradas, métricas y preparación operativa. La coordinación conserva un solo registro de rutas y configuración al integrar. | Los recorridos pasan localmente y el equipo registra la prueba de acceso real desde Cuba antes de abrir el piloto. |

Los planes 03 y 04 pueden avanzar en paralelo después de la etapa 02 con archivos propios. La validación básica del piloto puede empezar al terminar evaluaciones y habilitar IA cuando pase su propia validación.

## Revisión visual

Antes de implementar pantallas nuevas se presenta su diseño navegable para revisión. La revisión muestra cómo se pasa de una pantalla a otra, qué ve cada usuario y cómo se usan los recorridos en móvil. La implementación de la etapa 02 empieza después de aprobar el diseño de empresas, búsqueda y contacto.

## Coordinación de la ejecución

1. El coordinador asigna a cada subagente una tarea con archivos, dependencias y pruebas del plan. Cada implementador trabaja en su área y entrega un cambio revisable.
2. Cada lote se revisa por criterios del PRD y luego por calidad técnica. El coordinador integra las rutas y la configuración que compartan los lotes, comprueba migraciones y ejecuta las pruebas integradas.
3. Si una tarea cambia una interfaz, se actualiza el contrato antes de iniciar los lotes que lo consuman. Se conserva la granularidad de commits indicada en cada plan cuando se inicialice el repositorio.

## Supuestos que afectan al piloto

- D1 y R2 privado son las opciones de persistencia propuestas. El Worker sirve interfaz y API en el mismo origen. Los documentos de las evaluaciones llevan permisos de caso.
- El cobro empieza con factura y registro manual por evaluación. La oficina de ElFrontend fija importe y plazo por caso. La tarifa, los medios de pago, las devoluciones y los plazos de conservación se confirman antes de ofrecer el servicio a clientes del piloto.
- El buscador usa la información autorizada del perfil. El agente traduce una consulta a criterios y muestra qué datos faltan. La recomendación pagada sale de la entrevista y de la revisión humana.
- La experiencia de candidato externo empieza con una invitación de correo. La publicación de un perfil es voluntaria. El equipo verificará la recepción de correo y la carga de CV desde Cuba en un entorno de pruebas.
