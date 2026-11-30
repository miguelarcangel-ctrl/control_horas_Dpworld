-- ═══════════════════════════════════════════════════════════════
-- Control de Horas — Convocatoria (ADITIVA)
-- Desde el tablero de disponibilidad, el supervisor (o el encargado de línea, solo con personal de línea) convoca a
-- quienes marcaron que están disponibles: hora de entrada y salida estimada, lugar, cliente o línea, supervisor a
-- cargo y una nota. Si alguien pasaría de 48 h en la semana se pide un motivo. La persona confirma o dice que no
-- puede desde su disponibilidad; el aviso le llega al teléfono (push) o por WhatsApp.
-- ═══════════════════════════════════════════════════════════════
create table if not exists public.ch_convocatorias (
  key          text not null,
  id           text not null,
  fecha        date not null,
  hora_entrada text not null check (hora_entrada ~ '^[0-2][0-9]:[0-5][0-9]$'),
  hora_salida  text not null check (hora_salida ~ '^[0-2][0-9]:[0-5][0-9]$'),
  lugar        text,
  cliente      text,
  supervisor   text,
  nota         text,
  limite       timestamptz not null,
  tope_motivo  text,
  creado_por   text not null,
  creado_rol   text not null,
  creado       timestamptz not null default now(),
  primary key (key, id)
);
create index if not exists ch_convocatorias_fecha on public.ch_convocatorias (key, fecha);
create table if not exists public.ch_conv_personas (
  key          text not null,
  conv_id      text not null,
  persona_id   text not null,
  nombre       text not null,
  posicion     text,
  estado       text not null default 'pendiente' check (estado in ('pendiente','confirmado','rechazado','quitado')),
  respondido   timestamptz,
  motivo       text,
  horas_previas numeric not null default 0,
  horas_conv   numeric not null default 0,
  notificado   timestamptz,
  agregado     timestamptz not null default now(),
  primary key (key, conv_id, persona_id)
);
create table if not exists public.ch_push_subs_personal (
  endpoint text primary key, key text not null, persona_id text not null, p256dh text not null, auth text not null,
  actualizado timestamptz not null default now());
alter table public.ch_convocatorias enable row level security;
alter table public.ch_conv_personas enable row level security;
alter table public.ch_push_subs_personal enable row level security;
revoke all on table public.ch_convocatorias, public.ch_conv_personas, public.ch_push_subs_personal from anon, authenticated;

-- Horas pagadas de una jornada de convocatoria: de la entrada a la salida, menos el almuerzo si pasa de 6 h
create or replace function public.ch_horas_conv(p_key text, p_ent text, p_sal text) returns numeric
language sql stable security definer set search_path = public as $$
  select round(greatest(0, (extract(epoch from (p_sal::time - p_ent::time)) / 3600.0)
         - case when extract(epoch from (p_sal::time - p_ent::time)) / 3600.0 > 6
                then coalesce((select (value::jsonb->'config'->>'horasAlmuerzo')::numeric from public.kv_store where key = p_key), 1) else 0 end)::numeric, 2)
$$;
revoke all on function public.ch_horas_conv(text,text,text) from public, anon, authenticated;

-- Convocar (nueva convocatoria, o agregar personas a una existente: reemplazos). p_personas: [{id, posicion}]
create or replace function public.ch_convocar(p_token uuid, p_key text, p_conv jsonb, p_personas jsonb, p_motivo_tope text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare u public.ch_usuarios := public.ch_user(p_token); hoy date := public.ch_hoy_pa(); c public.ch_convocatorias; x jsonb;
        per public.ch_personal; hc numeric; hp numeric; pasan text[] := '{}'; pos text; nuevos int := 0; lim timestamptz;
begin
  if u.rol not in ('admin','supervisor','responsable') then raise exception 'PERMISO' using errcode = '42501'; end if;
  perform public.ch_registro_key(p_key);
  if jsonb_typeof(p_personas) <> 'array' or jsonb_array_length(p_personas) = 0 then raise exception 'SIN_PERSONAS'; end if;
  if coalesce(p_conv->>'id','') <> '' then
    select * into c from public.ch_convocatorias where key = p_key and id = p_conv->>'id';
    if c.id is null then raise exception 'NO_EXISTE'; end if;
    if c.fecha < hoy then raise exception 'FECHA'; end if;
  else
    c.key := p_key; c.id := encode(gen_random_bytes(6),'hex'); c.fecha := (p_conv->>'fecha')::date;
    c.hora_entrada := p_conv->>'hora_entrada'; c.hora_salida := p_conv->>'hora_salida';
    if c.fecha is null or c.fecha < hoy or c.fecha > hoy + 7 then raise exception 'FECHA'; end if;
    if c.hora_entrada !~ '^[0-2][0-9]:[0-5][0-9]$' or c.hora_salida !~ '^[0-2][0-9]:[0-5][0-9]$' or c.hora_salida::time <= c.hora_entrada::time then raise exception 'HORAS'; end if;
    c.lugar := left(trim(coalesce(p_conv->>'lugar','')), 80); c.cliente := left(trim(coalesce(p_conv->>'cliente','')), 80);
    c.supervisor := left(trim(coalesce(p_conv->>'supervisor', u.nombre)), 80); c.nota := left(nullif(trim(coalesce(p_conv->>'nota','')),''), 300);
    -- Confirmar hasta las 6:00 p. m. del día anterior; si ya pasó (o es para hoy), una hora desde ahora
    lim := ((c.fecha - 1) + time '18:00') at time zone 'America/Panama';
    c.limite := case when lim > now() + interval '30 minutes' then lim else now() + interval '1 hour' end;
    c.creado_por := u.username; c.creado_rol := u.rol;
  end if;
  hc := public.ch_horas_conv(p_key, c.hora_entrada, c.hora_salida);
  for x in select * from jsonb_array_elements(p_personas) loop
    select * into per from public.ch_personal where key = p_key and id = x->>'id' and activo;
    if per.id is null then raise exception 'PERSONA'; end if;
    pos := coalesce(nullif(x->>'posicion',''), per.posiciones[1], per.puesto_def);
    if u.rol = 'responsable' and (pos <> 'linea' or not ('linea' = any(per.posiciones) or per.puesto_def = 'linea')) then raise exception 'SOLO_LINEA' using errcode = '42501'; end if;
    if exists (select 1 from public.ch_conv_personas cp join public.ch_convocatorias cv on cv.key = cp.key and cv.id = cp.conv_id
                where cp.key = p_key and cp.persona_id = per.id and cv.fecha = c.fecha and cp.estado in ('pendiente','confirmado')) then
      raise exception 'YA_CONVOCADO: %', per.nombre; end if;
    select coalesce((select h.horas from public.ch_horas_semana(p_key, c.fecha) h where h.persona_id = per.id), 0) into hp;
    if hp + hc > 48 then pasan := pasan || per.nombre; end if;
  end loop;
  if cardinality(pasan) > 0 and coalesce(trim(p_motivo_tope),'') = '' then raise exception 'TOPE: %', array_to_string(pasan, ', '); end if;
  if coalesce(p_conv->>'id','') = '' then
    c.tope_motivo := case when cardinality(pasan) > 0 then left(trim(p_motivo_tope), 300) end;
    insert into public.ch_convocatorias select c.*;
  elsif cardinality(pasan) > 0 then
    update public.ch_convocatorias set tope_motivo = trim(coalesce(tope_motivo || ' · ', '') || left(trim(p_motivo_tope), 300)) where key = p_key and id = c.id;
  end if;
  for x in select * from jsonb_array_elements(p_personas) loop
    select * into per from public.ch_personal where key = p_key and id = x->>'id';
    select coalesce((select h.horas from public.ch_horas_semana(p_key, c.fecha) h where h.persona_id = per.id), 0) into hp;
    insert into public.ch_conv_personas (key, conv_id, persona_id, nombre, posicion, horas_previas, horas_conv)
    values (p_key, c.id, per.id, per.nombre, coalesce(nullif(x->>'posicion',''), per.posiciones[1], per.puesto_def), hp, hc)
    on conflict (key, conv_id, persona_id) do update set estado = 'pendiente', respondido = null, motivo = null, notificado = null,
       posicion = excluded.posicion, horas_previas = excluded.horas_previas, agregado = now();
    nuevos := nuevos + 1;
  end loop;
  return jsonb_build_object('id', c.id, 'personas', nuevos, 'limite', c.limite);
end $$;
grant execute on function public.ch_convocar(uuid,text,jsonb,jsonb,text) to anon, authenticated;

-- Convocatorias desde una fecha, con cada persona, su respuesta, su teléfono y si recibe avisos en el teléfono
create or replace function public.ch_convocatorias_list(p_token uuid, p_key text, p_desde date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u public.ch_usuarios := public.ch_user(p_token);
begin
  if u.rol not in ('admin','supervisor','responsable') then raise exception 'PERMISO' using errcode = '42501'; end if;
  perform public.ch_registro_key(p_key);
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'fecha', c.fecha, 'hora_entrada', c.hora_entrada, 'hora_salida', c.hora_salida,
      'lugar', c.lugar, 'cliente', c.cliente, 'supervisor', c.supervisor, 'nota', c.nota, 'limite', c.limite, 'tope_motivo', c.tope_motivo,
      'creado_por', c.creado_por, 'creado', c.creado,
      'personas', (select coalesce(jsonb_agg(jsonb_build_object('id', cp.persona_id, 'nombre', cp.nombre, 'posicion', cp.posicion, 'estado', cp.estado,
          'respondido', cp.respondido, 'agregado', cp.agregado, 'motivo', cp.motivo, 'horas_previas', cp.horas_previas, 'horas_conv', cp.horas_conv, 'notificado', cp.notificado,
          'telefono', (select r.telefono from public.ch_registro r where r.key = cp.key and r.persona_id = cp.persona_id order by r.actualizado desc limit 1),
          'push', exists (select 1 from public.ch_push_subs_personal s where s.key = cp.key and s.persona_id = cp.persona_id)) order by cp.agregado, cp.nombre), '[]'::jsonb)
        from public.ch_conv_personas cp where cp.key = c.key and cp.conv_id = c.id)) order by c.fecha, c.hora_entrada, c.creado)
    from public.ch_convocatorias c where c.key = p_key and c.fecha >= p_desde
      and (u.rol <> 'responsable' or exists (select 1 from public.ch_conv_personas cp where cp.key = c.key and cp.conv_id = c.id and cp.posicion = 'linea'))), '[]'::jsonb);
end $$;
grant execute on function public.ch_convocatorias_list(uuid,text,date) to anon, authenticated;

-- Quitar a alguien de una convocatoria (o deshacer)
create or replace function public.ch_conv_quitar(p_token uuid, p_key text, p_conv text, p_persona text) returns void
language plpgsql security definer set search_path = public as $$
declare u public.ch_usuarios := public.ch_user(p_token);
begin
  if u.rol not in ('admin','supervisor','responsable') then raise exception 'PERMISO' using errcode = '42501'; end if;
  perform public.ch_registro_key(p_key);
  update public.ch_conv_personas set estado = 'quitado', respondido = now(), motivo = 'Quitado por ' || u.username
   where key = p_key and conv_id = p_conv and persona_id = p_persona and (u.rol <> 'responsable' or posicion = 'linea');
end $$;
grant execute on function public.ch_conv_quitar(uuid,text,text,text) to anon, authenticated;

-- La persona responde: confirmo / no puedo (hasta el día de la convocatoria)
create or replace function public.ch_responder_convocatoria(p_token uuid, p_conv text, p_confirma boolean, p_motivo text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.ch_sesiones_personal := public.ch_personal_sesion(p_token); f date;
begin
  select c.fecha into f from public.ch_convocatorias c join public.ch_conv_personas cp on cp.key = c.key and cp.conv_id = c.id
   where c.key = s.key and c.id = p_conv and cp.persona_id = s.persona_id and cp.estado in ('pendiente','confirmado','rechazado');
  if f is null then raise exception 'NO_EXISTE'; end if;
  if f < public.ch_hoy_pa() then raise exception 'FECHA'; end if;
  update public.ch_conv_personas set estado = case when p_confirma then 'confirmado' else 'rechazado' end, respondido = now(),
         motivo = case when p_confirma then null else left(nullif(trim(coalesce(p_motivo,'')),''), 200) end
   where key = s.key and conv_id = p_conv and persona_id = s.persona_id;
  return public.ch_mi_disponibilidad(p_token);
end $$;
grant execute on function public.ch_responder_convocatoria(uuid,text,boolean,text) to anon, authenticated;

-- El teléfono de la persona queda registrado para recibir sus convocatorias
create or replace function public.ch_personal_push(p_token uuid, p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = public as $$
declare s public.ch_sesiones_personal := public.ch_personal_sesion(p_token);
begin
  if coalesce(p_endpoint,'') !~ '^https://' or length(p_endpoint) > 1000 then raise exception 'DATOS'; end if;
  insert into public.ch_push_subs_personal (endpoint, key, persona_id, p256dh, auth) values (p_endpoint, s.key, s.persona_id, left(p_p256dh, 200), left(p_auth, 100))
  on conflict (endpoint) do update set key = excluded.key, persona_id = excluded.persona_id, p256dh = excluded.p256dh, auth = excluded.auth, actualizado = now();
end $$;
grant execute on function public.ch_personal_push(uuid,text,text,text) to anon, authenticated;

-- Su pantalla incluye sus convocatorias (desde hoy) y si este u otro teléfono suyo recibe avisos
create or replace function public.ch_mi_disponibilidad(p_token uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.ch_sesiones_personal := public.ch_personal_sesion(p_token); per public.ch_personal; hoy date := public.ch_hoy_pa();
begin
  select * into per from public.ch_personal where key = s.key and id = s.persona_id;
  return jsonb_build_object('nombre', per.nombre, 'posiciones', per.posiciones, 'puesto_def', per.puesto_def, 'hoy', hoy,
    'cierre_manana', (now() at time zone 'America/Panama')::time >= time '14:00',
    'registro', exists (select 1 from public.ch_registro r where r.key = s.key and r.persona_id = s.persona_id),
    'push', exists (select 1 from public.ch_push_subs_personal p where p.key = s.key and p.persona_id = s.persona_id),
    'dias', (select jsonb_agg(jsonb_build_object('fecha', f::date, 'disponible', d.disponible, 'nota', d.nota) order by f)
             from generate_series(hoy + 1, hoy + 7, interval '1 day') f
             left join public.ch_disponibilidad d on d.key = s.key and d.persona_id = s.persona_id and d.fecha = f::date),
    'convocatorias', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'fecha', c.fecha, 'hora_entrada', c.hora_entrada, 'hora_salida', c.hora_salida,
          'lugar', c.lugar, 'cliente', c.cliente, 'supervisor', c.supervisor, 'nota', c.nota, 'limite', c.limite, 'posicion', cp.posicion,
          'estado', cp.estado, 'respondido', cp.respondido) order by c.fecha, c.hora_entrada), '[]'::jsonb)
        from public.ch_conv_personas cp join public.ch_convocatorias c on c.key = cp.key and c.id = cp.conv_id
       where cp.key = s.key and cp.persona_id = s.persona_id and c.fecha >= hoy and cp.estado <> 'quitado'));
end $$;
grant execute on function public.ch_mi_disponibilidad(uuid) to anon, authenticated;

-- El encargado de línea también ve el tablero, solo con el personal de línea
create or replace function public.ch_disponibilidad_tablero(p_token uuid, p_key text, p_fecha date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u public.ch_usuarios := public.ch_user(p_token);
begin
  if u.rol not in ('admin','supervisor','responsable') then raise exception 'PERMISO' using errcode = '42501'; end if;
  perform public.ch_registro_key(p_key);
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'puesto_def', p.puesto_def, 'posiciones', p.posiciones,
      'disponible', d.disponible, 'nota', d.nota, 'actualizado', d.actualizado, 'horas', coalesce(h.horas, 0),
      'telefono', (select r.telefono from public.ch_registro r where r.key = p.key and r.persona_id = p.id order by r.actualizado desc limit 1)) order by p.nombre)
    from public.ch_personal p
    left join public.ch_disponibilidad d on d.key = p.key and d.persona_id = p.id and d.fecha = p_fecha
    left join public.ch_horas_semana(p_key, p_fecha) h on h.persona_id = p.id
    where p.key = p_key and p.activo and (coalesce(p.puesto_def,'') not in ('supervisor','responsable') or cardinality(p.posiciones) > 0)
      and (u.rol <> 'responsable' or 'linea' = any(p.posiciones) or p.puesto_def = 'linea')), '[]'::jsonb);
end $$;
