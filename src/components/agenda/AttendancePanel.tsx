'use client'

import { useEffect, useState } from 'react'
import {
  applyAttendanceCorrection,
  getAttendanceRecord,
} from '@/app/actions/attendance-corrections'
import type { CorrectionAction, CorrectionOption } from '@/lib/domain/attendance-correction'
import type { AttendanceEvent } from '@/lib/domain/attendance-record'
import { formatSvDateTime } from '@/lib/format/datetime-sv'

interface AttendancePanelProps {
  appointmentId: string
  /** Se llama tras corregir: la cita que muestra el formulario quedó vieja. */
  onCorrected: () => void
}

/** Registro de asistencia de una cita y, para coordinación, «Corregir asistencia». */
export function AttendancePanel({ appointmentId, onCorrected }: AttendancePanelProps) {
  const [events, setEvents] = useState<AttendanceEvent[]>([])
  const [options, setOptions] = useState<CorrectionOption[]>([])
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<CorrectionAction | null>(null)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    getAttendanceRecord(appointmentId).then((res) => {
      if (cancelled || !res.ok) return
      setEvents(res.events)
      setOptions(res.options)
    })
    return () => {
      cancelled = true
    }
  }, [appointmentId])

  if (events.length === 0 && options.length === 0) return null

  const choice = options.find((o) => o.action === selected) ?? null

  async function handleConfirm() {
    if (!selected) return
    setSaving(true)
    setError(null)
    const res = await applyAttendanceCorrection(appointmentId, selected, reason)
    setSaving(false)
    if (!res.ok) {
      setError(res.error)
      return
    }
    onCorrected()
  }

  return (
    <section className="rounded-xl border border-fm-outline-variant/30 p-3 space-y-3">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-fm-on-surface-variant">
        Registro de asistencia
      </h3>

      {events.length === 0 ? (
        <p className="text-xs text-fm-on-surface-variant">Todavía no hay nada marcado.</p>
      ) : (
        <ul className="space-y-1.5">
          {events.map((e, i) => (
            <li key={`${e.at}-${i}`} className="text-xs">
              <span className="font-medium">{e.label}</span>
              <span className="text-fm-on-surface-variant">
                {' · '}
                {formatSvDateTime(e.at)}
                {e.by ? ` · ${e.by}` : ''}
              </span>
              {e.note && <p className="text-fm-on-surface-variant italic">{e.note}</p>}
            </li>
          ))}
        </ul>
      )}

      {options.length > 0 && !open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="min-h-[44px] px-3 py-2 text-xs font-semibold rounded-xl border border-fm-outline-variant/40 hover:bg-fm-surface-container"
        >
          Corregir asistencia
        </button>
      )}

      {open && (
        <div className="space-y-3 border-t border-fm-outline-variant/20 pt-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Qué pasó realmente">
            {options.map((o) => (
              <button
                key={o.action}
                type="button"
                aria-pressed={selected === o.action}
                disabled={!!o.blocked || saving}
                onClick={() => setSelected(o.action)}
                className={`min-h-[36px] px-3 py-1 text-xs rounded-full border disabled:opacity-40 ${
                  selected === o.action
                    ? 'bg-fm-primary text-fm-on-primary border-fm-primary'
                    : 'border-fm-outline-variant/40 hover:bg-fm-surface-container'
                }`}
              >
                {o.label}
              </button>
            ))}
          </div>

          {options
            .filter((o) => o.blocked)
            .map((o) => (
              <p key={o.action} className="text-[11px] text-fm-on-surface-variant">
                «{o.label}» no está disponible: {o.blocked}
              </p>
            ))}

          {choice?.warnings.map((w) => (
            <p key={w} className="text-xs text-amber-700 dark:text-amber-400">
              {w}
            </p>
          ))}

          {choice && (
            <>
              <label className="block text-xs font-medium">
                Motivo
                <textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  rows={2}
                  placeholder="Ej.: se marcó como asistido por error"
                  className="mt-1 w-full text-sm font-normal px-3 py-2 bg-fm-background border border-fm-surface-container-high rounded-xl focus:outline-none focus:border-fm-primary"
                />
              </label>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={saving || !reason.trim()}
                className="min-h-[44px] px-4 py-2 text-sm rounded-xl bg-fm-primary text-fm-on-primary disabled:opacity-50"
              >
                {saving ? 'Guardando…' : `Confirmar: ${choice.label}`}
              </button>
            </>
          )}

          {error && (
            <p role="alert" className="text-xs text-fm-error">
              {error}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
