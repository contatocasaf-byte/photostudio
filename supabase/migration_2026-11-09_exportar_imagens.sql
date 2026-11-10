-- Exportar imagens (JPG) de cada produto — rodar UMA vez no Supabase (SQL Editor),
-- primeiro no staging, depois na produção.
--
-- É uma migração SÓ ADITIVA: não apaga, não renomeia e não reescreve nenhuma linha
-- existente. Catálogos, jornais, card-moldes, versões, páginas e itens salvos
-- continuam exatamente como estão.
--
--   1) Cópia de segurança das tabelas mexidas, num schema à parte
--      (backup_20261109) que NÃO é exposto pela API do Supabase — fica só
--      acessível pelo SQL Editor. Pode ser apagada depois com
--          drop schema backup_20261109 cascade;
--   2) card_templates_imagem: tabela NOVA com o card usado nas imagens, uma linha
--      por seção (mesmas colunas de card_templates). Separada de propósito: nenhuma
--      consulta atual de card-molde passa a enxergar essas linhas.
--   3) page_templates: aceita o tipo novo 'imagem_produto' (a página da imagem,
--      uma por catálogo) e ganha largura/altura próprias (só essa página usa; as
--      demais continuam com o tamanho do catálogo).

-- 1) backup --------------------------------------------------------------
create schema if not exists backup_20261109;
create table if not exists backup_20261109.page_templates as table public.page_templates;
create table if not exists backup_20261109.card_templates as table public.card_templates;

-- 2) card da imagem ----------------------------------------------------------
create table if not exists public.card_templates_imagem (
  id uuid primary key default gen_random_uuid(),
  section_id uuid not null references public.sections(id) on delete cascade,
  layout_json jsonb not null default '{}'::jsonb,
  largura numeric,
  altura_minima numeric,
  altura_cresce_com text,
  campos_habilitados jsonb not null default '[]'::jsonb,
  gutter_x numeric,
  gutter_y numeric,
  versao integer not null default 1,
  criado_em timestamptz not null default now(),
  shapes_json jsonb not null default '[]'::jsonb,
  borda_json jsonb not null default '{"ativa":true,"cor":"#e2e8f0","opacidade":1,"espessura":1}'::jsonb,
  unique (section_id, versao)
);
create index if not exists card_templates_imagem_section_id_idx on public.card_templates_imagem(section_id);

alter table public.card_templates_imagem enable row level security;
create policy "authenticated full access" on public.card_templates_imagem for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.card_templates_imagem to authenticated;

-- 3) página da imagem ----------------------------------------------------------
-- A restrição de tipo foi criada sem nome (inline em catalogos_schema.sql), então o
-- Postgres a chamou de page_templates_tipo_check.
alter table public.page_templates drop constraint if exists page_templates_tipo_check;
alter table public.page_templates
  add constraint page_templates_tipo_check
  check (tipo in ('abertura_secao', 'continuacao', 'capa', 'custom', 'imagem_produto'));

alter table public.page_templates
  add column if not exists largura numeric,
  add column if not exists altura numeric;

-- No máximo uma página de imagem por catálogo.
create unique index if not exists page_templates_imagem_produto_uniq
  on public.page_templates(catalog_id) where tipo = 'imagem_produto';

-- Conferência (opcional): as contagens abaixo devem ser iguais às do backup.
--   select (select count(*) from public.page_templates) as page_templates,
--          (select count(*) from backup_20261109.page_templates) as backup_page_templates,
--          (select count(*) from public.card_templates) as card_templates,
--          (select count(*) from backup_20261109.card_templates) as backup_card_templates,
--          (select count(*) from public.card_templates_imagem) as card_templates_imagem_deve_ser_0;
