-- Shared charts: fine-tuned timings and pitch maps, by the YouTube video they are for.
-- A chart's body holds no lyric text, audio or video (see src/shared/chart.ts).
create table chart (
  id text primary key,
  video_id text not null,
  -- The recording's length: a chart is only offered for a recording of the same length.
  audio_seconds real not null,
  version integer not null default 1,
  -- The chart itself, as JSON.
  body text not null,
  good integer not null default 0,
  bad integer not null default 0,
  -- Set to take a chart out of use without losing the record of it.
  removed_at text,
  created_at text not null
);
create index chart_video on chart (video_id, removed_at);
