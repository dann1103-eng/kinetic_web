# Deshacer y corregir asistencia en terapias individuales

Fecha: 10 de diciembre de 2026. Estado: pendiente de aprobación.

## Por qué

Una miss marca por error (inicia, finaliza o pone inasistencia) y no siempre puede
corregirlo. Si el niño quedó como asistido, no nace la reposición y el centro no
tiene qué mostrarle a la familia.

## Objetivos

- La miss corrige sus propios errores del día sin pedir ayuda.
- Coordinación o dirección corrige después, desde la agenda.
- Queda registrado quién corrigió, cuándo y qué había antes.

## No entra

- Programas matutinos (la lista del grupo ya se puede volver a guardar).
- Citas sin niño (reuniones, entrevistas, evaluaciones a personas nuevas).
- Marcar asistencia en citas pasadas que nadie tocó.

## Qué se puede hacer

### La miss, en Mi día

Solo en sus citas, solo el mismo día (hora de El Salvador) y antes de entregar al
niño (ni a papá, ni a recepción, ni entrega interna). Un botón, **Deshacer**, que
regresa un paso:

| Está en | Queda en |
|---|---|
| En curso | Pendiente (o Reposición, si lo era) |
| Finalizada | En curso (es el «Reanudar» de hoy, con nombre nuevo) |
| Inasistencia que ella marcó | Pendiente, y se quita la solicitud de reposición si sigue sin resolver |

### Coordinación y dirección, en la agenda

Roles: admin, directora, coordinadora_terapias, coordinadora_familias. Al abrir una
cita en curso, finalizada o con inasistencia, en cualquier fecha, botón
**Corregir asistencia** con motivo obligatorio y estas opciones:

| Opción | Efecto |
|---|---|
| No asistió | Inasistencia con reposición pendiente. Se quitan la finalización y la entrega. |
| Sí asistió | Finalizada. Se quita la solicitud de reposición. No abre el aviso de «¿sigue ahí?». |
| Volver a pendiente | Solo si la cita es de hoy o futura. |

No es de a un paso: el caso reportado (entregado y notado días después) serían
tres clics seguidos.

## Casos que se bloquean o avisan

| Caso | Qué pasa |
|---|---|
| La reposición ya no está por darse (se dio, o el niño faltó a ella) | No se permite «Sí asistió» ni volver a pendiente (se contaría dos veces). |
| La reposición está agendada y no se ha dado | Solo coordinación: avisa la fecha, pide confirmar y la quita. |
| Ya hay reporte de sesión escrito | No se puede volver a pendiente (borrar el inicio borraría el reporte). «No asistió» avisa y lo conserva. |
| Cargo por recogida tardía sugerido | Se quita solo. |
| Cargo por recogida tardía ya cobrado | Avisa que la línea de la factura hay que corregirla a mano. |

## Registro

- Tabla nueva `appointment_corrections` (migración 0189): cita, niño, quién (id y
  nombre), acción, estado anterior y nuevo, motivo, fecha, y una copia de las horas
  de inicio, fin, entrega y la ausencia que había. Lectura para el equipo; solo el
  servidor escribe.
- En la ventana de la cita (agenda) se muestra: iniciada, finalizada y entregada
  con hora y persona, más las correcciones.

## Efectos en dinero

- **Cobro a la familia**: no cambia. Pendiente, asistida e inasistencia cuentan
  igual, y la reposición no se cobra.
- **Pago a terapistas** por terapia: sigue al estado de la cita. Una planilla ya
  sellada no se recalcula.

## Arreglos que van junto

- «Inasistencia» sobre una terapia en curso hoy deja la sesión abierta: debe
  cerrarla.
- El aviso «usá la inasistencia normal con la coordinadora» apunta a un botón que no
  existe: pasa a nombrar «Corregir asistencia».

## Formas de construirlo

1. **Elegida: acción de servidor en TypeScript** con las reglas en una función pura
   y probada, escribiendo con el cliente de servicio (como «Reanudar» y
   «Reposición de emergencia»). No es una sola transacción: el registro se escribe
   primero y repetir la acción completa lo que haya quedado a medias.
2. Una función en la base. Es atómica, pero sus reglas no se pueden probar con las
   herramientas de este proyecto.
3. Solo mostrar mejor los botones que ya existen. No cubre lo entregado, lo de
   otro día ni el registro.

## Orden de publicación

La migración 0189 se aplica antes de publicar el código. Si falta, la corrección no
se hace y avisa, porque no puede quedar sin registro.

## Queda a quien construye

Nombres de archivos y funciones, textos de las confirmaciones y el diseño de las
dos ventanas, siguiendo las que ya existen en Mi día y en la agenda.
