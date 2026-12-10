/**
 * Reposiciones: citas que reponen una falta YA cobrada en su propio mes.
 *
 * Se reconocen por el vínculo de la ausencia que reponen
 * (`appointment_absences.replacement_appointment_id`) y NO por el estado de la
 * cita. El estado no sirve: nace `replacement` pero después pasa a `completed`
 * (el niño/a la tomó) o a `no_show` (no llegó), y la regla de cobro que miraba
 * solo `status === 'replacement'` volvía a cobrar la sesión en cuanto cambiaba.
 *
 * Recibe el cliente para poder probarse contra el fake de Supabase.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/db'

export interface MakeupCandidate {
  id: string
  status: string
  /** Reagendar crea una cita nueva que apunta a la original (que queda `rescheduled`). */
  parent_appointment_id?: string | null
}

/** Tamaño de cada consulta `.in(...)`: 100 uuids ≈ 3.7 KB de URL. */
const CHUNK = 100

/**
 * Ids, de entre `appointments`, que son reposición de una falta ya cobrada.
 *
 * Incluye también a la cita nueva que nace de reagendar una reposición: su padre
 * (la lápida `rescheduled`) es el que está vinculado a la ausencia.
 *
 * Si la consulta falla devuelve el conjunto vacío — la regla de cobro vuelve a
 * mirar solo el estado, pero un fallo de lectura no debe tumbar el agendado ni el
 * cobro del ciclo.
 */
export async function fetchMakeupAppointmentIds(
  supabase: SupabaseClient<Database>,
  appointments: readonly MakeupCandidate[],
): Promise<Set<string>> {
  const result = new Set<string>()
  if (appointments.length === 0) return result

  // Se pregunta por las propias citas y por sus padres (reposición reagendada).
  const askFor = new Set<string>()
  for (const a of appointments) {
    askFor.add(a.id)
    if (a.parent_appointment_id) askFor.add(a.parent_appointment_id)
  }
  const ids = [...askFor]

  const linked = new Set<string>()
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data, error } = await supabase
      .from('appointment_absences')
      .select('replacement_appointment_id')
      .in('replacement_appointment_id', ids.slice(i, i + CHUNK))
    if (error) {
      console.error('[makeup-appointments] no se pudo leer appointment_absences:', error.message)
      return new Set<string>()
    }
    for (const row of (data ?? []) as { replacement_appointment_id: string | null }[]) {
      if (row.replacement_appointment_id) linked.add(row.replacement_appointment_id)
    }
  }

  for (const a of appointments) {
    if (linked.has(a.id) || (a.parent_appointment_id && linked.has(a.parent_appointment_id))) {
      result.add(a.id)
    }
  }
  return result
}
