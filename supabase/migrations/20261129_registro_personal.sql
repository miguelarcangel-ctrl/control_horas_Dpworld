-- ═══════════════════════════════════════════════════════════════
-- Control de Horas — Registro de personal y candidatos (ADITIVA)
-- Link público (/registro): la persona escribe su cédula; si es nueva llena sus datos, su experiencia y su
-- consentimiento (Ley 81 de 2019) y queda como candidato. Supervisores y administrador revisan, asignan
-- posiciones y aprueban: al aprobar queda en ch_personal (activa, contingente) lista para marcar.
-- La cédula se guarda cifrada (bcrypt) y solo se muestran sus últimos 4 caracteres. Nada de esto vive en kv_store.
-- ═══════════════════════════════════════════════════════════════
create table if not exists public.ch_registro (
  key            text not null,
  id             text not null,
  cedula_hash    text not null,
  cedula_fin     text,
  nombre         text not null,
  telefono       text,
  zona           text,
  emergencia     text,
  datos          jsonb not null default '{}'::jsonb,
  consentimiento timestamptz not null,
  estado         text not null default 'nuevo' check (estado in ('nuevo','espera','aprobado','descartado')),
  persona_id     text,
  posiciones     text[] not null default '{}',
  equipos_ok     text[] not null default '{}',
  nota           text,
  revisado_por   text,
  revisado_en    timestamptz,
  creado         timestamptz not null default now(),
  actualizado    timestamptz not null default now(),
  envios         int not null default 1,
  primary key (key, id)
);
create index if not exists ch_registro_key_creado on public.ch_registro (key, creado);
alter table public.ch_registro enable row level security;   -- sin políticas: solo las funciones
revoke all on table public.ch_registro from anon, authenticated;

-- Posiciones que el supervisor asigna (las usa la convocatoria)
alter table public.ch_personal add column if not exists posiciones text[] not null default '{}';

create or replace function public.ch_registro_key(p_key text) returns text
language plpgsql immutable as $$
begin
  if p_key not in ('ctrl_horas','ctrl_horas_test') then raise exception 'KEY'; end if;
  return p_key;
end $$;

-- Cédula → registro y persona del personal que la tienen (comparando contra el hash)
create or replace function public.ch_registro_buscar(p_key text, p_cedula text, out reg_id text, out persona_id text)
language plpgsql stable security definer set search_path = public, extensions as $$
declare ced text := public.ch_norm_cedula(p_cedula); r record;
begin
  for r in select id, cedula_hash from public.ch_registro where key = p_key loop
    if r.cedula_hash = crypt(ced, r.cedula_hash) then reg_id := r.id; exit; end if;
  end loop;
  for r in select id, cedula_hash from public.ch_personal where key = p_key and cedula_hash is not null loop
    if r.cedula_hash = crypt(ced, r.cedula_hash) then persona_id := r.id; exit; end if;
  end loop;
end $$;
revoke all on function public.ch_registro_buscar(text,text) from public, anon, authenticated;

-- Pública: ¿qué pasa con esta cédula? nuevo · personal (ya está en el personal, sin registro) · revision · aprobado · cerrado
create or replace function public.ch_registro_consulta(p_key text, p_cedula text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare ced text := public.ch_norm_cedula(p_cedula); b record; est text; act boolean;
begin
  perform public.ch_registro_key(p_key);
  perform pg_sleep(0.3);
  if length(ced) < 4 or length(ced) > 20 then raise exception 'CEDULA'; end if;
  select * into b from public.ch_registro_buscar(p_key, ced);
  if b.reg_id is not null then
    select estado into est from public.ch_registro where key = p_key and id = b.reg_id;
    return jsonb_build_object('estado', case est when 'aprobado' then 'aprobado' when 'descartado' then 'cerrado' else 'revision' end);
  end if;
  if b.persona_id is not null then
    select activo into act from public.ch_personal where key = p_key and id = b.persona_id;
    return jsonb_build_object('estado', case when act then 'personal' else 'nuevo' end);
  end if;
  return jsonb_build_object('estado', 'nuevo');
end $$;
grant execute on function public.ch_registro_consulta(text,text) to anon, authenticated;

-- Pública: enviar o actualizar el registro (solo mientras no esté aprobado ni descartado)
create or replace function public.ch_registro_enviar(p_key text, p_cedula text, p_datos jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare ced text := public.ch_norm_cedula(p_cedula); b record; r public.ch_registro; d jsonb := coalesce(p_datos,'{}'::jsonb);
        nom text := left(trim(coalesce(d->>'nombre','')), 80);
        tel text := left(regexp_replace(coalesce(d->>'telefono',''), '[^0-9+]', '', 'g'), 15);
        zon text := left(trim(coalesce(d->>'zona','')), 60);
        eme text := left(trim(coalesce(d->>'emergencia','')), 120);
        lim jsonb;
begin
  perform public.ch_registro_key(p_key);
  if length(ced) < 4 or length(ced) > 20 or ced !~ '^[0-9A-Z-]+$' then raise exception 'CEDULA'; end if;
  if length(nom) < 3 or length(regexp_replace(tel, '[^0-9]', '', 'g')) < 7 then raise exception 'DATOS'; end if;
  if coalesce((d->>'consentimiento')::boolean, false) is not true then raise exception 'CONSENTIMIENTO'; end if;
  -- Solo las respuestas conocidas, con valores de la lista
  lim := jsonb_build_object(
    'bodega', case when jsonb_typeof(d->'bodega') = 'boolean' then d->'bodega' end,
    'bodegaTiempo', case when d->>'bodegaTiempo' in ('menos1','1a3','mas3') then d->'bodegaTiempo' end,
    'temporal', case when jsonb_typeof(d->'temporal') = 'boolean' then d->'temporal' end,
    'previo', (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements_text(case when jsonb_typeof(d->'previo') = 'array' then d->'previo' else '[]' end) x where x in ('dpworld','door')),
    'equipos', (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements_text(case when jsonb_typeof(d->'equipos') = 'array' then d->'equipos' else '[]' end) x where x in ('pallet_jack','montacargas','reach')),
    'certs', (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements_text(case when jsonb_typeof(d->'certs') = 'array' then d->'certs' else '[]' end) x where x in ('licencia_montacargas','curso_seguridad')),
    'dias', (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements_text(case when jsonb_typeof(d->'dias') = 'array' then d->'dias' else '[]' end) x where x in ('lun','mar','mie','jue','vie','sab','dom')));
  lim := jsonb_strip_nulls(lim);
  select * into b from public.ch_registro_buscar(p_key, ced);
  if b.reg_id is not null then
    select * into r from public.ch_registro where key = p_key and id = b.reg_id;
    if r.estado in ('aprobado','descartado') then raise exception 'YA_REVISADO'; end if;
    if r.envios >= 20 then raise exception 'LIMITE'; end if;
    update public.ch_registro set nombre = nom, telefono = tel, zona = zon, emergencia = eme, datos = lim, consentimiento = now(),
           persona_id = coalesce(b.persona_id, persona_id), actualizado = now(), envios = envios + 1
     where key = p_key and id = r.id;
    return jsonb_build_object('estado', 'revision', 'actualizado', true);
  end if;
  -- Freno al link público: no más de 60 registros nuevos por hora
  if (select count(*) from public.ch_registro where key = p_key and creado > now() - interval '1 hour') >= 60 then raise exception 'LIMITE'; end if;
  insert into public.ch_registro (key, id, cedula_hash, cedula_fin, nombre, telefono, zona, emergencia, datos, consentimiento, persona_id)
  values (p_key, encode(gen_random_bytes(6),'hex'), crypt(ced, gen_salt('bf')), right(ced, 4), nom, tel, zon, eme, lim, now(), b.persona_id);
  return jsonb_build_object('estado', 'revision', 'actualizado', false);
end $$;
grant execute on function public.ch_registro_enviar(text,text,jsonb) to anon, authenticated;

-- Supervisores y administrador: la lista de candidatos con lo que ya trabajó con nosotros (por su marcaje)
create or replace function public.ch_registro_list(p_token uuid, p_key text default 'ctrl_horas') returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u public.ch_usuarios := public.ch_user(p_token);
begin
  if u.rol not in ('admin','supervisor') then raise exception 'PERMISO' using errcode = '42501'; end if;
  perform public.ch_registro_key(p_key);
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', r.id, 'cedula_fin', r.cedula_fin, 'nombre', r.nombre, 'telefono', r.telefono, 'zona', r.zona, 'emergencia', r.emergencia,
      'datos', r.datos, 'estado', r.estado, 'persona_id', r.persona_id, 'posiciones', r.posiciones, 'equipos_ok', r.equipos_ok,
      'nota', r.nota, 'revisado_por', r.revisado_por, 'revisado_en', r.revisado_en, 'creado', r.creado, 'actualizado', r.actualizado,
      'en_personal', p.id is not null and p.activo,
      'turnos', (select count(distinct m.fecha) from public.ch_marcajes m where m.key = r.key and m.persona_id = r.persona_id and m.tipo = 'entrada' and not m.anulado),
      'ultimo', (select max(m.fecha) from public.ch_marcajes m where m.key = r.key and m.persona_id = r.persona_id and m.tipo = 'entrada' and not m.anulado))
    order by r.creado desc)
    from (select * from public.ch_registro where key = p_key order by creado desc limit 1000) r
    left join public.ch_personal p on p.key = r.key and p.id = r.persona_id), '[]'::jsonb);
end $$;
grant execute on function public.ch_registro_list(uuid,text) to anon, authenticated;

-- Supervisores y administrador: aprobar (queda en el personal), dejar en espera o descartar
create or replace function public.ch_registro_decidir(p_token uuid, p_key text, p_id text, p_estado text,
                                                      p_posiciones text[] default '{}', p_equipos text[] default '{}', p_nota text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare u public.ch_usuarios := public.ch_user(p_token); r public.ch_registro; pid text;
        pos text[] := coalesce((select array_agg(x order by mo) from (select x, min(o) mo from unnest(coalesce(p_posiciones,'{}')) with ordinality t(x, o)
                                 where x ~ '^[a-z][a-z0-9_]{0,29}$' group by x) s), '{}');   -- en el orden elegido: la primera es la de marcaje
        eq text[] := coalesce((select array_agg(distinct x) from unnest(coalesce(p_equipos,'{}')) x where x in ('pallet_jack','montacargas','reach')), '{}');
begin
  if u.rol not in ('admin','supervisor') then raise exception 'PERMISO' using errcode = '42501'; end if;
  perform public.ch_registro_key(p_key);
  if p_estado not in ('nuevo','espera','aprobado','descartado') then raise exception 'DATOS'; end if;
  select * into r from public.ch_registro where key = p_key and id = p_id for update;
  if r.id is null then raise exception 'NO_EXISTE'; end if;
  pid := r.persona_id;
  if p_estado = 'aprobado' then
    if cardinality(pos) = 0 then raise exception 'POSICIONES'; end if;
    if pid is not null and exists (select 1 from public.ch_personal where key = p_key and id = pid) then
      update public.ch_personal set activo = true, posiciones = pos, puesto_def = coalesce(puesto_def, pos[1]) where key = p_key and id = pid;
    else
      pid := encode(gen_random_bytes(6),'hex');
      insert into public.ch_personal (key, id, nombre, cedula_hash, puesto_def, activo, creado_por, contingente, posiciones)
      values (p_key, pid, r.nombre, r.cedula_hash, pos[1], true, u.username, true, pos);
    end if;
  end if;
  update public.ch_registro set estado = p_estado, posiciones = pos, equipos_ok = eq, nota = left(nullif(trim(coalesce(p_nota,'')),''), 300),
         persona_id = pid, revisado_por = u.username, revisado_en = now(), actualizado = now()
   where key = p_key and id = p_id;
  return jsonb_build_object('persona_id', pid, 'estado', p_estado);
end $$;
grant execute on function public.ch_registro_decidir(uuid,text,text,text,text[],text[],text) to anon, authenticated;

-- Administrador: borrar los datos del registro cuando la persona lo pide (no toca el personal ni su marcaje)
create or replace function public.ch_registro_borrar(p_token uuid, p_key text, p_id text) returns void
language plpgsql security definer set search_path = public as $$
declare u public.ch_usuarios := public.ch_user(p_token);
begin
  if u.rol <> 'admin' then raise exception 'PERMISO' using errcode = '42501'; end if;
  perform public.ch_registro_key(p_key);
  delete from public.ch_registro where key = p_key and id = p_id;
end $$;
grant execute on function public.ch_registro_borrar(uuid,text,text) to anon, authenticated;

-- La lista del personal incluye las posiciones asignadas
create or replace function public.ch_personal_list(p_token uuid, p_key text default 'ctrl_horas') returns jsonb
language plpgsql security definer set search_path = public as $$
declare u public.ch_usuarios := public.ch_user(p_token);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'nombre', nombre, 'puesto_def', puesto_def,
                    'activo', activo, 'tiene_cedula', cedula_hash is not null, 'contingente', contingente,
                    'creado_por', creado_por, 'creado', creado, 'posiciones', posiciones) order by nombre)
                   from public.ch_personal where key = public.ch_key_ok(p_key)), '[]'::jsonb);
end $$;
