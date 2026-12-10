import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/db'
import { createFakeSupabase } from '@/lib/supabase/testing'
import { loadAttendanceEvents } from './attendance-record'

describe('loadAttendanceEvents', () => {
  it('ordena lo marcado y conserva las horas que la corrección borró', async () => {
    const db = createFakeSupabase({
      appointments: [{ id: 'a1', dispatched_at: null, handed_to_reception_at: null }],
      appointment_absences: [
        {
          appointment_id: 'a1',
          reported_at: '2026-12-10T18:00:00Z',
          reported_by_user_id: 'u9',
          reason: 'no vino',
        },
      ],
      users: [{ id: 'u9', full_name: 'Coordinación' }],
      appointment_corrections: [
        {
          appointment_id: 'a1',
          created_at: '2026-12-10T18:00:01Z',
          actor_name: 'Coordinación',
          action: 'mark_absent',
          from_status: 'completed',
          to_status: 'no_show',
          reason: 'dedazo',
          snapshot: {
            session: { started_at: '2026-12-10T16:00:00Z', ended_at: '2026-12-10T16:00:05Z' },
          },
        },
      ],
    })
    const events = await loadAttendanceEvents(db as unknown as SupabaseClient<Database>, 'a1')
    expect(events.map((e) => e.label)).toEqual([
      'Inasistencia marcada',
      'No asistió: de «Asistió» a «No asistió»',
    ])
    expect(events[0].by).toBe('Coordinación')
    expect(events[1].note).toMatch(/dedazo Antes: iniciada 10:00.*finalizada 10:00/)
  })

  it('una sesión cerrada por inasistencia no se anuncia como finalizada', async () => {
    const db = createFakeSupabase({
      appointments: [{ id: 'a1', status: 'no_show' }],
      therapy_sessions: [
        {
          appointment_id: 'a1',
          therapist_id: null,
          started_at: '2026-12-10T16:00:00Z',
          ended_at: '2026-12-10T16:05:00Z',
        },
      ],
    })
    const events = await loadAttendanceEvents(db as unknown as SupabaseClient<Database>, 'a1')
    expect(events.map((e) => e.label)).toEqual(['Iniciada', 'Sesión cerrada'])
  })
})
