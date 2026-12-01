-- YouTube searches made while the site is built, kept between deploys (each search costs 100 of the
-- 10,000 daily quota units and counts against YouTube's daily search limit, which visitors' searches
-- share). The build reuses an answer younger than 20 hours, and an older one when YouTube refuses.
create table if not exists youtube_cache (
  key        text primary key check (char_length(key) <= 200),
  tracks     jsonb not null,
  fetched_at timestamptz not null default now()
);
