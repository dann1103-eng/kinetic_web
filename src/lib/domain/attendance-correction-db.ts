/**
 * Carga lo que `attendance-correction` necesita y aplica su plan. Recibe el
 * cliente (service role en producción): los permisos los decide el plan.
 *
 * No es una transacción: el registro se escribe PRIMERO (sin él no se cambia
 * nada) y la cita de ÚLTIMA, así que repetir la acción tras una falla a medias
 * recalcula el mismo plan y lo completa.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/db'
import { fetchMakeupAppointmentIds } from '@/lib/domain/billing/makeup-appointments'
import type {
  CorrectionAction,
  CorrectionContext,
  CorrectionPlan,
} from './attendance-correction'

type Db = SupabaseClient<Database>
type Row = Record<string, unknown>

export interface CorrectionActor {
  id: string
  role: string
  name: string
  /** Quién queda en el registro, si no es `id` (admin suplantando). */
  recordId?: string
}

export interface LoadedCorrection {
  ctx: CorrectionContext
  /** Cómo estaba todo antes del cambio; se guarda en el registro. */
  snapshot: Record<string, unknown>
}

/** Una reposición reagendada deja una lápida: la vigente es su cita hija. */
async function currentMakeup(db: Db, id: string): Promise<CorrectionContext['makeup']> {
  let { data } = await db
    .from('appointments')
    .select('id, status, starts_at')
    .eq('id', id)
    .maybeSingle()
  for (let hop = 0; data?.status === 'rescheduled' && hop < 10; hop += 1) {
    ;({ data } = await db
      .from('appointments')
      .select('id, status, starts_at')
      .eq('parent_appointment_id', data.id)
      .limit(1)
      .maybeSingle())
  }
  if (!data || data.status === 'rescheduled') return null
  return { id: data.id, status: data.status, starts_at: data.starts_at }
}

/** Un borrador en blanco (abrir la ventana ya lo crea) no es un reporte escrito. */
function isWritten(report: Row | null): boolean {
  if (!report) return false
  if (report.status !== 'draft') return true
  return [
    report.actividades,
    report.respuesta_del_nino,
    report.tarea_para_casa,
    report.observaciones_internas,
    report.file_url,
  ].some((v) => typeof v === 'string' && v.trim() !== '')
}

export async function loadCorrectionContext(
  db: Db,
  appointmentId: string,
  actor: CorrectionActor,
  todaySV: string,
): Promise<LoadedCorrection | null> {
  const { data: appt } = await db
    .from('appointments')
    .select('*')
    .eq('id', appointmentId)
    .maybeSingle()
  if (!appt) return null

  const [{ data: session }, { data: absence }, makeupIds] = await Promise.all([
    db.from('therapy_sessions').select('*').eq('appointment_id', appointmentId).maybeSingle(),
    db.from('appointment_absences').select('*').eq('appointment_id', appointmentId).maybeSingle(),
    fetchMakeupAppointmentIds(db, [appt]),
  ])
  const { data: report } = session
    ? await db.from('session_reports').select('*').eq('session_id', session.id).maybeSingle()
    : { data: null }
  const makeup = absence?.replacement_appointment_id
    ? await currentMakeup(db, absence.replacement_appointment_id)
    : null

  return {
    ctx: {
      appointment: appt,
      session: session ?? null,
      absence: absence ?? null,
      makeup,
      isMakeup: appt.status === 'replacement' || makeupIds.has(appt.id),
      hasReport: isWritten(report as Row | null),
      actor: { id: actor.id, role: actor.role },
      todaySV,
    },
    snapshot: {
      completed_at: appt.completed_at,
      dispatched_at: appt.dispatched_at,
      dispatch_type: appt.dispatch_type,
      handed_to_reception_at: appt.handed_to_reception_at,
      late_fee_status: appt.late_fee_status,
      late_fee_usd: appt.late_fee_usd,
      session: session ?? null,
      absence: absence ?? null,
      makeup,
    },
  }
}

export async function applyCorrectionPlan(
  db: Db,
  { ctx, snapshot }: LoadedCorrection,
  plan: Extract<CorrectionPlan, { ok: true }>,
  { actor, action, reason }: { actor: CorrectionActor; action: CorrectionAction; reason: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const appt = ctx.appointment
  const childId = appt.child_id as string
  const now = new Date().toISOString()

  const { error: logError } = await db.from('appointment_corrections').insert({
    appointment_id: appt.id,
    child_id: childId,
    actor_user_id: actor.recordId ?? actor.id,
    actor_name: actor.name,
    action,
    from_status: appt.status,
    to_status: plan.toStatus,
    reason: reason || null,
    snapshot,
  })
  if (logError) {
    console.error('attendance-correction: sin registro', logError.message)
    return {
      ok: false,
      error:
        'No se hizo el cambio porque no se pudo guardar el registro. ' +
        'Avisá a administración (migración 0189).',
    }
  }

  const failed = (step: string, message: string) => {
    console.error(`attendance-correction: ${step}`, message)
    return { ok: false as const, error: 'No se pudo completar el cambio. Intentá de nuevo.' }
  }

  if (plan.removeMakeupId) {
    const { error } = await db
      .from('appointments')
      .delete()
      .eq('id', plan.removeMakeupId)
      .in('status', ['replacement', 'scheduled'])
    if (error) return failed('quitar reposición', error.message)
  }

  const absenceId = ctx.absence?.id
  if (plan.absence === 'delete' && absenceId) {
    const { error } = await db.from('appointment_absences').delete().eq('id', absenceId)
    if (error) return failed('quitar solicitud', error.message)
  }
  if (plan.absence === 'pending') {
    const fresh = {
      reported_by_user_id: actor.id,
      reason: reason || null,
      status: 'pending' as const,
    }
    const { error } = absenceId
      ? await db
          .from('appointment_absences')
          .update({
            ...fresh,
            reported_at: now,
            resolved_at: null,
            resolved_by_user_id: null,
            replacement_appointment_id: null,
            waive_reason: null,
          })
          .eq('id', absenceId)
      : await db.from('appointment_absences').insert({
          ...fresh,
          appointment_id: appt.id,
          child_id: childId,
          therapist_id: appt.therapist_id,
        })
    if (error) return failed('solicitud de reposición', error.message)
  }

  const sessionId = ctx.session?.id
  if (sessionId && plan.session !== 'keep') {
    const sessions = db.from('therapy_sessions')
    const { error } =
      plan.session === 'delete'
        ? await sessions.delete().eq('id', sessionId)
        : await sessions
            .update(
              plan.session === 'reopen'
                ? { status: 'active', ended_at: null }
                : { status: 'completed', ended_at: now },
            )
            .eq('id', sessionId)
    if (error) return failed('sesión', error.message)
  }

  const { error } = await db
    .from('appointments')
    .update({ status: plan.toStatus, ...plan.appointment })
    .eq('id', appt.id)
  if (error) return failed('cita', error.message)
  return { ok: true }
}
