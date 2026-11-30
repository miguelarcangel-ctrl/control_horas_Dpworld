-- ═══════════════════════════════════════════════════════════════
-- Control de Horas — Disponibilidad del personal (ADITIVA)
-- Con el mismo link de registro, la persona aprobada (o que ya está en el personal) entra con su cédula y marca
-- Sí / No para los próximos 7 días. El día siguiente se puede marcar hasta las 2:00 p. m. (hora de Panamá).
-- Supervisores y administrador ven el tablero del día: disponibles, no disponibles y sin responder, con las horas
-- que cada uno lleva en la semana (lunes a domingo, por su marcaje) para cuidar el tope de 48 h.
-- ═══════════════════════════════════════════════════════════════
create table if not exists public.ch_disponibilidad (
  key         text not null,
  persona_id  text not null,
  fecha       date not null,
  disponible  boolean not null,
  nota        text,
  actualizado timestamptz not null default now(),
  primary key (key, persona_id, fecha)
);
alter table public.ch_disponibilidad enable row level security;
revoke all on table public.ch_disponibilidad from anon, authenticated;

create table if not exists public.ch_sesiones_personal (
  token uuid primary key default gen_random_uuid(), key text not null, persona_id text not null,
  creada timestamptz not null default now(), expira timestamptz not null);
alter table public.ch_sesiones_personal enable row level security;
revoke all on table public.ch_sesiones_personal from anon, authenticated;

create or replace function public.ch_hoy_pa() returns date language sql stable as $$ select (now() at time zone 'America/Panama')::date $$;

-- Entrar con la cédula (solo personal activo). La sesión dura 30 días en ese teléfono.
create or replace function public.ch_personal_login(p_key text, p_cedula text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare b record; per public.ch_personal; t uuid;
begin
  perform public.ch_registro_key(p_key);
  perform pg_sleep(0.3);
  select * into b from public.ch_registro_buscar(p_key, p_cedula);
  if b.persona_id is null then
    -- aprobado en el registro: su persona_id está en el registro
    select r.persona_id into b.persona_id from public.ch_registro r where r.key = p_key and r.id = b.reg_id and r.estado = 'aprobado';
  end if;
  select * into per from public.ch_personal where key = p_key and id = b.persona_id and activo;
  if per.id is null then perform pg_sleep(0.5); raise exception 'CEDULA' using errcode = '28000'; end if;
  delete from public.ch_sesiones_personal where expira < now();
  insert into public.ch_sesiones_personal (key, persona_id, expira) values (p_key, per.id, now() + interval '30 days') returning token into t;
  return jsonb_build_object('token', t, 'nombre', per.nombre);
end $$;
grant execute on function public.ch_personal_login(text,text) to anon, authenticated;

create or replace function public.ch_personal_sesion(p_token uuid) returns public.ch_sesiones_personal
language plpgsql stable security definer set search_path = public as $$
declare s public.ch_sesiones_personal;
begin
  select * into s from public.ch_sesiones_personal where token = p_token and expira > now();
  if s.token is null or not exists (select 1 from public.ch_personal where key = s.key and id = s.persona_id and activo) then
    raise exception 'SESION' using errcode = '28000'; end if;
  return s;
end $$;
revoke all on function public.ch_personal_sesion(uuid) from public, anon, authenticated;

-- Su pantalla: nombre, posiciones, si ya llenó el registro y los próximos 7 días (desde mañana)
create or replace function public.ch_mi_disponibilidad(p_token uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.ch_sesiones_personal := public.ch_personal_sesion(p_token); per public.ch_personal; hoy date := public.ch_hoy_pa();
begin
  select * into per from public.ch_personal where key = s.key and id = s.persona_id;
  return jsonb_build_object('nombre', per.nombre, 'posiciones', per.posiciones, 'puesto_def', per.puesto_def, 'hoy', hoy,
    'cierre_manana', (now() at time zone 'America/Panama')::time >= time '14:00',
    'registro', exists (select 1 from public.ch_registro r where r.key = s.key and r.persona_id = s.persona_id),
    'dias', (select jsonb_agg(jsonb_build_object('fecha', f::date, 'disponible', d.disponible, 'nota', d.nota) order by f)
             from generate_series(hoy + 1, hoy + 7, interval '1 day') f
             left join public.ch_disponibilidad d on d.key = s.key and d.persona_id = s.persona_id and d.fecha = f::date));
end $$;
grant execute on function public.ch_mi_disponibilidad(uuid) to anon, authenticated;

-- Marcar un día (p_disponible null = borrar la respuesta)
create or replace function public.ch_marcar_disponibilidad(p_token uuid, p_fecha date, p_disponible boolean, p_nota text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.ch_sesiones_personal := public.ch_personal_sesion(p_token); hoy date := public.ch_hoy_pa();
begin
  if p_fecha is null or p_fecha <= hoy or p_fecha > hoy + 7 then raise exception 'FECHA'; end if;
  if p_fecha = hoy + 1 and (now() at time zone 'America/Panama')::time >= time '14:00' then raise exception 'CERRADO'; end if;
  if p_disponible is null then
    delete from public.ch_disponibilidad where key = s.key and persona_id = s.persona_id and fecha = p_fecha;
  else
    insert into public.ch_disponibilidad (key, persona_id, fecha, disponible, nota)
    values (s.key, s.persona_id, p_fecha, p_disponible, left(nullif(trim(coalesce(p_nota,'')),''), 120))
    on conflict (key, persona_id, fecha) do update set disponible = excluded.disponible, nota = excluded.nota, actualizado = now();
  end if;
  return public.ch_mi_disponibilidad(p_token);
end $$;
grant execute on function public.ch_marcar_disponibilidad(uuid,date,boolean,text) to anon, authenticated;

create or replace function public.ch_personal_salir(p_token uuid) returns void
language sql security definer set search_path = public as $$ delete from public.ch_sesiones_personal where token = p_token $$;
grant execute on function public.ch_personal_salir(uuid) to anon, authenticated;

-- Horas marcadas por persona en una semana (lunes a domingo). Mismo cálculo que la app: de entrada (o regreso de
-- almuerzo) a la marca siguiente; lo marcado antes de la hora de inicio no cuenta (salvo domingo); el día de hoy
-- sin salida cuenta hasta ahora.
create or replace function public.ch_horas_semana(p_key text, p_fecha date) returns table(persona_id text, horas numeric)
language sql stable security definer set search_path = public as $$
  with cfg as (select coalesce((select (value::jsonb->'config'->>'horaInicio')::time from public.kv_store where key = p_key), time '08:00') hi),
  sem as (select p_fecha - ((extract(isodow from p_fecha)::int) - 1) ini),
  m as (select mk.persona_id, mk.fecha, mk.tipo, mk.ts, lead(mk.ts) over w nts
          from public.ch_marcajes mk, sem where mk.key = p_key and not mk.anulado and mk.fecha between sem.ini and sem.ini + 6
          window w as (partition by mk.persona_id order by mk.ts)),
  t as (select m.persona_id,
               greatest(m.ts, case when extract(isodow from m.fecha) = 7 then m.ts else (m.fecha + cfg.hi) at time zone 'America/Panama' end) st,
               coalesce(m.nts, case when m.fecha = public.ch_hoy_pa() then now() end) en
          from m, cfg where m.tipo in ('entrada','regreso_almuerzo'))
  select t.persona_id, round((sum(case when t.en is null then 0 else greatest(0, least(extract(epoch from (t.en - t.st)), 16 * 3600)) end) / 3600.0)::numeric, 2)
    from t group by t.persona_id
$$;
revoke all on function public.ch_horas_semana(text,date) from public, anon, authenticated;

-- Tablero del supervisor para un día: todo el personal activo (menos supervisores) con su respuesta y sus horas
create or replace function public.ch_disponibilidad_tablero(p_token uuid, p_key text, p_fecha date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u public.ch_usuarios := public.ch_user(p_token);
begin
  if u.rol not in ('admin','supervisor') then raise exception 'PERMISO' using errcode = '42501'; end if;
  perform public.ch_registro_key(p_key);
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'puesto_def', p.puesto_def, 'posiciones', p.posiciones,
      'disponible', d.disponible, 'nota', d.nota, 'actualizado', d.actualizado, 'horas', coalesce(h.horas, 0),
      'telefono', (select r.telefono from public.ch_registro r where r.key = p.key and r.persona_id = p.id order by r.actualizado desc limit 1)) order by p.nombre)
    from public.ch_personal p
    left join public.ch_disponibilidad d on d.key = p.key and d.persona_id = p.id and d.fecha = p_fecha
    left join public.ch_horas_semana(p_key, p_fecha) h on h.persona_id = p.id
    where p.key = p_key and p.activo and (coalesce(p.puesto_def,'') not in ('supervisor','responsable') or cardinality(p.posiciones) > 0)), '[]'::jsonb);
end $$;
grant execute on function public.ch_disponibilidad_tablero(uuid,text,date) to anon, authenticated;

-- Quien ya está en el personal entra directo a su disponibilidad (aunque también tenga un registro en revisión)
create or replace function public.ch_registro_consulta(p_key text, p_cedula text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare ced text := public.ch_norm_cedula(p_cedula); b record; est text; act boolean;
begin
  perform public.ch_registro_key(p_key);
  perform pg_sleep(0.3);
  if length(ced) < 4 or length(ced) > 20 then raise exception 'CEDULA'; end if;
  select * into b from public.ch_registro_buscar(p_key, ced);
  if b.persona_id is not null then
    select activo into act from public.ch_personal where key = p_key and id = b.persona_id;
    if act then return jsonb_build_object('estado', 'personal'); end if;
  end if;
  if b.reg_id is not null then
    select estado into est from public.ch_registro where key = p_key and id = b.reg_id;
    return jsonb_build_object('estado', case est when 'aprobado' then 'aprobado' when 'descartado' then 'cerrado' else 'revision' end);
  end if;
  return jsonb_build_object('estado', 'nuevo');
end $$;

-- Respuestas del registro limpias: solo las conocidas, con valores de la lista
create or replace function public.ch_registro_limpiar(d jsonb) returns jsonb
language sql immutable as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'bodega', case when jsonb_typeof(d->'bodega') = 'boolean' then d->'bodega' end,
    'bodegaTiempo', case when d->>'bodegaTiempo' in ('menos1','1a3','mas3') then d->'bodegaTiempo' end,
    'temporal', case when jsonb_typeof(d->'temporal') = 'boolean' then d->'temporal' end,
    'previo', (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements_text(case when jsonb_typeof(d->'previo') = 'array' then d->'previo' else '[]' end) x where x in ('dpworld','door')),
    'equipos', (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements_text(case when jsonb_typeof(d->'equipos') = 'array' then d->'equipos' else '[]' end) x where x in ('pallet_jack','montacargas','reach')),
    'certs', (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements_text(case when jsonb_typeof(d->'certs') = 'array' then d->'certs' else '[]' end) x where x in ('licencia_montacargas','curso_seguridad')),
    'dias', (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements_text(case when jsonb_typeof(d->'dias') = 'array' then d->'dias' else '[]' end) x where x in ('lun','mar','mie','jue','vie','sab','dom'))))
$$;

-- Quien ya está en el personal completa sus datos de contacto desde su disponibilidad (queda aprobado: ya es personal)
create or replace function public.ch_mis_datos(p_token uuid, p_datos jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare s public.ch_sesiones_personal := public.ch_personal_sesion(p_token); per public.ch_personal; d jsonb := coalesce(p_datos,'{}'::jsonb);
        nom text := left(trim(coalesce(d->>'nombre','')), 80);
        tel text := left(regexp_replace(coalesce(d->>'telefono',''), '[^0-9+]', '', 'g'), 15);
        zon text := left(trim(coalesce(d->>'zona','')), 60);
        eme text := left(trim(coalesce(d->>'emergencia','')), 120);
begin
  if length(nom) < 3 or length(regexp_replace(tel, '[^0-9]', '', 'g')) < 7 then raise exception 'DATOS'; end if;
  if coalesce((d->>'consentimiento')::boolean, false) is not true then raise exception 'CONSENTIMIENTO'; end if;
  select * into per from public.ch_personal where key = s.key and id = s.persona_id;
  if exists (select 1 from public.ch_registro where key = s.key and persona_id = s.persona_id) then
    update public.ch_registro set nombre = nom, telefono = tel, zona = zon, emergencia = eme, datos = public.ch_registro_limpiar(d),
           consentimiento = now(), actualizado = now(), envios = envios + 1
     where key = s.key and persona_id = s.persona_id;
  else
    insert into public.ch_registro (key, id, cedula_hash, nombre, telefono, zona, emergencia, datos, consentimiento, estado, persona_id, posiciones, revisado_por, revisado_en)
    values (s.key, encode(gen_random_bytes(6),'hex'), per.cedula_hash, nom, tel, zon, eme, public.ch_registro_limpiar(d), now(), 'aprobado', per.id,
            case when cardinality(per.posiciones) > 0 then per.posiciones when per.puesto_def is not null then array[per.puesto_def] else '{}' end, 'ya en el personal', now());
  end if;
  return public.ch_mi_disponibilidad(p_token);
end $$;
grant execute on function public.ch_mis_datos(uuid,jsonb) to anon, authenticated;
