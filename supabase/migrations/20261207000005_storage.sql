-- Private bucket for QA screenshots. Objects live under <user_id>/<demo_id>/...
-- The agent uploads via short-lived signed upload URLs issued by the agent API.
-- The dashboard reads via signed URLs created with the user's JWT (policy below).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('qa-screenshots', 'qa-screenshots', false, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

create policy qa_screenshots_read_own on storage.objects for select to authenticated
  using (bucket_id = 'qa-screenshots' and (storage.foldername(name))[1] = (select auth.uid())::text);
