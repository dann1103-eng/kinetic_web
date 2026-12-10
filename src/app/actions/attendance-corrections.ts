'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { getEffectiveUser } from '@/lib/auth/effective-user'
import { today } from '@/lib/domain/dates'
import {
  correctionOptions,
  planCorrection,
  type CorrectionAction,
  type CorrectionOption,
} from '@/lib/domain/attendance-correction'
import {
  applyCorrectionPlan,
  loadCorrectionContext,
  type CorrectionActor,
} from '@/lib/domain/attendance-correction-db'
import { loadAttendanceEvents, type AttendanceEvent } from '@/lib/domain/attendance-record'

async function getActor(): Promise<CorrectionActor | null> {
  const ctx = await getEffectiveUser()
  if (!ctx || ctx.appUser.role === 'family' || ctx.appUser.role === 'client') return null
  const { appUser, realAppUser, isImpersonating } = ctx
  return {
    id: appUser.id,
    role: appUser.role,
    name: isImpersonating
      ? `${realAppUser.full_name} (como ${appUser.full_name})`
      : appUser.full_name,
    recordId: realAppUser.id,
  }
}

/** «Deshacer» (la miss) y «Corregir asistencia» (coordinación). */
export async function applyAttendanceCorrection(
  appointmentId: string,
  action: CorrectionAction,
  reason = '',
): Promise<{ ok: true } | { ok: false; error: string }> {
  const actor = await getActor()
  if (!actor) return { ok: false, error: 'No autorizado.' }
  if (action !== 'undo' && !reason.trim()) {
    return { ok: false, error: 'Escribí el motivo de la corrección.' }
  }

  const db = createAdminClient()
  // Se vuelve a calcular acá: lo que mostró la pantalla pudo quedar viejo.
  const loaded = await loadCorrectionContext(db, appointmentId, actor, today())
  if (!loaded) return { ok: false, error: 'Cita no encontrada.' }
  const plan = planCorrection(loaded.ctx, action)
  if (!plan.ok) return plan

  const result = await applyCorrectionPlan(db, loaded, plan, {
    actor,
    action,
    reason: reason.trim(),
  })

  revalidatePath('/mi-dia')
  revalidatePath('/agenda')
  revalidatePath('/aprobaciones')
  return result
}

/** El registro de la cita y qué puede corregir quien la abre. */
export async function getAttendanceRecord(
  appointmentId: string,
): Promise<
  | { ok: true; events: AttendanceEvent[]; options: CorrectionOption[] }
  | { ok: false; error: string }
> {
  const actor = await getActor()
  if (!actor) return { ok: false, error: 'No autorizado.' }

  const db = createAdminClient()
  const [events, loaded] = await Promise.all([
    loadAttendanceEvents(db, appointmentId),
    loadCorrectionContext(db, appointmentId, actor, today()),
  ])
  return { ok: true, events, options: loaded ? correctionOptions(loaded.ctx) : [] }
}
