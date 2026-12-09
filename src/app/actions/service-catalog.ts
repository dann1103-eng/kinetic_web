'use server'

import { createClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { CAN_MANAGE_CATALOG_ROLES } from '@/types/db'
import { planCatalogPriceWrite, currentMonthSV } from '@/lib/domain/billing/catalog-schedule'
import type {
  ServiceCatalogItem,
  ServiceCategory,
  MorningProgram,
  ServiceType,
  UserRole,
} from '@/types/db'

type ActionResult<T = void> =
  | ({ ok: true } & (T extends void ? object : { data: T }))
  | { ok: false; error: string }

async function requireAdmin(): Promise<{ error: string } | { userId: string }> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { error: 'No autenticado.' }

  const { data: appUser } = await supabase
    .from('users')
    .select('role')
    .eq('id', user.id)
    .single()

  if (
    !appUser?.role ||
    !CAN_MANAGE_CATALOG_ROLES.includes(appUser.role as UserRole)
  ) {
    return {
      error:
        'Solo admin, contable, recepción o coordinadora de familias pueden editar los catálogos.',
    }
  }
  return { userId: user.id }
}

export interface ServiceCatalogInput {
  code: string
  category: ServiceCategory
  name: string
  description?: string | null
  unit_price_usd: number
  /** Precio descontado para programa matutino (BK / Learning Kids / Aula). */
  unit_price_bk_usd?: number | null
  /** Costo interno por terapia (pago a terapista). */
  cost_usd?: number | null
  /** Enlace al enum ServiceType (terapias individuales). */
  service_type?: ServiceType | null
  duration_minutes?: number | null
  morning_program?: MorningProgram | null
  days_per_week?: number | null
  proration_group?: string | null
  applies_from_month?: number | null
  applies_to_month?: number | null
  active?: boolean
  sort_order?: number
  notes?: string | null
}

function validate(input: ServiceCatalogInput): string | null {
  if (!input.code || !/^[a-z0-9_]+$/.test(input.code)) {
    return 'El código debe ser snake_case (a-z, 0-9, _).'
  }
  if (!input.name.trim()) return 'El nombre es obligatorio.'
  if (input.unit_price_usd < 0) return 'El precio no puede ser negativo.'
  if (input.category === 'mensualidad') {
    if (!input.morning_program) return 'Las mensualidades requieren programa.'
    if (!input.days_per_week || input.days_per_week < 1 || input.days_per_week > 7) {
      return 'Días/semana debe estar entre 1 y 7.'
    }
  }
  if (input.proration_group) {
    if (!input.applies_from_month || !input.applies_to_month) {
      return 'Items prorrateados requieren mes de inicio y fin.'
    }
    if (input.applies_from_month > input.applies_to_month) {
      return 'El mes de inicio debe ser ≤ al mes de fin.'
    }
  }
  return null
}

export async function listServiceCatalog(options: {
  includeInactive?: boolean
} = {}): Promise<ActionResult<ServiceCatalogItem[]>> {
  const supabase = await createClient()
  let query = supabase
    .from('service_catalog')
    .select('*')
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true })

  if (!options.includeInactive) query = query.eq('active', true)

  const { data, error } = await query
  if (error) return { ok: false, error: error.message }
  return { ok: true, data: (data ?? []) as ServiceCatalogItem[] }
}

export async function createServiceCatalogItem(
  input: ServiceCatalogInput,
): Promise<ActionResult<ServiceCatalogItem>> {
  const auth = await requireAdmin()
  if ('error' in auth) return { ok: false, error: auth.error }

  const validationError = validate(input)
  if (validationError) return { ok: false, error: validationError }

  const supabase = await createClient()
  const { data, error } = await supabase
    .from('service_catalog')
    .insert({
      code: input.code,
      category: input.category,
      name: input.name.trim(),
      description: input.description ?? null,
      unit_price_usd: input.unit_price_usd,
      unit_price_bk_usd: input.unit_price_bk_usd ?? null,
      cost_usd: input.cost_usd ?? null,
      service_type: input.service_type ?? null,
      duration_minutes: input.duration_minutes ?? null,
      morning_program: input.morning_program ?? null,
      days_per_week: input.days_per_week ?? null,
      proration_group: input.proration_group ?? null,
      applies_from_month: input.applies_from_month ?? null,
      applies_to_month: input.applies_to_month ?? null,
      active: input.active ?? true,
      sort_order: input.sort_order ?? 0,
      notes: input.notes ?? null,
    })
    .select('*')
    .single()

  if (error) {
    if (error.code === '23505') {
      // 23505 lo lanzan DOS restricciones distintas: el UNIQUE de `code` y el
      // índice `service_catalog_mensualidad_unique` (una sola mensualidad activa
      // por programa + días/semana, mig 0107). Culpar siempre al código daba un
      // mensaje falso al duplicar una mensualidad.
      const detail = `${error.message} ${error.details ?? ''}`
      if (detail.includes('mensualidad')) {
        return {
          ok: false,
          error:
            'Ya existe una mensualidad activa para ese programa y esa cantidad de días por semana. Desactivá la anterior o editá su precio.',
        }
      }
      return { ok: false, error: `Ya existe un item con código "${input.code}".` }
    }
    return { ok: false, error: error.message }
  }

  revalidatePath('/catalogos')
  revalidatePath('/billing/invoices/nueva')
  return { ok: true, data: data as ServiceCatalogItem }
}

export async function updateServiceCatalogItem(
  id: string,
  patch: Partial<ServiceCatalogInput>,
): Promise<ActionResult<ServiceCatalogItem>> {
  const auth = await requireAdmin()
  if ('error' in auth) return { ok: false, error: auth.error }

  if (Object.keys(patch).length === 0) {
    return { ok: false, error: 'No hay cambios para guardar.' }
  }

  const supabase = await createClient()
  const { data, error } = await supabase
    .from('service_catalog')
    .update({
      ...patch,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .select('*')
    .single()

  if (error) return { ok: false, error: error.message }

  revalidatePath('/catalogos')
  revalidatePath('/billing/invoices/nueva')
  return { ok: true, data: data as ServiceCatalogItem }
}

export async function setServiceCatalogActive(
  id: string,
  active: boolean,
): Promise<ActionResult<ServiceCatalogItem>> {
  const auth = await requireAdmin()
  if ('error' in auth) return { ok: false, error: auth.error }

  const supabase = await createClient()
  const { data, error } = await supabase
    .from('service_catalog')
    .update({ active, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('*')
    .single()

  if (error) {
    if (error.code === '23505') {
      return {
        ok: false,
        error:
          'No se puede reactivar: ya hay una mensualidad activa para ese programa y esa cantidad de días por semana.',
      }
    }
    return { ok: false, error: error.message }
  }

  revalidatePath('/catalogos')
  revalidatePath('/billing/invoices/nueva')
  return { ok: true, data: data as ServiceCatalogItem }
}


/**
 * Guarda el precio de un artículo con "vigente desde".
 *
 * - `from: 'now'` → cambia el precio actual (lo de siempre).
 * - `from: 'YYYY-MM'` → programa el cambio: el precio actual NO se toca y el nuevo
 *   rige desde ese mes. Los ciclos de meses anteriores siguen cotizando al precio
 *   viejo (ver `catalogForPeriod`).
 *
 * Qué columnas se escriben lo decide `planCatalogPriceWrite` (puro, con pruebas):
 * guardar "ahora" no nombra las columnas de la mig 0188, para que siga andando en
 * una base donde todavía no se aplicó.
 */
export async function setServiceCatalogPrice(
  id: string,
  edit: { unit_price_usd: number; unit_price_bk_usd: number | null; from: 'now' | string },
): Promise<ActionResult<ServiceCatalogItem>> {
  const auth = await requireAdmin()
  if ('error' in auth) return { ok: false, error: auth.error }

  if (!Number.isFinite(edit.unit_price_usd) || edit.unit_price_usd < 0) {
    return { ok: false, error: 'El precio no puede ser negativo.' }
  }
  if (edit.unit_price_bk_usd != null && edit.unit_price_bk_usd < 0) {
    return { ok: false, error: 'El precio BK no puede ser negativo.' }
  }
  if (edit.from !== 'now' && !/^\d{4}-\d{2}$/.test(edit.from)) {
    return { ok: false, error: 'El mes desde el que aplica no es válido.' }
  }

  const supabase = await createClient()
  const { data: current, error: readError } = await supabase
    .from('service_catalog')
    .select('*')
    .eq('id', id)
    .single()
  if (readError || !current) {
    return { ok: false, error: readError?.message ?? 'No se encontró el artículo.' }
  }

  const patch = planCatalogPriceWrite(current as ServiceCatalogItem, currentMonthSV(), edit)

  const { data, error } = await supabase
    .from('service_catalog')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('*')
    .single()

  if (error) {
    // Programar un cambio en una base sin la 0188: la columna no existe.
    if (/next_(unit_price|price_from)/.test(error.message)) {
      return {
        ok: false,
        error:
          'Programar un precio a futuro necesita la migración 0188 en la base de datos. Aplicala y volvé a intentar.',
      }
    }
    return { ok: false, error: error.message }
  }

  revalidatePath('/catalogos')
  revalidatePath('/billing/invoices/nueva')
  return { ok: true, data: data as ServiceCatalogItem }
}

/** Cancela el cambio de precio programado de un artículo (el precio actual no se toca). */
export async function clearScheduledCatalogPrice(
  id: string,
): Promise<ActionResult<ServiceCatalogItem>> {
  const auth = await requireAdmin()
  if ('error' in auth) return { ok: false, error: auth.error }

  const supabase = await createClient()
  const { data, error } = await supabase
    .from('service_catalog')
    .update({
      next_unit_price_usd: null,
      next_unit_price_bk_usd: null,
      next_price_from: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .select('*')
    .single()

  if (error) return { ok: false, error: error.message }

  revalidatePath('/catalogos')
  revalidatePath('/billing/invoices/nueva')
  return { ok: true, data: data as ServiceCatalogItem }
}
