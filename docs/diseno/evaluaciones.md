# Diseño de la evaluación pagada

[Abre la vista navegable](ver-evaluaciones.html). Usa el selector de ejemplo para iniciar una solicitud, revisar una invitación vencida o saltar al informe. Las tres vistas comparten el caso abierto en la pestaña.

## Dirección visual

La evaluación usa la misma paleta y biblioteca de Portafolios. El fondo verde bosque `#153e30` identifica el caso. El papel `#f2f4eb` y la superficie `#fffef8` separan las secciones. La tinta `#19382d` da contraste al texto y el verde lima `#e6f6a9` resalta el siguiente paso. El título usa Georgia y los formularios usan la tipografía de la interfaz.

En escritorio, el recorrido y la vacante quedan a la izquierda. La acción que puede tomar cada persona ocupa la columna principal. En móvil, el recorrido se puede consultar bajo el título. El informe tiene una recomendación escrita y una fila de evidencia por criterio de la vacante.

```text
ElFrontend Talento       Empresa  Profesional  Evaluador
┌─────────────────────────────────────────────────────────┐
│ Evaluación de Ana Cabrera                                │
│ Frontend Senior · Estudio Marea        Estado del caso   │
└─────────────────────────────────────────────────────────┘
 Recorrido del caso     Acción disponible y datos para decidir
 Vacante y preguntas    Propuesta, consentimiento, cita o informe
```

## Recorridos de revisión

| Vista | Qué se puede probar |
| --- | --- |
| Empresa | Solicitar una evaluación desde un perfil o por correo, escoger la vacante, indicar qué comprobar, aprobar una propuesta, consultar el pago y abrir el informe. El reclutador puede solicitar y el propietario aprueba. |
| Profesional | Abrir una invitación, consultar qué se comparte, aceptar o rechazar, añadir un documento de ejemplo, pedir cambio de cita, retirar la participación y señalar un hecho del informe para corrección. |
| Evaluador | Tomar el caso, proponer alcance y tarifa, reenviar una invitación vencida, registrar pago y agenda, redactar y publicar el informe, revisar solicitudes de privacidad y registrar una devolución. |

La empresa aprueba la versión de la propuesta. Cambiar el alcance o la tarifa requiere una aprobación nueva. El consentimiento y la aprobación pueden llegar en cualquier orden. La entrevista se habilita cuando el evaluador registra el pago y el informe se habilita cuando completa la entrevista.

Las personas, el precio, la moneda, las fechas y los textos del informe son ejemplos del prototipo. La tarifa se define por caso. El cobro del piloto se registra a partir de una factura gestionada fuera de la plataforma.

Para regenerar la vista, ejecuta `node docs/diseno/generar-evaluaciones.mjs`. La implementación se organiza en el [plan de la etapa 03](../superpowers/plans/2026-11-22-03-evaluaciones-pagadas.md) y el [PRD de evaluaciones](../prd/04-evaluaciones-pagadas.md).


## Acceso en la aplicación

- **Empresa**. En **Mis organizaciones → Evaluaciones** puedes solicitar una evaluación de un candidato externo. Desde la ficha de Portafolios puedes iniciar una solicitud para ese profesional.
- **Profesional**. En **Mi perfil profesional → Evaluaciones** puedes responder invitaciones y consultar el caso. Un candidato externo recibe su propio enlace por correo.
- **Evaluador**. En **Mi cuenta → Evaluaciones de ElFrontend** puedes tomar un caso y seguirlo desde la propuesta hasta el informe.

La solicitud de eliminación permite elegir los materiales compartidos o los datos de toda la evaluación. La primera conserva el informe y el historial del caso. Las rectificaciones que se comparten con la empresa aparecen en el informe publicado.
