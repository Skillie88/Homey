-- Storage for daily backups. Only runs where Supabase Storage exists (skipped on plain Postgres).
-- Bucket "backups" is private. Files are written and deleted by the service key only
-- (daily-backup / delete-my-data functions); the owner of a property may download its restore points.
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    insert into storage.buckets (id, name, public) values ('backups', 'backups', false) on conflict (id) do nothing;
    execute 'drop policy if exists homey_backups_owner_read on storage.objects';
    execute $policy$
      create policy homey_backups_owner_read on storage.objects for select to authenticated
        using (bucket_id = 'backups' and (storage.foldername(name))[1] in (select private.my_property_ids(array['owner'])))
    $policy$;
  end if;
end $$;
