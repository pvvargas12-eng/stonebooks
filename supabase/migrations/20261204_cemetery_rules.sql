-- CEM-RULES (2026-12-04): what is allowed where, per cemetery.
-- Paul: "what's most important is using this to see what is allowed in that
-- section ... for Alpine certain sections are slants only ... I also have pdfs
-- for many cemeteries and maps that I would want to scan and upload and then
-- also have the rules like that too."
--
-- Two new tables, nothing existing is altered:
--   cemetery_documents  the cemetery's own papers (rules sheets, price lists,
--                       blank forms, anything else). Map pictures stay in
--                       cemetery_maps (they carry the grave pins).
--   cemetery_rules      one row per section rule (scope 'section') or per
--                       whole-cemetery rule (scope 'general': section_name is
--                       the label, note is the rule).
-- allowed / not_allowed are the words shown; allowed_types / banned_types are
-- the codes the order check reads (upright, double_upright, slant, flat,
-- hickey, bronze, bench, mausoleum). confirmed_at null = read from a document
-- and not yet confirmed by the office.
--
-- UNDO: drop table cemetery_rules; drop table cemetery_documents;

CREATE TABLE IF NOT EXISTS cemetery_documents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cemetery_id   uuid NOT NULL REFERENCES cemeteries(id) ON DELETE CASCADE,
  kind          text NOT NULL DEFAULT 'rules' CHECK (kind IN ('rules', 'price_list', 'form', 'other')),
  label         text,
  file_name     text,
  file_url      text NOT NULL,
  storage_path  text,
  content_type  text,
  uploaded_by   text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cemetery_documents_cemetery ON cemetery_documents(cemetery_id);

CREATE TABLE IF NOT EXISTS cemetery_rules (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cemetery_id   uuid NOT NULL REFERENCES cemeteries(id) ON DELETE CASCADE,
  scope         text NOT NULL DEFAULT 'section' CHECK (scope IN ('section', 'general')),
  section_name  text NOT NULL,
  aliases       text[] NOT NULL DEFAULT '{}',
  headline      text,
  allowed       text[] NOT NULL DEFAULT '{}',
  not_allowed   text[] NOT NULL DEFAULT '{}',
  allowed_types text[] NOT NULL DEFAULT '{}',
  banned_types  text[] NOT NULL DEFAULT '{}',
  facts         jsonb NOT NULL DEFAULT '[]'::jsonb,
  note          text,
  document_id   uuid REFERENCES cemetery_documents(id) ON DELETE SET NULL,
  source_page   integer,
  map_id        uuid REFERENCES cemetery_maps(id) ON DELETE SET NULL,
  sort_order    integer NOT NULL DEFAULT 0,
  created_by    text,
  confirmed_by  text,
  confirmed_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cemetery_rules_cemetery ON cemetery_rules(cemetery_id);

COMMENT ON TABLE cemetery_documents IS 'A cemetery''s papers: rules sheets, price lists, blank forms. Map pictures live in cemetery_maps.';
COMMENT ON TABLE cemetery_rules IS 'What is allowed where. scope section = one section/block/lot; scope general = the whole cemetery. confirmed_at null = not confirmed by the office yet.';

do $$
declare t text;
begin
  foreach t in array array['cemetery_documents', 'cemetery_rules'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_authenticated_all', t);
    execute format('create policy %I on public.%I for all to authenticated using (true) with check (true)', t || '_authenticated_all', t);
    if not exists (select 1 from pg_policy where polname = 'zz_partner_lockdown_' || t) then
      execute format('create policy %I on public.%I as restrictive for all to authenticated using ((select is_staff())) with check ((select is_staff()))', 'zz_partner_lockdown_' || t, t);
    end if;
    if not exists (select 1 from pg_policy where polname = 'zz_anon_lockdown_' || t) then
      execute format('create policy %I on public.%I as restrictive for all to anon using (false) with check (false)', 'zz_anon_lockdown_' || t, t);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
