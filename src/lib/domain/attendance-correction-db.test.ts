import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/db'
import { createFakeSupabase, type FakeTables } from '@/lib/supabase/testing'
import { planCorrection } from './attendance-correction'
import { applyCorrectionPlan, loadCorrectionContext } from './attendance-correction-db'

const actor = { id: 'u9', role: 'coordinadora_terapias', name: 'Coordinación' }

const appointment = (over: Record<string, unknown> = {}) => ({
  id: 'a1',
  status: 'completed',
  child_id: 'c1',
  therapist_id: 't1',
  event_type: 'terapia',
  starts_at: '2026-12-03T16:00:00Z',
  completed_at: '2026-12-03T16:30:00Z',
  dispatched_at: '2026-12-03T16:40:00Z',
  handed_to_reception_at: null,
  late_fee_status: 'none',
  parent_appointment_id: null,
  ...over,
})

const asDb = (db: unknown) => db as SupabaseClient<Database>

const load = (tables: FakeTables) =>
  loadCorrectionContext(asDb(createFakeSupabase(tables)), 'a1', actor, '2026-12-10')

/** Registra las escrituras en orden; `failOn` hace fallar una (`tabla.operación`). */
function recorder(failOn?: string) {
  const calls: { op: string; payload?: Record<string, unknown> }[] = []
  const db = {
    from(table: string) {
      const chain = (op: string, payload?: Record<string, unknown>) => {
        const builder = {
          eq: () => builder,
          in: () => builder,
          is: () => builder,
          then: (resolve: (v: { error: { message: string } | null }) => unknown) => {
            const key = `${table}.${op}`
            calls.push({ op: key, payload })
            return resolve({ error: key === failOn ? { message: 'falla' } : null })
          },
        }
        return builder
      }
      return {
        insert: (p: Record<string, unknown>) => chain('insert', p),
        update: (p: Record<string, unknown>) => chain('update', p),
        delete: () => chain('delete'),
      }
    },
  }
  return { db: asDb(db), calls }
}

async function correct(tables: FakeTables, failOn?: string) {
  const loaded = await load(tables)
  if (!loaded) throw new Error('sin cita')
  const plan = planCorrection(loaded.ctx, 'mark_absent')
  if (!plan.ok) throw new Error(plan.error)
  const rec = recorder(failOn)
  const result = await applyCorrectionPlan(rec.db, loaded, plan, {
    actor,
    action: 'mark_absent',
    reason: 'se marcó por error',
  })
  return { result, calls: rec.calls }
}

describe('loadCorrectionContext', () => {
  it('sigue una reposición reagendada hasta la cita vigente', async () => {
    const loaded = await load({
      appointments: [
        appointment({ status: 'no_show' }),
        appointment({ id: 'm1', status: 'rescheduled' }),
        appointment({ id: 'm2', status: 'replacement', parent_appointment_id: 'm1' }),
      ],
      appointment_absences: [
        { id: 'ab1', appointment_id: 'a1', status: 'replaced', replacement_appointment_id: 'm1' },
      ],
    })
    expect(loaded?.ctx.makeup).toMatchObject({ id: 'm2', status: 'replacement' })
  })

  it('reconoce que la cita es en sí una reposición', async () => {
    const loaded = await load({
      appointments: [appointment()],
      appointment_absences: [
        { id: 'ab0', appointment_id: 'x', status: 'replaced', replacement_appointment_id: 'a1' },
      ],
    })
    expect(loaded?.ctx.isMakeup).toBe(true)
  })

  it('un borrador de reporte vacío no cuenta; uno escrito sí', async () => {
    const base = {
      appointments: [appointment()],
      therapy_sessions: [{ id: 's1', appointment_id: 'a1', therapist_id: 't1', ended_at: 'x' }],
    }
    const empty = { id: 'r1', session_id: 's1', status: 'draft', actividades: '' }
    expect((await load({ ...base, session_reports: [empty] }))?.ctx.hasReport).toBe(false)
    const written = { ...empty, actividades: 'Trabajamos pinza fina' }
    expect((await load({ ...base, session_reports: [written] }))?.ctx.hasReport).toBe(true)
  })

  it('devuelve null si la cita no existe', async () => {
    expect(await load({ appointments: [] })).toBeNull()
  })
})

describe('applyCorrectionPlan', () => {
  const tables = { appointments: [appointment()] }

  it('escribe el registro primero y la cita de última', async () => {
    const { result, calls } = await correct(tables)
    expect(result.ok).toBe(true)
    expect(calls.map((c) => c.op)).toEqual([
      'appointment_corrections.insert',
      'appointment_absences.insert',
      'appointments.update',
    ])
    expect(calls[0].payload).toMatchObject({
      actor_user_id: 'u9',
      actor_name: 'Coordinación',
      action: 'mark_absent',
      from_status: 'completed',
      to_status: 'no_show',
      reason: 'se marcó por error',
    })
    expect(calls[2].payload).toMatchObject({ status: 'no_show', completed_at: null })
  })

  it('sin registro no cambia nada (falta la migración 0189)', async () => {
    const { result, calls } = await correct(tables, 'appointment_corrections.insert')
    expect(result).toMatchObject({ ok: false })
    expect(calls).toHaveLength(1)
  })

  it('si falla un paso, la cita no se toca y se puede repetir', async () => {
    const { result, calls } = await correct(tables, 'appointment_absences.insert')
    expect(result.ok).toBe(false)
    expect(calls.map((c) => c.op)).not.toContain('appointments.update')
  })
})
