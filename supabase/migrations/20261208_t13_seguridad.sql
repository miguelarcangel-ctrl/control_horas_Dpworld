-- T13 · Seguridad
-- 1) El supervisor y el responsable de línea ya no reciben tarifas ni costos en ch_get_state (ni en el archivo mensual).
--    Al guardar, el servidor repone lo que ellos no ven, para que su guardado no borre tarifas ni costos.
-- 2) Bloqueo de 15 minutos tras 5 intentos fallidos: usuario y contraseña (ch_login), y cédula en la tablet
--    (ch_marcar, ch_linea_login, ch_operador_login; el contador es por persona).
--    Los inicios de sesión devuelven el error como {"_error": ...} en vez de lanzar una excepción: así el intento
--    fallido queda anotado (una excepción desharía la anotación). El cliente lo convierte en error igual que antes.
-- 3) PIN opcional de 4 dígitos por usuario para entrar más rápido en su propio teléfono. Quien lo olvide entra con
--    su contraseña. Tras 5 PIN errados el PIN se desactiva y hay que entrar con la contraseña.

-- ═══ 1 · Tarifas y costos fuera del estado para supervisor y responsable ═══
create or replace function public.ch_quitar_campos(arr jsonb, campos text[])
returns jsonb language sql immutable set search_path = public as $$
  select case when jsonb_typeof(arr) <> 'array' then arr else
    coalesce((select jsonb_agg(case when jsonb_typeof(e) = 'object' then e - campos else e end order by o)
                from jsonb_array_elements(arr) with ordinality x(e, o)), '[]'::jsonb) end
$$;

create or replace function public.ch_sin_costos(v jsonb)
returns jsonb language plpgsql immutable set search_path = public as $$
declare r jsonb;
begin
  if v is null or jsonb_typeof(v) <> 'object' then return v; end if;
  r := v - array['tarifasCliente','tarifasOrigen','proformas','cotizaciones','servicios'];
  if jsonb_typeof(r->'config') = 'object' then
    r := jsonb_set(r, '{config}', (r->'config') - array['tarifaAG','tarifaOperador','tarifaSupervisor']);
  end if;
  if r ? 'cargos' then r := jsonb_set(r, '{cargos}', public.ch_quitar_campos(r->'cargos', array['costoDia'])); end if;
  if r ? 'lineasTipo' then r := jsonb_set(r, '{lineasTipo}', public.ch_quitar_campos(r->'lineasTipo', array['costo'])); end if;
  if r ? 'lineas' then r := jsonb_set(r, '{lineas}', public.ch_quitar_campos(r->'lineas', array['costo'])); end if;
  if r ? 'turnosHistorial' then
    r := jsonb_set(r, '{turnosHistorial}', public.ch_quitar_campos(r->'turnosHistorial', array['costoPagado','costoProductivo','costoPerdido']));
  end if;
  return r;
end $$;

-- Repone en arr_new, por id, los campos que tenía arr_cur. Un elemento nuevo (sin par en arr_cur) queda sin esos campos,
-- salvo las líneas nuevas: toman el costo de su tipo de línea (tipos = lineasTipo guardado).
create or replace function public.ch_reponer_campos(arr_new jsonb, arr_cur jsonb, campos text[], tipos jsonb default null)
returns jsonb language sql immutable set search_path = public as $$
  select case when jsonb_typeof(arr_new) <> 'array' then arr_new else
    coalesce((select jsonb_agg(
      case when jsonb_typeof(e) <> 'object' then e
           when m.c is not null then (e - campos) || coalesce((select jsonb_object_agg(k, m.c->k) from unnest(campos) k where m.c ? k), '{}'::jsonb)
           when tipos is not null and e ? 'tipoId' then (e - campos) || jsonb_build_object('costo',
                (select t->'costo' from jsonb_array_elements(case when jsonb_typeof(tipos) = 'array' then tipos else '[]'::jsonb end) t
                  where t->>'id' = e->>'tipoId' limit 1))
           else e - campos end order by o)
      from jsonb_array_elements(arr_new) with ordinality x(e, o)
      left join lateral (select c from jsonb_array_elements(case when jsonb_typeof(arr_cur) = 'array' then arr_cur else '[]'::jsonb end) c
                          where jsonb_typeof(c) = 'object' and c->>'id' = e->>'id' limit 1) m on true), '[]'::jsonb) end
$$;

create or replace function public.ch_con_costos(nuevo jsonb, cur jsonb)
returns jsonb language plpgsql immutable set search_path = public as $$
declare r jsonb; k text; cfg jsonb;
begin
  if nuevo is null or jsonb_typeof(nuevo) <> 'object' then return nuevo; end if;
  cur := case when jsonb_typeof(cur) = 'object' then cur else '{}'::jsonb end;
  r := nuevo - array['tarifasCliente','tarifasOrigen','proformas','cotizaciones','servicios'];
  foreach k in array array['tarifasCliente','tarifasOrigen','proformas','cotizaciones','servicios'] loop
    if cur ? k then r := r || jsonb_build_object(k, cur->k); end if;
  end loop;
  if jsonb_typeof(r->'config') = 'object' then
    select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into cfg
      from jsonb_each(case when jsonb_typeof(cur->'config') = 'object' then cur->'config' else '{}'::jsonb end)
     where key in ('tarifaAG','tarifaOperador','tarifaSupervisor');
    r := jsonb_set(r, '{config}', ((r->'config') - array['tarifaAG','tarifaOperador','tarifaSupervisor']) || cfg);
  end if;
  if r ? 'cargos' then r := jsonb_set(r, '{cargos}', public.ch_reponer_campos(r->'cargos', cur->'cargos', array['costoDia'])); end if;
  if r ? 'lineasTipo' then r := jsonb_set(r, '{lineasTipo}', public.ch_reponer_campos(r->'lineasTipo', cur->'lineasTipo', array['costo'])); end if;
  if r ? 'lineas' then r := jsonb_set(r, '{lineas}', public.ch_reponer_campos(r->'lineas', cur->'lineas', array['costo'], coalesce(cur->'lineasTipo', '[]'::jsonb))); end if;
  if r ? 'turnosHistorial' then
    r := jsonb_set(r, '{turnosHistorial}', public.ch_reponer_campos(r->'turnosHistorial', cur->'turnosHistorial', array['costoPagado','costoProductivo','costoPerdido']));
  end if;
  return r;
end $$;

create or replace function public.ch_get_state(p_token uuid, p_key text default 'ctrl_horas')
returns jsonb language plpgsql security definer set search_path = public as $$
declare u public.ch_usuarios := public.ch_user(p_token); r record; v jsonb;
begin
  select value, version into r from public.kv_store where key = public.ch_key_ok(p_key);
  if not found then return jsonb_build_object('value', null, 'version', 0); end if;
  v := r.value::jsonb - 'usuarios';
  if u.rol in ('supervisor','responsable') then v := public.ch_sin_costos(v); end if;
  return jsonb_build_object('value', v, 'version', r.version);
end $$;

create or replace function public.ch_save_state(p_token uuid, p_value jsonb, p_version bigint, p_key text default 'ctrl_horas')
returns bigint language plpgsql security definer set search_path = public as $$
declare u public.ch_usuarios := public.ch_user(p_token); cur record; nv bigint; ag text;
begin
  select value, version into cur from public.kv_store where key = public.ch_key_ok(p_key) for update;
  if not found then
    if p_version <> 0 then raise exception 'CONFLICT' using errcode = 'P0001'; end if;
    if u.rol in ('supervisor','responsable') then p_value := public.ch_sin_costos(p_value); end if;
    insert into public.kv_store (key, value, version, updated_by)
    values (p_key, (p_value - 'usuarios')::text, 1, u.username);
    return 1;
  end if;
  if cur.version <> p_version then raise exception 'CONFLICT' using errcode = 'P0001'; end if;
  -- Lo que el supervisor no ve (tarifas y costos) se toma de lo guardado
  if u.rol in ('supervisor','responsable') then p_value := public.ch_con_costos(p_value, cur.value::jsonb); end if;
  nv := cur.version + 1;
  update public.kv_store
     set value = ((p_value - 'usuarios')
                  || case when cur.value::jsonb ? 'usuarios'
                          then jsonb_build_object('usuarios', cur.value::jsonb->'usuarios')
                          else '{}'::jsonb end)::text,
         version = nv, updated_at = now(), updated_by = u.username
   where key = p_key;
  begin
    ag := left(coalesce(current_setting('request.headers', true)::json->>'user-agent', ''), 200);
    insert into public.ch_kv_historial (key, version, usuario, agente, resumen, bytes) values (p_key, nv, u.username, ag, public.ch_resumen_estado(p_value), octet_length(p_value::text));
    if random() < 0.01 then delete from public.ch_kv_historial where ts < now() - interval '45 days'; end if;
  exception when others then null;
  end;
  return nv;
end $$;

-- Archivo mensual: los costos van aparte en «costos» (sin comprimir); al supervisor no se le entregan.
-- Solo el administrador archiva (lo archivado lleva los costos completos).
create or replace function public.ch_get_archivo(p_token uuid, p_key text, p_mes text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u public.ch_usuarios := public.ch_user(p_token); v text;
begin
  if u.rol not in ('admin','supervisor') then raise exception 'PERMISO' using errcode = '42501'; end if;
  if p_key not in ('ctrl_horas','ctrl_horas_test') or coalesce(p_mes,'') !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'KEY'; end if;
  select value into v from public.kv_store where key = p_key || '_arch_' || p_mes;
  if v is null then return null; end if;
  if u.rol <> 'admin' then return v::jsonb - 'costos'; end if;
  return v::jsonb;
end $$;

do $$
declare d text;
begin
  d := pg_get_functiondef('public.ch_save_archivo(uuid,text,text,text)'::regprocedure);
  d := replace(d, 'if u.rol not in (''admin'',''supervisor'') then raise exception ''PERMISO''', 'if u.rol <> ''admin'' then raise exception ''PERMISO''');
  execute d;
end $$;

-- ═══ 2 · Bloqueo tras 5 intentos fallidos ═══
create table if not exists public.ch_intentos (
  clave text primary key,
  fallos int not null default 0,
  ultimo timestamptz not null default now(),
  bloqueado_hasta timestamptz
);
alter table public.ch_intentos enable row level security;
revoke all on public.ch_intentos from anon, authenticated;

-- Minutos que faltan si la clave está bloqueada; 0 si se puede intentar
create or replace function public.ch_intento_bloqueo(p_clave text)
returns int language sql stable security definer set search_path = public as $$
  select coalesce((select ceil(extract(epoch from bloqueado_hasta - now()) / 60)::int
                     from public.ch_intentos where clave = p_clave and bloqueado_hasta > now()), 0)
$$;

-- Anota un fallo; devuelve los minutos de bloqueo si con este se llegó a 5 (0 si aún no)
create or replace function public.ch_intento_fallo(p_clave text)
returns int language plpgsql security definer set search_path = public as $$
declare f int;
begin
  insert into public.ch_intentos as i (clave, fallos, ultimo) values (p_clave, 1, now())
  on conflict (clave) do update
     set fallos = case when i.ultimo < now() - interval '15 minutes' or i.bloqueado_hasta is not null then 1 else i.fallos + 1 end,
         ultimo = now(), bloqueado_hasta = null
  returning fallos into f;
  if f >= 5 then
    update public.ch_intentos set bloqueado_hasta = now() + interval '15 minutes', fallos = 0 where clave = p_clave;
    return 15;
  end if;
  if random() < 0.02 then delete from public.ch_intentos where ultimo < now() - interval '1 day' and coalesce(bloqueado_hasta, now()) <= now(); end if;
  return 0;
end $$;

create or replace function public.ch_intento_ok(p_clave text)
returns void language sql security definer set search_path = public as $$
  delete from public.ch_intentos where clave = p_clave
$$;

revoke all on function public.ch_intento_bloqueo(text), public.ch_intento_fallo(text), public.ch_intento_ok(text) from public, anon, authenticated;

create or replace function public.ch_err_bloqueo(m int)
returns jsonb language sql immutable as $$
  select jsonb_build_object('_error', 'BLOQUEADO', '_code', '28000', 'min', m)
$$;

-- ═══ 3 · PIN opcional ═══
alter table public.ch_usuarios add column if not exists pin_hash text;

create or replace function public.ch_login(p_username text, p_pass text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.ch_usuarios; t uuid; cl text := 'u:' || lower(trim(coalesce(p_username,''))); m int;
begin
  m := public.ch_intento_bloqueo(cl);
  if m > 0 then return public.ch_err_bloqueo(m); end if;
  select * into u from public.ch_usuarios where username = lower(trim(p_username)) and activo;
  if u.id is null or u.pass_hash <> crypt(coalesce(p_pass,''), u.pass_hash) then
    perform pg_sleep(0.6);
    m := public.ch_intento_fallo(cl);
    if m > 0 then return public.ch_err_bloqueo(m); end if;
    return jsonb_build_object('_error', 'CREDENCIALES', '_code', '28000');
  end if;
  perform public.ch_intento_ok(cl);
  perform public.ch_intento_ok('p:' || u.username);
  insert into public.ch_sesiones (usuario_id) values (u.id) returning token into t;
  return jsonb_build_object('token', t, 'user',
    jsonb_build_object('id', u.id, 'username', u.username, 'nombre', u.nombre, 'rol', u.rol, 'pin', u.pin_hash is not null));
end $$;

-- Entrar con PIN. El bloqueo de la contraseña también lo frena; 5 PIN errados desactivan el PIN.
create or replace function public.ch_login_pin(p_username text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.ch_usuarios; t uuid; un text := lower(trim(coalesce(p_username,''))); m int;
begin
  m := greatest(public.ch_intento_bloqueo('u:' || un), public.ch_intento_bloqueo('p:' || un));
  if m > 0 then return public.ch_err_bloqueo(m); end if;
  select * into u from public.ch_usuarios where username = un and activo;
  if u.id is null or u.pin_hash is null then
    perform pg_sleep(0.6);
    return jsonb_build_object('_error', 'PIN_OFF', '_code', '28000');
  end if;
  if u.pin_hash <> crypt(coalesce(p_pin,''), u.pin_hash) then
    perform pg_sleep(0.6);
    m := public.ch_intento_fallo('p:' || un);
    if m > 0 then
      update public.ch_usuarios set pin_hash = null where id = u.id;
      delete from public.ch_intentos where clave = 'p:' || un;
      return jsonb_build_object('_error', 'PIN_OFF', '_code', '28000');
    end if;
    return jsonb_build_object('_error', 'PIN', '_code', '28000');
  end if;
  perform public.ch_intento_ok('p:' || un);
  insert into public.ch_sesiones (usuario_id) values (u.id) returning token into t;
  return jsonb_build_object('token', t, 'user',
    jsonb_build_object('id', u.id, 'username', u.username, 'nombre', u.nombre, 'rol', u.rol, 'pin', true));
end $$;

-- Crear, cambiar o quitar (p_pin vacío) el PIN propio. Pide la contraseña actual; sus fallos cuentan para el bloqueo.
create or replace function public.ch_pin_set(p_token uuid, p_pass text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.ch_usuarios := public.ch_user(p_token); cl text; m int;
begin
  if u.rol not in ('admin','supervisor','responsable') then raise exception 'PERMISO' using errcode = '42501'; end if;
  cl := 'u:' || u.username;
  m := public.ch_intento_bloqueo(cl);
  if m > 0 then return jsonb_build_object('_error', 'BLOQUEADO', '_code', 'P0001', 'min', m); end if;
  if u.pass_hash <> crypt(coalesce(p_pass,''), u.pass_hash) then
    perform pg_sleep(0.6);
    m := public.ch_intento_fallo(cl);
    if m > 0 then return jsonb_build_object('_error', 'BLOQUEADO', '_code', 'P0001', 'min', m); end if;
    return jsonb_build_object('_error', 'CLAVE', '_code', 'P0001');
  end if;
  perform public.ch_intento_ok(cl);
  if coalesce(p_pin,'') = '' then
    update public.ch_usuarios set pin_hash = null where id = u.id;
    return jsonb_build_object('pin', false);
  end if;
  if p_pin !~ '^[0-9]{4}$' then return jsonb_build_object('_error', 'PIN_FORMATO', '_code', 'P0001'); end if;
  if p_pin ~ '^(.)\1{3}$' or p_pin in ('1234','2345','3456','4567','5678','6789','0123','9876','8765','7654','6543','5432','4321','3210') then
    return jsonb_build_object('_error', 'PIN_FACIL', '_code', 'P0001');
  end if;
  update public.ch_usuarios set pin_hash = crypt(p_pin, gen_salt('bf')) where id = u.id;
  delete from public.ch_intentos where clave = 'p:' || u.username;
  return jsonb_build_object('pin', true);
end $$;

create or replace function public.ch_me(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u public.ch_usuarios := public.ch_user(p_token);
begin
  return jsonb_build_object('id', u.id, 'username', u.username, 'nombre', u.nombre, 'rol', u.rol, 'pin', u.pin_hash is not null);
end $$;

-- ═══ 2 · Cédula en la tablet: mismo bloqueo, por persona ═══
create or replace function public.ch_marcar(p_token uuid, p_key text, p_persona text, p_cedula text, p_tipo text, p_puesto text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.ch_usuarios := public.ch_user(p_token); per public.ch_personal; ult public.ch_marcajes;
        ahora timestamp := now() at time zone 'America/Panama'; hoy date := (now() at time zone 'America/Panama')::date;
        f date; pu text; m public.ch_marcajes; hfin text; tcierre timestamptz; cl text := 'c:' || coalesce(p_key,'') || ':' || coalesce(p_persona,''); mb int;
begin
  if u.rol not in ('admin','supervisor') then raise exception 'PERMISO' using errcode = '42501'; end if;
  perform public.ch_key_ok(p_key);
  mb := public.ch_intento_bloqueo(cl);
  if mb > 0 then return public.ch_err_bloqueo(mb); end if;
  select * into per from public.ch_personal where key = p_key and id = p_persona and activo;
  if per.id is null or per.cedula_hash is null or per.cedula_hash <> crypt(public.ch_norm_cedula(p_cedula), per.cedula_hash) then
    perform pg_sleep(0.6);
    mb := public.ch_intento_fallo(cl);
    if mb > 0 then return public.ch_err_bloqueo(mb); end if;
    return jsonb_build_object('_error', 'CEDULA', '_code', '28000');
  end if;
  perform public.ch_intento_ok(cl);
  select * into ult from public.ch_marcajes where key = p_key and persona_id = p_persona and not anulado
    and ts > now() - interval '20 hours' order by ts desc limit 1;
  if ult.id is not null and ult.tipo <> 'salida' and ult.fecha < hoy and ahora::time >= time '05:00' then
    if p_tipo <> 'entrada' then raise exception 'SECUENCIA'; end if;
    select coalesce(nullif(value::jsonb->'config'->>'horaFin',''),'17:00') into hfin from public.kv_store where key = p_key;
    tcierre := least(now(), greatest((ult.fecha + coalesce(hfin,'17:00')::time) at time zone 'America/Panama', ult.ts));
    insert into public.ch_marcajes (key, persona_id, nombre, fecha, tipo, puesto, ts, por, motivo, corregido_por, corregido_en, bodega, push_enviado)
    values (p_key, p_persona, per.nombre, ult.fecha, 'salida', ult.puesto, tcierre, u.username,
            'Salida automática: no marcó salida; se cerró al marcar la entrada del día siguiente', u.username, now(), ult.bodega, true);
    ult := null;
  end if;
  if ult.id is not null and ult.tipo <> 'salida' then f := ult.fecha; pu := ult.puesto; else f := hoy; end if;
  if p_tipo = 'entrada' then
    if ult.id is not null and ult.tipo <> 'salida' then raise exception 'SECUENCIA'; end if;
    if coalesce(p_puesto,'') !~ '^[a-z][a-z0-9_]{0,29}$' then raise exception 'PUESTO'; end if;
    pu := p_puesto;
  elsif p_tipo = 'salida_almuerzo' then
    if ult.id is null or ult.tipo not in ('entrada','regreso_almuerzo') then raise exception 'SECUENCIA'; end if;
  elsif p_tipo = 'regreso_almuerzo' then
    if ult.id is null or ult.tipo <> 'salida_almuerzo' then raise exception 'SECUENCIA'; end if;
  elsif p_tipo = 'salida' then
    if ult.id is null or ult.tipo = 'salida' then raise exception 'SECUENCIA'; end if;
  else raise exception 'TIPO'; end if;
  insert into public.ch_marcajes (key, persona_id, nombre, fecha, tipo, puesto, por)
  values (p_key, p_persona, per.nombre, f, p_tipo, pu, u.username) returning * into m;
  return jsonb_build_object('id', m.id, 'persona_id', m.persona_id, 'nombre', m.nombre, 'fecha', m.fecha,
    'tipo', m.tipo, 'puesto', m.puesto, 'ts', m.ts);
end $$;

create or replace function public.ch_linea_login(p_key text, p_linea text, p_persona text, p_cedula text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare per public.ch_personal; ok boolean; t uuid; cl text := 'c:' || coalesce(p_key,'') || ':' || coalesce(p_persona,''); mb int;
begin
  perform public.ch_key_ok(p_key);
  mb := public.ch_intento_bloqueo(cl);
  if mb > 0 then return public.ch_err_bloqueo(mb); end if;
  select exists (select 1 from public.kv_store k, jsonb_array_elements(coalesce(k.value::jsonb->'lineas','[]')) l, jsonb_array_elements(coalesce(l->'personas','[]')) p
                  where k.key = p_key and l->>'id' = p_linea and l->>'estado' <> 'cerrada' and p->>'personaId' = p_persona and coalesce(p->>'hasta','') = '') into ok;
  select * into per from public.ch_personal where key = p_key and id = p_persona and activo;
  if not ok or per.id is null or per.cedula_hash is null or per.cedula_hash <> crypt(public.ch_norm_cedula(p_cedula), per.cedula_hash) then
    perform pg_sleep(0.6);
    mb := public.ch_intento_fallo(cl);
    if mb > 0 then return public.ch_err_bloqueo(mb); end if;
    return jsonb_build_object('_error', 'CEDULA', '_code', '28000');
  end if;
  perform public.ch_intento_ok(cl);
  delete from public.ch_sesiones_linea where expira < now();
  insert into public.ch_sesiones_linea (key, linea_id, persona_id, nombre, expira)
  values (p_key, p_linea, p_persona, per.nombre, ((now() at time zone 'America/Panama')::date + 1 + time '05:00') at time zone 'America/Panama')
  returning token into t;
  return jsonb_build_object('token', t, 'nombre', per.nombre, 'linea', p_linea);
end $$;

create or replace function public.ch_operador_login(p_key text, p_persona text, p_cedula text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare per public.ch_personal; ok boolean; t uuid; cl text := 'c:' || coalesce(p_key,'') || ':' || coalesce(p_persona,''); mb int;
begin
  perform public.ch_key_ok(p_key);
  mb := public.ch_intento_bloqueo(cl);
  if mb > 0 then return public.ch_err_bloqueo(mb); end if;
  select exists (select 1 from public.kv_store k, jsonb_array_elements(coalesce(k.value::jsonb->'turno'->'equipo','[]')) c
                  where k.key = p_key and c->>'id' = p_persona) into ok;
  select * into per from public.ch_personal where key = p_key and id = p_persona and activo;
  if not ok or per.id is null or per.cedula_hash is null or per.cedula_hash <> crypt(public.ch_norm_cedula(p_cedula), per.cedula_hash) then
    perform pg_sleep(0.6);
    mb := public.ch_intento_fallo(cl);
    if mb > 0 then return public.ch_err_bloqueo(mb); end if;
    return jsonb_build_object('_error', 'CEDULA', '_code', '28000');
  end if;
  perform public.ch_intento_ok(cl);
  delete from public.ch_sesiones_operador where expira < now();
  insert into public.ch_sesiones_operador (key, persona_id, nombre, expira)
  values (p_key, p_persona, per.nombre, ((now() at time zone 'America/Panama')::date + 1 + time '05:00') at time zone 'America/Panama')
  returning token into t;
  return jsonb_build_object('token', t, 'nombre', per.nombre, 'persona', p_persona);
end $$;

grant execute on function public.ch_login_pin(text, text), public.ch_pin_set(uuid, text, text) to anon, authenticated;
