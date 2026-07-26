-- Run this once in the Supabase SQL editor (Project -> SQL Editor -> New query).

create table if not exists products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  price integer not null,
  sale_price integer,
  section text not null check (section in ('originals', 'just-landed', 'build-your-own', 'essentials')),
  badge text,
  colors text[] not null default '{}',
  image_url text,
  discover_url text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table products enable row level security;

create policy "Public can read active products"
  on products for select
  to anon
  using (is_active = true);

create policy "Authenticated users can read all products"
  on products for select
  to authenticated
  using (true);

create policy "Authenticated users can insert products"
  on products for insert
  to authenticated
  with check (true);

create policy "Authenticated users can update products"
  on products for update
  to authenticated
  using (true)
  with check (true);

create policy "Authenticated users can delete products"
  on products for delete
  to authenticated
  using (true);

-- Storage bucket for product images (public read, authenticated write).
insert into storage.buckets (id, name, public)
values ('product-images', 'product-images', true)
on conflict (id) do nothing;

create policy "Public can view product images"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'product-images');

create policy "Authenticated users can upload product images"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'product-images');

create policy "Authenticated users can update product images"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'product-images');

create policy "Authenticated users can delete product images"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'product-images');
