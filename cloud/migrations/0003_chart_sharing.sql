-- Sharing charts from the app: who shared each one, what people make of it,
-- and a way to take down every chart for a video in one step.

-- The account that shared the chart. Null for a chart added by hand, and set
-- to null when its sharer deletes their account: the chart stays, shared
-- freely, with nobody's name on it.
alter table chart add column author_id text references account(id);
-- SHA-256 of the body, so the same chart shared twice by the same person is stored once.
alter table chart add column body_hash text;
create index chart_author on chart (author_id);

-- One opinion per account per chart: good (1) or bad (0). The counts on `chart` are made from these.
create table chart_report (
  chart_id text not null references chart(id) on delete cascade,
  account_id text not null references account(id) on delete cascade,
  good integer not null,
  created_at text not null,
  primary key (chart_id, account_id)
);
create index chart_report_account on chart_report (account_id);

-- Videos no chart may be shared for or handed out for (a takedown).
-- scripts/chart/takedown.ts adds a row here and removes the video's charts together.
create table takedown (
  video_id text primary key,
  created_at text not null,
  note text
);
