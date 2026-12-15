-- Effective-privilege check for the core persistence migration.
-- Run it AFTER applying the migrations, in a disposable database or in the SQL editor (everything is rolled back):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/privileges.sql
-- Any failed expectation raises an exception.
begin;

do $$
declare t text;
begin
  -- 1. anon / authenticated have no privileges on any of the tables
  foreach t in array array['projects', 'runs', 'cost_entries', 'trend_videos', 'trend_research_runs'] loop
    if has_table_privilege('anon', 'public.' || t, 'select,insert,update,delete,truncate,references,trigger')
       or has_table_privilege('authenticated', 'public.' || t, 'select,insert,update,delete,truncate,references,trigger') then
      raise exception 'anon/authenticated must have no privileges on %', t;
    end if;
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then
      raise exception 'RLS is not enabled on %', t;
    end if;
  end loop;

  -- 2. service_role: exactly the privileges the engine needs
  foreach t in array array['projects', 'runs', 'trend_research_runs'] loop
    if not has_table_privilege('service_role', 'public.' || t, 'select') or not has_table_privilege('service_role', 'public.' || t, 'insert') or not has_table_privilege('service_role', 'public.' || t, 'update') then
      raise exception 'service_role needs select/insert/update on %', t;
    end if;
    if has_table_privilege('service_role', 'public.' || t, 'delete') or has_table_privilege('service_role', 'public.' || t, 'truncate') then
      raise exception 'service_role must not delete/truncate %', t;
    end if;
  end loop;
  if not has_table_privilege('service_role', 'public.trend_videos', 'select')
     or not has_table_privilege('service_role', 'public.trend_videos', 'insert')
     or not has_table_privilege('service_role', 'public.trend_videos', 'update')
     or not has_table_privilege('service_role', 'public.trend_videos', 'delete')
     or has_table_privilege('service_role', 'public.trend_videos', 'truncate') then
    raise exception 'trend_videos needs select/insert/update/delete, without truncate';
  end if;
  if not has_table_privilege('service_role', 'public.cost_entries', 'select') or not has_table_privilege('service_role', 'public.cost_entries', 'insert') then
    raise exception 'service_role needs select/insert on cost_entries';
  end if;
  if has_table_privilege('service_role', 'public.cost_entries', 'update') or has_table_privilege('service_role', 'public.cost_entries', 'delete') or has_table_privilege('service_role', 'public.cost_entries', 'truncate') then
    raise exception 'service_role must not update/delete/truncate cost_entries';
  end if;
end $$;

-- 3. behaviour as the application role
set local role service_role;

insert into public.projects (id, title, schema_version, spec_hash, spec, source_updated_at)
  values ('p-check', 'Check', 1, 'h', '{}', '2026-01-02T00:00:00Z');
insert into public.runs (id, project_id, status, started_at) values ('r-check', 'p-check', 'running', now());
insert into public.projects (id, title, schema_version, spec_hash, spec, source_updated_at)
  values ('p-other', 'Other', 1, 'h', '{}', now());

insert into public.cost_entries (id, at, run_id, project_id, step, provider, estimated_eur, cost_status, executor_id)
  values ('00000000-0000-4000-8000-000000000001', now(), 'r-check', 'p-check', 's', 'local', 0, 'estimated', 'test');

do $$
begin
  -- the ledger rejects changes
  begin update public.cost_entries set step = 'x'; raise exception 'UPDATE on cost_entries was allowed'; exception when insufficient_privilege then null; end;
  begin delete from public.cost_entries; raise exception 'DELETE on cost_entries was allowed'; exception when insufficient_privilege then null; end;
  begin truncate public.cost_entries; raise exception 'TRUNCATE on cost_entries was allowed'; exception when insufficient_privilege then null; end;
  -- run and project must agree
  begin
    insert into public.cost_entries (id, at, run_id, project_id, step, provider, estimated_eur, cost_status, executor_id)
      values ('00000000-0000-4000-8000-000000000002', now(), 'r-check', 'p-other', 's', 'local', 0, 'estimated', 'test');
    raise exception 'incoherent run_id/project_id was accepted';
  exception when foreign_key_violation then null; end;
  -- unknown cost cannot be disguised as zero
  begin
    insert into public.cost_entries (id, at, project_id, step, provider, cost_status, executor_id)
      values ('00000000-0000-4000-8000-000000000003', now(), 'p-check', 's', 'x', 'estimated', 'test');
    raise exception 'cost_status inconsistent with amounts was accepted';
  exception when check_violation then null; end;
end $$;

-- a final run state cannot be overwritten by an older sync
update public.runs set status = 'succeeded', duration_ms = 10 where id = 'r-check';
update public.runs set status = 'running', duration_ms = null where id = 'r-check';
do $$ begin
  if (select status from public.runs where id = 'r-check') <> 'succeeded' then raise exception 'final run state was overwritten'; end if;
end $$;

-- an older project version cannot replace a newer one
update public.projects set title = 'Old', source_updated_at = '2026-01-01T00:00:00Z' where id = 'p-check';
do $$ begin
  if (select title from public.projects where id = 'p-check') <> 'Check' then raise exception 'stale project update was applied'; end if;
end $$;

reset role;
rollback;
select 'privileges OK' as result;
