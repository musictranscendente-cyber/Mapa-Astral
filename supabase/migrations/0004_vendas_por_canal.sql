-- Cosmic Sky — vendas por canal.
-- Rode no Supabase: SQL Editor → cole este arquivo → Run.
-- Cada compra guarda o canal que trouxe a pessoa (link com ?ref= / utm_source, ou o site de origem,
-- lembrado por 30 dias no aparelho). O painel "Acessos do app" passa a mostrar as vendas de cada canal.

alter table public.purchases add column if not exists source text check (char_length(source) <= 60);

create or replace function public.app_stats(p_days int default 30)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  since timestamptz := now() - make_interval(days => greatest(1, least(p_days, 365)));
begin
  if encode(extensions.digest(lower(coalesce(auth.jwt() ->> 'email', '')), 'sha256'), 'hex') not in (
    '038af17a8e8b545e9547aaac6d35d608d98f92a05bb47142805ecb58e10f2510'
  ) then
    raise exception 'acesso negado';
  end if;

  return json_build_object(
    'daily', (
      select coalesce(json_agg(d order by d.day), '[]'::json) from (
        select (e.created_at at time zone 'America/Sao_Paulo')::date as day,
               count(distinct e.visitor) filter (where e.kind = 'visita') as visitantes,
               count(*) filter (where e.kind = 'mapa') as mapas,
               count(*) filter (where e.kind = 'compartilhar') as compartilhamentos
        from public.app_events e
        where e.created_at >= since
        group by 1
      ) d
    ),
    'totals', json_build_object(
      'visitantes', (select count(distinct visitor) from public.app_events where kind = 'visita' and created_at >= since),
      'visitas', (select count(*) from public.app_events where kind = 'visita' and created_at >= since),
      'mapas', (select count(*) from public.app_events where kind = 'mapa' and created_at >= since),
      'compartilhamentos', (select count(*) from public.app_events where kind = 'compartilhar' and created_at >= since),
      'contas', (select count(*) from auth.users)
    ),
    'sources', (
      select coalesce(json_agg(s), '[]'::json) from (
        select coalesce(source, 'direto') as origem, count(*) as visitas
        from public.app_events
        where kind = 'visita' and created_at >= since
        group by 1 order by 2 desc limit 8
      ) s
    ),
    'sales', (
      select coalesce(json_agg(v), '[]'::json) from (
        select coalesce(p.source, 'direto') as origem,
               count(*) as vendas,
               coalesce(sum(p.amount) filter (where p.mp_payment_id not like 'stripe:%'), 0) as brl,
               coalesce(sum(p.amount) filter (where p.mp_payment_id like 'stripe:%'), 0) as usd
        from public.purchases p
        where p.status = 'approved' and p.paid_at >= since and p.amount > 0
        group by 1 order by 2 desc limit 12
      ) v
    )
  );
end;
$$;

revoke all on function public.app_stats(int) from public, anon;
grant execute on function public.app_stats(int) to authenticated;
