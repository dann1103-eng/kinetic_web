import { describe, expect, it } from 'vitest'
import {
  planMembershipDayAdoptions,
  planMembershipDaysRestore,
  previousPeriodMonth,
  type CycleDaysLite,
  type MembershipDaysLite,
} from './group-membership-sync'

const ALL = ['mon', 'tue', 'wed', 'thu', 'fri']
const TUE_THU = ['tue', 'thu']

describe('previousPeriodMonth', () => {
  it('mes anterior en formato YYYY-MM-01', () => {
    expect(previousPeriodMonth('2026-12-01')).toBe('2026-11-01')
    expect(previousPeriodMonth('2026-02-01')).toBe('2026-01-01')
  })

  it('cruza el cambio de año', () => {
    expect(previousPeriodMonth('2026-01-01')).toBe('2025-12-01')
  })

  it('acepta YYYY-MM', () => {
    expect(previousPeriodMonth('2026-03')).toBe('2026-02-01')
  })
})

describe('planMembershipDaysRestore — un ciclo de mes futuro no pisa los días del mes en curso', () => {
  it('devuelve los días de antes si el RPC los cambió y el grupo es el mismo', () => {
    expect(
      planMembershipDaysRestore(
        { group_id: 'g1', attendance_days: TUE_THU },
        { group_id: 'g1', attendance_days: ALL },
      ),
    ).toEqual(TUE_THU)
  })

  it('no hace nada si los días no cambiaron', () => {
    expect(
      planMembershipDaysRestore(
        { group_id: 'g1', attendance_days: TUE_THU },
        { group_id: 'g1', attendance_days: ['thu', 'tue'] },
      ),
    ).toBeNull()
  })

  it('no hace nada si el niño cambió de grupo (de eso se encarga la sincronización de grupos)', () => {
    expect(
      planMembershipDaysRestore(
        { group_id: 'g1', attendance_days: TUE_THU },
        { group_id: 'g2', attendance_days: ALL },
      ),
    ).toBeNull()
  })

  it('no hace nada si no había membresía antes o no hay ahora', () => {
    expect(planMembershipDaysRestore(null, { group_id: 'g1', attendance_days: ALL })).toBeNull()
    expect(planMembershipDaysRestore({ group_id: 'g1', attendance_days: TUE_THU }, null)).toBeNull()
  })
})

describe('planMembershipDayAdoptions — al llegar el mes, rige el ciclo de ese mes', () => {
  const membership = (over: Partial<MembershipDaysLite> = {}): MembershipDaysLite => ({
    child_id: 'c1',
    group_id: 'g1',
    attendance_days: TUE_THU,
    ...over,
  })
  const cycle = (over: Partial<CycleDaysLite> = {}): CycleDaysLite => ({
    child_id: 'c1',
    program_group_id: 'g1',
    attendance_days: ALL,
    ...over,
  })

  it('adopta los días del ciclo nuevo si nadie tocó la membresía (= días del ciclo anterior)', () => {
    expect(
      planMembershipDayAdoptions({
        memberships: [membership()],
        currentCycles: [cycle({ attendance_days: ['mon', 'wed', 'fri'] })],
        previousCycles: [cycle({ attendance_days: TUE_THU })],
      }),
    ).toEqual([{ child_id: 'c1', group_id: 'g1', attendance_days: ['mon', 'wed', 'fri'] }])
  })

  it('respeta un ajuste manual: la membresía ya no coincide con el ciclo anterior', () => {
    expect(
      planMembershipDayAdoptions({
        memberships: [membership({ attendance_days: ['tue'] })],
        currentCycles: [cycle({ attendance_days: ALL })],
        previousCycles: [cycle({ attendance_days: TUE_THU })],
      }),
    ).toEqual([])
  })

  it('no hace nada si ya coincide con el ciclo del mes', () => {
    expect(
      planMembershipDayAdoptions({
        memberships: [membership({ attendance_days: ['thu', 'tue'] })],
        currentCycles: [cycle({ attendance_days: TUE_THU })],
        previousCycles: [cycle({ attendance_days: TUE_THU })],
      }),
    ).toEqual([])
  })

  it('sin ciclo anterior no puede probar que nadie tocó la membresía: no hace nada', () => {
    expect(
      planMembershipDayAdoptions({
        memberships: [membership()],
        currentCycles: [cycle({ attendance_days: ALL })],
        previousCycles: [],
      }),
    ).toEqual([])
  })

  it('el ciclo del mes sin días registrados no manda', () => {
    expect(
      planMembershipDayAdoptions({
        memberships: [membership()],
        currentCycles: [cycle({ attendance_days: null })],
        previousCycles: [cycle({ attendance_days: TUE_THU })],
      }),
    ).toEqual([])
  })

  it('no toca si el grupo del ciclo no es el de la membresía (eso lo mueve la sincronización de grupos)', () => {
    expect(
      planMembershipDayAdoptions({
        memberships: [membership()],
        currentCycles: [cycle({ program_group_id: 'g2', attendance_days: ALL })],
        previousCycles: [cycle({ attendance_days: TUE_THU })],
      }),
    ).toEqual([])
  })

  it('el ciclo anterior debe ser del mismo grupo', () => {
    expect(
      planMembershipDayAdoptions({
        memberships: [membership()],
        currentCycles: [cycle({ attendance_days: ALL })],
        previousCycles: [cycle({ program_group_id: 'g9', attendance_days: TUE_THU })],
      }),
    ).toEqual([])
  })

  it('una membresía sin días (= todos) no se considera sin tocar', () => {
    expect(
      planMembershipDayAdoptions({
        memberships: [membership({ attendance_days: [] })],
        currentCycles: [cycle({ attendance_days: TUE_THU })],
        previousCycles: [cycle({ attendance_days: TUE_THU })],
      }),
    ).toEqual([])
  })

  it('resuelve cada niño por separado', () => {
    expect(
      planMembershipDayAdoptions({
        memberships: [
          membership({ child_id: 'c1' }),
          membership({ child_id: 'c2', attendance_days: ['tue'] }),
        ],
        currentCycles: [
          cycle({ child_id: 'c1', attendance_days: ALL }),
          cycle({ child_id: 'c2', attendance_days: ALL }),
        ],
        previousCycles: [
          cycle({ child_id: 'c1', attendance_days: TUE_THU }),
          cycle({ child_id: 'c2', attendance_days: TUE_THU }),
        ],
      }),
    ).toEqual([{ child_id: 'c1', group_id: 'g1', attendance_days: ALL }])
  })
})
