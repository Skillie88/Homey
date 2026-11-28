-- Daily exchange rates, collected once for everybody by the website (apps/web/src/lib/rates.ts).
-- One row per day and currency: LKR per one unit, times 1,000,000. The history is kept, so a
-- payment or cost entered for an earlier date is valued at the rate of that day.
create table if not exists public.fx_daily (
  rate_date date not null,
  currency text not null check (currency in ('USD', 'EUR')),
  rate_e6 bigint not null check (rate_e6 > 0),
  source text not null,
  fetched_at timestamptz not null default now(),
  primary key (rate_date, currency)
);

-- Read and written only by the website's server (secret key); the app gets the rates through /api/rates.
alter table public.fx_daily enable row level security;
revoke all on table public.fx_daily from anon, authenticated;
