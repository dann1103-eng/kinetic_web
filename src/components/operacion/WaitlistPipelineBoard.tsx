'use client'

import { useEffect, useState, useTransition, useMemo } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  useDroppable,
  useDraggable,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import { CSS } from '@dnd-kit/utilities'
import {
  PHASE_GROUP_COLORS,
  PHASE_GROUP_LABELS,
  SERVICE_TYPE_LABELS,
  type IntakePhaseCatalogEntry,
  type PhaseGroupNumber,
  type WaitlistEntry,
} from '@/types/db'
import { groupPhaseCatalog } from '@/lib/domain/intake-pipeline'
import { advanceWaitlistPhase } from '@/app/actions/intake-pipeline'
import { daysSinceAdded } from '@/lib/domain/waitlist-alerts'
import { formatReferral } from '@/lib/domain/waitlist-referral'
import { WaitlistComments } from './WaitlistComments'

interface Props {
  entries: WaitlistEntry[]
  therapistsById: Record<string, string>
  familyIdByChildId?: Record<string, string>
  phaseCatalog: IntakePhaseCatalogEntry[]
}

const PRIORITY_TONE: Record<number, { label: string; bg: string; text: string }> = {
  0: { label: 'Normal', bg: 'bg-fm-surface-container', text: 'text-fm-on-surface-variant' },
  1: { label: 'Alta', bg: 'bg-amber-100', text: 'text-amber-900' },
  2: { label: 'Urgente', bg: 'bg-rose-100', text: 'text-rose-900' },
}

function calcAge(birthdate: string | null): string {
  if (!birthdate) return ''
  const [y, m, d] = birthdate.split('-').map(Number)
  const dob = new Date(y, m - 1, d)
  const now = new Date()
  let years = now.getFullYear() - dob.getFullYear()
  const monthDiff = now.getMonth() - dob.getMonth()
  if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < dob.getDate())) years--
  if (years < 1) {
    const months = (now.getFullYear() - dob.getFullYear()) * 12 + monthDiff
    return `${months}m`
  }
  return `${years}a`
}

export function WaitlistPipelineBoard({
  entries,
  therapistsById,
  familyIdByChildId,
  phaseCatalog,
}: Props) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<WaitlistEntry | null>(null)
  const [dropTarget, setDropTarget] = useState<WaitlistEntry | null>(null)
  const [dropReason, setDropReason] = useState('')
  const [activeEntry, setActiveEntry] = useState<WaitlistEntry | null>(null)

  // Deep-link desde una notificación de mención (?entry=<id>): abre el modal
  // de detalle de esa entrada automáticamente al montar.
  useEffect(() => {
    const entryId = searchParams.get('entry')
    if (!entryId) return
    const match = entries.find((e) => e.id === entryId)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (match) setSelected(match)
  }, [searchParams, entries])

  const byPhase = useMemo(() => {
    const map: Record<string, WaitlistEntry[]> = {}
    for (const e of entries) {
      const code = e.current_phase_code ?? '1_1_contacto_inicial'
      if (!map[code]) map[code] = []
      map[code].push(e)
    }
    return map
  }, [entries])

  // Columnas: las fases visibles del pipeline MÁS cualquier fase que tenga
  // entradas aunque normalmente esté oculta (3_3/4_x/etc.). Así ninguna entrada
  // queda sin columna e invisible en el pipeline (antes: aparecía en tabla pero
  // no acá).
  const visiblePhases = useMemo(
    () =>
      phaseCatalog
        .filter((p) => p.is_waitlist_visible || (byPhase[p.code]?.length ?? 0) > 0)
        .sort((a, b) => a.sort_order - b.sort_order),
    [phaseCatalog, byPhase],
  )
  const groups = useMemo(() => groupPhaseCatalog(visiblePhases), [visiblePhases])

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
  )

  function handleAdvance(entryId: string, toCode: string) {
    setError(null)
    startTransition(async () => {
      const res = await advanceWaitlistPhase(entryId, toCode)
      if (!res.ok) setError(res.error)
      else {
        setSelected(null)
        router.refresh()
      }
    })
  }

  function handleReopen(entryId: string) {
    setError(null)
    startTransition(async () => {
      const res = await advanceWaitlistPhase(entryId, '1_1_contacto_inicial', 'Reabierta desde estado terminal.')
      if (!res.ok) setError(res.error)
      else {
        setSelected(null)
        router.refresh()
      }
    })
  }

  function confirmDrop() {
    if (!dropTarget) return
    if (dropReason.trim().length < 3) {
      setError('El motivo debe tener al menos 3 caracteres.')
      return
    }
    setError(null)
    startTransition(async () => {
      const res = await advanceWaitlistPhase(dropTarget.id, '5_2_retirado', dropReason.trim())
      if (!res.ok) setError(res.error)
      else {
        setDropTarget(null)
        setDropReason('')
        setSelected(null)
        router.refresh()
      }
    })
  }

  function onDragStart({ active }: DragStartEvent) {
    const entry = active.data.current?.entry as WaitlistEntry | undefined
    if (entry) setActiveEntry(entry)
  }

  function onDragEnd({ over }: DragEndEvent) {
    setActiveEntry(null)
    if (!over || !activeEntry) return
    const toCode = over.id as string
    const fromCode = activeEntry.current_phase_code ?? '1_1_contacto_inicial'
    if (toCode === fromCode) return
    handleAdvance(activeEntry.id, toCode)
  }

  return (
    <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd}>
      <div className="space-y-4">
        {error && (
          <div className="rounded-md bg-rose-50 border border-rose-200 px-3 py-2 text-sm text-rose-800">
            {error}
          </div>
        )}

        <div className="space-y-6">
          {groups.map((g) => {
            const palette = PHASE_GROUP_COLORS[g.group_number as PhaseGroupNumber]
            const totalInGroup = g.phases.reduce(
              (sum, p) => sum + (byPhase[p.code]?.length ?? 0),
              0,
            )
            return (
              <section key={g.group_number} className="space-y-2">
                <header className="flex items-baseline gap-3">
                  <span
                    className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider ${palette.bg} ${palette.text}`}
                  >
                    <span className="font-mono text-[10px] opacity-70">
                      Grupo {g.group_number}
                    </span>
                    {PHASE_GROUP_LABELS[g.group_number as PhaseGroupNumber]}
                  </span>
                  <span className="text-xs text-fm-on-surface-variant tabular-nums">
                    {totalInGroup} {totalInGroup === 1 ? 'familia' : 'familias'}
                  </span>
                </header>

                {/* flex-wrap: las columnas bajan de línea en vez de esconderse
                    a la derecha con scroll (antes las fases 2_6/2_7 quedaban
                    fuera de pantalla y parecía que faltaban niños). */}
                <div className="pb-2">
                  <div className="flex flex-wrap gap-3">
                    {g.phases.map((phase) => {
                      const items = byPhase[phase.code] ?? []
                      return (
                        <PhaseColumn
                          key={phase.code}
                          phase={phase}
                          items={items}
                          palette={palette}
                          therapistsById={therapistsById}
                          activeEntryId={activeEntry?.id ?? null}
                          onSelect={(e) => setSelected(e)}
                        />
                      )
                    })}
                  </div>
                </div>
              </section>
            )
          })}
        </div>

        {/* Drag overlay — mini card floating while dragging */}
        <DragOverlay dropAnimation={null}>
          {activeEntry ? (
            <div className="rotate-1 scale-105 opacity-90 w-72">
              <CardBody entry={activeEntry} therapistsById={therapistsById} />
            </div>
          ) : null}
        </DragOverlay>
      </div>

      {/* Detail modal */}
      {selected && (
        <DetailModal
          entry={selected}
          phaseCatalog={phaseCatalog}
          therapistsById={therapistsById}
          familyIdByChildId={familyIdByChildId}
          isPending={isPending}
          onClose={() => setSelected(null)}
          onAdvance={(toCode) => handleAdvance(selected.id, toCode)}
          onDrop={() => setDropTarget(selected)}
          onReopen={() => handleReopen(selected.id)}
        />
      )}

      {/* Drop reason modal */}
      {dropTarget && (
        <div className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4">
          <div className="bg-fm-surface-container-lowest rounded-2xl shadow-2xl w-full max-w-md p-5 space-y-3">
            <h3 className="text-base font-semibold text-fm-on-surface">Descartar entrada</h3>
            <p className="text-xs text-fm-on-surface-variant">
              ¿Por qué se descarta a {dropTarget.child_full_name}?
            </p>
            <textarea
              value={dropReason}
              onChange={(e) => setDropReason(e.target.value)}
              rows={3}
              placeholder="Ej: se fue a otra clínica, no contesta, etc."
              className="w-full rounded-md border border-fm-outline-variant/30 bg-fm-background text-fm-on-surface px-3 py-2 text-sm"
            />
            {error && (
              <p className="text-xs text-fm-error">{error}</p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => { setDropTarget(null); setDropReason(''); setError(null) }}
                disabled={isPending}
                className="px-3 py-1.5 text-sm rounded-lg text-fm-on-surface hover:bg-fm-surface-container"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={confirmDrop}
                disabled={isPending}
                className="px-3 py-1.5 text-sm rounded-lg bg-fm-error text-white font-semibold hover:bg-fm-error/90 disabled:opacity-60"
              >
                {isPending ? 'Descartando…' : 'Descartar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </DndContext>
  )
}

// ──────────────────────────────────────────────────────────────────────────
// Column — droppable
// ──────────────────────────────────────────────────────────────────────────

function PhaseColumn({
  phase,
  items,
  palette,
  therapistsById,
  activeEntryId,
  onSelect,
}: {
  phase: IntakePhaseCatalogEntry
  items: WaitlistEntry[]
  palette: { bg: string; text: string; ring: string }
  therapistsById: Record<string, string>
  activeEntryId: string | null
  onSelect: (e: WaitlistEntry) => void
}) {
  const { setNodeRef, isOver } = useDroppable({ id: phase.code })

  return (
    <div className="flex-shrink-0 w-72 flex flex-col">
      <div
        className={`rounded-t-xl px-3 py-2 border-b-2 ${palette.bg} ${palette.text}`}
        style={{ borderColor: 'currentColor' }}
      >
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-bold leading-tight">
            <span className="font-mono opacity-70">
              {phase.group_number}.{phase.sub_order}
            </span>{' '}
            {phase.label}
          </p>
          <span className="text-[10px] font-semibold tabular-nums bg-white/40 px-1.5 py-0.5 rounded">
            {items.length}
          </span>
        </div>
        {phase.is_optional && (
          <p className="text-[10px] italic opacity-80 mt-0.5">Opcional</p>
        )}
      </div>

      <div
        ref={setNodeRef}
        className={`rounded-b-xl border border-fm-outline-variant/20 border-t-0 p-2 flex-1 min-h-[120px] space-y-2 transition-colors ${
          isOver
            ? 'bg-fm-primary/10 border-fm-primary/40'
            : 'bg-fm-surface-container-low/30'
        }`}
      >
        {items.length === 0 && !isOver && (
          <p className="text-[11px] italic text-fm-on-surface-variant text-center py-6">
            Sin familias en esta fase.
          </p>
        )}
        {isOver && items.length === 0 && (
          <div className="flex items-center justify-center py-6">
            <span className="material-symbols-outlined text-fm-primary/60 text-2xl">add_circle</span>
          </div>
        )}
        {items.map((e) => (
          <DraggableCard
            key={e.id}
            entry={e}
            therapistsById={therapistsById}
            isBeingDragged={activeEntryId === e.id}
            onClick={() => onSelect(e)}
          />
        ))}
      </div>
    </div>
  )
}

// ──────────────────────────────────────────────────────────────────────────
// Draggable card wrapper
// ──────────────────────────────────────────────────────────────────────────

function DraggableCard({
  entry,
  therapistsById,
  isBeingDragged,
  onClick,
}: {
  entry: WaitlistEntry
  therapistsById: Record<string, string>
  isBeingDragged: boolean
  onClick: () => void
}) {
  const { attributes, listeners, setNodeRef, transform } = useDraggable({
    id: entry.id,
    data: { entry },
  })

  const style = transform
    ? { transform: CSS.Transform.toString(transform) }
    : undefined

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`transition-opacity ${isBeingDragged ? 'opacity-30' : ''}`}
      {...attributes}
    >
      <CardBody
        entry={entry}
        therapistsById={therapistsById}
        onClick={onClick}
        dragListeners={listeners}
      />
    </div>
  )
}

// ──────────────────────────────────────────────────────────────────────────
// Card body (shared between DraggableCard and DragOverlay)
// ──────────────────────────────────────────────────────────────────────────

function CardBody({
  entry,
  therapistsById,
  onClick,
  dragListeners,
}: {
  entry: WaitlistEntry
  therapistsById: Record<string, string>
  onClick?: () => void
  dragListeners?: Record<string, unknown>
}) {
  const priority = PRIORITY_TONE[entry.priority] ?? PRIORITY_TONE[0]
  const days = daysSinceAdded(entry.added_at)
  const age = entry.child_age_text ?? calcAge(entry.child_birthdate)
  const therapist = entry.preferred_therapist_id
    ? therapistsById[entry.preferred_therapist_id]
    : null
  const isStale = days > 14 && entry.priority >= 1

  return (
    <div
      className={`w-full rounded-lg border bg-fm-surface-container-lowest hover:shadow-md hover:border-fm-primary/40 transition-all space-y-1.5 ${
        isStale ? 'border-amber-400' : 'border-fm-outline-variant/30'
      }`}
    >
      {/* Drag handle + click area */}
      <div className="flex items-start">
        {/* Drag grip */}
        <button
          type="button"
          className="flex-shrink-0 px-1.5 pt-2.5 pb-0 text-fm-on-surface-variant/40 hover:text-fm-on-surface-variant cursor-grab active:cursor-grabbing touch-none"
          aria-label="Arrastrar"
          {...dragListeners}
        >
          <span className="material-symbols-outlined text-base select-none">drag_indicator</span>
        </button>

        {/* Clickable content */}
        <button
          type="button"
          onClick={onClick}
          className="flex-1 min-w-0 text-left pr-2.5 pt-2.5 pb-2.5 space-y-1.5"
        >
          <div className="flex items-start gap-1.5">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-fm-on-surface leading-tight truncate">
                {entry.child_full_name}
              </p>
              {age && (
                <p className="text-[11px] text-fm-on-surface-variant">{age}</p>
              )}
            </div>
            {entry.priority > 0 && (
              <span
                className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded flex-shrink-0 ${priority.bg} ${priority.text}`}
              >
                {entry.priority === 2 ? '!!' : '!'}
              </span>
            )}
          </div>

          <p className="text-[11px] text-fm-on-surface-variant truncate">
            {SERVICE_TYPE_LABELS[entry.requested_service_type] ?? entry.requested_service_type}
          </p>

          {(therapist || entry.referral_channel) && (
            <div className="flex flex-wrap items-center gap-1">
              {therapist && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-fm-primary/10 text-fm-primary truncate max-w-full">
                  {therapist}
                </span>
              )}
              {entry.referral_channel && (
                <span
                  className="text-[10px] px-1.5 py-0.5 rounded bg-fm-secondary/10 text-fm-secondary truncate max-w-full"
                  title={formatReferral(entry.referral_channel, entry.referral_channel_other) ?? undefined}
                >
                  {formatReferral(entry.referral_channel, entry.referral_channel_other)}
                </span>
              )}
            </div>
          )}

          <div className="flex items-center justify-between text-[10px] text-fm-on-surface-variant pt-1 border-t border-fm-outline-variant/10">
            <span className="truncate">{entry.parent_full_name}</span>
            <span className={`tabular-nums ${isStale ? 'text-amber-700 font-bold' : ''}`}>
              {days === 0 ? 'hoy' : `${days}d`}
            </span>
          </div>
        </button>
      </div>
    </div>
  )
}

// ──────────────────────────────────────────────────────────────────────────
// Detail modal (centered, scrollable, con selector de fase inline)
// ──────────────────────────────────────────────────────────────────────────

function DetailModal({
  entry,
  phaseCatalog,
  therapistsById,
  familyIdByChildId,
  isPending,
  onClose,
  onAdvance,
  onDrop,
  onReopen,
}: {
  entry: WaitlistEntry
  phaseCatalog: IntakePhaseCatalogEntry[]
  therapistsById: Record<string, string>
  familyIdByChildId?: Record<string, string>
  isPending: boolean
  onClose: () => void
  onAdvance: (toCode: string) => void
  onDrop: () => void
  onReopen: () => void
}) {
  const [view, setView] = useState<'info' | 'phases'>('info')

  const currentPhase = phaseCatalog.find((p) => p.code === entry.current_phase_code)
  const days = daysSinceAdded(entry.added_at)
  const therapist = entry.preferred_therapist_id
    ? therapistsById[entry.preferred_therapist_id]
    : null
  const childLink =
    entry.scheduled_child_id && familyIdByChildId?.[entry.scheduled_child_id]
      ? `/familias/${familyIdByChildId[entry.scheduled_child_id]}/children/${entry.scheduled_child_id}`
      : null

  const visiblePhases = useMemo(
    () => phaseCatalog.filter((p) => p.is_waitlist_visible).sort((a, b) => a.sort_order - b.sort_order),
    [phaseCatalog],
  )
  const groups = useMemo(() => groupPhaseCatalog(visiblePhases), [visiblePhases])

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-fm-surface-container-lowest rounded-2xl shadow-2xl w-full max-w-lg max-h-[85vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex-shrink-0 bg-fm-surface-container-lowest rounded-t-2xl px-5 pt-5 pb-3 border-b border-fm-outline-variant/15">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {view === 'phases' && (
                <button
                  type="button"
                  onClick={() => setView('info')}
                  className="text-fm-on-surface-variant hover:text-fm-on-surface flex-shrink-0"
                  aria-label="Volver"
                >
                  <span className="material-symbols-outlined">arrow_back</span>
                </button>
              )}
              <div className="min-w-0">
                {view === 'info' ? (
                  <>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-fm-on-surface-variant">
                      {currentPhase
                        ? `${currentPhase.group_number}.${currentPhase.sub_order} · ${currentPhase.group_name}`
                        : 'Sin fase'}
                    </p>
                    <h3 className="text-lg font-bold text-fm-on-surface mt-0.5 truncate">
                      {entry.child_full_name}
                    </h3>
                    {currentPhase && (
                      <p className="text-sm text-fm-on-surface-variant">{currentPhase.label}</p>
                    )}
                  </>
                ) : (
                  <>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-fm-on-surface-variant">
                      {entry.child_full_name}
                    </p>
                    <h3 className="text-base font-bold text-fm-on-surface mt-0.5">
                      Seleccionar nueva fase
                    </h3>
                  </>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="text-fm-on-surface-variant hover:text-fm-on-surface mt-0.5 flex-shrink-0"
              aria-label="Cerrar"
            >
              <span className="material-symbols-outlined">close</span>
            </button>
          </div>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto">
          {view === 'info' ? (
            <div className="px-5 py-4 space-y-4">
              <div className="space-y-2 text-sm">
                {entry.child_age_text || entry.child_birthdate ? (
                  <Row label="Edad" value={entry.child_age_text ?? calcAge(entry.child_birthdate)} />
                ) : null}
                {entry.child_diagnosis && <Row label="Diagnóstico" value={entry.child_diagnosis} />}
                {entry.has_previous_evaluation !== null && (
                  <Row label="Eval. previa" value={entry.has_previous_evaluation ? 'Sí' : 'No'} />
                )}
                <Row
                  label="Servicio"
                  value={SERVICE_TYPE_LABELS[entry.requested_service_type] ?? entry.requested_service_type}
                />
                {entry.interest_text && <Row label="Interés" value={entry.interest_text} />}
                <Row label="Padre/madre" value={entry.parent_full_name} />
                <Row
                  label="Teléfono"
                  value={
                    <a href={`tel:${entry.parent_phone}`} className="text-fm-primary hover:underline">
                      {entry.parent_phone}
                    </a>
                  }
                />
                {entry.parent_email && (
                  <Row
                    label="Email"
                    value={
                      <a href={`mailto:${entry.parent_email}`} className="text-fm-primary hover:underline">
                        {entry.parent_email}
                      </a>
                    }
                  />
                )}
                {entry.referral_channel && (
                  <Row
                    label="Conoció por"
                    value={formatReferral(entry.referral_channel, entry.referral_channel_other)}
                  />
                )}
                {therapist && <Row label="Terapista preferida" value={therapist} />}
                {entry.preferred_days && <Row label="Días preferidos" value={entry.preferred_days} />}
                <Row label="Días en espera" value={`${days}d`} />
                <Row label="Prioridad" value={PRIORITY_TONE[entry.priority]?.label ?? 'Normal'} />
                {entry.notes && <Row label="Notas" value={entry.notes} />}
                {currentPhase?.code === '5_2_retirado' && entry.dropped_reason && (
                  <Row label="Motivo de descarte" value={entry.dropped_reason} />
                )}
              </div>

              {childLink && (
                <Link
                  href={childLink}
                  className="block text-center text-sm font-semibold py-2 rounded-lg bg-fm-primary/10 text-fm-primary hover:bg-fm-primary/15"
                >
                  Ver ficha del niño →
                </Link>
              )}

              <WaitlistComments entryId={entry.id} />
            </div>
          ) : (
            /* ── Vista de selección de fase ── */
            <div>
              {groups.map((g) => {
                const palette = PHASE_GROUP_COLORS[g.group_number as PhaseGroupNumber]
                return (
                  <div key={g.group_number} className="border-b border-fm-outline-variant/10 last:border-0">
                    <div className={`px-5 py-2 text-[10px] font-bold uppercase tracking-wider ${palette.bg} ${palette.text}`}>
                      {g.group_number}. {g.group_name}
                    </div>
                    <ul>
                      {g.phases.map((p) => {
                        const isCurrent = p.code === entry.current_phase_code
                        return (
                          <li key={p.code}>
                            <button
                              type="button"
                              disabled={isCurrent || isPending}
                              onClick={() => {
                                setView('info')
                                onAdvance(p.code)
                              }}
                              className={`w-full text-left px-5 py-3 flex items-center gap-3 hover:bg-fm-surface-container transition-colors disabled:cursor-not-allowed ${
                                isCurrent ? 'bg-fm-surface-container-low' : ''
                              }`}
                            >
                              <span className="font-mono text-[11px] text-fm-on-surface-variant w-6 flex-shrink-0">
                                {p.group_number}.{p.sub_order}
                              </span>
                              <span className="flex-1 text-sm">
                                <span className={`font-medium ${isCurrent ? 'text-fm-primary' : 'text-fm-on-surface'}`}>
                                  {p.label}
                                </span>
                                {p.is_optional && (
                                  <span className="ml-2 text-[10px] uppercase text-fm-on-surface-variant">
                                    opcional
                                  </span>
                                )}
                              </span>
                              {isCurrent && (
                                <span className="material-symbols-outlined text-fm-primary text-base flex-shrink-0">
                                  check_circle
                                </span>
                              )}
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex-shrink-0 bg-fm-surface-container-lowest rounded-b-2xl px-5 py-3 border-t border-fm-outline-variant/15">
          {view === 'info' ? (
            <div className="flex items-center gap-3">
              {!currentPhase?.is_terminal && (
                <>
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => setView('phases')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-fm-primary text-white text-xs font-semibold hover:bg-fm-primary/90 disabled:opacity-50 transition-colors"
                  >
                    <span className="material-symbols-outlined text-base">swap_horiz</span>
                    Cambiar fase
                  </button>
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={onDrop}
                    className="text-xs font-semibold text-fm-error hover:underline disabled:opacity-50"
                  >
                    Descartar
                  </button>
                </>
              )}
              {currentPhase?.is_terminal && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={onReopen}
                  className="text-xs font-semibold text-fm-primary hover:underline disabled:opacity-50"
                >
                  Reabrir
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setView('info')}
              className="text-xs font-semibold text-fm-on-surface-variant hover:text-fm-on-surface"
            >
              ← Cancelar
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2">
      <span className="text-[10px] font-semibold uppercase tracking-wider text-fm-on-surface-variant w-24 flex-shrink-0 pt-0.5">
        {label}
      </span>
      <span className="text-sm text-fm-on-surface flex-1">{value}</span>
    </div>
  )
}
