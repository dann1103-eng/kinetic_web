-- =============================================================================
-- 0189 — Registro de «Deshacer» y «Corregir asistencia»
-- =============================================================================
-- Quién cambió la asistencia de una terapia, cuándo, por qué y cómo estaba antes
-- (horas de inicio, fin y entrega y la solicitud de reposición, en `snapshot`).
--
-- RLS activado SIN políticas a propósito: solo el servidor (service role) lee y
-- escribe, después de comprobar el rol. Las FK usan SET NULL para que borrar un
-- usuario o una cita no borre el registro ni lo bloquee (ver 0170).
-- =============================================================================

create table if not exists public.appointment_corrections (
  id             uuid primary key default gen_random_uuid(),
  appointment_id uuid references public.appointments(id) on delete set null,
  child_id       uuid references public.children(id) on delete set null,
  actor_user_id  uuid references public.users(id) on delete set null,
  actor_name     text not null,
  action         text not null,
  from_status    text not null,
  to_status      text not null,
  reason         text,
  snapshot       jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now()
);

create index if not exists appointment_corrections_appointment
  on public.appointment_corrections (appointment_id, created_at);

alter table public.appointment_corrections enable row level security;

-- ── Fin de migración 0189 ────────────────────────────────────────────────────
