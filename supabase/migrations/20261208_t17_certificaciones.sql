-- T17 · Certificaciones con vencimiento por persona (fuera del JSON de la app)
-- certs = [{"c": código, "v": "AAAA-MM-DD" o null si no vence}]
alter table public.ch_personal add column if not exists certs jsonb not null default '[]'::jsonb;

-- La lista del personal incluye las certificaciones (no son datos sensibles: el supervisor las necesita para asignar)
create or replace function public.ch_personal_list(p_token uuid, p_key text default 'ctrl_horas') returns jsonb
language plpgsql security definer set search_path = public as $$
declare u public.ch_usuarios := public.ch_user(p_token);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'nombre', nombre, 'puesto_def', puesto_def,
                    'activo', activo, 'tiene_cedula', cedula_hash is not null, 'contingente', contingente,
                    'creado_por', creado_por, 'creado', creado, 'posiciones', posiciones, 'certs', certs) order by nombre)
                   from public.ch_personal where key = public.ch_key_ok(p_key)), '[]'::jsonb);
end $$;

-- Solo el administrador cambia las certificaciones de una persona
create or replace function public.ch_personal_certs(p_token uuid, p_key text, p_id text, p_certs jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u public.ch_usuarios := public.ch_user(p_token); limpio jsonb;
begin
  perform public.ch_key_ok(p_key);
  if u.rol <> 'admin' then raise exception 'PERMISO' using errcode = '42501'; end if;
  if jsonb_typeof(coalesce(p_certs,'[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_certs,'[]'::jsonb)) > 20 then raise exception 'DATOS'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('c', c, 'v', v)), '[]'::jsonb) into limpio from (
    select distinct on (x->>'c') left(x->>'c', 40) c,
           case when coalesce(x->>'v','') ~ '^\d{4}-\d{2}-\d{2}$' then x->>'v' end v
    from jsonb_array_elements(coalesce(p_certs,'[]'::jsonb)) x
    where coalesce(x->>'c','') ~ '^[a-z][a-z0-9_]{0,39}$') s;
  update public.ch_personal set certs = limpio where key = p_key and id = p_id;
  if not found then raise exception 'NO_EXISTE'; end if;
  return limpio;
end $$;
grant execute on function public.ch_personal_certs(uuid,text,text,jsonb) to anon, authenticated;
