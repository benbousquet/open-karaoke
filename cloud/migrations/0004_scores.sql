-- Public scores. A score is a pitch trace (the line a voice drew through the
-- song: numbers, no sound), the name to show, and the result the relay worked
-- out from the trace itself.

-- A start ticket: asked for as a song begins, handed back with the trace.
-- It shows the song's length really passed. Only its SHA-256 is kept, it can
-- be used once, and it is removed when it runs out. It is tied to no account:
-- nobody need be signed in to start singing.
create table ticket (
  id_hash text primary key,
  chart_id text not null references chart(id),
  issued_at integer not null,      -- milliseconds since 1970
  expires_at integer not null      -- seconds since 1970
);

create table score (
  id text primary key,
  account_id text not null references account(id) on delete cascade,
  chart_id text not null references chart(id),
  singer text not null,            -- the name shown; one account can publish for several singers
  score real not null,             -- the relay's own result, 0 to 100
  mode text not null,              -- easy | hard
  key_shift integer not null,
  notes_hit integer not null,
  notes_total integer not null,
  trace text not null,             -- the pitch trace, as JSON (src/shared/trace.ts)
  sung_at text not null,
  -- One place per singer per chart per mode: a better run replaces it.
  unique (account_id, chart_id, mode, singer)
);
create index score_board on score (chart_id, score desc);
