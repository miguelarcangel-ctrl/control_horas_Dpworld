-- ═══════════════════════════════════════════════════════════════
-- Control de Horas — T3 · Compactar lo existente (ADITIVA)
-- El administrador guarda un respaldo completo del estado en ch_respaldos antes de un cambio masivo (desde la app).
-- ═══════════════════════════════════════════════════════════════
create or replace function public.ch_respaldo_crear(p_token uuid, p_key text, p_motivo text) returns bigint
language plpgsql security definer set search_path = public as $$
declare u public.ch_usuarios := public.ch_user(p_token); nid bigint;
begin
  if u.rol <> 'admin' then raise exception 'PERMISO' using errcode = '42501'; end if;
  if p_key not in ('ctrl_horas','ctrl_horas_test') then raise exception 'KEY'; end if;
  insert into public.ch_respaldos (key, version, value, motivo)
  select key, version, value, left(coalesce(p_motivo,'Respaldo'), 200) || ' (' || u.username || ')' from public.kv_store where key = p_key
  returning id into nid;
  if nid is null then raise exception 'NO_EXISTE'; end if;
  return nid;
end $$;
grant execute on function public.ch_respaldo_crear(uuid,text,text) to anon, authenticated;
