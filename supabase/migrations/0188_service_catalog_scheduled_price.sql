-- 0188 — Precio del catálogo con "vigente desde"
--
-- El catálogo guardaba UN precio por artículo y todo lo leía en vivo: subir la
-- mensualidad de enero en diciembre habría cambiado también los ciclos de
-- diciembre (el cobro se re-cotiza del catálogo al guardar un plan, al
-- sincronizar cobros y al facturar). Ahora cada artículo puede guardar UN cambio
-- programado: precio nuevo + primer día del mes desde el que rige.
--
--   unit_price_usd / unit_price_bk_usd            → precio actual
--   next_unit_price_usd / next_unit_price_bk_usd  → precio que rige desde next_price_from
--   next_price_from                               → 'YYYY-MM-01'
--
-- El código (src/lib/domain/billing/catalog-schedule.ts) decide por el MES del
-- ciclo cuál de los dos aplica. Un solo cambio a futuro por artículo; no hay
-- historial: lo ya cobrado vive en el snapshot de cada ciclo.
--
-- Todo opcional: sin ningún next_* el artículo se comporta exactamente como antes.
-- Statements separados (la API de Management ejecuta solo el primero de un lote).

alter table public.service_catalog
  add column if not exists next_unit_price_usd numeric(10,2);

alter table public.service_catalog
  add column if not exists next_unit_price_bk_usd numeric(10,2);

alter table public.service_catalog
  add column if not exists next_price_from date;

-- El precio programado y su fecha van juntos: no puede quedar uno sin el otro.
alter table public.service_catalog
  add constraint service_catalog_next_price_pair_check
  check (
    (next_unit_price_usd is null and next_price_from is null and next_unit_price_bk_usd is null)
    or (next_unit_price_usd is not null and next_price_from is not null and next_unit_price_usd >= 0)
  );

comment on column public.service_catalog.next_price_from is
  'Primer día del mes desde el que rige next_unit_price_usd / next_unit_price_bk_usd. NULL = sin cambio programado.';
