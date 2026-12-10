/**
 * La revisión de cobros contra la agenda, con un plan que guarda la misma terapia
 * dos veces: una activa y otra apagada (casilla «Activa» desmarcada).
 *
 * Al generar el ciclo las dos entradas reciben las mismas sesiones y precio, así
 * que sumar la apagada duplica el cobro.
 */
import { describe, expect, it, vi } from 'vitest'
import { createFakeSupabase, type FakeTables } from '@/lib/supabase/testing'
import { previewMonthChargeSync } from './cycle-charge-sync'

const db = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]> }))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => createFakeSupabase(db.tables),
}))
vi.mock('@/lib/auth/effective-user', () => ({
  getEffectiveUser: async () => ({ appUser: { id: 'u1', role: 'admin' } }),
}))
vi.mock('./kinetic-invoices', () => ({ createInvoiceForCycle: vi.fn() }))

const therapy = (active: boolean) => ({
  service: 'ocupacional',
  active,
  sessions_per_month: 3,
  unit_cost_usd: 40,
})

const appointment = (id: string, day: string) => ({
  id,
  child_id: 'c1',
  event_type: 'terapia',
  service_type: 'ocupacional',
  status: 'scheduled',
  starts_at: `2026-12-${day}T21:30:00.000Z`,
})

function tables(appointmentDays: string[]): FakeTables {
  return {
    monthly_session_cycles: [
      {
        id: 'cy1',
        child_id: 'c1',
        period_month: '2026-12-01',
        status: 'generated',
        payment_status: 'pending',
        payment_amount_usd: 120,
        discount_kind: 'none',
        discount_value: 0,
        invoice_id: 'inv1',
        treatment_plan_snapshot: { therapies_json: [therapy(true), therapy(false)] },
      },
    ],
    appointments: appointmentDays.map((day, i) => appointment(`a${i}`, day)),
    children: [{ id: 'c1', full_name: 'Prueba Escobar', current_phase_code: null }],
    service_catalog: [],
    appointment_absences: [],
  }
}

describe('revisión de cobros con una terapia apagada en el plan', () => {
  it('no la suma: un ciclo que ya cuadra no aparece', async () => {
    db.tables = tables(['04', '11', '18'])

    const res = await previewMonthChargeSync('2026-12-01')

    expect(res).toEqual({ ok: true, rows: [] })
  })

  it('al agregar una cita, cobra solo la terapia activa', async () => {
    db.tables = tables(['04', '11', '18', '21'])

    const res = await previewMonthChargeSync('2026-12-01')

    expect(res.ok && res.rows.map((r) => [r.currentAmount, r.newAmount])).toEqual([[120, 160]])
  })
})
