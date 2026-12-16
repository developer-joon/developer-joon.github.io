-- Anonymous /tools/server-time/ backend: per-IP and per-host rate limits for
-- Date-header probes, and short per-domain messages. Only the server-time Edge
-- Function (service_role) can call these RPCs. Raw IP addresses never reach the
-- database; the function sends a salted SHA-256 hash.
--
-- Messages older than 7 days are never returned. To purge them, or to delete a
-- message as the operator, run in the SQL editor:
--   delete from private.server_time_messages where created_at < now() - interval '7 days';
--   delete from private.server_time_messages where id = <id>;

begin;

create table private.server_time_rate_buckets (
  bucket text not null check (char_length(bucket) <= 300),
  window_start timestamptz not null,
  hits integer not null default 0,
  primary key (bucket, window_start)
);

create table private.server_time_messages (
  id bigint generated always as identity primary key,
  host text not null check (char_length(host) between 3 and 253),
  nickname text not null check (char_length(nickname) between 1 and 12),
  body text not null check (char_length(body) between 1 and 100),
  ip_hash text not null check (ip_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);

create index server_time_messages_host_created_idx
  on private.server_time_messages (host, created_at desc);
create index server_time_messages_ip_created_idx
  on private.server_time_messages (ip_hash, created_at desc);

alter table private.server_time_rate_buckets enable row level security;
alter table private.server_time_messages enable row level security;
revoke all on private.server_time_rate_buckets from public, anon, authenticated;
revoke all on private.server_time_messages from public, anon, authenticated;

-- Fixed-window counter. Returns 0 when the hit is allowed, otherwise the
-- seconds until the window resets (the hit is still counted).
create function private.server_time_hit(p_bucket text, p_window_seconds integer, p_max integer)
returns integer
language plpgsql volatile security definer set search_path='' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_start timestamptz := to_timestamp(floor(extract(epoch from v_now) / p_window_seconds) * p_window_seconds);
  v_hits integer;
begin
  insert into private.server_time_rate_buckets as b (bucket, window_start, hits)
  values (p_bucket, v_start, 1)
  on conflict (bucket, window_start) do update set hits = b.hits + 1
  returning b.hits into v_hits;
  if v_hits <= p_max then return 0; end if;
  return greatest(1, ceil(extract(epoch from (v_start + make_interval(secs => p_window_seconds) - v_now)))::integer);
end$$;

alter function private.server_time_hit(text, integer, integer) owner to postgres;
revoke all on function private.server_time_hit(text, integer, integer) from public, anon, authenticated;

-- One Date-header probe: max 60/min per client, 300/min per target host.
create function public.server_time_consume_probe(p_ip_hash text, p_host text)
returns integer
language plpgsql volatile security definer set search_path='' as $$
declare
  v_ip integer;
  v_host integer;
begin
  if p_ip_hash !~ '^[0-9a-f]{64}$' or char_length(p_host) not between 3 and 253 then
    raise exception 'invalid probe key' using errcode = '22023';
  end if;
  if random() < 0.01 then
    delete from private.server_time_rate_buckets where window_start < now() - interval '2 days';
  end if;
  v_ip := private.server_time_hit('probe:ip:' || p_ip_hash, 60, 60);
  v_host := private.server_time_hit('probe:host:' || p_host, 60, 300);
  return greatest(v_ip, v_host);
end$$;

alter function public.server_time_consume_probe(text, text) owner to postgres;
revoke all on function public.server_time_consume_probe(text, text) from public, anon, authenticated, service_role;
grant execute on function public.server_time_consume_probe(text, text) to service_role;

-- Latest 50 messages from the last 7 days for one host, without ip_hash.
create function public.server_time_list_messages(p_host text)
returns table(id bigint, nickname text, body text, created_at timestamptz)
language sql stable security definer set search_path='' as $$
  select m.id, m.nickname, m.body, m.created_at
    from private.server_time_messages m
   where m.host = p_host
     and m.created_at > now() - interval '7 days'
   order by m.created_at desc
   limit 50
$$;

alter function public.server_time_list_messages(text) owner to postgres;
revoke all on function public.server_time_list_messages(text) from public, anon, authenticated, service_role;
grant execute on function public.server_time_list_messages(text) to service_role;

-- Content rules (length, links, profanity) are checked by the function before
-- this call; the table constraints are the backstop. Limits: 3/min and 20/day
-- per client, 20/min per host, and no identical message from one client within 60 s.
create function public.server_time_post_message(p_ip_hash text, p_host text, p_nickname text, p_body text)
returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare
  v_retry integer;
  v_row private.server_time_messages%rowtype;
begin
  if p_ip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid client key' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('server-time-message:' || p_ip_hash, 0));
  if exists (
    select 1 from private.server_time_messages
     where ip_hash = p_ip_hash and body = p_body and created_at > now() - interval '60 seconds'
  ) then
    return jsonb_build_object('error', 'duplicate');
  end if;
  v_retry := greatest(
    private.server_time_hit('msg:ip:' || p_ip_hash, 60, 3),
    private.server_time_hit('msg:ipday:' || p_ip_hash, 86400, 20),
    private.server_time_hit('msg:host:' || p_host, 60, 20)
  );
  if v_retry > 0 then
    return jsonb_build_object('error', 'rate_limited', 'retry_after', v_retry);
  end if;
  insert into private.server_time_messages (host, nickname, body, ip_hash)
  values (p_host, p_nickname, p_body, p_ip_hash)
  returning * into v_row;
  return jsonb_build_object(
    'id', v_row.id, 'nickname', v_row.nickname, 'body', v_row.body, 'created_at', v_row.created_at
  );
end$$;

alter function public.server_time_post_message(text, text, text, text) owner to postgres;
revoke all on function public.server_time_post_message(text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.server_time_post_message(text, text, text, text) to service_role;

commit;
