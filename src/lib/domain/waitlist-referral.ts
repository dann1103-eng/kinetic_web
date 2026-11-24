import { REFERRAL_CHANNEL_LABELS, type ReferralChannel } from '@/types/db'

/**
 * «¿Cómo se enteró?» de la lista de espera: un canal (`referral_channel`) y un
 * detalle libre (`referral_channel_other`) — el nombre del colegio, del médico,
 * quién nos recomendó, etc.
 *
 * Hasta nov-2026 el formulario dejaba escribir el detalle con cualquier canal
 * pero solo lo guardaba si el canal era «Otro»: el nombre del colegio se perdía
 * en silencio. La regla vive acá (y no en un `if` dentro del modal) para que el
 * formulario, la acción del servidor y las pantallas lean lo mismo.
 */

/** Lo que se guarda en `referral_channel_other`: el detalle, solo si hay canal. */
export function referralDetailToSave(
  channel: ReferralChannel | null | undefined,
  detail: string | null | undefined,
): string | null {
  if (!channel) return null
  const trimmed = detail?.trim()
  return trimmed ? trimmed : null
}

/** «Colegio (Colegio Salesiano)», «Médico», o null si no hay canal. */
export function formatReferral(
  channel: ReferralChannel | null | undefined,
  detail: string | null | undefined,
): string | null {
  if (!channel) return null
  const label = REFERRAL_CHANNEL_LABELS[channel]
  const trimmed = detail?.trim()
  return trimmed ? `${label} (${trimmed})` : label
}

/** Rótulo y ejemplo del campo de detalle, según el canal elegido. */
export function referralDetailPrompt(
  channel: ReferralChannel | '' | null | undefined,
): { label: string; placeholder: string } {
  switch (channel) {
    case 'colegio':
      return { label: '¿Cuál colegio? (opcional)', placeholder: 'Nombre del colegio' }
    case 'medico':
      return { label: '¿Cuál médico? (opcional)', placeholder: 'Nombre del médico' }
    case 'otro':
      return { label: 'Especificá (Otro)', placeholder: 'Detalle' }
    default:
      return { label: 'Detalle del referente (opcional)', placeholder: 'Detalle' }
  }
}
