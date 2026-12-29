create table admins (user_id uuid primary key references auth.users(id) on delete cascade);

create table settings (
  id int primary key default 1 check (id = 1),
  whatsapp text not null default '2349021090939',
  bank text, account_name text, account_number text,
  delivery_fee int check (delivery_fee >= 0),
  expiry_hours int not null default 2 check (expiry_hours between 1 and 72)
);

create table products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  fit text not null default '',
  price int not null check (price > 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table product_colours (
  product_id uuid references products(id) on delete cascade,
  colour text not null, hex text not null, image text not null,
  position int not null default 0,
  primary key (product_id, colour)
);

create table variants (
  product_id uuid, colour text, size text,
  stock int not null default 0 check (stock >= 0),
  primary key (product_id, colour, size),
  foreign key (product_id, colour) references product_colours on delete cascade
);

create table orders (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  customer text not null, phone text not null, address text not null,
  sender text,
  items jsonb not null,
  delivery_fee int, total int not null,
  status text not null default 'pending'
    check (status in ('pending','paid','delivered','cancelled','expired')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

-- Only the database functions can read delivery codes.
create table delivery_codes (order_id uuid primary key references orders(id) on delete cascade, code text not null);

create table order_log (
  id bigint generated always as identity primary key,
  order_id uuid not null references orders(id) on delete cascade,
  status text not null, actor uuid, at timestamptz not null default now()
);

create function is_admin() returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from admins where user_id = auth.uid()) $$;

create function move_stock(p_items jsonb, p_sign int) returns void
language plpgsql security definer set search_path = public as $$
declare i jsonb;
begin
  for i in select * from jsonb_array_elements(p_items) loop
    update variants set stock = stock + p_sign * (i->>'qty')::int
     where product_id = (i->>'product_id')::uuid and colour = i->>'colour' and size = i->>'size'
       and stock + p_sign * (i->>'qty')::int >= 0;
    if not found and p_sign < 0 then
      raise exception '% (%, %) is out of stock', i->>'name', i->>'colour', i->>'size';
    end if;
  end loop;
end $$;

create function expire_orders() returns void language plpgsql security definer set search_path = public as $$
declare o orders;
begin
  for o in update orders set status = 'expired'
            where status = 'pending' and sender is null and expires_at < now() returning * loop
    perform move_stock(o.items, 1);
    insert into order_log (order_id, status) values (o.id, 'expired');
  end loop;
end $$;

-- Prices always come from the database, never from the browser.
create function place_order(p_customer text, p_phone text, p_address text, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i jsonb; p products; s settings; o orders;
  lines jsonb := '[]'; sum int := 0; q int; v_code text;
begin
  if length(trim(p_customer)) < 2 or length(trim(p_phone)) < 7 or length(trim(p_address)) < 5 then
    raise exception 'Enter your name, phone number and address';
  end if;
  if length(p_customer) > 80 or length(p_phone) > 20 or length(p_address) > 300 then
    raise exception 'Your details are too long';
  end if;
  if jsonb_array_length(p_items) not between 1 and 10 then raise exception 'You can order 1 to 10 items'; end if;
  perform expire_orders();
  if (select count(*) from orders where phone = trim(p_phone) and status = 'pending') >= 3 then
    raise exception 'You have unpaid orders. Pay for them or wait for them to expire';
  end if;
  for i in select * from jsonb_array_elements(p_items) loop
    q := (i->>'qty')::int;
    if q is null or q not between 1 and 10 then raise exception 'Wrong quantity'; end if;
    select * into p from products where id = (i->>'product_id')::uuid and active;
    if not found then raise exception 'An item in your bag is no longer sold'; end if;
    lines := lines || jsonb_build_object('product_id', p.id, 'name', p.name, 'colour', i->>'colour',
      'size', i->>'size', 'qty', q, 'price', p.price);
    sum := sum + p.price * q;
  end loop;
  perform move_stock(lines, -1);
  select * into s from settings where id = 1;
  insert into orders (ref, customer, phone, address, items, delivery_fee, total, expires_at)
  values ('WS' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
    trim(p_customer), trim(p_phone), trim(p_address), lines, s.delivery_fee,
    sum + coalesce(s.delivery_fee, 0), now() + make_interval(hours => s.expiry_hours))
  returning * into o;
  v_code := lpad((floor(random() * 10000))::int::text, 4, '0');
  insert into delivery_codes values (o.id, v_code);
  insert into order_log (order_id, status) values (o.id, 'pending');
  return jsonb_build_object('ref', o.ref, 'total', o.total, 'delivery_fee', o.delivery_fee,
    'code', v_code, 'hours', s.expiry_hours);
end $$;

create function mark_sent(p_ref text, p_phone text, p_sender text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if length(trim(p_sender)) not between 2 and 80 then raise exception 'Enter the sender account name'; end if;
  update orders set sender = trim(p_sender)
   where ref = p_ref and phone = trim(p_phone) and status = 'pending' and expires_at > now();
  if not found then raise exception 'This order has expired or does not exist'; end if;
end $$;

create function set_order_status(p_id uuid, p_status text, p_code text default null) returns void
language plpgsql security definer set search_path = public as $$
declare o orders;
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  select * into o from orders where id = p_id for update;
  if not found then raise exception 'Order not found'; end if;
  if not ((o.status in ('pending','expired') and p_status in ('paid','cancelled'))
       or (o.status = 'paid' and p_status in ('delivered','cancelled'))) then
    raise exception 'A % order cannot be marked %', o.status, p_status;
  end if;
  if p_status = 'delivered' and not exists (select 1 from delivery_codes where order_id = o.id and code = trim(p_code)) then
    raise exception 'Wrong delivery code';
  end if;
  -- Expired orders already gave their stock back.
  if o.status = 'expired' and p_status = 'paid' then perform move_stock(o.items, -1); end if;
  if o.status in ('pending','paid') and p_status = 'cancelled' then perform move_stock(o.items, 1); end if;
  update orders set status = p_status where id = o.id;
  insert into order_log (order_id, status, actor) values (o.id, p_status, auth.uid());
end $$;

-- Stock left as null is not changed, so saving a product does not undo recent sales.
create function save_product(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := nullif(p->>'id', '')::uuid; c jsonb; s record; n int := 0;
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  if v_id is null then
    insert into products (name, fit, price, active)
    values (p->>'name', p->>'fit', (p->>'price')::int, (p->>'active')::boolean) returning id into v_id;
  else
    update products set name = p->>'name', fit = p->>'fit', price = (p->>'price')::int,
      active = (p->>'active')::boolean where id = v_id;
  end if;
  delete from product_colours where product_id = v_id
    and colour not in (select x->>'colour' from jsonb_array_elements(p->'colours') x);
  for c in select * from jsonb_array_elements(p->'colours') loop
    insert into product_colours values (v_id, c->>'colour', c->>'hex', c->>'image', n)
    on conflict (product_id, colour) do update set hex = excluded.hex, image = excluded.image, position = excluded.position;
    n := n + 1;
    for s in select key, value from jsonb_each_text(c->'stock') loop
      insert into variants values (v_id, c->>'colour', s.key, coalesce(s.value::int, 0))
      on conflict (product_id, colour, size) do update set stock = coalesce(s.value::int, variants.stock);
    end loop;
  end loop;
  return v_id;
end $$;

alter table admins enable row level security;
alter table settings enable row level security;
alter table products enable row level security;
alter table product_colours enable row level security;
alter table variants enable row level security;
alter table orders enable row level security;
alter table delivery_codes enable row level security;
alter table order_log enable row level security;

create policy read on settings for select using (true);
create policy edit on settings for update using (is_admin()) with check (is_admin());
create policy read on products for select using (active or is_admin());
create policy remove on products for delete using (is_admin());
create policy read on product_colours for select using (true);
create policy read on variants for select using (true);
create policy read on orders for select using (is_admin());
create policy read on order_log for select using (is_admin());

revoke execute on function move_stock(jsonb, int), expire_orders() from public, anon, authenticated;
revoke execute on function set_order_status(uuid, text, text), save_product(jsonb) from public, anon;
grant execute on function set_order_status(uuid, text, text), save_product(jsonb) to authenticated;
grant execute on function expire_orders() to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('products', 'products', true, 2097152, array['image/webp','image/jpeg','image/png']);
create policy "admin uploads" on storage.objects for insert to authenticated
  with check (bucket_id = 'products' and public.is_admin());

insert into settings (id) values (1);
