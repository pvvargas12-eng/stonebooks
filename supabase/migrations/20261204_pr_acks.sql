-- ── PR-ACK-INBOX (2026-12-04): vendor acknowledgements read from the inbox ───
-- Paul: "Peerless sends me this email called acks. I want a way where it
-- analyzes the attachments and confirms that the orders are acknowledged, or a
-- way that I can confirm myself. Should we have a drop box and I could upload
-- it, but it should be able to pull them from the email. The subject is always
-- acks from Peerless."
--
-- One row per acknowledgement PDF (Peerless sends one PDF per family). The file
-- comes from a synced email (message_id + att_idx) or an upload. `read` is what
-- the reader found on the page (ack number, family, lines); it is a PROPOSAL.
-- A person confirms it against the PR lines: status 'confirmed' + the PR and
-- the line ids it covers. 'dismissed' = not ours / not a PR in Stonebooks.
-- Nothing on orders is written from this table.
-- UNDO: drop table public.pr_acks;

create table if not exists public.pr_acks (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null default 'a1b2c3d4-e5f6-7890-abcd-ef0123456789',
  supplier       text,
  source         text not null default 'email' check (source in ('email', 'upload')),
  message_id     uuid references public.messages(id) on delete set null,
  att_idx        integer,
  email_at       timestamptz,
  file_name      text,
  file_url       text,
  ack_number     text,
  ack_date       date,
  family_name    text,
  read           jsonb,                -- { lines: [...], ship_via, terms, total, notes, readable }
  read_at        timestamptz,
  read_error     text,
  status         text not null default 'new' check (status in ('new', 'confirmed', 'dismissed')),
  bulk_order_id  uuid references public.bulk_orders(id) on delete set null,
  item_ids       uuid[] not null default '{}',
  differences    text,                 -- what did not line up when it was confirmed
  note           text,
  confirmed_by   text,
  confirmed_at   timestamptz,
  created_at     timestamptz not null default now()
);
create unique index if not exists pr_acks_message_att_uidx on public.pr_acks (message_id, att_idx) where message_id is not null;
create index if not exists pr_acks_pr_idx on public.pr_acks (bulk_order_id);
create index if not exists pr_acks_status_idx on public.pr_acks (status, created_at desc);

alter table public.pr_acks enable row level security;
drop policy if exists pr_acks_authenticated_all on public.pr_acks;
create policy pr_acks_authenticated_all on public.pr_acks for all to authenticated using (true) with check (true);

do $$
declare t text := 'pr_acks';
begin
  if not exists (select 1 from pg_policy where polname = 'zz_partner_lockdown_' || t) then
    execute format('create policy %I on public.%I as restrictive for all to authenticated using ((select is_staff())) with check ((select is_staff()))', 'zz_partner_lockdown_' || t, t);
  end if;
  if not exists (select 1 from pg_policy where polname = 'zz_anon_lockdown_' || t) then
    execute format('create policy %I on public.%I as restrictive for all to anon using (false) with check (false)', 'zz_anon_lockdown_' || t, t);
  end if;
end $$;

notify pgrst, 'reload schema';
