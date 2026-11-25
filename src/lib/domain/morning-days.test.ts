import { describe, expect, it } from 'vitest'
import {
  morningCandidatesKey,
  morningSelectionChanged,
  sameDays,
  suggestAttendanceDays,
  type PreviousCycleDays,
} from './morning-days'

const ALL = ['mon', 'tue', 'wed', 'thu', 'fri']

function cycle(over: Partial<PreviousCycleDays> & Pick<PreviousCycleDays, 'period_month'>): PreviousCycleDays {
  return {
    program_group_id: 'g-bk4',
    attendance_days: ['tue', 'thu'],
    status: 'generated',
    ...over,
  }
}

describe('sameDays', () => {
  it('no depende del orden', () => {
    expect(sameDays(['tue', 'thu'], ['thu', 'tue'])).toBe(true)
  })

  it('null, undefined y vacío cuentan como "sin días"', () => {
    expect(sameDays(null, [])).toBe(true)
    expect(sameDays(undefined, null)).toBe(true)
  })

  it('distingue conjuntos distintos', () => {
    expect(sameDays(['tue', 'thu'], ALL)).toBe(false)
    expect(sameDays(['tue'], [])).toBe(false)
  })
})

describe('suggestAttendanceDays — qué días trae marcados un ciclo nuevo', () => {
  it('sin ciclos previos: todos los días del grupo (el comportamiento de siempre)', () => {
    expect(
      suggestAttendanceDays({
        groupId: 'g-bk4',
        groupMeetingDays: ALL,
        periodMonth: '2026-12',
        previousCycles: [],
      }),
    ).toEqual(ALL)
  })

  it('repite los días del ciclo anterior del mismo grupo (el caso: martes y jueves)', () => {
    expect(
      suggestAttendanceDays({
        groupId: 'g-bk4',
        groupMeetingDays: ALL,
        periodMonth: '2026-12',
        previousCycles: [cycle({ period_month: '2026-11-01' })],
      }),
    ).toEqual(['tue', 'thu'])
  })

  it('toma el ciclo más reciente anterior al mes que se genera', () => {
    expect(
      suggestAttendanceDays({
        groupId: 'g-bk4',
        groupMeetingDays: ALL,
        periodMonth: '2026-12',
        previousCycles: [
          cycle({ period_month: '2026-09-01', attendance_days: ALL }),
          cycle({ period_month: '2026-11-01', attendance_days: ['tue', 'thu'] }),
          cycle({ period_month: '2026-10-01', attendance_days: ['mon', 'wed'] }),
        ],
      }),
    ).toEqual(['tue', 'thu'])
  })

  it('un ciclo posterior no manda sobre uno anterior', () => {
    expect(
      suggestAttendanceDays({
        groupId: 'g-bk4',
        groupMeetingDays: ALL,
        periodMonth: '2026-11',
        previousCycles: [
          cycle({ period_month: '2026-10-01', attendance_days: ['tue', 'thu'] }),
          cycle({ period_month: '2026-12-01', attendance_days: ALL }),
        ],
      }),
    ).toEqual(['tue', 'thu'])
  })

  it('si solo hay ciclos posteriores, usa el más cercano', () => {
    expect(
      suggestAttendanceDays({
        groupId: 'g-bk4',
        groupMeetingDays: ALL,
        periodMonth: '2026-10',
        previousCycles: [
          cycle({ period_month: '2026-12-01', attendance_days: ['mon'] }),
          cycle({ period_month: '2026-11-01', attendance_days: ['tue', 'thu'] }),
        ],
      }),
    ).toEqual(['tue', 'thu'])
  })

  it('ignora ciclos de otro grupo: cambió de grupo, empieza de cero', () => {
    expect(
      suggestAttendanceDays({
        groupId: 'g-bk4',
        groupMeetingDays: ALL,
        periodMonth: '2026-12',
        previousCycles: [cycle({ period_month: '2026-11-01', program_group_id: 'g-bk1' })],
      }),
    ).toEqual(ALL)
  })

  it('ignora ciclos anulados', () => {
    expect(
      suggestAttendanceDays({
        groupId: 'g-bk4',
        groupMeetingDays: ALL,
        periodMonth: '2026-12',
        previousCycles: [cycle({ period_month: '2026-11-01', status: 'cancelled' })],
      }),
    ).toEqual(ALL)
  })

  it('un ciclo viejo sin días registrados no cuenta', () => {
    expect(
      suggestAttendanceDays({
        groupId: 'g-bk4',
        groupMeetingDays: ALL,
        periodMonth: '2026-12',
        previousCycles: [
          cycle({ period_month: '2026-11-01', attendance_days: null }),
          cycle({ period_month: '2026-10-01', attendance_days: [] }),
        ],
      }),
    ).toEqual(ALL)
  })

  it('solo deja días en los que el grupo se reúne', () => {
    expect(
      suggestAttendanceDays({
        groupId: 'g-bk4',
        groupMeetingDays: ['tue', 'wed', 'thu'],
        periodMonth: '2026-12',
        previousCycles: [cycle({ period_month: '2026-11-01', attendance_days: ['mon', 'tue', 'thu'] })],
      }),
    ).toEqual(['tue', 'thu'])
  })

  it('si el grupo ya no se reúne ningún día de los anteriores, vuelve a todos', () => {
    expect(
      suggestAttendanceDays({
        groupId: 'g-bk4',
        groupMeetingDays: ['wed', 'fri'],
        periodMonth: '2026-12',
        previousCycles: [cycle({ period_month: '2026-11-01', attendance_days: ['tue', 'thu'] })],
      }),
    ).toEqual(['wed', 'fri'])
  })

  it('acepta el mes como YYYY-MM-DD', () => {
    expect(
      suggestAttendanceDays({
        groupId: 'g-bk4',
        groupMeetingDays: ALL,
        periodMonth: '2026-12-01',
        previousCycles: [cycle({ period_month: '2026-11-01' })],
      }),
    ).toEqual(['tue', 'thu'])
  })
})

describe('morningSelectionChanged — ¿"Editar ciclo" debe recrear las citas matutinas?', () => {
  const original = { groupId: 'g-bk4', days: ['tue', 'thu'] }

  it('sin cambios no se recrean (guardar para corregir un precio no toca las citas)', () => {
    expect(
      morningSelectionChanged({
        original,
        current: { groupId: 'g-bk4', days: ['tue', 'thu'] },
        calendarEdited: false,
      }),
    ).toBe(false)
  })

  it('los mismos días en otro orden no son un cambio', () => {
    expect(
      morningSelectionChanged({
        original,
        current: { groupId: 'g-bk4', days: ['thu', 'tue'] },
        calendarEdited: false,
      }),
    ).toBe(false)
  })

  it('cambiar los días sí', () => {
    expect(
      morningSelectionChanged({
        original,
        current: { groupId: 'g-bk4', days: ALL },
        calendarEdited: false,
      }),
    ).toBe(true)
  })

  it('cambiar de grupo sí', () => {
    expect(
      morningSelectionChanged({
        original,
        current: { groupId: 'g-bk1', days: ['tue', 'thu'] },
        calendarEdited: false,
      }),
    ).toBe(true)
  })

  it('mover o quitar una cita del calendario sí', () => {
    expect(
      morningSelectionChanged({
        original,
        current: { groupId: 'g-bk4', days: ['tue', 'thu'] },
        calendarEdited: true,
      }),
    ).toBe(true)
  })

  it('un ciclo viejo sin días guardados no cuenta como cambio por sí solo', () => {
    expect(
      morningSelectionChanged({
        original: { groupId: 'g-bk4', days: null },
        current: { groupId: 'g-bk4', days: [] },
        calendarEdited: false,
      }),
    ).toBe(false)
  })
})

describe('morningCandidatesKey — ¿alguien tocó el calendario del programa?', () => {
  const c = (day: number, hour = '14') => ({
    service: 'blue_kids',
    starts_at: `2026-12-${String(day).padStart(2, '0')}T${hour}:00:00.000Z`,
    ends_at: `2026-12-${String(day).padStart(2, '0')}T17:00:00.000Z`,
  })

  it('el mismo calendario da la misma llave, en cualquier orden', () => {
    expect(morningCandidatesKey([c(1), c(3), c(8)])).toBe(morningCandidatesKey([c(8), c(1), c(3)]))
  })

  it('quitar una cita cambia la llave', () => {
    expect(morningCandidatesKey([c(1), c(3), c(8)])).not.toBe(morningCandidatesKey([c(1), c(3)]))
  })

  it('cambiar la hora de una cita cambia la llave', () => {
    expect(morningCandidatesKey([c(1), c(3)])).not.toBe(morningCandidatesKey([c(1), c(3, '15')]))
  })

  it('moverla a otro día cambia la llave', () => {
    expect(morningCandidatesKey([c(1), c(3)])).not.toBe(morningCandidatesKey([c(1), c(4)]))
  })

  it('un calendario vacío tiene llave propia', () => {
    expect(morningCandidatesKey([])).not.toBe(morningCandidatesKey([c(1)]))
  })
})
