-- Core persistence for AI Video Studio: projects, runs and the cost ledger.
-- Migrations are the source of truth for the schema: never create or alter
-- these objects from the dashboard or any other tool.
--
-- Security model
--   * Row Level Security is enabled with NO policies: the public (anon) and
--     authenticated roles cannot read or write anything here.
--   * The engine connects with the secret key (role service_role, bypasses RLS)
--     but is limited by explicit GRANTs: it can never delete rows, and it can
--     only insert into the cost ledger. Triggers enforce the same rules even if
--     a grant is widened by mistake.
-- When the product becomes multi-user, add workspace_id plus policies in a new migration.

create table public.projects (
  id                text primary key check (id ~ '^[A-Za-z0-9._-]{1,128}$'),
  title             text not null check (length(title) between 1 and 300),
  schema_version    integer not null check (schema_version > 0),
  spec_hash         text not null check (length(spec_hash) between 1 and 128),
  spec              jsonb not null check (jsonb_typeof(spec) = 'object' and octet_length(spec::text) <= 1000000),
  source_updated_at timestamptz not null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
comment on table public.projects is 'Validated project.json (one video per project for now). Newer source_updated_at wins; older syncs are ignored.';

create table public.runs (
  id          text primary key check (id ~ '^[A-Za-z0-9._-]{1,128}$'),
  project_id  text not null references public.projects (id) on delete restrict,
  title       text,
  status      text not null check (status in ('running', 'succeeded', 'failed')),
  started_at  timestamptz not null,
  duration_ms integer check (duration_ms >= 0),
  targets     text[],
  steps       jsonb not null default '[]'::jsonb check (jsonb_typeof(steps) = 'array'),
  cost_eur    numeric(12, 6) not null default 0 check (cost_eur >= 0),
  error       jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (id, project_id)
);
create index runs_project_started_idx on public.runs (project_id, started_at desc);
comment on table public.runs is 'Workflow executions. succeeded/failed are final and can no longer change.';

create table public.cost_entries (
  id            uuid primary key,
  at            timestamptz not null,
  run_id        text,
  project_id    text not null references public.projects (id) on delete restrict,
  step          text not null check (length(step) between 1 and 128),
  provider      text not null check (length(provider) between 1 and 128),
  model         text,
  tokens_in     integer not null default 0 check (tokens_in >= 0),
  tokens_out    integer not null default 0 check (tokens_out >= 0),
  estimated_eur numeric(12, 6) check (estimated_eur >= 0),
  actual_eur    numeric(12, 6) check (actual_eur >= 0),
  media_seconds numeric(10, 3) not null default 0 check (media_seconds >= 0),
  units         jsonb,
  retries       integer not null default 0 check (retries >= 0),
  duration_ms   integer not null default 0 check (duration_ms >= 0),
  cached        boolean not null default false,
  outcome       text not null default 'succeeded' check (outcome in ('succeeded', 'failed')),
  attempt       integer check (attempt >= 1),
  cost_status   text not null check (cost_status in ('actual', 'estimated', 'unknown')),
  executor_id   text not null check (length(executor_id) between 1 and 128),
  resolves_id   uuid references public.cost_entries (id) on delete restrict,
  created_at    timestamptz not null default now(),
  -- an unknown cost is stored as NULL/NULL, never as 0
  constraint cost_status_matches_amounts check (
    cost_status = case when actual_eur is not null then 'actual' when estimated_eur is not null then 'estimated' else 'unknown' end
  ),
  -- the run and the project of an entry must agree (not enforced when run_id is null)
  constraint cost_entries_run_project_fk foreign key (run_id, project_id) references public.runs (id, project_id) on delete restrict
);
create index cost_entries_at_idx on public.cost_entries (at);
create index cost_entries_project_at_idx on public.cost_entries (project_id, at);
create index cost_entries_run_idx on public.cost_entries (run_id);
create index cost_entries_resolves_idx on public.cost_entries (resolves_id) where resolves_id is not null;
comment on table public.cost_entries is 'Append-only cost ledger. Corrections are new rows (resolves_id), never updates.';
comment on column public.cost_entries.cost_status is 'actual = provider-reported, estimated = our estimate, unknown = charged but price unknown (blocks paid runs until resolved).';

-- Guards ------------------------------------------------------------------

create function public.guard_projects_update() returns trigger
  language plpgsql set search_path = '' as $$
begin
  if new.source_updated_at < old.source_updated_at then return null; end if; -- stale sync: ignore
  new.created_at := old.created_at;
  new.updated_at := now();
  return new;
end $$;

create function public.guard_runs_update() returns trigger
  language plpgsql set search_path = '' as $$
begin
  if old.status <> 'running' then return null; end if; -- final state is immutable
  new.project_id := old.project_id;
  new.created_at := old.created_at;
  new.updated_at := now();
  return new;
end $$;

create function public.reject_cost_entries_change() returns trigger
  language plpgsql set search_path = '' as $$
begin
  raise exception 'cost_entries is append-only (% not allowed)', tg_op using errcode = '42501';
end $$;

create trigger projects_guard_update before update on public.projects
  for each row execute function public.guard_projects_update();
create trigger runs_guard_update before update on public.runs
  for each row execute function public.guard_runs_update();
create trigger cost_entries_immutable before update or delete on public.cost_entries
  for each row execute function public.reject_cost_entries_change();
create trigger cost_entries_no_truncate before truncate on public.cost_entries
  for each statement execute function public.reject_cost_entries_change();

revoke execute on function public.guard_projects_update(), public.guard_runs_update(), public.reject_cost_entries_change()
  from public, anon, authenticated, service_role;

-- Privileges ---------------------------------------------------------------

alter table public.projects enable row level security;
alter table public.runs enable row level security;
alter table public.cost_entries enable row level security;

revoke all on table public.projects, public.runs, public.cost_entries from public, anon, authenticated, service_role;
grant select, insert, update on table public.projects to service_role;
grant select, insert, update on table public.runs to service_role;
grant select, insert on table public.cost_entries to service_role; -- no update, delete or truncate
