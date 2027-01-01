-- Provider-independent affiliate catalogue for MiraAnime.
-- Run once in Supabase SQL Editor after deploying this migration.
create table if not exists public.affiliate_providers (
  id text primary key,
  name text not null,
  region text not null default 'global' check (region in ('local','global')),
  status text not null default 'pending' check (status in ('pending','approved','disabled')),
  integration_mode text not null default 'manual' check (integration_mode in ('manual','feed','api')),
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.affiliate_products (
  id text primary key,
  provider_id text not null references public.affiliate_providers(id) on delete cascade,
  title text not null,
  product_url text not null,
  image_url text not null default '',
  category text not null default '',
  keywords text[] not null default '{}',
  description text not null default '',
  active boolean not null default true,
  approved boolean not null default false,
  created_by text not null default 'admin',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  click_count bigint not null default 0
);

create table if not exists public.affiliate_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.affiliate_clicks (
  id bigint generated always as identity primary key,
  product_id text not null references public.affiliate_products(id) on delete cascade,
  episode_id text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists affiliate_products_provider_active_idx
  on public.affiliate_products(provider_id, active, approved);
create index if not exists affiliate_products_keywords_idx
  on public.affiliate_products using gin(keywords);
create index if not exists affiliate_clicks_created_idx
  on public.affiliate_clicks(created_at desc);

insert into public.affiliate_providers (id, name, region, status, integration_mode, notes)
values
  ('techohut', 'TECHOHUT', 'local', 'pending', 'manual', 'Enable only after affiliate account approval and tracking-link terms are confirmed.'),
  ('amazon', 'Amazon Associates', 'global', 'pending', 'manual', 'Enable only after marketplace approval and permitted link/API access are confirmed.')
on conflict (id) do nothing;

insert into public.affiliate_settings (key, value)
values ('auto_product', '{"enabled": false, "max_products_per_episode": 3, "require_approval": true}'::jsonb)
on conflict (key) do nothing;

-- Defense in depth: only the server's service-role client may access these tables.
alter table public.affiliate_providers enable row level security;
alter table public.affiliate_products enable row level security;
alter table public.affiliate_settings enable row level security;
alter table public.affiliate_clicks enable row level security;

revoke all on table public.affiliate_providers, public.affiliate_products,
  public.affiliate_settings, public.affiliate_clicks from anon, authenticated;
grant select, insert, update, delete on table public.affiliate_providers,
  public.affiliate_products, public.affiliate_settings, public.affiliate_clicks to service_role;
grant usage, select on sequence public.affiliate_clicks_id_seq to service_role;

-- Service-role server access only. Do not expose provider credentials or write keys in client code.
