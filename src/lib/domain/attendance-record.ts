/**
 * La línea de tiempo de una cita: qué se marcó, a qué hora y quién. Es lo que el
 * centro puede mostrar cuando una familia pregunta si el niño asistió.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { formatSvTime } from '@/lib/format/datetime-sv'
import { CORRECTION_ACTION_LABELS, type CorrectionAction } from './attendance-correction'
import type { AppointmentCorrection, Database } from '@/types/db'

export interface AttendanceEvent {
  at: string
  label: string
  by: string | null
  note: string | null
}

const STATUS_LABELS: Record<string, string> = {
  scheduled: 'Pendiente',
  replacement: 'Reposición pendiente',
  in_progress: 'En curso',
  completed: 'Asistió',
  no_show: 'No asistió',
  late_cancel: 'Cancelación tardía',
}

const statusLabel = (s: string) => STATUS_LABELS[s] ?? s

/** Las horas que la corrección haya borrado siguen en la copia del registro. */
function previousTimes(snapshot: AppointmentCorrection['snapshot']): string | null {
  const session = snapshot?.session as { started_at?: string; ended_at?: string | null } | null
  const parts: string[] = []
  if (session?.started_at) parts.push(`iniciada ${formatSvTime(session.started_at)}`)
  if (session?.ended_at) parts.push(`finalizada ${formatSvTime(session.ended_at)}`)
  const delivered = snapshot?.dispatched_at as string | null | undefined
  if (delivered) parts.push(`entregada ${formatSvTime(delivered)}`)
  return parts.length ? `Antes: ${parts.join(', ')}.` : null
}

export async function loadAttendanceEvents(
  db: SupabaseClient<Database>,
  appointmentId: string,
): Promise<AttendanceEvent[]> {
  const [{ data: appt }, { data: session }, { data: absence }, { data: corrections }] =
    await Promise.all([
      db.from('appointments').select('*').eq('id', appointmentId).maybeSingle(),
      db.from('therapy_sessions').select('*').eq('appointment_id', appointmentId).maybeSingle(),
      db.from('appointment_absences').select('*').eq('appointment_id', appointmentId).maybeSingle(),
      // Sin la migración 0189 esto vuelve vacío y el resto se muestra igual.
      db
        .from('appointment_corrections')
        .select('*')
        .eq('appointment_id', appointmentId)
        .order('created_at'),
    ])

  const userIds = [
    session?.therapist_id,
    absence?.reported_by_user_id,
    appt?.dispatched_by_user_id,
  ].filter((id): id is string => !!id)
  const { data: users } = userIds.length
    ? await db.from('users').select('id, full_name').in('id', userIds)
    : { data: [] as { id: string; full_name: string }[] }
  const name = (id: string | null | undefined) =>
    (users ?? []).find((u) => u.id === id)?.full_name ?? null

  const events: AttendanceEvent[] = []
  const add = (at: string | null | undefined, label: string, by: string | null, note?: string | null) => {
    if (at) events.push({ at, label, by, note: note ?? null })
  }

  add(session?.started_at, 'Iniciada', name(session?.therapist_id))
  const absent = appt?.status === 'no_show' || appt?.status === 'late_cancel'
  add(session?.ended_at, absent ? 'Sesión cerrada' : 'Finalizada', name(session?.therapist_id))
  add(appt?.handed_to_reception_at, 'Entregada a recepción', null)
  add(
    appt?.dispatched_at,
    appt?.dispatch_type === 'internal' ? 'Entregada internamente' : 'Entregada a la familia',
    name(appt?.dispatched_by_user_id),
  )
  add(absence?.reported_at, 'Inasistencia marcada', name(absence?.reported_by_user_id), absence?.reason)

  for (const c of (corrections ?? []) as AppointmentCorrection[]) {
    const action = CORRECTION_ACTION_LABELS[c.action as CorrectionAction] ?? c.action
    add(
      c.created_at,
      `${action}: de «${statusLabel(c.from_status)}» a «${statusLabel(c.to_status)}»`,
      c.actor_name,
      [c.reason, previousTimes(c.snapshot)].filter(Boolean).join(' ') || null,
    )
  }

  return events.sort((a, b) => a.at.localeCompare(b.at))
}
