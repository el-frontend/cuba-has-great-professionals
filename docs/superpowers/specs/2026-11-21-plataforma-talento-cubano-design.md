# Diseño funcional de la plataforma de talento cubano de ElFrontend

**Diseño aprobado para elaborar los PRD y planes de implementación**

## Objetivo

Ayudar a las empresas a encontrar y contactar a profesionales cubanos, y ofrecerles una evaluación cuando quieran comprobar si una persona encaja con una vacante. ElFrontend cobra a la empresa por revisar la evidencia, entrevistar al profesional y entregar una recomendación. La empresa decide cómo seguir con la contratación.

El directorio público responde a la iniciativa de LinkedIn. Permite a los profesionales encontrar empresas que contratan desde Cuba o patrocinan visas. Las empresas firmarán sus propios contratos con los profesionales y se encargarán de las gestiones de pago, contratación y patrocinio que correspondan.

## Modelo del servicio

- **Búsqueda gestionada por ElFrontend.** La empresa delega la búsqueda y la evaluación. Cada proceso de descubrimiento consume tiempo del equipo de ElFrontend.
- **Búsqueda en autoservicio y evaluación opcional.** La empresa busca y contacta por su cuenta. Puede pedir una evaluación de un perfil que encontró en ElFrontend o invitar a una persona externa. ElFrontend interviene cuando la empresa solicita la evaluación. Este es el modelo acordado.

Para un candidato externo, crear una cuenta completa facilita que construya un perfil reutilizable y añade pasos antes de aceptar la evaluación. La propuesta es que pueda acceder directamente a su evaluación mediante una invitación por correo y crear un perfil después si quiere aparecer en las búsquedas.

## Directorio público de empresas

- El público puede consultar empresas por país, sector y modalidad, y ver sus enlaces de empleo, los roles que buscan, el destino del patrocinio si corresponde y la fecha de revisión. Una experiencia anterior de contratación y una vacante abierta tienen estados propios.
- El formulario enlazado desde la publicación de LinkedIn acepta aportes anónimos. Puede incluir empresa, fuente, tipo de oportunidad y correo de seguimiento opcional. El equipo de ElFrontend revisa aportes, unifica duplicados, publica fichas y actualiza o archiva las que pierdan vigencia. El correo del informante es de uso interno.
- Una ficha pública puede existir a partir de un aporte revisado. Una cuenta empresarial verificada requiere su propia comprobación, incluso si la empresa ya tiene ficha en el directorio.

## Registro y perfil del profesional

- El profesional puede crear una cuenta con Google o con correo y contraseña, verificar su correo y recuperar el acceso. Puede completar el perfil en varias sesiones.
- El perfil recoge roles, experiencia, habilidades, idiomas, disponibilidad, zona horaria, expectativas salariales opcionales, modalidades de trabajo e interés en reubicarse. Acepta un CV y enlaces de LinkedIn, GitHub, X, sitio personal y proyectos. Para un proyecto se puede detallar el aporte personal, las tecnologías y el resultado.
- La extracción del CV sugiere datos editables. El profesional revisa las sugerencias antes de incorporarlas al perfil. El archivo queda privado y compartirlo requiere una autorización específica.
- La visibilidad en las búsquedas es voluntaria y se limita a empresas verificadas. El profesional puede editar el perfil, pausar su aparición o retirar el permiso de contacto. El contacto puede empezar mediante un mensaje desde la plataforma que llega por correo, con la opción de compartir después los datos de contacto. El profesional puede reportar abuso o dejar de recibir mensajes.
- Si ElFrontend verifica una evidencia, registra qué revisó, cuándo y con qué alcance. La calificación se emite para la persona en relación con los criterios de su vacante y se entrega en el informe de ese caso. El buscador puede usar datos del perfil y comprobaciones concretas, como la autoría de un proyecto, cuando el profesional autorice su uso.

## Búsqueda en autoservicio para empresas

- La empresa crea su cuenta, identifica su organización y solicita verificación. Tras aprobarla, puede buscar perfiles, guardar candidatos y contactarlos. Puede crear una vacante con rol, nivel, funciones, requisitos, idioma, horario, presupuesto y modalidad de contratación.
- La búsqueda combina filtros estructurados y consultas en lenguaje natural. El agente convierte la consulta en criterios editables, distingue requisitos de preferencias y explica por qué presenta cada perfil con base en la evidencia visible. Si un dato hace falta, aparece como pendiente de confirmar. La empresa puede corregir los criterios y repetir la búsqueda.
- La búsqueda con IA aplica los mismos permisos que el buscador y solo consulta datos del perfil autorizados para búsqueda. La empresa inicia los mensajes y las solicitudes de evaluación.
- La empresa puede registrar si admite trabajo remoto desde Cuba, si patrocina visa y en qué destinos. Para ambos casos puede registrar condiciones confirmadas y pendientes. ElFrontend puede pedir aclaraciones sobre la modalidad al revisar una solicitud de evaluación.

## Evaluación de una persona para una vacante

**Candidato de ElFrontend.** Desde un perfil, la empresa elige o crea la vacante, indica qué quiere comprobar y solicita la evaluación. La persona recibe una invitación en su área privada y por correo.

**Candidato externo.** La empresa crea o elige una vacante, aporta el correo de la persona y puede añadir un nombre o un enlace como referencia. ElFrontend envía una invitación que identifica a la empresa, el puesto y la finalidad de la entrevista. La persona puede aceptar o rechazar, verificar el acceso a su correo y aportar el CV o la evidencia necesaria para ese caso. Si tiene una cuenta existente, puede vincular la invitación tras verificar su identidad. Aparecer en búsquedas futuras exige activar un perfil por separado.

Ambos recorridos comparten el mismo caso y la misma entrega.

1. **Solicitud.** La empresa entrega requisitos, contexto del puesto y preguntas que quiere resolver. ElFrontend revisa el alcance y comunica el precio y el plazo estimado.
2. **Confirmación.** Se registra la aceptación del profesional y la aprobación de la empresa. La propuesta de lanzamiento es solicitar el pago cuando ambos hayan confirmado y antes de agendar la entrevista. El trabajo comienza con el pago registrado.
3. **Entrevista.** El evaluador revisa los materiales autorizados, acuerda una cita y puntúa criterios de la vacante con evidencias y aspectos pendientes. Puede pedir una referencia o una muestra de trabajo si ayuda a responder una pregunta concreta.
4. **Informe.** El evaluador entrega a la empresa un resumen de encaje con el puesto, los hallazgos por criterio, las incertidumbres y una recomendación sobre cómo seguir. Las notas de trabajo y los documentos originales tienen permisos propios. Para el piloto, se propone que el profesional reciba el estado de cierre y pueda revisar y solicitar la corrección de los datos de hecho que aportó o que se registraron sobre su experiencia. La empresa recibe el informe de recomendación.
5. **Seguimiento.** La empresa puede indicar si avanzó a la siguiente ronda, hizo una oferta o contrató. Si la invitación vence, la persona rechaza, alguien necesita reagendar o el servicio se cancela, el caso refleja ese estado y se informa a las partes correspondientes.

La unidad de cobro propuesta es una evaluación de una persona para una vacante. Para el piloto se propone facturación gestionada por ElFrontend, registro del pago y un mecanismo para resolver cancelaciones. El precio, los plazos y las reglas de devolución se definirán en el PRD antes de ofrecer el servicio públicamente.

## Operación y permisos

- El equipo de ElFrontend tiene un panel para gestionar referencias del directorio, verificaciones de empresa, solicitudes de evaluación, agenda, pagos e informes. Solo quienes estén autorizados para el caso pueden acceder a los materiales y notas de entrevista.
- Los miembros de una empresa acceden a la información de su propia organización según su rol. El historial registra acciones como cambios de permisos, acceso a informes y decisiones de publicación. Los casos y las invitaciones se pueden seguir sin exponer su contenido en los correos.
- El profesional y el invitado pueden revisar con quién compartirán los materiales antes de aceptar un caso. El producto permite corregir o solicitar la eliminación de datos. Los límites de retención de las invitaciones, los CV y los informes se concretarán en los PRD con las necesidades de cada flujo.
- ElFrontend puede revisar reportes y suspender cuentas con actividad abusiva. Las acciones automáticas, como invitaciones y correos, se limitan y se registran para evitar envíos repetidos al reintentar una operación.

## Acceso y tecnología

- Interfaz moderna, móvil y accesible, con páginas ligeras, guardado de borradores y reintento de carga de documentos. La coordinación puede hacerse por correo y en el panel. Antes del piloto se comprobarán desde Cuba el registro, la recepción de invitaciones, el acceso al panel y la carga de CV.
- El stack indicado es React Router para la interfaz, Hono para el backend, Cloudflare para la infraestructura, Better Auth para Google y correo con contraseña, y Resend para correos transaccionales.
- La persistencia, el almacenamiento privado, el proveedor de IA y los detalles del enlace de invitación se concretarán al preparar la arquitectura. Se validará la disponibilidad de los proveedores desde Cuba y se revisará qué datos se pueden enviar a cada servicio antes de integrarlo.

## Alcance inicial y resultados

- El piloto cubre el directorio, el perfil del desarrollador, la búsqueda y contacto en autoservicio y los dos caminos hacia una evaluación pagada. El trabajo remoto desde Cuba y el patrocinio de visa están contemplados en los perfiles, las empresas y las vacantes. La modalidad que se active primero comercialmente dependerá de las oportunidades confirmadas.
- La búsqueda en lenguaje natural y la extracción de CV se incorporan después de contar con permisos y datos de perfiles revisables. El primer agente se usa dentro de la plataforma con el alcance de búsqueda descrito. El acceso para agentes externos es una ampliación a decidir con empresas que lo necesiten.
- La facturación automatizada, las integraciones con sistemas de reclutamiento y la expansión a profesiones fuera de tecnología quedan para fases posteriores.
- Se medirán perfiles con visibilidad activa, empresas verificadas, búsquedas que llevan a un contacto, invitaciones aceptadas, evaluaciones pagadas y entregadas, y si la empresa decide avanzar luego del informe. El uso de filtros y del agente se mide por separado para comprobar si los dos ayudan a encontrar candidatos pertinentes.

## PRD que se desprenden del diseño

1. Directorio público y operación de aportes.
2. Acceso, perfiles profesionales, visibilidad y extracción del CV.
3. Empresas, vacantes, contacto y búsqueda de talento con IA.
4. Evaluaciones pagadas, candidatos externos, entrevistas, informes y facturación del piloto.

Cada PRD detallará sus recorridos, permisos, reglas operativas, criterios de aceptación y dependencias. Los planes de implementación por etapas se prepararán a partir de esos PRD, con responsabilidades para subagentes cuando las tareas se puedan trabajar en paralelo.
