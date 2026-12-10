import { describe, it, expect } from 'vitest'
import { fetchMakeupAppointmentIds } from './makeup-appointments'
import { createFakeSupabase, type FakeTables } from '@/lib/supabase/testing'

/**
 * Una "reposición" se reconoce por el vínculo de la ausencia que repone
 * (`appointment_absences.replacement_appointment_id`), NO por el estado de la
 * cita: el estado cambia (replacement → completed / no_show) y la regla de cobro
 * que lo usaba volvía a cobrar la sesión.
 */
const absence = (appointment_id: string, replacement_appointment_id: string | null) => ({
  id: 'abs-' + appointment_id,
  appointment_id,
  replacement_appointment_id,
  status: replacement_appointment_id ? 'replaced' : 'pending',
})

const load = (
  tables: FakeTables,
  appts: { id: string; status: string; parent_appointment_id?: string | null }[],
) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  fetchMakeupAppointmentIds(createFakeSupabase(tables) as any, appts)

describe('fetchMakeupAppointmentIds', () => {
  it('reconoce una reposición que no asistió (no_show) como reposición', async () => {
    const ids = await load(
      { appointment_absences: [absence('falta-oct', 'repo-8ene')] },
      [{ id: 'repo-8ene', status: 'no_show', parent_appointment_id: 'falta-oct' }],
    )
    expect(ids.has('repo-8ene')).toBe(true)
  })

  it('reconoce una reposición ya completada', async () => {
    const ids = await load(
      { appointment_absences: [absence('falta-oct', 'repo-8ene')] },
      [{ id: 'repo-8ene', status: 'completed' }],
    )
    expect(ids.has('repo-8ene')).toBe(true)
  })

  it('una cita común (sin ausencia que reponer) NO es reposición', async () => {
    const ids = await load(
      { appointment_absences: [absence('falta-oct', 'repo-8ene')] },
      [
        { id: 'cita-normal', status: 'no_show' },
        { id: 'otra', status: 'completed' },
      ],
    )
    expect(ids.size).toBe(0)
  })

  it('una reposición que se reagendó queda reconocida por la lápida de la original', async () => {
    // reagendar crea una cita nueva ('scheduled') que apunta a la lápida
    // ('rescheduled'), y es la lápida la que está vinculada a la ausencia.
    const ids = await load(
      { appointment_absences: [absence('falta-oct', 'repo-lapida')] },
      [{ id: 'repo-nueva', status: 'scheduled', parent_appointment_id: 'repo-lapida' }],
    )
    expect(ids.has('repo-nueva')).toBe(true)
  })

  it('reagendar una cita común no la vuelve reposición', async () => {
    const ids = await load(
      { appointment_absences: [absence('falta-oct', 'repo-8ene')] },
      [{ id: 'nueva', status: 'scheduled', parent_appointment_id: 'lapida-comun' }],
    )
    expect(ids.size).toBe(0)
  })

  it('no consulta nada si no hay citas', async () => {
    const fake = createFakeSupabase({ appointment_absences: [absence('a', 'b')] })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ids = await fetchMakeupAppointmentIds(fake as any, [])
    expect(ids.size).toBe(0)
    expect(fake.requestsByTable.get('appointment_absences') ?? 0).toBe(0)
  })

  it('funciona con cientos de citas (consulta por tandas, sin romper el límite de URL)', async () => {
    const appts = Array.from({ length: 450 }, (_, i) => ({ id: 'c-' + i, status: 'completed' }))
    const ids = await load(
      {
        appointment_absences: [absence('x', 'c-3'), absence('y', 'c-250'), absence('z', 'c-449')],
      },
      appts,
    )
    expect([...ids].sort()).toEqual(['c-250', 'c-3', 'c-449'])
  })

  it('si la consulta falla devuelve vacío (la regla vuelve a ser por estado) y no lanza', async () => {
    const broken = {
      from: () => ({
        select: () => ({
          in: () => Promise.resolve({ data: null, error: { message: 'boom' } }),
        }),
      }),
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ids = await fetchMakeupAppointmentIds(broken as any, [{ id: 'a', status: 'completed' }])
    expect(ids.size).toBe(0)
  })
})
