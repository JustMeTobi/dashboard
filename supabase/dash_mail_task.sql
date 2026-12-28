-- What the evening task runs, once per check. It only replaces the [ ] between the two $mail$ marks.
-- Each entry: {"category":"security|deadline|job|other","title":"…","summary":"…","sender":"…",
--              "due_date":"YYYY-MM-DD" or null,"gmail_thread_id":"…"}
-- Remove every "$" from the mail text first, so nothing in a mail can end the block.
-- Nothing important: leave it as [] and run it anyway, so "last checked" moves.
with added as (
  insert into public.mail_digest (user_id, category, title, summary, sender, due_date, gmail_url, gmail_thread_id)
  select o.user_id,
         case when m.category in ('security', 'deadline', 'job') then m.category else 'other' end,
         left(coalesce(nullif(m.title, ''), '(No subject)'), 120), left(coalesce(m.summary, ''), 300), left(coalesce(m.sender, ''), 200),
         m.due_date, 'https://mail.google.com/mail/u/0/#all/' || m.gmail_thread_id, m.gmail_thread_id
  from jsonb_to_recordset($mail$[]$mail$::jsonb)
         as m(category text, title text, summary text, sender text, due_date date, gmail_thread_id text)
  cross join public.dash_owner o
  where m.gmail_thread_id ~ '^[A-Za-z0-9_-]{1,100}$'
  on conflict (gmail_thread_id) do nothing
  returning 1
)
insert into public.mail_digest_runs (user_id, status, item_count)
select user_id, 'ok', (select count(*) from added) from public.dash_owner;

-- Only if the mail could not be read:
-- insert into public.mail_digest_runs (user_id, status) select user_id, 'error' from public.dash_owner;
