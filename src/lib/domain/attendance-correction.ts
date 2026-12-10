/**
 * Deshacer y corregir la asistencia de una terapia individual. Puro: decide si se
 * puede y QUÉ hay que escribir; `attendance-correction-db` lo carga y lo aplica.
 *
 * Dos caminos: la miss deshace su último paso (mismo día, antes de entregar al
 * niño) y coordinación elige el resultado desde la agenda, en cualquier fecha.
 * Ver docs/superpowers/specs/2026-12-10-deshacer-asistencia-design.md.
 */
import { APP_TZ } from '@/lib/domain/dates'
import { formatSvDateLong } from '@/lib/format/datetime-sv'
import {
  CAN_CORRECT_ATTENDANCE_ROLES,
  type AppointmentAbsenceStatus,
  type AppointmentStatus,
  type UserRole,
} from '@/types/db'

export type CorrectionAction = 'undo' | 'mark_absent' | 'mark_attended' | 'reset_pending'

export const CORRECTION_ACTION_LABELS: Record<CorrectionAction, string> = {
  undo: 'Deshacer',
  mark_absent: 'No asistió',
  mark_attended: 'Sí asistió',
  reset_pending: 'Volver a pendiente',
}

export interface CorrectionContext {
  appointment: {
    id: string
    status: AppointmentStatus
    child_id: string | null
    therapist_id: string | null
    event_type: string
    starts_at: string
    dispatched_at: string | null
    handed_to_reception_at: string | null
    late_fee_status: string | null
  }
  session: { id: string; therapist_id: string | null; ended_at: string | null } | null
  /** La solicitud de reposición de ESTA cita. */
  absence: {
    id: string
    status: AppointmentAbsenceStatus
    reported_by_user_id: string | null
  } | null
  /** La reposición que respondió a esa solicitud (la cita vigente si se reagendó). */
  makeup: { id: string; status: AppointmentStatus; starts_at: string } | null
  /** Esta cita es en sí una reposición: pendiente significa `replacement`. */
  isMakeup: boolean
  hasReport: boolean
  actor: { id: string; role: string }
  /** Hoy en El Salvador, `YYYY-MM-DD`. */
  todaySV: string
}

export interface AppointmentPatch {
  completed_at?: null
  dispatched_at?: null
  dispatched_by_user_id?: null
  dispatch_type?: null
  handed_to_reception_at?: null
  dispatch_snoozed_until?: null
  late_fee_minutes?: null
  late_fee_usd?: number
  late_fee_status?: 'none'
  late_fee_waive_reason?: null
}

export type CorrectionPlan =
  | { ok: false; error: string }
  | {
      ok: true
      toStatus: AppointmentStatus
      appointment: AppointmentPatch
      session: 'keep' | 'delete' | 'reopen' | 'close'
      absence: 'keep' | 'delete' | 'pending'
      removeMakeupId: string | null
      warnings: string[]
    }

export interface CorrectionOption {
  action: CorrectionAction
  label: string
  /** Por qué no se puede; `null` si se puede. */
  blocked: string | null
  warnings: string[]
}

const CORRECTABLE: AppointmentStatus[] = ['in_progress', 'completed', 'no_show', 'late_cancel']
const ABSENT: AppointmentStatus[] = ['no_show', 'late_cancel']

function svDay(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: APP_TZ }).format(new Date(iso))
}

export function canCorrectAttendance(role: string): boolean {
  return CAN_CORRECT_ATTENDANCE_ROLES.includes(role as UserRole)
}

const block = (error: string): CorrectionPlan => ({ ok: false, error })

const CLEAR_ATTENDANCE: AppointmentPatch = {
  completed_at: null,
  dispatched_at: null,
  dispatched_by_user_id: null,
  dispatch_type: null,
  handed_to_reception_at: null,
  dispatch_snoozed_until: null,
}

const CLEAR_LATE_FEE: AppointmentPatch = {
  late_fee_minutes: null,
  late_fee_usd: 0,
  late_fee_status: 'none',
  late_fee_waive_reason: null,
}

/** Borra la entrega y el cargo por recogida. Un cargo ya cobrado se conserva. */
function clearedDelivery(ctx: CorrectionContext): { patch: AppointmentPatch; warnings: string[] } {
  const warnings: string[] = []
  const { dispatched_at, handed_to_reception_at, late_fee_status } = ctx.appointment
  if (dispatched_at || handed_to_reception_at) warnings.push('Se quita la marca de entrega.')
  if (late_fee_status === 'charged') {
    warnings.push('Hay un cargo por recogida tardía ya cobrado: corregí esa línea en la factura.')
    return { patch: { ...CLEAR_ATTENDANCE }, warnings }
  }
  return { patch: { ...CLEAR_ATTENDANCE, ...CLEAR_LATE_FEE }, warnings }
}

/** Qué pasa con la solicitud de reposición cuando la inasistencia deja de existir. */
function releaseAbsence(
  ctx: CorrectionContext,
):
  | { ok: false; error: string }
  | { ok: true; absence: 'keep' | 'delete'; removeMakeupId: string | null; warnings: string[] } {
  const { absence, makeup } = ctx
  if (!absence) return { ok: true, absence: 'keep', removeMakeupId: null, warnings: [] }
  if (absence.status !== 'replaced' || !makeup) {
    return { ok: true, absence: 'delete', removeMakeupId: null, warnings: [] }
  }
  if (makeup.status !== 'replacement' && makeup.status !== 'scheduled') {
    return {
      ok: false,
      error: 'La reposición ya se dio o el niño/a faltó a ella: no se puede contar dos veces.',
    }
  }
  return {
    ok: true,
    absence: 'delete',
    removeMakeupId: makeup.id,
    warnings: [`Se va a quitar la reposición agendada para el ${formatSvDateLong(makeup.starts_at)}.`],
  }
}

function planUndo(ctx: CorrectionContext): CorrectionPlan {
  const { appointment: appt, session, absence, actor } = ctx
  const isOwn = appt.therapist_id === actor.id || session?.therapist_id === actor.id
  if (!isOwn && !canCorrectAttendance(actor.role)) {
    return block('Solo la terapista de la cita puede deshacer.')
  }
  if (svDay(appt.starts_at) !== ctx.todaySV) {
    return block('Solo se puede deshacer el mismo día. Pedile a coordinación que la corrija.')
  }
  if (appt.dispatched_at || appt.handed_to_reception_at) {
    return block('El niño/a ya fue entregado. Pedile a coordinación que corrija la asistencia.')
  }

  const pending: AppointmentStatus = ctx.isMakeup ? 'replacement' : 'scheduled'
  const reportBlock = 'Esta sesión ya tiene un reporte escrito; no se puede deshacer el inicio.'
  const base = { ok: true as const, removeMakeupId: null, warnings: [] }

  if (appt.status === 'in_progress') {
    if (ctx.hasReport) return block(reportBlock)
    return {
      ...base,
      toStatus: pending,
      appointment: { completed_at: null },
      session: session ? 'delete' : 'keep',
      absence: absence?.status === 'pending' ? 'delete' : 'keep',
    }
  }
  if (appt.status === 'completed') {
    if (!session) {
      return block('Esta asistencia la registró coordinación; pedile que la corrija.')
    }
    return {
      ...base,
      toStatus: 'in_progress',
      appointment: { completed_at: null },
      session: 'reopen',
      absence: 'keep',
    }
  }
  if (ABSENT.includes(appt.status)) {
    if (!absence || absence.reported_by_user_id !== actor.id) {
      return block('Esta inasistencia no la marcaste vos; pedile a coordinación que la corrija.')
    }
    if (absence.status !== 'pending') {
      return block('La reposición ya se resolvió; pedile a coordinación que la corrija.')
    }
    if (ctx.hasReport) return block(reportBlock)
    return {
      ...base,
      toStatus: pending,
      appointment: { completed_at: null },
      session: session ? 'delete' : 'keep',
      absence: 'delete',
    }
  }
  return block('No hay nada que deshacer en esta cita.')
}

export function planCorrection(ctx: CorrectionContext, action: CorrectionAction): CorrectionPlan {
  const { appointment: appt, session } = ctx
  if (!appt.child_id) return block('Esta cita no tiene niño/a registrado/a.')
  if (appt.event_type === 'programa_matutino') {
    return block('Los programas matutinos se corrigen al pasar la lista del grupo.')
  }
  if (!Object.hasOwn(CORRECTION_ACTION_LABELS, action)) return block('Acción no válida.')
  if (action === 'undo') return planUndo(ctx)

  if (!canCorrectAttendance(ctx.actor.role)) {
    return block('Solo coordinación o dirección puede corregir la asistencia.')
  }
  if (!CORRECTABLE.includes(appt.status)) return block('Esta cita no tiene asistencia que corregir.')

  const openSession = session && !session.ended_at

  if (action === 'mark_absent') {
    if (ABSENT.includes(appt.status)) return block('Ya está registrada como inasistencia.')
    const { patch, warnings } = clearedDelivery(ctx)
    if (ctx.hasReport) warnings.push('Esta sesión tiene un reporte escrito; se conserva.')
    const keepAbsence = ctx.absence?.status === 'replaced'
    if (keepAbsence) warnings.push('La reposición que ya estaba agendada se mantiene.')
    return {
      ok: true,
      toStatus: 'no_show',
      appointment: patch,
      session: openSession ? 'close' : 'keep',
      absence: keepAbsence ? 'keep' : 'pending',
      removeMakeupId: null,
      warnings,
    }
  }

  if (action === 'mark_attended') {
    if (appt.status === 'completed') return block('Ya está registrada como asistida.')
    const released = releaseAbsence(ctx)
    if (!released.ok) return released
    return {
      ok: true,
      toStatus: 'completed',
      // Sin `completed_at`: con esa marca saltaría el aviso «¿sigue ahí?».
      appointment: { completed_at: null },
      session: openSession ? 'close' : 'keep',
      absence: released.absence,
      removeMakeupId: released.removeMakeupId,
      warnings: released.warnings,
    }
  }

  if (svDay(appt.starts_at) < ctx.todaySV) {
    return block('Solo se puede volver a pendiente una cita de hoy o futura.')
  }
  if (ctx.hasReport) {
    return block('Esta sesión ya tiene un reporte escrito; no se puede volver a pendiente.')
  }
  const released = releaseAbsence(ctx)
  if (!released.ok) return released
  const { patch, warnings } = clearedDelivery(ctx)
  return {
    ok: true,
    toStatus: ctx.isMakeup ? 'replacement' : 'scheduled',
    appointment: patch,
    session: session ? 'delete' : 'keep',
    absence: released.absence,
    removeMakeupId: released.removeMakeupId,
    warnings: [...released.warnings, ...warnings],
  }
}

/** Las opciones de «Corregir asistencia» que tienen sentido para esta cita. */
export function correctionOptions(ctx: CorrectionContext): CorrectionOption[] {
  const { appointment: appt } = ctx
  if (!canCorrectAttendance(ctx.actor.role) || !CORRECTABLE.includes(appt.status)) return []
  if (!appt.child_id || appt.event_type === 'programa_matutino') return []

  const actions: CorrectionAction[] = []
  if (!ABSENT.includes(appt.status)) actions.push('mark_absent')
  if (appt.status !== 'completed') actions.push('mark_attended')
  if (svDay(appt.starts_at) >= ctx.todaySV) actions.push('reset_pending')

  return actions.map((action) => {
    const plan = planCorrection(ctx, action)
    return {
      action,
      label: CORRECTION_ACTION_LABELS[action],
      blocked: plan.ok ? null : plan.error,
      warnings: plan.ok ? plan.warnings : [],
    }
  })
}
