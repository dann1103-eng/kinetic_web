/**
 * morning-days.ts — días de asistencia de un niño en un programa matutino.
 *
 * El grupo se reúne de lunes a viernes, pero un niño puede venir solo algunos
 * días (p. ej. martes y jueves). Esos días se eligen al generar el ciclo del mes
 * y de ahí salen sus citas, la lista de asistencia del grupo y su porcentaje.
 *
 * Dos huecos de nov-2026 que este módulo cierra (funciones puras, sin Supabase):
 *
 * 1. El ciclo nuevo arrancaba SIEMPRE con todos los días del grupo marcados y no
 *    recordaba los del mes anterior. Si nadie los desmarcaba, un niño de martes
 *    y jueves quedaba agendado los cinco días (`suggestAttendanceDays`).
 * 2. "Editar ciclo" recreaba las citas matutinas del niño a partir del calendario
 *    que muestra, aunque solo se estuviera corrigiendo un precio. Ese calendario
 *    se recalcula del patrón del grupo (no carga lo ya agendado), así que las
 *    fechas quitadas a mano —las vacaciones, por ejemplo— volvían
 *    (`morningSelectionChanged` decide si hay algo que recrear).
 */

/** Lo que necesita saber de un ciclo anterior para sugerir días. */
export interface PreviousCycleDays {
  /** 'YYYY-MM-DD' o 'YYYY-MM'. */
  period_month: string
  program_group_id: string | null
  attendance_days: string[] | null
  status?: string
}

function normalizeDays(days: string[] | null | undefined): string[] {
  return Array.from(new Set(days ?? [])).sort()
}

/** ¿Mismos días, sin importar el orden? null, undefined y [] cuentan como "sin días". */
export function sameDays(
  a: string[] | null | undefined,
  b: string[] | null | undefined,
): boolean {
  const x = normalizeDays(a)
  const y = normalizeDays(b)
  return x.length === y.length && x.every((d, i) => d === y[i])
}

/**
 * Días con los que arranca un ciclo nuevo al elegir un grupo: los del ciclo más
 * reciente de ese mismo grupo (anterior al mes que se genera; si no hay, el
 * posterior más cercano), recortados a los días en que el grupo se reúne. Sin
 * ciclos previos en el grupo —niño nuevo o que cambió de grupo— quedan todos los
 * días del grupo, como antes.
 */
export function suggestAttendanceDays(args: {
  groupId: string
  groupMeetingDays: string[]
  /** 'YYYY-MM' o 'YYYY-MM-DD' del ciclo que se va a generar. */
  periodMonth: string
  previousCycles: PreviousCycleDays[]
}): string[] {
  const { groupId, groupMeetingDays, previousCycles } = args
  const month = args.periodMonth.slice(0, 7)

  const usable = previousCycles.filter(
    (c) =>
      c.program_group_id === groupId &&
      c.status !== 'cancelled' &&
      (c.attendance_days?.length ?? 0) > 0,
  )
  const monthOf = (c: PreviousCycleDays) => c.period_month.slice(0, 7)

  const before = usable
    .filter((c) => monthOf(c) <= month)
    .sort((a, b) => monthOf(b).localeCompare(monthOf(a)))
  const after = usable
    .filter((c) => monthOf(c) > month)
    .sort((a, b) => monthOf(a).localeCompare(monthOf(b)))
  const chosen = before[0] ?? after[0]
  if (!chosen) return [...groupMeetingDays]

  const wanted = new Set(chosen.attendance_days)
  const days = groupMeetingDays.filter((d) => wanted.has(d))
  return days.length > 0 ? days : [...groupMeetingDays]
}

/**
 * Llave de un calendario de citas matutinas (servicio + inicio + fin de cada
 * cita, sin importar el orden). Dos calendarios con la misma llave son el mismo;
 * si cambia, alguien movió, quitó o reprogramó una cita.
 */
export function morningCandidatesKey(
  candidates: { service: string; starts_at: string; ends_at: string }[],
): string {
  return JSON.stringify(
    candidates.map((c) => `${c.service}|${c.starts_at}|${c.ends_at}`).sort(),
  )
}

/**
 * ¿"Editar ciclo" debe recrear las citas matutinas del niño? Solo si alguien
 * cambió el grupo, los días, o movió/quitó una cita del calendario. Si no, el
 * guardado se limita a lo que sí se editó (cobro, vencimiento, notas) y las
 * citas ya agendadas se quedan como están.
 */
export function morningSelectionChanged(args: {
  original: { groupId: string | null; days: string[] | null }
  current: { groupId: string | null; days: string[] }
  /** El calendario difiere de lo que se calculó al abrir con la selección original. */
  calendarEdited: boolean
}): boolean {
  const { original, current, calendarEdited } = args
  if (calendarEdited) return true
  if ((original.groupId ?? null) !== (current.groupId ?? null)) return true
  return !sameDays(original.days, current.days)
}
