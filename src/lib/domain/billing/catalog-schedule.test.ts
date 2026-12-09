import { describe, it, expect } from 'vitest'
import {
  catalogForPeriod,
  catalogPricesAt,
  currentMonthSV,
  monthKey,
  monthLabelEs,
  pendingPriceChange,
  planCatalogPriceWrite,
  upcomingMonths,
} from './catalog-schedule'
import { catalogPriceFor, withCatalogPrices } from './catalog-price'
import type { ServiceCatalogItem } from '@/types/db'

function item(over: Partial<ServiceCatalogItem> = {}): ServiceCatalogItem {
  return {
    id: 'i1',
    code: 'mens_bk_5d',
    category: 'mensualidad',
    name: 'Mensualidad BlueKids 5 días',
    description: null,
    unit_price_usd: 170,
    unit_price_bk_usd: null,
    cost_usd: null,
    duration_minutes: null,
    morning_program: 'blue_kids',
    days_per_week: 5,
    service_type: null,
    proration_group: null,
    applies_from_month: null,
    applies_to_month: null,
    active: true,
    sort_order: 0,
    notes: null,
    created_at: '',
    updated_at: '',
    ...over,
  }
}

// Mensualidad que sube de $170 a $190 desde enero de 2027.
const subeEnEnero = item({
  next_unit_price_usd: 190,
  next_unit_price_bk_usd: null,
  next_price_from: '2027-01-01',
})

describe('monthKey', () => {
  it('acepta mes, fecha o instante', () => {
    expect(monthKey('2027-01')).toBe('2027-01')
    expect(monthKey('2027-01-01')).toBe('2027-01')
    expect(monthKey('2027-01-15T10:00:00.000Z')).toBe('2027-01')
  })
})

describe('catalogPricesAt — el precio depende del MES del ciclo', () => {
  it('sin cambio programado, el precio es el mismo en cualquier mes', () => {
    const it0 = item()
    expect(catalogPricesAt(it0, '2026-12').unit_price_usd).toBe(170)
    expect(catalogPricesAt(it0, '2030-06').unit_price_usd).toBe(170)
  })

  it('antes del mes de vigencia sigue el precio viejo (diciembre)', () => {
    expect(catalogPricesAt(subeEnEnero, '2026-12').unit_price_usd).toBe(170)
    expect(catalogPricesAt(subeEnEnero, '2026-12-01').unit_price_usd).toBe(170)
  })

  it('desde el mes de vigencia rige el precio nuevo (enero y después)', () => {
    expect(catalogPricesAt(subeEnEnero, '2027-01').unit_price_usd).toBe(190)
    expect(catalogPricesAt(subeEnEnero, '2027-01-01').unit_price_usd).toBe(190)
    expect(catalogPricesAt(subeEnEnero, '2027-02').unit_price_usd).toBe(190)
  })

  it('el precio BK se reemplaza junto con el precio (null = sin precio BK)', () => {
    const conBk = item({
      unit_price_usd: 100,
      unit_price_bk_usd: 80,
      next_unit_price_usd: 120,
      next_unit_price_bk_usd: 95,
      next_price_from: '2027-01-01',
    })
    expect(catalogPricesAt(conBk, '2026-12')).toEqual({ unit_price_usd: 100, unit_price_bk_usd: 80 })
    expect(catalogPricesAt(conBk, '2027-01')).toEqual({ unit_price_usd: 120, unit_price_bk_usd: 95 })
    const sinBkDespues = item({
      unit_price_bk_usd: 80,
      next_unit_price_usd: 120,
      next_unit_price_bk_usd: null,
      next_price_from: '2027-01-01',
    })
    expect(catalogPricesAt(sinBkDespues, '2027-01').unit_price_bk_usd).toBeNull()
  })

  it('una base de datos sin la migración (columnas ausentes) sigue funcionando', () => {
    const viejo = item()
    delete (viejo as Partial<ServiceCatalogItem>).next_price_from
    expect(catalogPricesAt(viejo, '2027-01').unit_price_usd).toBe(170)
  })
})

describe('catalogForPeriod — reusa las funciones de precio que ya existen', () => {
  it('devuelve el catálogo con los precios del mes, sin tocar el original', () => {
    const cat = [subeEnEnero]
    const enero = catalogForPeriod(cat, '2027-01')
    expect(enero[0].unit_price_usd).toBe(190)
    expect(cat[0].unit_price_usd).toBe(170)
  })

  it('catalogPriceFor da la mensualidad vieja en diciembre y la nueva en enero', () => {
    const cat = [subeEnEnero]
    const opts = { isMorningChild: true, daysPerWeek: 5 }
    expect(catalogPriceFor(catalogForPeriod(cat, '2026-12'), 'blue_kids', opts)).toBe(170)
    expect(catalogPriceFor(catalogForPeriod(cat, '2027-01'), 'blue_kids', opts)).toBe(190)
  })

  it('sin ningún cambio programado devuelve el mismo arreglo', () => {
    const cat = [item(), item({ id: 'i2' })]
    expect(catalogForPeriod(cat, '2027-01')).toBe(cat)
  })
})

describe('withCatalogPrices — el relleno de precios de un ciclo usa el mes del ciclo', () => {
  const plan = [
    { service: 'blue_kids', active: true, sessions_per_month: 0, unit_cost_usd: 0, days_per_week: 5, billing_mode: 'monthly_flat' as const },
  ] as unknown as Parameters<typeof withCatalogPrices>[0]

  it('un ciclo de diciembre se cotiza al precio viejo y uno de enero al nuevo', () => {
    const cat = [subeEnEnero]
    const dic = withCatalogPrices(plan, catalogForPeriod(cat, '2026-12-01'), )
    const ene = withCatalogPrices(plan, catalogForPeriod(cat, '2027-01-01'))
    expect(dic.therapies[0].unit_cost_usd).toBe(170)
    expect(ene.therapies[0].unit_cost_usd).toBe(190)
  })

  it('un ciclo viejo sigue cotizando al precio viejo aunque hoy ya rija el nuevo', () => {
    // Lo que se lee de la base es el artículo CRUDO (sin pre-resolver): el mes
    // se decide en cada lectura, no una vez por todas.
    const cat = [subeEnEnero]
    expect(withCatalogPrices(plan, catalogForPeriod(cat, '2026-11-01')).therapies[0].unit_cost_usd).toBe(170)
  })
})

describe('pendingPriceChange — lo que se muestra en el catálogo', () => {
  it('un cambio a futuro se muestra', () => {
    expect(pendingPriceChange(subeEnEnero, '2026-12')).toEqual({
      from: '2027-01',
      unit_price_usd: 190,
      unit_price_bk_usd: null,
    })
  })

  it('un cambio que ya empezó ya no está "pendiente"', () => {
    expect(pendingPriceChange(subeEnEnero, '2027-01')).toBeNull()
    expect(pendingPriceChange(subeEnEnero, '2027-03')).toBeNull()
  })

  it('sin cambio programado no hay nada', () => {
    expect(pendingPriceChange(item(), '2026-12')).toBeNull()
  })
})

describe('currentMonthSV — el mes en hora de El Salvador', () => {
  it('a las 20:00 del 30-nov en SV todavía es noviembre (aunque en UTC ya sea diciembre)', () => {
    expect(currentMonthSV(new Date('2026-12-01T02:00:00Z'))).toBe('2026-11')
  })
  it('a las 00:00 del 1-dic en SV ya es diciembre', () => {
    expect(currentMonthSV(new Date('2026-12-01T06:00:00Z'))).toBe('2026-12')
  })
})

describe('monthLabelEs', () => {
  it('nombra el mes en español', () => {
    expect(monthLabelEs('2027-01')).toBe('enero 2027')
    expect(monthLabelEs('2026-12-01')).toBe('diciembre 2026')
  })
})

describe('upcomingMonths', () => {
  it('lista los meses siguientes, cruzando el año', () => {
    expect(upcomingMonths('2026-11', 3)).toEqual(['2026-12', '2027-01', '2027-02'])
  })
})

describe('planCatalogPriceWrite — qué columnas se escriben al guardar un precio', () => {
  const nuevo = { unit_price_usd: 190, unit_price_bk_usd: null as number | null }

  it('"ahora" sin cambio programado escribe SOLO el precio (no nombra columnas nuevas)', () => {
    // Importa: con la base sin migrar, tocar next_* haría fallar el guardado.
    const patch = planCatalogPriceWrite(item(), '2026-12', { ...nuevo, from: 'now' })
    expect(patch).toEqual({ unit_price_usd: 190, unit_price_bk_usd: null })
    expect(Object.keys(patch)).not.toContain('next_price_from')
  })

  it('un mes futuro programa el cambio y NO toca el precio actual', () => {
    const patch = planCatalogPriceWrite(item(), '2026-12', { ...nuevo, from: '2027-01' })
    expect(patch).toEqual({
      next_unit_price_usd: 190,
      next_unit_price_bk_usd: null,
      next_price_from: '2027-01-01',
    })
  })

  it('"ahora" con un cambio futuro ya programado cambia el precio y respeta el futuro', () => {
    const patch = planCatalogPriceWrite(subeEnEnero, '2026-12', {
      unit_price_usd: 175,
      unit_price_bk_usd: null,
      from: 'now',
    })
    expect(patch).toEqual({ unit_price_usd: 175, unit_price_bk_usd: null })
  })

  it('programar otro mes reemplaza el cambio futuro anterior', () => {
    const patch = planCatalogPriceWrite(subeEnEnero, '2026-12', {
      unit_price_usd: 200,
      unit_price_bk_usd: null,
      from: '2027-03',
    })
    expect(patch.next_unit_price_usd).toBe(200)
    expect(patch.next_price_from).toBe('2027-03-01')
  })

  it('"ahora" con un cambio que YA empezó lo reemplaza y limpia lo programado', () => {
    // Si no se limpiara, el precio nuevo del catálogo seguiría mandando y la
    // edición parecería no hacer nada.
    const patch = planCatalogPriceWrite(subeEnEnero, '2027-02', {
      unit_price_usd: 195,
      unit_price_bk_usd: null,
      from: 'now',
    })
    expect(patch).toEqual({
      unit_price_usd: 195,
      unit_price_bk_usd: null,
      next_unit_price_usd: null,
      next_unit_price_bk_usd: null,
      next_price_from: null,
    })
  })

  it('programar a futuro con un cambio que ya empezó lo pasa primero a precio actual', () => {
    const patch = planCatalogPriceWrite(subeEnEnero, '2027-02', {
      unit_price_usd: 210,
      unit_price_bk_usd: null,
      from: '2028-01',
    })
    expect(patch).toEqual({
      unit_price_usd: 190,
      unit_price_bk_usd: null,
      next_unit_price_usd: 210,
      next_unit_price_bk_usd: null,
      next_price_from: '2028-01-01',
    })
  })

  it('un mes que ya llegó se trata como "ahora"', () => {
    const patch = planCatalogPriceWrite(item(), '2027-01', { ...nuevo, from: '2027-01' })
    expect(patch).toEqual({ unit_price_usd: 190, unit_price_bk_usd: null })
  })
})
