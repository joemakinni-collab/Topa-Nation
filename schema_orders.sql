-- Run this once in the Supabase SQL editor (Project -> SQL Editor -> New query).
-- Adds order-taking on top of the existing products table from schema.sql.
--
-- Note: unlike products, none of these tables grant the anon (public) role any
-- direct access. All customer-facing reads/writes go through the create-order
-- and order-status Edge Functions, which use the service-role key server-side.
-- This keeps customer names/phones/addresses from ever being listable via the
-- public anon API key.

create table if not exists customers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text not null unique,
  email text,
  address text,
  loyalty_stamps integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references customers(id),
  status text not null default 'pending' check (status in ('pending', 'processing', 'shipped', 'delivered', 'cancelled')),
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid', 'paid', 'failed')),
  payment_method text not null default 'mpesa',
  mpesa_checkout_request_id text,
  mpesa_receipt_number text,
  subtotal integer not null,
  total integer not null,
  shipping_address text,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists orders_mpesa_checkout_request_id_idx on orders(mpesa_checkout_request_id);

create table if not exists order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id) on delete cascade,
  product_id uuid references products(id),
  product_name text not null,
  unit_price integer not null,
  quantity integer not null default 1,
  color text
);

alter table customers enable row level security;
alter table orders enable row level security;
alter table order_items enable row level security;

-- Admin dashboard (authenticated) can read everything. Writes from the admin
-- dashboard are limited to updating order status -- customer/order creation
-- always happens via the create-order Edge Function's service-role key,
-- which bypasses RLS entirely and isn't affected by these policies.

create policy "Authenticated users can read all customers"
  on customers for select
  to authenticated
  using (true);

create policy "Authenticated users can read all orders"
  on orders for select
  to authenticated
  using (true);

create policy "Authenticated users can update orders"
  on orders for update
  to authenticated
  using (true)
  with check (true);

create policy "Authenticated users can read all order items"
  on order_items for select
  to authenticated
  using (true);
