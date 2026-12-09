/**
 * catalog-schedule.ts — precios del catálogo con "vigente desde".
 *
 * POR QUÉ EXISTE: el catálogo (`service_catalog`) guarda UN precio por artículo y
 * todo lo lee en vivo. Subir la mensualidad de enero en diciembre habría
 * cambiado también los ciclos de diciembre (el cobro se re-cotiza del catálogo al
 * guardar un plan, al sincronizar y al facturar). La solución es que cada
 * artículo pueda guardar UN cambio programado —precio nuevo + mes desde el que
 * rige— y que el precio dependa del MES del ciclo, no de "hoy".
 *
 * MODELO (mig 0188): el artículo trae el precio actual (`unit_price_usd`,
 * `unit_price_bk_usd`) y, opcionalmente, un cambio programado (`next_*` +
 * `next_price_from`). Un solo cambio a futuro por artículo: cuando llega su mes,
 * deja de estar "pendiente" y es el precio que rige; al editar el artículo se
 * vuelve el precio actual (ver `planCatalogPriceWrite`). No hay tabla de
 * historial: lo que ya se cobró vive en el snapshot de cada ciclo.
 *
 * Funciones puras. Las consultas del catálogo usan `select('*')`: en una base sin
 * la 0188 los campos `next_*` no existen (undefined) y todo se comporta como
 * antes — el deploy de Vercel sale antes que la migración manual.
 */
import type { ServiceCatalogItem } from '@/types/db'

/** 'YYYY-MM' de un mes ('2027-01'), una fecha ('2027-01-01') o un instante ISO. */
export function monthKey(value: string): string {
  return value.slice(0, 7)
}

/**
 * Mes actual ('YYYY-MM') en hora de El Salvador (UTC-6, sin horario de verano).
 * Los servidores corren en UTC: el 30-nov a las 20:00 en SV ya es diciembre allá,
 * y un precio que arranca en diciembre no debe aplicarse todavía.
 */
export function currentMonthSV(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/El_Salvador',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .format(now)
    .slice(0, 7)
}

export interface CatalogPrices {
  unit_price_usd: number
  unit_price_bk_usd: number | null
}

/** ¿El cambio programado del artículo ya rige en ese mes? */
function scheduledChangeApplies(item: ServiceCatalogItem, period: string): boolean {
  if (!item.next_price_from || item.next_unit_price_usd == null) return false
  return monthKey(period) >= monthKey(item.next_price_from)
}

/**
 * Los precios que rigen para un artículo EN ESE MES.
 * Antes del mes de vigencia, el actual; desde ese mes, el programado.
 * El precio BK se reemplaza junto con el principal (null = sin precio BK).
 */
export function catalogPricesAt(item: ServiceCatalogItem, period: string): CatalogPrices {
  if (scheduledChangeApplies(item, period)) {
    return {
      unit_price_usd: Number(item.next_unit_price_usd),
      unit_price_bk_usd: item.next_unit_price_bk_usd ?? null,
    }
  }
  return {
    unit_price_usd: Number(item.unit_price_usd ?? 0),
    unit_price_bk_usd: item.unit_price_bk_usd ?? null,
  }
}

/**
 * El catálogo tal como cotiza en ese mes: devuelve artículos con `unit_price_usd`
 * y `unit_price_bk_usd` ya resueltos, para pasárselo tal cual a las funciones que
 * ya existen (`catalogPriceFor`, `withCatalogPrices`) sin enseñarles nada del
 * "vigente desde". No modifica el arreglo original; si ningún cambio rige en ese
 * mes devuelve el mismo arreglo.
 */
export function catalogForPeriod(
  catalog: ServiceCatalogItem[],
  period: string,
): ServiceCatalogItem[] {
  if (!catalog.some((c) => scheduledChangeApplies(c, period))) return catalog
  return catalog.map((c) =>
    scheduledChangeApplies(c, period) ? { ...c, ...catalogPricesAt(c, period) } : c,
  )
}

export interface PendingPriceChange extends CatalogPrices {
  /** 'YYYY-MM' desde el que rige. */
  from: string
}

/**
 * El cambio que todavía NO rige (para mostrarlo en el catálogo como "desde
 * enero: $190"). Null si no hay, o si ya empezó.
 */
export function pendingPriceChange(
  item: ServiceCatalogItem,
  currentMonth: string,
): PendingPriceChange | null {
  if (!item.next_price_from || item.next_unit_price_usd == null) return null
  if (monthKey(item.next_price_from) <= monthKey(currentMonth)) return null
  return {
    from: monthKey(item.next_price_from),
    unit_price_usd: Number(item.next_unit_price_usd),
    unit_price_bk_usd: item.next_unit_price_bk_usd ?? null,
  }
}

/** Los `count` meses siguientes a `from` ('YYYY-MM'), cruzando el año. */
export function upcomingMonths(from: string, count: number): string[] {
  const [y, m] = monthKey(from).split('-').map(Number)
  const out: string[] = []
  for (let i = 1; i <= count; i++) {
    const idx = (m - 1) + i
    const year = y + Math.floor(idx / 12)
    const month = (idx % 12) + 1
    out.push(`${year}-${String(month).padStart(2, '0')}`)
  }
  return out
}

const MONTH_NAMES_ES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
]

/** 'YYYY-MM' → 'enero 2027'. Sin Intl: sale igual en el servidor y en el navegador. */
export function monthLabelEs(period: string): string {
  const [y, m] = monthKey(period).split('-').map(Number)
  return `${MONTH_NAMES_ES[m - 1] ?? '?'} ${y}`
}

/** Columnas de `service_catalog` que puede escribir un cambio de precio. */
export interface CatalogPricePatch {
  unit_price_usd?: number
  unit_price_bk_usd?: number | null
  next_unit_price_usd?: number | null
  next_unit_price_bk_usd?: number | null
  next_price_from?: string | null
}

export interface CatalogPriceEdit {
  unit_price_usd: number
  unit_price_bk_usd: number | null
  /** 'now' = rige ya; 'YYYY-MM' = rige desde ese mes. */
  from: 'now' | string
}

/**
 * Qué columnas escribir al guardar un precio. Decide por el estado del artículo:
 *
 * - **Rige ya** (o un mes que ya llegó) → cambia el precio actual. Solo se nombran
 *   las columnas `next_*` si hay un cambio programado que ya empezó y hay que
 *   limpiar (si no, seguiría mandando sobre el precio editado); un cambio
 *   programado a futuro se respeta. Así, guardar "ahora" no toca columnas que una
 *   base sin la 0188 no tiene.
 * - **Un mes futuro** → programa el cambio y no toca el precio actual. Si ya había
 *   un cambio programado que empezó, primero pasa a ser el precio actual.
 */
export function planCatalogPriceWrite(
  item: ServiceCatalogItem,
  currentMonth: string,
  edit: CatalogPriceEdit,
): CatalogPricePatch {
  const today = monthKey(currentMonth)
  const startsNow = edit.from === 'now' || monthKey(edit.from) <= today
  const staleScheduled = !!item.next_price_from && monthKey(item.next_price_from) <= today

  if (startsNow) {
    const patch: CatalogPricePatch = {
      unit_price_usd: edit.unit_price_usd,
      unit_price_bk_usd: edit.unit_price_bk_usd,
    }
    if (staleScheduled) {
      patch.next_unit_price_usd = null
      patch.next_unit_price_bk_usd = null
      patch.next_price_from = null
    }
    return patch
  }

  const patch: CatalogPricePatch = {
    next_unit_price_usd: edit.unit_price_usd,
    next_unit_price_bk_usd: edit.unit_price_bk_usd,
    next_price_from: `${monthKey(edit.from)}-01`,
  }
  if (staleScheduled) {
    // El cambio anterior ya rige: es el precio actual y no se pierde al
    // programar el siguiente.
    const current = catalogPricesAt(item, today)
    patch.unit_price_usd = current.unit_price_usd
    patch.unit_price_bk_usd = current.unit_price_bk_usd
  }
  return patch
}
