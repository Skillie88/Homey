-- Older app versions and newer columns (0009, 0011, 0012 and every later addition).
--
-- A phone that still runs an older app does not know the columns a newer app added, so they are not
-- in the rows it pushes. Until now jsonb_populate_record turned every missing key into NULL and the
-- last-write-wins update wrote that NULL over the stored value: renaming a product on such a phone
-- took it out of its group, changing the guesthouse name wiped the electricity and water contract,
-- for every device of the guesthouse.
--
-- New rule, master data only, on update of a row the server already has:
--   key absent from the pushed row   -> the column keeps its stored value
--   key present, also with JSON null -> the column takes the pushed value (a newer app clearing a value)
-- The device always pushes whole rows (SELECT * from its SQLite table, NULL as null), so only a column
-- the app does not know is ever absent. Inserts and append-only tables are unchanged.
--
-- This is public.sync_push of 0004_sync.sql with only the update list changed. create or replace with
-- the same signature keeps the grants of 0004. Safe to run more than once.

create or replace function public.sync_push(p_property_id text, p_device_id text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_role text;
  v_item jsonb;
  v_row jsonb;
  v_tbl private.sync_tables%rowtype;
  v_cols text;
  v_n bigint;
  v_accepted bigint := 0;
  v_skipped bigint := 0;
begin
  v_role := private.require_member(p_property_id);
  perform private.require_push(p_property_id);
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'rows_must_be_an_array' using errcode = 'PT400';
  end if;
  if jsonb_array_length(p_rows) > 2000 then
    raise exception 'batch_too_large' using errcode = 'PT413';
  end if;
  -- One writer per property at a time: keeps server_seq order = commit order for this property.
  perform private.lock_property(p_property_id);

  for v_item in select value from jsonb_array_elements(p_rows) loop
    v_row := v_item -> 'row';
    select * into v_tbl from private.sync_tables s where s.table_name = v_item ->> 'table';
    if not found
       or v_row is null or jsonb_typeof(v_row) <> 'object'
       or coalesce(v_row ->> 'id', '') = ''
       or v_row ->> 'property_id' is distinct from p_property_id
       or not (v_role = any (v_tbl.push_roles)) then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    select string_agg(format('%I', c), ', ' order by o) into v_cols from unnest(v_tbl.cols) with ordinality as u (c, o);

    if v_tbl.kind = 'A' then
      execute format(
        'insert into public.%1$I (%2$s, server_seq)
           select %2$s, nextval(''public.homey_server_seq'') from jsonb_populate_record(null::public.%1$I, $1)
         on conflict (id) do nothing',
        v_tbl.table_name, v_cols)
      using v_row;
    else
      -- "collate C": compare timestamps and device ids byte-wise, exactly like the devices do.
      -- The property_id guard stops a row id from another tenant ever being overwritten.
      -- A column whose key the pushed row does not have (an older app) keeps its stored value.
      execute format(
        'insert into public.%1$I as t (%2$s, server_seq)
           select %2$s, nextval(''public.homey_server_seq'') from jsonb_populate_record(null::public.%1$I, $1)
         on conflict (id) do update set (%2$s, server_seq) = (select %3$s, excluded.server_seq)
           where t.property_id = excluded.property_id
             and (excluded.updated_at collate "C", excluded.updated_by_device collate "C")
               > (t.updated_at collate "C", t.updated_by_device collate "C")',
        v_tbl.table_name, v_cols,
        (select string_agg(format('case when $1 ? %1$L then excluded.%1$I else t.%1$I end', c), ', ' order by o)
           from unnest(v_tbl.cols) with ordinality as u (c, o)))
      using v_row;
    end if;
    get diagnostics v_n = row_count;
    if v_n > 0 then
      v_accepted := v_accepted + v_n;
    else
      v_skipped := v_skipped + 1;
    end if;
  end loop;

  return jsonb_build_object('accepted', v_accepted, 'skipped', v_skipped);
end;
$$;
