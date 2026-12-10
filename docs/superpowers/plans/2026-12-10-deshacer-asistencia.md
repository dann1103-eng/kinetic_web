# Deshacer y corregir asistencia: plan de construcción

> Ejecución: nativa, en la misma sesión (`superpowers:executing-plans`).

**Meta:** que la miss deshaga sus errores del día y coordinación corrija después, con registro.

**Arquitectura:** una función pura decide qué se puede hacer y qué escribir; una capa fina
carga el contexto y aplica; dos Server Actions la exponen a Mi día y a la agenda.

**Spec:** `docs/superpowers/specs/2026-12-10-deshacer-asistencia-design.md`

## Restricciones

- Roles de corrección: `admin`, `directora`, `coordinadora_terapias`, `coordinadora_familias`.
- Todo texto de UI en español. Sin nombres reales de niños en pruebas ni docs.
- Un archivo `'use server'` solo exporta funciones async.
- Horas con `formatSvDateTime`; «hoy» con `today()` de `@/lib/domain/dates`.

## Casos a vigilar

1. Falta la migración 0189: no se cambia nada y se avisa (tarea 2).
2. Deshacer una reposición la devuelve a `replacement`, no a `scheduled` (tarea 1).
3. Reposición reagendada: se sigue la cadena `parent_appointment_id` (tarea 2).
4. «Sí asistió» no debe abrir el aviso de recogida: `completed_at` queda nulo (tarea 1).
5. Repetir tras una falla a medias: la cita se actualiza de última (tarea 2).

## Tarea 1: reglas puras

**Archivos:** `src/lib/domain/attendance-correction.ts` y su `.test.ts`; `src/types/db.ts`
(`CAN_CORRECT_ATTENDANCE_ROLES`).

**Produce:** `planCorrection(ctx: CorrectionContext, action: CorrectionAction): CorrectionPlan`,
con `CorrectionAction = 'undo' | 'mark_absent' | 'mark_attended' | 'reset_pending'`.

- [ ] Pruebas de cada fila de las tablas del diseño y de cada bloqueo; correr y ver fallar.
- [ ] Implementar; `npx vitest run src/lib/domain/attendance-correction.test.ts` en verde.

## Tarea 2: migración, carga y aplicación

**Archivos:** `supabase/migrations/0189_appointment_corrections.sql`,
`src/lib/domain/attendance-correction-db.ts` y su `.test.ts`,
`src/app/actions/attendance-corrections.ts`, `src/app/actions/absences.ts`,
`src/app/actions/therapy-sessions.ts`.

**Produce:** `loadCorrectionContext(db, appointmentId, actor, todaySV)`,
`applyCorrectionPlan(db, ctx, plan, actor, action, reason)`;
acciones `getAttendanceRecord(appointmentId)` y `applyAttendanceCorrection(appointmentId, action, reason?)`.

- [ ] Pruebas: el registro se escribe primero; si falla no se escribe nada más; la cita va
      de última; la reposición reagendada se resuelve hasta la cita vigente.
- [ ] Implementar. «Inasistencia» cierra la sesión abierta; cambia el aviso de
      `emergencyIncomplete`; se elimina `resumeTherapySession`.

## Tarea 3: Mi día

**Archivo:** `src/components/mi-dia/BigSessionCard.tsx`.

- [ ] «Deshacer» en curso, finalizada sin entregar e inasistencia, con confirmación que dice
      qué va a pasar.

## Tarea 4: agenda

**Archivos:** `src/components/agenda/AttendancePanel.tsx` (nuevo), `AppointmentForm.tsx`.

- [ ] Registro con horas y personas; «Corregir asistencia» con opciones, motivo obligatorio y
      avisos antes de confirmar.

## Tarea 5: verificación

- [ ] `npx vitest run`, `npx tsc --noEmit`, `npm run lint` sobre lo cambiado, `npm run build`.
- [ ] Notas en `CLAUDE.md`.
