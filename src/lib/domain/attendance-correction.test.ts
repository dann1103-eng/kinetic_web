import { describe, expect, it } from 'vitest'
import {
  correctionOptions,
  planCorrection,
  type CorrectionContext,
  type CorrectionPlan,
} from './attendance-correction'

type Appt = CorrectionContext['appointment']

/** Cita de hoy a las 10:00 (SV), finalizada y sin entregar. */
function ctx(
  over: Partial<Omit<CorrectionContext, 'appointment'>> = {},
  appt: Partial<Appt> = {},
): CorrectionContext {
  return {
    appointment: {
      id: 'a1',
      status: 'completed',
      child_id: 'c1',
      therapist_id: 't1',
      event_type: 'terapia',
      starts_at: '2026-12-10T16:00:00Z',
      dispatched_at: null,
      handed_to_reception_at: null,
      late_fee_status: 'none',
      ...appt,
    },
    session: { id: 's1', therapist_id: 't1', ended_at: '2026-12-10T16:30:00Z' },
    absence: null,
    makeup: null,
    isMakeup: false,
    hasReport: false,
    actor: { id: 't1', role: 'terapista' },
    todaySV: '2026-12-10',
    ...over,
  }
}

const coord = { id: 'u9', role: 'coordinadora_terapias' }
const openSession = { id: 's1', therapist_id: 't1', ended_at: null }
const pendingAbsence = { id: 'ab1', status: 'pending' as const, reported_by_user_id: 't1' }
const replacedAbsence = { id: 'ab1', status: 'replaced' as const, reported_by_user_id: 't1' }
const makeup = (status: 'replacement' | 'completed' | 'no_show') => ({
  id: 'm1',
  status,
  starts_at: '2026-12-18T21:00:00Z',
})

function ok(plan: CorrectionPlan) {
  if (!plan.ok) throw new Error(`bloqueado: ${plan.error}`)
  return plan
}
function blocked(plan: CorrectionPlan) {
  if (plan.ok) throw new Error(`se permitió: ${plan.toStatus}`)
  return plan.error
}

describe('deshacer (la miss)', () => {
  it('en curso vuelve a pendiente y borra la sesión', () => {
    const p = ok(planCorrection(ctx({ session: openSession }, { status: 'in_progress' }), 'undo'))
    expect(p.toStatus).toBe('scheduled')
    expect(p.session).toBe('delete')
  })

  it('una reposición en curso vuelve a reposición', () => {
    const c = ctx({ session: openSession, isMakeup: true }, { status: 'in_progress' })
    expect(ok(planCorrection(c, 'undo')).toStatus).toBe('replacement')
  })

  it('finalizada sin entregar vuelve a en curso', () => {
    const p = ok(planCorrection(ctx(), 'undo'))
    expect(p.toStatus).toBe('in_progress')
    expect(p.session).toBe('reopen')
    expect(p.appointment.completed_at).toBeNull()
  })

  it('su inasistencia vuelve a pendiente y quita la solicitud', () => {
    const c = ctx({ session: null, absence: pendingAbsence }, { status: 'no_show' })
    const p = ok(planCorrection(c, 'undo'))
    expect(p.toStatus).toBe('scheduled')
    expect(p.absence).toBe('delete')
    expect(p.session).toBe('keep')
  })

  it('no quita una inasistencia que marcó otra persona', () => {
    const c = ctx(
      { session: null, absence: { ...pendingAbsence, reported_by_user_id: 'u9' } },
      { status: 'no_show' },
    )
    expect(blocked(planCorrection(c, 'undo'))).toMatch(/no la marcaste/)
  })

  it('no quita una inasistencia ya resuelta', () => {
    const c = ctx(
      { session: null, absence: replacedAbsence, makeup: makeup('replacement') },
      { status: 'no_show' },
    )
    expect(blocked(planCorrection(c, 'undo'))).toMatch(/ya se resolvió/)
  })

  it('se bloquea si el niño ya fue entregado o está en recepción', () => {
    for (const mark of [
      { dispatched_at: '2026-12-10T16:40:00Z' },
      { handed_to_reception_at: '2026-12-10T16:40:00Z' },
    ]) {
      expect(blocked(planCorrection(ctx({}, mark), 'undo'))).toMatch(/ya fue entregado/)
    }
  })

  it('solo el mismo día, contado en hora de El Salvador', () => {
    expect(blocked(planCorrection(ctx({ todaySV: '2026-12-11' }), 'undo'))).toMatch(/mismo día/)
    // 11-dic 02:00 UTC es 10-dic 20:00 en El Salvador.
    expect(planCorrection(ctx({}, { starts_at: '2026-12-11T02:00:00Z' }), 'undo').ok).toBe(true)
  })

  it('no deja deshacer la cita de otra terapista', () => {
    const c = ctx({ actor: { id: 't2', role: 'terapista' } })
    expect(blocked(planCorrection(c, 'undo'))).toMatch(/Solo la terapista/)
  })

  it('con reporte escrito no se borra el inicio', () => {
    const c = ctx({ session: openSession, hasReport: true }, { status: 'in_progress' })
    expect(blocked(planCorrection(c, 'undo'))).toMatch(/reporte/)
  })

  it('no aplica a citas sin niño, a programas matutinos ni a pendientes', () => {
    expect(planCorrection(ctx({}, { child_id: null }), 'undo').ok).toBe(false)
    expect(planCorrection(ctx({}, { event_type: 'programa_matutino' }), 'undo').ok).toBe(false)
    expect(blocked(planCorrection(ctx({ session: null }, { status: 'scheduled' }), 'undo'))).toMatch(
      /nada que deshacer/,
    )
  })
})

describe('corregir (coordinación)', () => {
  const delivered = {
    starts_at: '2026-12-03T16:00:00Z',
    dispatched_at: '2026-12-03T16:40:00Z',
  }

  it('la terapista no puede corregir', () => {
    expect(blocked(planCorrection(ctx(), 'mark_absent'))).toMatch(/coordinación/)
  })

  it('finalizada y entregada otro día pasa a «no asistió» con reposición pendiente', () => {
    const p = ok(planCorrection(ctx({ actor: coord }, delivered), 'mark_absent'))
    expect(p.toStatus).toBe('no_show')
    expect(p.absence).toBe('pending')
    expect(p.appointment).toMatchObject({
      completed_at: null,
      dispatched_at: null,
      handed_to_reception_at: null,
      dispatch_type: null,
      late_fee_status: 'none',
    })
  })

  it('un cargo de recogida ya cobrado se conserva y se avisa', () => {
    const c = ctx({ actor: coord }, { ...delivered, late_fee_status: 'charged' })
    const p = ok(planCorrection(c, 'mark_absent'))
    expect(p.appointment).not.toHaveProperty('late_fee_status')
    expect(p.warnings.join(' ')).toMatch(/factura/)
  })

  it('con reporte escrito «no asistió» avisa y conserva la sesión', () => {
    const p = ok(planCorrection(ctx({ actor: coord, hasReport: true }), 'mark_absent'))
    expect(p.session).toBe('keep')
    expect(p.warnings.join(' ')).toMatch(/reporte/)
  })

  it('«sí asistió» finaliza sin abrir el aviso de recogida y quita la solicitud', () => {
    const c = ctx({ actor: coord, session: null, absence: pendingAbsence }, { status: 'no_show' })
    const p = ok(planCorrection(c, 'mark_attended'))
    expect(p.toStatus).toBe('completed')
    expect(p.appointment.completed_at).toBeNull()
    expect(p.absence).toBe('delete')
    expect(p.removeMakeupId).toBeNull()
  })

  it('quita la reposición agendada que no se ha dado, y avisa la fecha', () => {
    const c = ctx(
      { actor: coord, absence: replacedAbsence, makeup: makeup('replacement') },
      { status: 'no_show' },
    )
    const p = ok(planCorrection(c, 'mark_attended'))
    expect(p.removeMakeupId).toBe('m1')
    expect(p.warnings.join(' ')).toMatch(/18/)
  })

  it('bloquea si la reposición ya se dio o el niño faltó a ella', () => {
    for (const status of ['completed', 'no_show'] as const) {
      const c = ctx(
        { actor: coord, absence: replacedAbsence, makeup: makeup(status) },
        { status: 'no_show' },
      )
      expect(blocked(planCorrection(c, 'mark_attended'))).toMatch(/dos veces/)
      expect(blocked(planCorrection(c, 'reset_pending'))).toMatch(/dos veces/)
    }
  })

  it('«volver a pendiente» solo para hoy o futuro, y sin reporte', () => {
    const p = ok(planCorrection(ctx({ actor: coord }), 'reset_pending'))
    expect(p.toStatus).toBe('scheduled')
    expect(p.session).toBe('delete')
    expect(blocked(planCorrection(ctx({ actor: coord }, delivered), 'reset_pending'))).toMatch(
      /hoy o futura/,
    )
    expect(
      blocked(planCorrection(ctx({ actor: coord, hasReport: true }), 'reset_pending')),
    ).toMatch(/reporte/)
  })
})

describe('una acción que no existe', () => {
  it('no cae en «volver a pendiente»', () => {
    const c = ctx({ actor: coord })
    expect(planCorrection(c, 'toString' as never).ok).toBe(false)
  })
})

describe('opciones que se ofrecen', () => {
  const actions = (c: CorrectionContext) => correctionOptions(c).map((o) => o.action)

  it('finalizada de otro día: solo «no asistió»', () => {
    const c = ctx({ actor: coord }, { starts_at: '2026-12-03T16:00:00Z' })
    expect(actions(c)).toEqual(['mark_absent'])
  })

  it('inasistencia de hoy: «sí asistió» y «volver a pendiente»', () => {
    const c = ctx({ actor: coord, absence: pendingAbsence }, { status: 'no_show' })
    expect(actions(c)).toEqual(['mark_attended', 'reset_pending'])
  })

  it('nada para quien no es de coordinación ni para una cita pendiente', () => {
    expect(actions(ctx())).toEqual([])
    expect(actions(ctx({ actor: coord }, { status: 'scheduled' }))).toEqual([])
  })
})
