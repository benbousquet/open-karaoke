-- Accounts: a sign-in with GitHub, Google or Apple.
-- An account holds the provider, the provider's id for the person, a nickname
-- and the day it was made. No email, no real name, no picture.
create table account (
  id text primary key,
  provider text not null,          -- github | google | apple
  provider_user text not null,
  nickname text not null,
  created_at text not null,        -- the day, e.g. 2026-12-31
  unique (provider, provider_user)
);

-- A session is a random token held by the app or a phone. Only its SHA-256 is kept.
create table session (
  token_hash text primary key,
  account_id text not null references account(id) on delete cascade,
  expires_at integer not null      -- seconds since 1970
);
create index session_account on session (account_id);

-- A sign-in that has been sent to a provider and not come back yet (ten minutes at most).
create table signin (
  state_hash text primary key,
  provider text not null,
  verifier text not null,          -- the PKCE verifier for the provider
  nonce text not null,
  target text not null,            -- where to return: the app on its computer, or a phone's party (JSON)
  expires_at integer not null
);

-- A finished sign-in waiting for the desktop app to collect it (two minutes at most).
create table handoff (
  code_hash text primary key,
  account_id text not null references account(id) on delete cascade,
  challenge text not null,         -- only the app that started the sign-in can answer it
  expires_at integer not null
);

-- Counts for rate limits. `key` names the limit and who it is for: an account's
-- id, or a fingerprint of a network address. Rows are removed once their window is over.
create table rate (
  key text not null,
  window_end integer not null,
  count integer not null,
  primary key (key, window_end)
);
