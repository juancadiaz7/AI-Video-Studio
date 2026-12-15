-- Phase 7: public research snapshots. Prepared locally; never applied by the CLI.
create table public.trend_videos (
  id               text primary key check (length(id) between 1 and 128),
  provider         text not null check (provider ~ '^[a-z][a-z0-9-]*$'),
  video_id         text not null check (video_id ~ '^[A-Za-z0-9_-]+$'),
  title            text not null,
  channel_id       text not null,
  channel_title    text not null,
  published_at     timestamptz not null,
  queried_at       timestamptz not null,
  expires_at       timestamptz not null,
  duration_iso     text,
  duration_seconds numeric check (duration_seconds > 0),
  -- Text avoids numeric precision loss in PostgREST JSON. NULL is not zero.
  view_count       text check (view_count ~ '^[0-9]{1,20}$' and view_count::numeric <= 18446744073709551615),
  like_count       text check (like_count ~ '^[0-9]{1,20}$' and like_count::numeric <= 18446744073709551615),
  comment_count    text check (comment_count ~ '^[0-9]{1,20}$' and comment_count::numeric <= 18446744073709551615),
  shorts_status    text not null default 'unverified' check (shorts_status = 'unverified'),
  matches          jsonb not null default '[]'::jsonb check (jsonb_typeof(matches) = 'array'),
  constraint trend_video_identity check (id = provider || '_' || video_id),
  constraint trend_video_retention check (expires_at > queried_at and expires_at <= queried_at + interval '29 days'),
  constraint trend_video_unique unique (provider, video_id)
);
create index trend_videos_expiry_idx on public.trend_videos (expires_at);
comment on table public.trend_videos is 'Latest public API snapshot per platform/video. Refresh or physically delete within 30 days; application TTL is 29 days. No derived metrics.';

create table public.trend_research_runs (
  id            text primary key check (length(id) between 1 and 128),
  provider      text not null,
  status        text not null check (status in ('running', 'succeeded', 'partial', 'failed')),
  started_at    timestamptz not null,
  updated_at    timestamptz not null,
  options       jsonb not null,
  requests      integer not null check (requests >= 0),
  search_units  integer not null check (search_units >= 0),
  general_units integer not null check (general_units >= 0),
  accepted      integer not null check (accepted >= 0),
  error_code    text
);
comment on table public.trend_research_runs is 'Operational status, request reservations and query configuration only. No raw API responses, credentials or per-video metrics.';

create function public.guard_trend_videos_write() returns trigger
  language plpgsql set search_path = '' as $$
begin
  -- Delayed outbox delivery must never resurrect expired API data.
  if new.expires_at <= now() or new.queried_at > now() + interval '5 minutes' then
    raise exception 'Expired or future-dated trend snapshot' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and new.queried_at < old.queried_at then return null; end if;
  return new;
end $$;
create trigger trend_videos_guard before insert or update on public.trend_videos
  for each row execute function public.guard_trend_videos_write();

create function public.guard_trend_research_runs_update() returns trigger
  language plpgsql set search_path = '' as $$
begin
  if old.status <> 'running' or new.updated_at < old.updated_at then return null; end if;
  return new;
end $$;
create trigger trend_research_runs_guard before update on public.trend_research_runs
  for each row execute function public.guard_trend_research_runs_update();

revoke execute on function public.guard_trend_videos_write(), public.guard_trend_research_runs_update()
  from public, anon, authenticated, service_role;
alter table public.trend_videos enable row level security;
alter table public.trend_research_runs enable row level security;
revoke all on table public.trend_videos, public.trend_research_runs from public, anon, authenticated, service_role;
-- DELETE is scoped to expiring API snapshots; existing ledgers keep their privileges.
grant select, insert, update, delete on table public.trend_videos to service_role;
grant select, insert, update on table public.trend_research_runs to service_role;
