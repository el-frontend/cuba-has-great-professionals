# PRD 04 — Evaluación pagada para una vacante

**Resultado.** Una empresa recibe una recomendación fundamentada del evaluador de ElFrontend sobre el encaje de una persona para su vacante. La empresa puede solicitarla para un perfil visible de ElFrontend o para una persona que encontró por otra vía.

**Recorrido.** Solicitar → confirmar alcance y tarifa → obtener consentimiento → registrar pago → agendar y entrevistar → publicar informe → registrar si la empresa avanzó. La aprobación de tarifa y el consentimiento se pueden obtener en cualquier orden.

| ID | Requisito y criterio de aceptación |
| --- | --- |
| EVA-01 | Con una empresa verificada y una vacante activa, un miembro solicita una evaluación aportando preguntas o requisitos a comprobar. El sistema congela una copia de la vacante y registra el origen del candidato. Para un perfil propio, verifica la visibilidad y exige que el contacto esté habilitado. Para un externo, requiere correo y admite nombre y enlace opcionales. |
| EVA-02 | La persona recibe empresa, puesto, finalidad y acceso al caso. Un registrado puede responder desde su área privada. Un externo puede acceder por correo, aceptar o rechazar y aportar evidencia privada. Al vencer o reenviar la invitación, el enlace anterior queda invalidado para respuestas nuevas. Un externo puede crear un perfil visible por decisión propia, fuera del caso. |
| EVA-03 | El evaluador fija el precio, la moneda y la fecha objetivo de entrega por caso. El dueño acepta la versión exacta de la propuesta. Cambiar el alcance o el precio invalida esa aprobación. El panel puede pedir pago cuando el candidato aceptó y el dueño aprobó la versión vigente. El evaluador puede confirmar una referencia de pago una sola vez. |
| EVA-04 | El evaluador agenda una vez que el pago esté registrado. La cita registra fecha, hora y zona de referencia. La persona y el evaluador pueden coordinar cambios. Completar la entrevista habilita la redacción. Los reintentos y las transiciones concurrentes producen una sola cita y una sola entrega por la misma acción. |
| EVA-05 | El informe exige evidencia o estado pendiente por criterio, fortalezas, incertidumbres y una recomendación `advance`, `clarify` o `do_not_advance`. El evaluador lo publica en el área de la empresa. El profesional recibe aviso de cierre y puede revisar los datos de hecho sobre su experiencia y solicitar correcciones. Notas privadas y adjuntos conservan permisos propios. |
| EVA-06 | Se distinguen invitación vencida, rechazo, cancelación y reagendamiento. Antes de registrar el pago se puede cancelar sin cobro. Después del pago, el evaluador registra el resultado y, si corresponde, la devolución con su referencia. El pago cancelado conserva su historial operativo. La empresa puede registrar si hubo siguiente ronda, oferta o contratación después del informe. |
| EVA-07 | La empresa solo ve casos de su organización. El candidato solo accede al suyo. El equipo de ElFrontend accede según autorización para ese caso. Los correos llevan enlaces a vistas protegidas y un resumen mínimo. El material de un invitado queda asociado al caso incluso si más tarde crea un perfil. |
| EVA-08 | La persona puede retirar su participación y solicitar corrección o eliminación. El evaluador ve qué permisos se retiraron y puede resolver el caso. Se registra quién abrió o publicó el informe, quién aceptó y en qué versión, y el historial de cambios de pago y agenda. |

## Reglas operativas propuestas

- La unidad de venta es un caso de persona y vacante. ElFrontend prepara la factura externamente. El importe se fija por caso y se guarda en unidades menores con la moneda. La interfaz muestra la propuesta antes de pedir confirmación. El piloto no necesita fijar una tarifa estándar en el código.
- La invitación vence a los siete días. Un evaluador autorizado puede reenviarla, con la misma persona y vacante. Antes de publicar ofertas al público, ElFrontend confirmará el plazo comercial, los medios de pago y la política de devoluciones aplicable. El piloto registra explícitamente cada excepción.
- Se propone purgar invitaciones sin respuesta 30 días después del vencimiento, materiales de entrevista 90 días después del cierre e informes a los 180 días. ElFrontend definirá qué referencias mínimas de cobro, devolución y auditoría necesita conservar antes de activar la purga en producción.
- Se medirán solicitudes por origen, aceptación, pago, tiempo hasta la entrevista, entregas dentro del plazo confirmado y avances reportados por la empresa.
