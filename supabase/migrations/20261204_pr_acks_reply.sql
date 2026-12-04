-- PR-ACK-INBOX-2 (2026-12-04): Paul — "once confirmed I want to be able to send
-- them an email either requesting changes or confirming." The reply to the
-- vendor is stamped on every acknowledgement it covered. Additive columns only.
-- UNDO: alter table public.pr_acks drop column replied_at, drop column replied_kind, drop column replied_to, drop column replied_by;
alter table public.pr_acks add column if not exists replied_at timestamptz;
alter table public.pr_acks add column if not exists replied_kind text;   -- 'confirm' | 'changes'
alter table public.pr_acks add column if not exists replied_to text;
alter table public.pr_acks add column if not exists replied_by text;
notify pgrst, 'reload schema';
