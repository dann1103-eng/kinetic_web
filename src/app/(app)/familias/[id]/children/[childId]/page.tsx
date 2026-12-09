import { catalogForPeriod, currentMonthSV } from '@/lib/domain/billing/catalog-schedule'
import { redirect, notFound } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getEffectiveUser } from '@/lib/auth/effective-user'
import { TopNav } from '@/components/layout/TopNav'
import { ChildSessionReportsHistory } from '@/components/agenda/ChildSessionReportsHistory'
import { ChildProgressReportsHistory } from '@/components/agenda/ChildProgressReportsHistory'
import { NewProgressReportButton } from '@/components/agenda/NewProgressReportButton'
import { TreatmentPlanSection } from '@/components/families/TreatmentPlanSection'
import { AdHocInvoiceTrigger } from '@/components/billing/AdHocInvoiceTrigger'
import { MonthlyCyclesSection } from '@/components/families/MonthlyCyclesSection'
import { ChildSuspensionsSection } from '@/components/children/ChildSuspensionsSection'
import { listChildSuspensions } from '@/app/actions/child-suspensions'
import { ChildDashboardPanel } from '@/components/dashboard/ChildDashboardPanel'
import { ChildPhotoUploader } from '@/components/families/ChildPhotoUploader'
import { ChildIntakePipelinePanel } from '@/components/children/ChildIntakePipelinePanel'
import { listPhaseCatalog } from '@/app/actions/intake-pipeline'
import { getChildDashboardData } from '@/lib/domain/child-dashboard'
import { MORNING_PROGRAM_LABELS, THERAPY_CAPABLE_ROLES } from '@/types/db'
import type { Child, MonthlySessionCycle, TreatmentPlan } from '@/types/db'
import Link from 'next/link'
import { ChildForm } from '@/components/families/ChildForm'
import { DeleteChildButton } from '@/components/families/DeleteChildButton'
import { RestoreChildBanner } from '@/components/families/RestoreChildBanner'
import { AgendaPlanDriftBanner } from '@/components/families/AgendaPlanDriftBanner'

// Eliminar PERMANENTEMENTE un niño (borra en cascada su historial). Roles de
// gestión: dirección, ambas coordinadoras y recepción (paridad con deleteChild).
const CAN_DELETE_CHILD_ROLES = ['admin', 'directora', 'coordinadora_familias', 'coordinadora_terapias', 'recepcion']
const MGMT_ROLES_PLAN = ['admin', 'directora', 'coordinadora_terapias', 'coordinadora_familias', 'recepcion', 'contable']
const CAN_EDIT_CHILD_INFO_ROLES = ['admin', 'supervisor', 'directora', 'coordinadora_familias', 'contable', 'recepcion']
const MGMT_ROLES_CYCLES = [
  'admin',
  'directora',
  'coordinadora_terapias',
  'coordinadora_familias',
  'recepcion',
  'contable',
]
// Anular un ciclo es más sensible (void factura + cancela citas): solo dirección
// y coordinadora_familias.
const CAN_CANCEL_CYCLES_ROLES = ['admin', 'directora', 'coordinadora_familias']
// Terapistas y maestras tienen su propia vista restringida en /mis-ninos/[childId].
const REDIRECT_TO_MY_KIDS = ['terapista', 'maestra']

export const dynamic = 'force-dynamic'

interface PageProps {
  params: Promise<{ id: string; childId: string }>
  searchParams: Promise<{ tab?: string; returnTo?: string; month?: string }>
}

export default async function ChildProfilePage({ params, searchParams }: PageProps) {
  const { id: familyId, childId } = await params
  const { tab: tabParam, returnTo, month: monthParam } = await searchParams
  const tab: 'resumen' | 'dashboard' = tabParam === 'dashboard' ? 'dashboard' : 'resumen'
  // Validar returnTo (solo rutas internas) para evitar open-redirect.
  const backHref = returnTo && returnTo.startsWith('/') ? returnTo : `/familias/${familyId}`
  const ctx = await getEffectiveUser()
  if (!ctx) redirect('/login')
  if (REDIRECT_TO_MY_KIDS.includes(ctx.appUser.role)) {
    redirect(`/mis-ninos/${childId}`)
  }

  const supabase = await createClient()
  const { data: child, error } = await supabase
    .from('children')
    .select('*')
    .eq('id', childId)
    .eq('family_id', familyId)
    .maybeSingle()

  if (error || !child) notFound()
  const c = child as Child

  // Datos comunes a ambos tabs
  const canEditChildInfo = CAN_EDIT_CHILD_INFO_ROLES.includes(ctx.appUser.role)
  const canEditPlan = MGMT_ROLES_PLAN.includes(ctx.appUser.role)
  const canManageCycles = MGMT_ROLES_CYCLES.includes(ctx.appUser.role)
  const canDeleteChild = CAN_DELETE_CHILD_ROLES.includes(ctx.appUser.role)

  // Lazy: solo fetch lo que el tab activo necesita.
  let plan: TreatmentPlan | null = null
  let therapists: { id: string; full_name: string; role: string }[] = []
  let cycles: MonthlySessionCycle[] = []
  let fullCatalog: import('@/types/db').ServiceCatalogItem[] = []
  let catalogNow: import('@/types/db').ServiceCatalogItem[] = []
  let dashboardData: Awaited<ReturnType<typeof getChildDashboardData>> | null = null

  if (tab === 'resumen') {
    const [{ data: planRaw }, { data: therapistsRaw }, { data: cyclesRaw }, { data: catalogRaw }] = await Promise.all([
      supabase.from('treatment_plans').select('*').eq('child_id', childId).maybeSingle(),
      supabase
        .from('users')
        .select('id, full_name, role')
        .in('role', THERAPY_CAPABLE_ROLES)
        .order('full_name'),
      supabase
        .from('monthly_session_cycles')
        .select('*')
        .eq('child_id', childId)
        .order('period_month', { ascending: false }),
      supabase
        .from('service_catalog')
        .select('*')
        .eq('active', true)
        .order('sort_order'),
    ])
    plan = (planRaw as TreatmentPlan | null) ?? null
    therapists = (therapistsRaw ?? []) as { id: string; full_name: string; role: string }[]
    cycles = (cyclesRaw ?? []) as MonthlySessionCycle[]
    fullCatalog = (catalogRaw ?? []) as import('@/types/db').ServiceCatalogItem[]
    // El modal de ciclos recibe `fullCatalog` SIN resolver (cotiza por el mes del ciclo);
    // el editor de plan y la factura adicional usan los precios que rigen hoy.
    catalogNow = catalogForPeriod(fullCatalog, currentMonthSV())
  } else {
    dashboardData = await getChildDashboardData(supabase, childId, new Date(), monthParam)
  }

  const ageYears = c.birth_date
    ? Math.floor((new Date().getTime() - new Date(c.birth_date).getTime()) / (365.25 * 24 * 60 * 60 * 1000))
    : null

  // Contactos de la familia — visibles directo en la ficha del niño (papá/mamá
  // y teléfonos), sin tener que ir a la página de la familia.
  const { data: familyContactsRaw } = await supabase
    .from('families')
    .select('primary_contact_name, primary_contact_phone, secondary_contact_name, secondary_contact_phone')
    .eq('id', familyId)
    .maybeSingle()
  const familyContacts = familyContactsRaw as {
    primary_contact_name: string | null
    primary_contact_phone: string | null
    secondary_contact_name: string | null
    secondary_contact_phone: string | null
  } | null

  // Catálogo de sub-fases para el widget de pipeline
  const phaseCatalog = await listPhaseCatalog()

  // Suspensiones avisadas (mig 0184) — solo se muestran en el tab de resumen.
  const suspensions = tab === 'resumen' ? await listChildSuspensions(childId) : []

  // Autores que aparecen en el timeline del niño
  const { data: staffRaw } = await supabase
    .from('users')
    .select('id, full_name')
    .in('role', [
      'admin',
      'directora',
      'supervisor',
      'coordinadora_familias',
      'coordinadora_terapias',
      'terapista',
      'maestra',
      'recepcion',
      'contable',
    ])
  const phaseAuthorsById: Record<string, string> = {}
  for (const row of (staffRaw ?? []) as { id: string; full_name: string }[]) {
    phaseAuthorsById[row.id] = row.full_name
  }

  return (
    <div className="flex flex-col min-h-full">
      <TopNav title={c.full_name} backHref={backHref} />

      <div className="flex-1 px-6 pt-6 pb-12 max-w-6xl mx-auto w-full">
        {/* Header — integrado con la página, sin card chrome */}
        <header className="space-y-3">
          <div className="flex items-center gap-4">
            <ChildPhotoUploader
              childId={childId}
              childName={c.full_name}
              photoUrl={c.photo_url ?? null}
              canEdit={canEditPlan || ctx.appUser.role === 'terapista' || ctx.appUser.role === 'maestra'}
            />
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-3xl font-semibold tracking-tight text-fm-on-surface">
                {c.full_name}
              </h1>
              {canEditChildInfo && <ChildForm initialChild={c} />}
              {canDeleteChild && (
                <DeleteChildButton childId={childId} familyId={familyId} childName={c.full_name} />
              )}
              {c.code && (
                <span className="text-xs font-mono text-fm-on-surface-variant bg-fm-surface-container px-2 py-0.5 rounded">
                  {c.code}
                </span>
              )}
              {c.preferred_name && (
                <span className="text-sm text-fm-on-surface-variant italic">
                  &ldquo;{c.preferred_name}&rdquo;
                </span>
              )}
            </div>
          </div>
          <p className="text-sm text-fm-on-surface-variant">
            {ageYears !== null && <span>{ageYears} años</span>}
            {c.gender && <span> · {c.gender === 'M' ? 'Masculino' : c.gender === 'F' ? 'Femenino' : 'Otro'}</span>}
            {c.birth_date && (
              <span>
                {' '}· Nacido el{' '}
                {new Date(c.birth_date).toLocaleDateString('es-SV', {
                  day: 'numeric',
                  month: 'long',
                  year: 'numeric',
                })}
              </span>
            )}
          </p>
          {c.diagnoses_display_text && (
            <p className="text-sm text-fm-primary italic max-w-prose">{c.diagnoses_display_text}</p>
          )}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {c.enrolled_program && (
              <span className="text-xs px-3 py-1 rounded-full bg-fm-secondary/15 text-fm-secondary font-medium">
                Programa: {MORNING_PROGRAM_LABELS[c.enrolled_program]}
              </span>
            )}
            {/* Permiso de redes sociales — siempre visible en la ficha (antes
                solo se veía dentro del modal de edición). */}
            <span
              className={`text-xs px-3 py-1 rounded-full font-medium inline-flex items-center gap-1 ${
                c.photo_consent
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-rose-100 text-rose-800'
              }`}
            >
              <span className="material-symbols-outlined" style={{ fontSize: '14px' }}>
                {c.photo_consent ? 'photo_camera' : 'no_photography'}
              </span>
              {c.photo_consent ? 'Redes sociales: autorizado' : 'Redes sociales: sin autorización'}
            </span>
          </div>
        </header>

        {canDeleteChild && c.archived_at && (
          <RestoreChildBanner childId={childId} archivedAt={c.archived_at} />
        )}

        {/* Pipeline de admisión (mig 0121) */}
        <div className="mt-6">
          <ChildIntakePipelinePanel
            childId={childId}
            childName={c.preferred_name ?? c.full_name}
            currentPhaseCode={c.current_phase_code}
            phaseCatalog={phaseCatalog}
            authorNamesById={phaseAuthorsById}
          />
        </div>

        {/* Tab navigation */}
        <nav
          aria-label="Secciones del perfil"
          className="flex border-b border-fm-outline-variant/20 mt-8 mb-6"
        >
          <TabLink
            href={`/familias/${familyId}/children/${childId}`}
            active={tab === 'resumen'}
            label="Resumen"
            icon="article"
          />
          <TabLink
            href={`/familias/${familyId}/children/${childId}?tab=dashboard`}
            active={tab === 'dashboard'}
            label="Dashboard"
            icon="dashboard"
          />
        </nav>

        {tab === 'dashboard' && dashboardData && (
          <ChildDashboardPanel
            data={dashboardData}
            familyId={familyId}
            childId={childId}
            childName={c.full_name}
          />
        )}

        {tab === 'resumen' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-x-8 gap-y-8">
            {/* LEFT RAIL — info de referencia que el usuario quiere ver siempre */}
            <aside className="lg:col-span-4 lg:sticky lg:top-6 lg:self-start space-y-6 min-w-0">
              {/* Datos clínicos: la única card con chrome en el rail (urgent tone) */}
              <Section title="Datos clínicos" icon="emergency" tone="urgent" compact>
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-x-3 gap-y-3">
                    <Field label="Sangre" value={c.blood_type} />
                    <Field label="Hospital" value={c.preferred_hospital} />
                  </div>
                  <div className="pt-3 border-t border-fm-outline-variant/15 space-y-3">
                    <FieldLong
                      label="Alergias / reacciones"
                      value={c.allergies_text}
                      highlight
                    />
                    <FieldLong label="Medicamentos" value={c.medications_text} />
                  </div>
                </div>
              </Section>

              {/* Contactos de la familia (papá/mamá + teléfonos) */}
              <Section title="Familia y contactos" minimal>
                <Field label="Padre/madre (principal)" value={familyContacts?.primary_contact_name ?? null} />
                <Field label="Teléfono" value={familyContacts?.primary_contact_phone ?? null} />
                <Field label="Padre/madre (secundario)" value={familyContacts?.secondary_contact_name ?? null} />
                <Field label="Teléfono secundario" value={familyContacts?.secondary_contact_phone ?? null} />
                <Link
                  href={`/familias/${familyId}`}
                  className="inline-block text-xs font-semibold text-fm-primary hover:underline mt-1"
                >
                  Ver ficha de la familia →
                </Link>
              </Section>

              {/* Escolaridad y Origen agrupados en un mismo bloque minimal */}
              <Section title="Escolaridad" minimal>
                <Field label="Colegio actual" value={c.school_name} />
                <Field label="Grado que cursa" value={c.school_grade} />
              </Section>

              <Section title="Origen del paciente" minimal>
                <Field label="Tipo" value={c.referral_source_type} />
                <FieldLong label="Notas" value={c.referral_notes} />
              </Section>

              {c.notes && (
                <Section title="Notas internas" minimal>
                  <p className="text-sm text-fm-on-surface whitespace-pre-wrap">
                    {c.notes}
                  </p>
                </Section>
              )}
            </aside>

            {/* MAIN — área de trabajo */}
            <main className="lg:col-span-8 space-y-8 min-w-0">
              {/* Strip de diagnósticos: badges ICD-10 al inicio del área de trabajo */}
              <Section title="Diagnósticos" minimal>
                {c.diagnoses_json && c.diagnoses_json.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {c.diagnoses_json.map((d) => (
                      <span
                        key={d}
                        className="text-xs px-2.5 py-0.5 rounded-full bg-fm-surface-container border border-fm-outline-variant/30 text-fm-on-surface-variant"
                      >
                        {d}
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="text-sm text-fm-on-surface-variant">
                    Sin diagnósticos registrados
                  </span>
                )}
              </Section>

              {/* Bloque estructural: plan + ciclos */}
              {/* Aviso si la agenda de los ciclos vigentes no coincide con el plan
                  (se consulta al cargar; si todo coincide no muestra nada). */}
              {canManageCycles && plan?.active && cycles.length > 0 && (
                <AgendaPlanDriftBanner childId={childId} />
              )}
              <TreatmentPlanSection
                childId={childId}
                plan={plan}
                therapists={therapists}
                canEdit={canEditPlan}
                enrolledProgram={c.enrolled_program}
                serviceCatalog={catalogNow}
              />
              <MonthlyCyclesSection
                childId={childId}
                plan={plan}
                cycles={cycles}
                canManage={canManageCycles}
                canCancel={CAN_CANCEL_CYCLES_ROLES.includes(ctx.appUser.role)}
                canDelete={ctx.appUser.role === 'admin' || ctx.appUser.role === 'recepcion'}
                therapyCatalog={fullCatalog}
                enrolledProgram={c.enrolled_program}
                childPhaseCode={c.current_phase_code}
              />
              <ChildSuspensionsSection
                childId={childId}
                suspensions={suspensions}
                canManage={canManageCycles}
              />

              {/* Facturación ad-hoc (matrículas, materiales, evaluaciones, etc.) */}
              {canManageCycles && fullCatalog.length > 0 && (
                <div className="bg-fm-surface-container-lowest rounded-2xl border border-fm-outline-variant/20 p-5 flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-fm-on-surface flex items-center gap-2">
                      <span className="material-symbols-outlined text-lg text-fm-primary">receipt_long</span>
                      Facturación adicional
                    </h2>
                    <p className="text-xs text-fm-on-surface-variant mt-1">
                      Crear factura por matrícula, materiales, uniformes, evaluaciones o pruebas psicológicas.
                    </p>
                  </div>
                  <AdHocInvoiceTrigger
                    childId={childId}
                    childName={c.preferred_name ?? c.full_name}
                    enrolledProgram={c.enrolled_program}
                    catalog={catalogNow}
                  />
                </div>
              )}

              {/* Histórico de actividad */}
              <div className="space-y-6 pt-2">
                <header>
                  <p className="text-[10px] font-medium tracking-[0.18em] uppercase text-fm-on-surface-variant/70">
                    Histórico de actividad
                  </p>
                </header>
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="text-base font-medium tracking-tight text-fm-on-surface">
                      Informes de avances
                    </h2>
                    <NewProgressReportButton familyId={familyId} childId={childId} />
                  </div>
                  <ChildProgressReportsHistory familyId={familyId} childId={childId} />
                </div>
                <div className="space-y-3 pt-2">
                  <h2 className="text-base font-medium tracking-tight text-fm-on-surface">
                    Reportes de sesión
                  </h2>
                  <ChildSessionReportsHistory
                    childId={childId}
                    childName={c.preferred_name ?? c.full_name}
                  />
                </div>
              </div>
            </main>
          </div>
        )}
      </div>
    </div>
  )
}

function TabLink({
  href,
  active,
  label,
  icon,
}: {
  href: string
  active: boolean
  label: string
  icon: string
}) {
  return (
    <Link
      href={href}
      className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
        active
          ? 'border-fm-primary text-fm-primary'
          : 'border-transparent text-fm-on-surface-variant hover:text-fm-on-surface hover:border-fm-outline-variant/40'
      }`}
    >
      <span className="material-symbols-outlined text-base">{icon}</span>
      {label}
    </Link>
  )
}

function Section({
  title,
  icon,
  tone,
  minimal,
  compact,
  children,
}: {
  title: string
  icon?: string
  tone?: 'urgent' | 'default'
  /** Variante sin chrome (sin border, sin bg) — para secciones secundarias. */
  minimal?: boolean
  /** Variante con chrome pero padding reducido — pensada para sidebars/rails. */
  compact?: boolean
  children: React.ReactNode
}) {
  if (minimal) {
    return (
      <div className="space-y-3">
        <h2 className="text-[10px] font-medium uppercase tracking-[0.14em] text-fm-on-surface-variant">
          {title}
        </h2>
        <div className="space-y-3">{children}</div>
      </div>
    )
  }
  return (
    <section
      className={`bg-fm-surface-container-lowest rounded-2xl border border-fm-outline-variant/20 ${
        compact ? 'p-4' : 'p-5 md:p-6'
      }`}
    >
      <div className={`flex items-center gap-2 ${compact ? 'mb-3' : 'mb-4'}`}>
        {icon && (
          <span
            className={`material-symbols-outlined text-lg ${
              tone === 'urgent' ? 'text-fm-error' : 'text-fm-primary'
            }`}
            aria-hidden="true"
          >
            {icon}
          </span>
        )}
        <h2 className="text-sm font-semibold text-fm-on-surface">{title}</h2>
      </div>
      <div>{children}</div>
    </section>
  )
}

function Field({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <div className="text-[10px] font-medium uppercase tracking-wide text-fm-on-surface-variant">{label}</div>
      <div className="text-sm text-fm-on-surface mt-0.5">{value || <span className="text-fm-on-surface-variant">—</span>}</div>
    </div>
  )
}

function FieldLong({ label, value, highlight }: { label: string; value: string | null; highlight?: boolean }) {
  return (
    <div>
      <div className="text-[10px] font-medium uppercase tracking-wide text-fm-on-surface-variant">{label}</div>
      <div className={`text-sm mt-0.5 whitespace-pre-wrap max-w-prose ${highlight && value ? 'text-fm-error font-medium' : 'text-fm-on-surface'}`}>
        {value || <span className="text-fm-on-surface-variant font-normal">—</span>}
      </div>
    </div>
  )
}
