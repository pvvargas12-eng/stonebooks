-- ── ACK-GLENROCK (2026-12-11): Glenrock on the suppliers list ────────────────
-- Paul: "these acks came in from Glenrock ... I want these Glenrock acks to
-- also be processed so I can verify them." The ack inbox only reads mail from
-- a supplier on file; Glenrock was not one. Address and phone as printed on
-- their Sales Order Confirmation 50132 and the sender of that email.
-- UNDO: delete from public.suppliers where name = 'GLENROCK INTERNATIONAL' and created_at::date = '2026-12-11';
insert into public.suppliers (name, phone, email, kinds, notes)
select 'GLENROCK INTERNATIONAL', '(908) 862-3433', 'glenrockinc@aol.com', '{stone}',
       '243 Cortlandt St, Belleville, NJ 07109. Sends "Attached Order Confirmation" emails (Sales Order Confirmation PDFs).'
where not exists (select 1 from public.suppliers where name ilike '%glenrock%');
