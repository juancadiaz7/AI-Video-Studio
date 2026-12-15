-- Optional metadata enrichment for editorial research. Apply only with authorization.
alter table public.trend_videos add column description text;
comment on column public.trend_videos.description is 'Public API description; NULL means unavailable, empty text means present but empty. Same expiry as the video snapshot.';
