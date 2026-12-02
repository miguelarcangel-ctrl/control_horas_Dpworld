-- ═══════════════════════════════════════════════════════════════
-- Control de Horas — Datos de pago y actualización de datos (ADITIVA)
-- El registro guarda también banco, tipo de cuenta y número de cuenta (opcionales; los tres o ninguno).
-- Quien ya está registrado o en el personal entra con su cédula y actualiza sus datos: con su sesión ve lo que tiene
-- guardado (la cuenta solo con sus últimos 4 dígitos); si deja la cuenta en blanco, se conserva la anterior.
-- El administrador ve la cuenta completa (para pagar); el supervisor, solo los últimos 4 dígitos.
-- ═══════════════════════════════════════════════════════════════
alter table public.ch_registro add column if not exists banco text;
alter table public.ch_registro add column if not exists tipo_cuenta text;
alter table public.ch_registro add column if not exists cuenta text;

-- Datos de pago validados: devuelve banco, tipo y cuenta (o nulos si no vienen). Los tres juntos.
create or replace function public.ch_registro_pago(d jsonb, out banco text, out tipo text, out cuenta text)
language plpgsql immutable as $$
begin
  banco := nullif(left(trim(coalesce(d->>'banco','')), 60), '');
  tipo := case when d->>'tipoCuenta' in ('ahorros','corriente') then d->>'tipoCuenta' end;
  cuenta := nullif(left(regexp_replace(coalesce(d->>'cuenta',''), '[^0-9-]', '', 'g'), 30), '');
  if cuenta is not null and length(regexp_replace(cuenta, '[^0-9]', '', 'g')) < 5 then raise exception 'PAGO'; end if;
  if cuenta is not null and (banco is null or tipo is null) then raise exception 'PAGO'; end if;
end $$;

-- Pública: enviar o actualizar el registro (mientras no esté aprobado ni descartado). Cuenta en blanco = se conserva.
create or replace function public.ch_registro_enviar(p_key text, p_cedula text, p_datos jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare ced text := public.ch_norm_cedula(p_cedula); b record; r public.ch_registro; d jsonb := coalesce(p_datos,'{}'::jsonb); pg record;
        nom text := left(trim(coalesce(d->>'nombre','')), 80);
        tel text := left(regexp_replace(coalesce(d->>'telefono',''), '[^0-9+]', '', 'g'), 15);
        zon text := left(trim(coalesce(d->>'zona','')), 60);
        eme text := left(trim(coalesce(d->>'emergencia','')), 120);
begin
  perform public.ch_registro_key(p_key);
  if length(ced) < 4 or length(ced) > 20 or ced !~ '^[0-9A-Z-]+$' then raise exception 'CEDULA'; end if;
  if length(nom) < 3 or length(regexp_replace(tel, '[^0-9]', '', 'g')) < 7 then raise exception 'DATOS'; end if;
  if coalesce((d->>'consentimiento')::boolean, false) is not true then raise exception 'CONSENTIMIENTO'; end if;
  select * into pg from public.ch_registro_pago(d);
  select * into b from public.ch_registro_buscar(p_key, ced);
  if b.reg_id is not null then
    select * into r from public.ch_registro where key = p_key and id = b.reg_id;
    if r.estado in ('aprobado','descartado') then raise exception 'YA_REVISADO'; end if;
    if r.envios >= 20 then raise exception 'LIMITE'; end if;
    update public.ch_registro set nombre = nom, telefono = tel, zona = zon, emergencia = eme, datos = public.ch_registro_limpiar(d), consentimiento = now(),
           banco = case when pg.cuenta is not null then pg.banco else banco end, tipo_cuenta = case when pg.cuenta is not null then pg.tipo else tipo_cuenta end,
           cuenta = coalesce(pg.cuenta, cuenta),
           persona_id = coalesce(b.persona_id, persona_id), actualizado = now(), envios = envios + 1
     where key = p_key and id = r.id;
    return jsonb_build_object('estado', 'revision', 'actualizado', true);
  end if;
  if (select count(*) from public.ch_registro where key = p_key and creado > now() - interval '1 hour') >= 60 then raise exception 'LIMITE'; end if;
  insert into public.ch_registro (key, id, cedula_hash, cedula_fin, nombre, telefono, zona, emergencia, datos, consentimiento, persona_id, banco, tipo_cuenta, cuenta)
  values (p_key, encode(gen_random_bytes(6),'hex'), crypt(ced, gen_salt('bf')), right(ced, 4), nom, tel, zon, eme, public.ch_registro_limpiar(d), now(), b.persona_id,
          pg.banco, pg.tipo, pg.cuenta);
  return jsonb_build_object('estado', 'revision', 'actualizado', false);
end $$;
grant execute on function public.ch_registro_enviar(text,text,jsonb) to anon, authenticated;

-- Con su sesión: lo que tiene guardado, para actualizarlo (la cuenta solo con sus últimos 4 dígitos)
create or replace function public.ch_mis_datos_get(p_token uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.ch_sesiones_personal := public.ch_personal_sesion(p_token); r public.ch_registro; per public.ch_personal;
begin
  select * into per from public.ch_personal where key = s.key and id = s.persona_id;
  select * into r from public.ch_registro where key = s.key and persona_id = s.persona_id order by actualizado desc limit 1;
  if r.id is null then return jsonb_build_object('nombre', per.nombre); end if;
  return jsonb_build_object('nombre', r.nombre, 'telefono', r.telefono, 'zona', r.zona, 'emergencia', r.emergencia, 'datos', r.datos,
    'banco', r.banco, 'tipoCuenta', r.tipo_cuenta, 'cuentaFin', case when r.cuenta is not null then right(regexp_replace(r.cuenta, '[^0-9]', '', 'g'), 4) end);
end $$;
grant execute on function public.ch_mis_datos_get(uuid) to anon, authenticated;

-- Con su sesión: actualizar o completar sus datos (quien ya está en el personal queda aprobado). Cuenta en blanco = se conserva.
create or replace function public.ch_mis_datos(p_token uuid, p_datos jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare s public.ch_sesiones_personal := public.ch_personal_sesion(p_token); per public.ch_personal; d jsonb := coalesce(p_datos,'{}'::jsonb); pg record;
        nom text := left(trim(coalesce(d->>'nombre','')), 80);
        tel text := left(regexp_replace(coalesce(d->>'telefono',''), '[^0-9+]', '', 'g'), 15);
        zon text := left(trim(coalesce(d->>'zona','')), 60);
        eme text := left(trim(coalesce(d->>'emergencia','')), 120);
begin
  if length(nom) < 3 or length(regexp_replace(tel, '[^0-9]', '', 'g')) < 7 then raise exception 'DATOS'; end if;
  if coalesce((d->>'consentimiento')::boolean, false) is not true then raise exception 'CONSENTIMIENTO'; end if;
  select * into pg from public.ch_registro_pago(d);
  select * into per from public.ch_personal where key = s.key and id = s.persona_id;
  if exists (select 1 from public.ch_registro where key = s.key and persona_id = s.persona_id) then
    update public.ch_registro set nombre = nom, telefono = tel, zona = zon, emergencia = eme, datos = public.ch_registro_limpiar(d),
           banco = case when pg.cuenta is not null then pg.banco else banco end, tipo_cuenta = case when pg.cuenta is not null then pg.tipo else tipo_cuenta end,
           cuenta = coalesce(pg.cuenta, cuenta), consentimiento = now(), actualizado = now(), envios = envios + 1
     where key = s.key and persona_id = s.persona_id;
  else
    insert into public.ch_registro (key, id, cedula_hash, nombre, telefono, zona, emergencia, datos, consentimiento, estado, persona_id, posiciones, revisado_por, revisado_en, banco, tipo_cuenta, cuenta)
    values (s.key, encode(gen_random_bytes(6),'hex'), per.cedula_hash, nom, tel, zon, eme, public.ch_registro_limpiar(d), now(), 'aprobado', per.id,
            case when cardinality(per.posiciones) > 0 then per.posiciones when per.puesto_def is not null then array[per.puesto_def] else '{}' end, 'ya en el personal', now(),
            pg.banco, pg.tipo, pg.cuenta);
  end if;
  return public.ch_mi_disponibilidad(p_token);
end $$;
grant execute on function public.ch_mis_datos(uuid,jsonb) to anon, authenticated;

-- Lista de candidatos con los datos de pago: cuenta completa para el administrador; últimos 4 para el supervisor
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
      'banco', r.banco, 'tipo_cuenta', r.tipo_cuenta,
      'cuenta', case when r.cuenta is null then null when u.rol = 'admin' then r.cuenta else '••••' || right(regexp_replace(r.cuenta, '[^0-9]', '', 'g'), 4) end,
      'en_personal', p.id is not null and p.activo,
      'turnos', (select count(distinct m.fecha) from public.ch_marcajes m where m.key = r.key and m.persona_id = r.persona_id and m.tipo = 'entrada' and not m.anulado),
      'ultimo', (select max(m.fecha) from public.ch_marcajes m where m.key = r.key and m.persona_id = r.persona_id and m.tipo = 'entrada' and not m.anulado))
    order by r.creado desc)
    from (select * from public.ch_registro where key = p_key order by creado desc limit 1000) r
    left join public.ch_personal p on p.key = r.key and p.id = r.persona_id), '[]'::jsonb);
end $$;
grant execute on function public.ch_registro_list(uuid,text) to anon, authenticated;
