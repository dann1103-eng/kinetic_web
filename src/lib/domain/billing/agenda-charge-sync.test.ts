import { describe, it, expect } from 'vitest'
import {
  billableSessionCounts,
  needsChargeSync,
  paidCycleCarry,
  periodMonthOfSV,
  therapiesSyncedToAgenda,
  withPriorSessionCounts,
} from './agenda-charge-sync'
import { withSessionsOverride } from './manual-overrides'
import type { TreatmentPlanTherapyEntry } from '@/types/db'

const appt = (service: string, status = 'scheduled', event_type = 'terapia') => ({
  service_type: service,
  status,
  event_type,
})

describe('billableSessionCounts', () => {
  it('cuenta las citas programadas por servicio', () => {
    const counts = billableSessionCounts([
      appt('conductual'),
      appt('conductual'),
      appt('lenguaje'),
    ])
    expect(counts.get('conductual')).toBe(2)
    expect(counts.get('lenguaje')).toBe(1)
  })

  it('NO cuenta las reposiciones (reponen una falta ya cobrada)', () => {
    const counts = billableSessionCounts([appt('conductual'), appt('conductual', 'replacement')])
    expect(counts.get('conductual')).toBe(1)
  })

  it('NO cuenta las lápidas de citas movidas o regeneradas', () => {
    const counts = billableSessionCounts([appt('lenguaje'), appt('lenguaje', 'rescheduled')])
    expect(counts.get('lenguaje')).toBe(1)
  })

  it('SÍ cuenta faltas y cancelaciones: se cobran y se acreditan por rollover', () => {
    const counts = billableSessionCounts([
      appt('lenguaje', 'no_show'),
      appt('lenguaje', 'late_cancel'),
      appt('lenguaje', 'cancelled'),
      appt('lenguaje', 'completed'),
    ])
    expect(counts.get('lenguaje')).toBe(4)
  })

  it('ignora programas matutinos (mensualidad fija) y eventos que no son terapia', () => {
    const counts = billableSessionCounts([
      appt('blue_kids', 'scheduled', 'programa_matutino'),
      appt('blue_kids'),
      appt('lenguaje', 'scheduled', 'evaluacion'),
    ])
    expect(counts.size).toBe(0)
  })
})

describe('billableSessionCounts — una reposición cambia de estado', () => {
  // La reposición nace 'replacement' (no se cobra) pero después pasa a
  // 'completed' o 'no_show'. Se reconoce por su id, no por el estado.
  const conId = (id: string, service: string, status: string) => ({ ...appt(service, status), id })
  const reposiciones = new Set(['repo-8ene'])

  it('NO cuenta una reposición a la que el niño/a no asistió (no_show)', () => {
    const counts = billableSessionCounts(
      [
        conId('s-1', 'lenguaje', 'scheduled'),
        conId('s-2', 'lenguaje', 'scheduled'),
        conId('s-3', 'lenguaje', 'scheduled'),
        conId('repo-8ene', 'lenguaje', 'no_show'),
      ],
      reposiciones,
    )
    expect(counts.get('lenguaje')).toBe(3)
  })

  it('NO cuenta una reposición ya completada', () => {
    const counts = billableSessionCounts(
      [conId('s-1', 'lenguaje', 'scheduled'), conId('repo-8ene', 'lenguaje', 'completed')],
      reposiciones,
    )
    expect(counts.get('lenguaje')).toBe(1)
  })

  it('una falta común sigue contando aunque haya reposiciones en el mes', () => {
    const counts = billableSessionCounts(
      [conId('falta', 'lenguaje', 'no_show'), conId('repo-8ene', 'lenguaje', 'no_show')],
      reposiciones,
    )
    expect(counts.get('lenguaje')).toBe(1)
  })

  it('sin el conjunto de reposiciones se comporta como antes', () => {
    const counts = billableSessionCounts([conId('repo-8ene', 'lenguaje', 'no_show')])
    expect(counts.get('lenguaje')).toBe(1)
  })
})

describe('periodMonthOfSV', () => {
  it('usa la hora de El Salvador, no UTC', () => {
    // 2026-09-01T02:00Z = 31-ago 20:00 en SV → pertenece a agosto.
    expect(periodMonthOfSV('2026-09-01T02:00:00Z')).toBe('2026-08-01')
    expect(periodMonthOfSV('2026-08-10T22:00:00Z')).toBe('2026-08-01')
  })
})

describe('therapiesSyncedToAgenda', () => {
  const plan = (): TreatmentPlanTherapyEntry[] =>
    [
      { service: 'lenguaje', active: true, sessions_per_month: 7, unit_cost_usd: 25, billing_mode: 'per_session' },
      { service: 'conductual', active: true, sessions_per_month: 3, unit_cost_usd: 40, billing_mode: 'per_session' },
    ] as TreatmentPlanTherapyEntry[]

  const noPrice = () => 0

  it('el caso reportado: la terapia extra sube las sesiones cobradas', () => {
    const counts = new Map([['lenguaje', 7], ['conductual', 4]])
    const res = therapiesSyncedToAgenda(plan(), counts, noPrice)
    expect(res.changed).toBe(true)
    expect(res.therapies.find((t) => t.service === 'conductual')?.sessions_per_month).toBe(4)
    expect(res.therapies.find((t) => t.service === 'lenguaje')?.sessions_per_month).toBe(7)
  })

  it('es idempotente: si la agenda ya coincide, no marca cambios', () => {
    const counts = new Map([['lenguaje', 7], ['conductual', 3]])
    expect(therapiesSyncedToAgenda(plan(), counts, noPrice).changed).toBe(false)
  })

  it('borrar una cita baja las sesiones cobradas', () => {
    const counts = new Map([['lenguaje', 7], ['conductual', 2]])
    const res = therapiesSyncedToAgenda(plan(), counts, noPrice)
    expect(res.therapies.find((t) => t.service === 'conductual')?.sessions_per_month).toBe(2)
  })

  it('un servicio sin citas en el mes NO se pone en cero', () => {
    // Anular la agenda del ciclo no debe vaciar el cobro en silencio.
    const res = therapiesSyncedToAgenda(plan(), new Map([['lenguaje', 7]]), noPrice)
    expect(res.therapies.find((t) => t.service === 'conductual')?.sessions_per_month).toBe(3)
  })

  it('no toca las mensualidades fijas ni las terapias inactivas', () => {
    const therapies = [
      { service: 'blue_kids', active: true, sessions_per_month: 0, unit_cost_usd: 120, billing_mode: 'monthly_flat' },
      { service: 'sensorial', active: false, sessions_per_month: 4, unit_cost_usd: 20, billing_mode: 'per_session' },
    ] as TreatmentPlanTherapyEntry[]
    const counts = new Map([['blue_kids', 12], ['sensorial', 9]])
    const res = therapiesSyncedToAgenda(therapies, counts, noPrice)
    expect(res.changed).toBe(false)
    expect(res.therapies[0].sessions_per_month).toBe(0)
    expect(res.therapies[1].sessions_per_month).toBe(4)
  })

  it('una terapia fuera del plan se agrega con el precio del catálogo', () => {
    const counts = new Map([['lenguaje', 7], ['conductual', 3], ['sensorial', 1]])
    const res = therapiesSyncedToAgenda(plan(), counts, (s) => (s === 'sensorial' ? 20 : 0))
    expect(res.changed).toBe(true)
    const added = res.therapies.find((t) => t.service === 'sensorial')
    expect(added).toMatchObject({ sessions_per_month: 1, unit_cost_usd: 20, active: true })
    expect(res.unpricedServices).toEqual([])
  })

  it('una terapia del plan SIN precio lo toma del catálogo', () => {
    // El snapshot de un ciclo copia el plan, y el plan ya no guarda precios: sin
    // este respaldo, recalcular el monto daba $0 y borraba el cobro del mes.
    const sinPrecio = [
      { service: 'conductual', active: true, sessions_per_month: 6, unit_cost_usd: 0, billing_mode: 'per_session' },
    ] as TreatmentPlanTherapyEntry[]
    const res = therapiesSyncedToAgenda(sinPrecio, new Map([['conductual', 6]]), () => 40)
    expect(res.changed).toBe(true)
    expect(res.therapies[0].unit_cost_usd).toBe(40)
    expect(res.therapies[0].sessions_per_month).toBe(6)
    expect(res.backfilledPrices).toEqual([{ service: 'conductual', unitCost: 40 }])
  })

  it('una mensualidad fija sin precio también lo toma del catálogo', () => {
    const flat = [
      { service: 'blue_kids', active: true, sessions_per_month: 0, unit_cost_usd: 0, billing_mode: 'monthly_flat' },
    ] as TreatmentPlanTherapyEntry[]
    const res = therapiesSyncedToAgenda(flat, new Map([['lenguaje', 2]]), () => 170)
    expect(res.therapies[0].unit_cost_usd).toBe(170)
  })

  it('si el catálogo tampoco tiene precio, lo reporta y deja el cero', () => {
    const sinPrecio = [
      { service: 'conductual', active: true, sessions_per_month: 6, unit_cost_usd: 0, billing_mode: 'per_session' },
    ] as TreatmentPlanTherapyEntry[]
    const res = therapiesSyncedToAgenda(sinPrecio, new Map([['conductual', 6]]), () => 0)
    expect(res.unpricedServices).toEqual(['conductual'])
    expect(res.therapies[0].unit_cost_usd).toBe(0)
  })

  it('una terapia sin precio de catálogo no se cobra y se reporta', () => {
    const counts = new Map([['lenguaje', 7], ['conductual', 3], ['sensorial', 1]])
    const res = therapiesSyncedToAgenda(plan(), counts, noPrice)
    expect(res.changed).toBe(false)
    expect(res.therapies).toHaveLength(2)
    expect(res.unpricedServices).toEqual(['sensorial'])
  })
})

describe('needsChargeSync', () => {
  it('marca el ciclo cuyo detalle ya cuadra pero cuyo monto quedó viejo', () => {
    // Caso real: 3 sesiones de Lenguaje en el snapshot y en la agenda, pero el
    // ciclo quedó registrado en $258 (4 sesiones) contra $236 del detalle.
    expect(
      needsChargeSync({ therapiesChanged: false, currentAmount: 258, newAmount: 236 }),
    ).toBe(true)
  })

  it('marca el ciclo cuyo detalle no cuadra con la agenda', () => {
    expect(needsChargeSync({ therapiesChanged: true, currentAmount: 236, newAmount: 236 })).toBe(
      true,
    )
  })

  it('no marca nada cuando todo cuadra', () => {
    expect(needsChargeSync({ therapiesChanged: false, currentAmount: 236, newAmount: 236 })).toBe(
      false,
    )
  })

  it('ignora diferencias por debajo del centavo', () => {
    expect(
      needsChargeSync({ therapiesChanged: false, currentAmount: 236, newAmount: 236.004 }),
    ).toBe(false)
  })
})

describe('therapiesSyncedToAgenda — cantidades fijadas a mano', () => {
  const noPrice = () => 0

  it('no pisa una cantidad marcada aunque la agenda diga otra cosa', () => {
    // Es lo que hace útil corregir: sin esto, mover una cita del mes revierte
    // la corrección en silencio.
    const therapies = [
      withSessionsOverride(
        {
          service: 'lenguaje',
          active: true,
          sessions_per_month: 4,
          unit_cost_usd: 22,
          billing_mode: 'per_session',
        } as TreatmentPlanTherapyEntry,
        3,
      ),
    ]
    const res = therapiesSyncedToAgenda(therapies, new Map([['lenguaje', 4]]), noPrice)

    expect(res.changed).toBe(false)
    expect(res.therapies[0].sessions_per_month).toBe(3)
    expect(res.overriddenServices).toEqual(['lenguaje'])
  })

  it('una terapia sin marcar se sigue emparejando', () => {
    const therapies = [
      {
        service: 'lenguaje',
        active: true,
        sessions_per_month: 4,
        unit_cost_usd: 22,
        billing_mode: 'per_session',
      } as TreatmentPlanTherapyEntry,
    ]
    const res = therapiesSyncedToAgenda(therapies, new Map([['lenguaje', 3]]), noPrice)

    expect(res.changed).toBe(true)
    expect(res.therapies[0].sessions_per_month).toBe(3)
    expect(res.overriddenServices).toEqual([])
  })

  it('a una entrada marcada igual se le rellena el precio faltante', () => {
    // La marca es de la CANTIDAD. Un snapshot sin precio seguiría recalculando
    // el mes en $0, que es el bug que el respaldo de catálogo evita.
    const therapies = [
      withSessionsOverride(
        {
          service: 'conductual',
          active: true,
          sessions_per_month: 6,
          unit_cost_usd: 0,
          billing_mode: 'per_session',
        } as TreatmentPlanTherapyEntry,
        3,
      ),
    ]
    const res = therapiesSyncedToAgenda(therapies, new Map([['conductual', 6]]), () => 40)

    expect(res.therapies[0].unit_cost_usd).toBe(40)
    expect(res.therapies[0].sessions_per_month).toBe(3)
    expect(res.changed).toBe(true)
  })
})

describe('withPriorSessionCounts — refrescar el plan sin re-cotizar el mes con la cuota', () => {
  const t = (service: string, sessions: number, over: Partial<TreatmentPlanTherapyEntry> = {}) =>
    ({ service, active: true, sessions_per_month: sessions, unit_cost_usd: 30, ...over }) as TreatmentPlanTherapyEntry

  it('una terapia que ya estaba en el ciclo conserva la cantidad del ciclo, no la cuota del plan', () => {
    // Caso real (dic 2026): el ciclo cobraba 3 sábados (el 26 se quitó por
    // Navidad) y el plan dice 4. Guardar el plan la subía a 4.
    const out = withPriorSessionCounts([t('sensorial', 4)], [t('sensorial', 3)])
    expect(out[0].sessions_per_month).toBe(3)
  })

  it('una terapia nueva en el plan toma la cuota del plan', () => {
    const out = withPriorSessionCounts([t('sensorial', 4), t('lenguaje', 4)], [t('sensorial', 3)])
    expect(out.map((x) => x.sessions_per_month)).toEqual([3, 4])
  })

  it('lo demás de la entrada viene del plan (terapista, precio ya resuelto)', () => {
    const out = withPriorSessionCounts(
      [t('sensorial', 4, { therapist_id: 'nueva', unit_cost_usd: 20 })],
      [t('sensorial', 3, { therapist_id: 'vieja', unit_cost_usd: 25 })],
    )
    expect(out[0]).toMatchObject({ therapist_id: 'nueva', unit_cost_usd: 20, sessions_per_month: 3 })
  })
})

describe('paidCycleCarry — lo que viaja al mes siguiente cuando cambia un mes pagado', () => {
  it('diferencia contra lo congelado al pagar', () => {
    expect(paidCycleCarry({ newAmount: 300, paidExpected: 270, rolloverMode: 'none', rolloverDiscountUsd: 0 })).toBe(30)
  })

  it('con rollover en modo descuento no infla el arrastre (lo congelado ya lo descontó)', () => {
    // Pagó 270 − 40 = 230. Nada cambió en la agenda: no hay nada que arrastrar.
    expect(paidCycleCarry({ newAmount: 270, paidExpected: 230, rolloverMode: 'discount', rolloverDiscountUsd: 40 })).toBe(0)
  })

  it('el descuento por rollover nunca deja el mes en negativo', () => {
    expect(paidCycleCarry({ newAmount: 20, paidExpected: 0, rolloverMode: 'discount', rolloverDiscountUsd: 40 })).toBe(0)
  })
})
