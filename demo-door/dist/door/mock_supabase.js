// Simulador en memoria de las funciones ch_* de Supabase (misma semántica que el SQL)
(function(){
  const H=3600000, now=Date.now();
  const hoy=new Date(now-new Date(now).getTimezoneOffset()*60000).toISOString().slice(0,10);   // misma fecha local que usan la app y los marcajes simulados
  const colabs=[{id:'c1',nombre:'Juan Pérez',cargo:'operador'},{id:'c2',nombre:'Luis Gómez',cargo:'ag'},{id:'c3',nombre:'Ana Ruiz',cargo:'ag'},{id:'c4',nombre:'Pedro Díaz',cargo:'operador'}];
  const tcat=[{id:'t1',nombre:'Descargue contenedor',prod:20,unidad:'pallet',efic:85},{id:'t2',nombre:'Picking',prod:60,unidad:'caja',efic:85},{id:'t3',nombre:'Supervisión',prod:0,unidad:'hora',sinProd:true}];
  const clis=[{id:'k1',nombre:'CERNAC'},{id:'k2',nombre:'Alicorp'}];
  const task=(id,tc,cli,cols,ini,dur,cant)=>({id,tareaId:tc.id,tarea:tc.nombre,clienteId:cli.id,cliente:cli.nombre,colaboradores:cols,inicio:ini,fin:ini+dur*H,durH:dur,cant:cant||0,unidad:tc.unidad,prod:tc.prod,efic:cant?cant/dur/tc.prod*100:null,realProd:cant?cant/dur:0});
  const t0=now-30*24*H;
  const turnoHist={id:'th1',fecha:'2026-10-20',hora:'08:00',inicio:t0,fin:t0+9*H,equipo:[colabs[0],colabs[1]],jornada:'completa',hpPorPersona:8,horasProd:16,estado:'cerrado',
    historial:[task('h1',tcat[0],clis[0],[colabs[0],colabs[1]],t0,4,72),task('h2',tcat[1],clis[1],[colabs[0]],t0+5*H,3,170)],costoPagado:99,costoProductivo:10};
  const turnoSab={id:'th2',fecha:'2026-10-24',hora:'08:00',inicio:t0+H*100,fin:t0+H*105,equipo:[colabs[0]],jornada:'media',hpPorPersona:4,horasProd:4,estado:'cerrado',
    historial:[task('h3',tcat[0],clis[0],[colabs[0]],t0+H*100,4,80)]};
  const ini=now-3*H;
  const state={colaboradores:colabs,tareasCat:tcat,clientes:clis,turnosHistorial:[turnoHist,turnoSab],solicitudes:[],turnosProgramados:[],rutinas:[],plantillas:[],temaHSE:[],
    config:{horaInicio:'08:00',horaFin:'17:00',horasAlmuerzo:1,multSobretiempo:1.5,horasSabado:4,multSabado:1.5,horasDomingo:0,multDomingo:2},
    turno:{id:'tv1',fecha:hoy,hora:'08:00',inicio:ini,equipo:colabs.slice(0,3),jornada:'completa',hpPorPersona:8,horasProd:24,toolboxDone:true,tareasDia:[]},
    historial:[task('a1',tcat[0],clis[0],[colabs[0],colabs[1]],ini,2,40)],
    tareasActivas:[{id:'act1',tareaId:'t2',tarea:'Picking',clienteId:'k2',cliente:'Alicorp',colaboradores:[colabs[2]],inicio:now-40*60000,prod:60,unidad:'caja'}]};
  const SRV=window.__SRV={rows:{ctrl_horas_test:{value:JSON.parse(JSON.stringify(state)),version:5}},
    users:[{id:'u1',username:'admin',nombre:'Admin Prueba',rol:'admin',pass:'secreto1',activo:true},{id:'u2',username:'super',nombre:'Super Visor',rol:'supervisor',pass:'secreto2',activo:true}],
    sessions:JSON.parse(localStorage.getItem('__mock_sess')||'{}'),calls:[]};
  const err=(m,code)=>({data:null,error:{message:m,code}});
  const normCed=c=>String(c||'').replace(/\s/g,'').toUpperCase();
  const fechaPA=ms=>new Date(ms-new Date(ms).getTimezoneOffset()*60000).toISOString().slice(0,10);   // el servidor usa hora de Panamá; aquí, la del equipo
  SRV.personal=[]; SRV.marcas=[]; SRV.marcaSeq=0;
  const user=t=>{const uid=SRV.sessions[t];const u=SRV.users.find(x=>x.id===uid&&x.activo);return u;};
  const clone=o=>JSON.parse(JSON.stringify(o));
  const strip=v=>{const o=clone(v||{});delete o.usuarios;return o;};
  // Datos de pago (ch_registro_pago): banco, tipo y cuenta, los tres juntos; null si no vienen
  const pagoDe=d=>{const banco=String(d.banco||'').trim().slice(0,60)||null,tipo=['ahorros','corriente'].includes(d.tipoCuenta)?d.tipoCuenta:null,cuenta=String(d.cuenta||'').replace(/[^0-9-]/g,'').slice(0,30)||null;
    if(cuenta&&(cuenta.replace(/\D/g,'').length<5||!banco||!tipo))return null;return{banco,tipo,cuenta};};
  const ponPago=(r,pg)=>{if(pg.cuenta){r.banco=pg.banco;r.tipo_cuenta=pg.tipo;r.cuenta=pg.cuenta;}};
  const fns={
    ch_login:a=>{const u=SRV.users.find(x=>x.username===String(a.p_username).toLowerCase()&&x.pass===a.p_pass&&x.activo);if(!u)return err('CREDENCIALES','28000');const t='tok'+Math.random();SRV.sessions[t]=u.id;localStorage.setItem('__mock_sess',JSON.stringify(SRV.sessions));return{data:{token:t,user:{id:u.id,username:u.username,nombre:u.nombre,rol:u.rol}}};},
    ch_me:a=>{const u=user(a.p_token);return u?{data:{id:u.id,username:u.username,nombre:u.nombre,rol:u.rol}}:err('SESION','28000');},
    ch_logout:a=>{delete SRV.sessions[a.p_token];return{data:null};},
    ch_get_state:a=>{if(!user(a.p_token))return err('SESION','28000');const r=SRV.rows[a.p_key];return{data:r?{value:strip(r.value),version:r.version}:{value:null,version:0}};},
    ch_version:a=>{if(!user(a.p_token))return err('SESION','28000');return{data:(SRV.rows[a.p_key]||{version:0}).version};},
    ch_save_state:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');const r=SRV.rows[a.p_key];if(r.version!==a.p_version)return err('CONFLICT','P0001');r.value=strip(a.p_value);r.version++;return{data:r.version};},
    ch_list_users:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');if(u.rol!=='admin')return err('PERMISO','42501');return{data:SRV.users.filter(x=>x.activo).map(x=>({id:x.id,username:x.username,nombre:x.nombre,rol:x.rol}))};},
    ch_upsert_user:a=>{const u=user(a.p_token);if(u.rol!=='admin')return err('PERMISO');if(a.p_pass&&a.p_pass.length<6)return err('CLAVE_CORTA');
      if(SRV.users.some(x=>x.username===a.p_username&&x.id!==a.p_id&&x.activo))return err('USUARIO_EXISTE');
      const ex=SRV.users.find(x=>x.id===a.p_id);if(!ex){if(!a.p_pass)return err('CLAVE_CORTA');SRV.users.push({id:'u'+Math.random(),username:a.p_username,nombre:a.p_nombre,rol:a.p_rol,pass:a.p_pass,activo:true});}
      else{Object.assign(ex,{username:a.p_username,nombre:a.p_nombre,rol:a.p_rol});if(a.p_pass)ex.pass=a.p_pass;}return{data:null};},
    // Marcaje (misma semántica que 20261031_marcaje.sql; cédula en claro solo en el simulador)
    ch_personal_list:a=>{if(!user(a.p_token))return err('SESION','28000');return{data:SRV.personal.filter(x=>x.key===a.p_key).map(x=>({id:x.id,nombre:x.nombre,puesto_def:x.puesto_def,activo:x.activo,tiene_cedula:!!x.cedula,contingente:!!x.contingente,creado_por:x.creado_por||null,posiciones:x.posiciones||[],certs:x.certs||[]})).sort((x,y)=>x.nombre.localeCompare(y.nombre))};},
    ch_personal_certs:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');if(u.rol!=='admin')return err('PERMISO','42501');
      const p=SRV.personal.find(x=>x.key===a.p_key&&x.id===a.p_id);if(!p)return err('NO_EXISTE');
      p.certs=(a.p_certs||[]).filter(x=>/^[a-z][a-z0-9_]{0,39}$/.test(x.c||'')).map(x=>({c:x.c,v:/^\d{4}-\d{2}-\d{2}$/.test(x.v||'')?x.v:null}));return{data:p.certs,error:null};},
    ch_personal_upsert:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');
      const nuevo=!a.p_id||!SRV.personal.some(x=>x.key===a.p_key&&x.id===a.p_id);
      if(u.rol==='supervisor'){if(!nuevo)return err('PERMISO','42501');if(!normCed(a.p_cedula))return err('DATOS');}else if(u.rol!=='admin')return err('PERMISO','42501');
      const ced=normCed(a.p_cedula);if(!String(a.p_nombre||'').trim())return err('DATOS');if(ced&&ced.length<4)return err('CEDULA_CORTA');
      const id=a.p_id||('p'+Math.random().toString(36).slice(2,10));
      if(ced&&SRV.personal.some(x=>x.key===a.p_key&&x.id!==id&&x.cedula===ced))return err('CEDULA_EXISTE');
      const ex=SRV.personal.find(x=>x.key===a.p_key&&x.id===id);
      if(ex)Object.assign(ex,{nombre:a.p_nombre.trim(),puesto_def:a.p_puesto,activo:a.p_activo!==false},ced?{cedula:ced}:{});
      else SRV.personal.push({key:a.p_key,id,nombre:a.p_nombre.trim(),cedula:ced||null,puesto_def:a.p_puesto,activo:u.rol==='supervisor'?true:a.p_activo!==false,contingente:u.rol==='supervisor',creado_por:u.username});
      return{data:id};},
    ch_marcar:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');if(!['admin','supervisor'].includes(u.rol))return err('PERMISO','42501');
      const per=SRV.personal.find(x=>x.key===a.p_key&&x.id===a.p_persona&&x.activo);if(!per||!per.cedula||per.cedula!==normCed(a.p_cedula))return err('CEDULA','28000');
      const now=SRV.ahora?SRV.ahora():Date.now();
      let ult=SRV.marcas.filter(m=>m.key===a.p_key&&m.persona_id===a.p_persona&&!m.anulado&&Date.parse(m.ts)>now-20*3600000).sort((x,y)=>Date.parse(y.ts)-Date.parse(x.ts))[0];
      const dn=ult&&ult.tipo!=='salida'&&ult.fecha<fechaPA(now)&&new Date(now).getHours()>=5;if(dn){if(a.p_tipo!=='entrada')return err('SECUENCIA');const tc=Math.min(now,Math.max(new Date(ult.fecha+'T17:00:00').getTime(),Date.parse(ult.ts)));SRV.marcas.push({id:++SRV.marcaSeq,key:a.p_key,persona_id:ult.persona_id,nombre:ult.nombre,fecha:ult.fecha,tipo:'salida',puesto:ult.puesto,ts:new Date(tc).toISOString(),por:u.username,anulado:false,motivo:'Salida automática: no marcó salida; se cerró al marcar la entrada del día siguiente',corregido_por:u.username,corregido_en:new Date().toISOString(),bodega:ult.bodega||null,push_enviado:true});ult=null;}let f=fechaPA(now),pu=null;if(ult&&ult.tipo!=='salida'){f=ult.fecha;pu=ult.puesto;}
      const t=a.p_tipo;
      if(t==='entrada'){if(ult&&ult.tipo!=='salida')return err('SECUENCIA');if(!/^[a-z][a-z0-9_]{0,29}$/.test(a.p_puesto||''))return err('PUESTO');pu=a.p_puesto;}
      else if(t==='salida_almuerzo'){if(!ult||!['entrada','regreso_almuerzo'].includes(ult.tipo))return err('SECUENCIA');}
      else if(t==='regreso_almuerzo'){if(!ult||ult.tipo!=='salida_almuerzo')return err('SECUENCIA');}
      else if(t==='salida'){if(!ult||ult.tipo==='salida')return err('SECUENCIA');}
      else return err('TIPO');
      const m={id:++SRV.marcaSeq,key:a.p_key,persona_id:per.id,nombre:per.nombre,fecha:f,tipo:t,puesto:pu,ts:new Date(now).toISOString(),por:u.username,anulado:false,motivo:null,corregido_por:null,corregido_en:null};
      SRV.marcas.push(m);return{data:{id:m.id,persona_id:m.persona_id,nombre:m.nombre,fecha:m.fecha,tipo:m.tipo,puesto:m.puesto,ts:m.ts}};},
    ch_salida_cierre:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');if(!['admin','supervisor','responsable'].includes(u.rol))return err('PERMISO','42501');
      const M=SRV.marcas.filter(m=>m.key===a.p_key&&m.persona_id===a.p_persona&&!m.anulado).sort((x,y)=>Date.parse(y.ts)-Date.parse(x.ts));const ult=M[0];if(!ult||ult.tipo==='salida')return{data:null};if(a.p_fecha&&ult.fecha!==a.p_fecha)return{data:null};
      const t=Math.min(Date.now(),Math.max(Date.parse(a.p_ts||new Date().toISOString()),Date.parse(ult.ts)));const m={id:++SRV.marcaSeq,key:a.p_key,persona_id:ult.persona_id,nombre:ult.nombre,fecha:ult.fecha,tipo:'salida',puesto:ult.puesto,ts:new Date(t).toISOString(),por:u.username,anulado:false,motivo:a.p_motivo||'Salida por cierre de turno sin marcaje',corregido_por:u.username,corregido_en:new Date().toISOString(),bodega:ult.bodega||null,push_enviado:true};SRV.marcas.push(m);return{data:m.id};},
    ch_almuerzo_grupo:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');if(!['admin','supervisor','responsable'].includes(u.rol))return err('PERMISO','42501');
      if(!['salida_almuerzo','regreso_almuerzo'].includes(a.p_tipo))return err('TIPO');let n=0;
      (a.p_personas||[]).forEach(pid=>{const M=SRV.marcas.filter(m=>m.key===a.p_key&&m.persona_id===pid&&!m.anulado&&Date.now()-Date.parse(m.ts)<20*3600000).sort((x,y)=>Date.parse(y.ts)-Date.parse(x.ts));const ult=M[0];if(!ult)return;
        if(a.p_tipo==='salida_almuerzo'&&!['entrada','regreso_almuerzo'].includes(ult.tipo))return;if(a.p_tipo==='regreso_almuerzo'&&ult.tipo!=='salida_almuerzo')return;
        const t=Math.min(Date.now(),Math.max(Date.parse(a.p_ts||new Date().toISOString()),Date.parse(ult.ts)));
        SRV.marcas.push({id:++SRV.marcaSeq,key:a.p_key,persona_id:pid,nombre:ult.nombre,fecha:ult.fecha,tipo:a.p_tipo,puesto:ult.puesto,ts:new Date(t).toISOString(),por:u.username,anulado:false,motivo:a.p_motivo||('Almuerzo registrado por '+u.username),corregido_por:null,corregido_en:null,bodega:ult.bodega||null,push_enviado:true});n++;});
      return{data:n};},
    ch_jornada_sin_turno:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');if(!['admin','supervisor'].includes(u.rol))return err('PERMISO','42501');
      const v=(SRV.rows[a.p_key]||{}).value||{};if((v.turno&&v.turno.fecha===a.p_fecha)||(v.turnosHistorial||[]).some(t=>t.fecha===a.p_fecha))return{data:0};
      const at=h=>new Date(a.p_fecha+'T'+h+':00').getTime(),ti=at('08:00'),tf=at('17:00');let n=0;const vistos=new Set();
      SRV.marcas.filter(e=>e.key===a.p_key&&e.fecha===a.p_fecha&&e.tipo==='entrada'&&!e.anulado&&!['linea','responsable'].includes(e.puesto)).sort((x,y)=>Date.parse(x.ts)-Date.parse(y.ts)).forEach(e=>{
        if(vistos.has(e.persona_id))return;vistos.add(e.persona_id);
        if(SRV.marcas.some(s=>s.key===e.key&&s.persona_id===e.persona_id&&s.fecha===e.fecha&&s.tipo==='salida'&&!s.anulado))return;
        if(Date.parse(e.ts)>ti)e.ts=new Date(ti).toISOString();
        const mk=(tipo,ts,mot)=>SRV.marcas.push({id:++SRV.marcaSeq,key:e.key,persona_id:e.persona_id,nombre:e.nombre,fecha:e.fecha,tipo,puesto:e.puesto,ts:new Date(ts).toISOString(),por:'sistema',anulado:false,motivo:mot,corregido_por:'sistema',bodega:e.bodega||null,push_enviado:true});
        mk('salida_almuerzo',at('12:00'),'Almuerzo');mk('regreso_almuerzo',at('13:00'),'Almuerzo');mk('salida',tf,'Salida 17:00: día sin turno abierto (jornada automática)');n++;});
      return{data:n};},
    // Ingresar como línea (misma semántica que 20261127_ingresar_como_linea.sql)
    ch_operador_publica:a=>{const v=(SRV.rows[a.p_key]||{}).value||{};return{data:((v.turno&&v.turno.equipo)||[]).filter(c=>['operador','ag'].includes(c.cargo)).map(c=>({id:c.id,nombre:c.nombre,cargo:c.cargo})).sort((x,y)=>x.nombre.localeCompare(y.nombre))};},
    // Registro de personal (misma semántica que 20261129_registro_personal.sql; cédula en claro solo en el simulador)
    ch_registro_consulta:a=>{if(!['ctrl_horas','ctrl_horas_test'].includes(a.p_key))return err('KEY');const c=normCed(a.p_cedula);if(c.length<4)return err('CEDULA');
      const p=SRV.personal.find(x=>x.key===a.p_key&&normCed(x.cedula)===c);if(p&&p.activo)return{data:{estado:'personal'}};
      const r=(SRV.registros||[]).find(x=>x.key===a.p_key&&x.cedula===c);if(r)return{data:{estado:r.estado==='aprobado'?'aprobado':r.estado==='descartado'?'cerrado':'revision'}};
      return{data:{estado:'nuevo'}};},
    // Disponibilidad (20261130_disponibilidad.sql). SRV.ahoraMs permite fijar la hora en las pruebas.
    ch_personal_login:a=>{const c=normCed(a.p_cedula);let p=SRV.personal.find(x=>x.key===a.p_key&&normCed(x.cedula)===c);
      if(!p){const r=(SRV.registros||[]).find(x=>x.key===a.p_key&&x.cedula===c&&x.estado==='aprobado');p=r&&SRV.personal.find(x=>x.id===r.persona_id);}
      if(!p||!p.activo)return err('CEDULA','28000');const t='pd'+Math.random();SRV.sesPd=SRV.sesPd||{};SRV.sesPd[t]={key:a.p_key,pid:p.id};return{data:{token:t,nombre:p.nombre}};},
    ch_mi_disponibilidad:a=>{const se=(SRV.sesPd||{})[a.p_token],p=se&&SRV.personal.find(x=>x.id===se.pid&&x.activo);if(!p)return err('SESION','28000');
      const ahora=SRV.ahoraMs||Date.now(),hoy=fechaPA(ahora),mas=(f,n)=>{const d=new Date(f+'T12:00:00');d.setDate(d.getDate()+n);return fechaPA(d.getTime());};SRV.disp=SRV.disp||[];
      return{data:{nombre:p.nombre,posiciones:p.posiciones||[],puesto_def:p.puesto_def,hoy,cierre_manana:new Date(ahora).getHours()>=14,registro:(SRV.registros||[]).some(r=>r.persona_id===p.id),push:(SRV.subsPd||[]).some(x=>x.persona_id===p.id),
        convocatorias:(SRV.convs||[]).filter(c=>c.key===se.key&&c.fecha>=hoy).flatMap(c=>c.personas.filter(x=>x.id===p.id&&x.estado!=='quitado').map(x=>({id:c.id,fecha:c.fecha,hora_entrada:c.hora_entrada,hora_salida:c.hora_salida,lugar:c.lugar,cliente:c.cliente,supervisor:c.supervisor,nota:c.nota,limite:c.limite,posicion:x.posicion,estado:x.estado,respondido:x.respondido}))),
        dias:[1,2,3,4,5,6,7].map(n=>{const f=mas(hoy,n),d=SRV.disp.find(x=>x.key===se.key&&x.persona_id===p.id&&x.fecha===f);return{fecha:f,disponible:d?d.disponible:null,nota:d?d.nota:null};})}};},
    ch_marcar_disponibilidad:a=>{const se=(SRV.sesPd||{})[a.p_token];if(!se)return err('SESION','28000');const ahora=SRV.ahoraMs||Date.now(),hoy=fechaPA(ahora),
      dd=Math.round((new Date(a.p_fecha+'T12:00:00')-new Date(hoy+'T12:00:00'))/864e5);if(!(dd>=1&&dd<=7))return err('FECHA');if(dd===1&&new Date(ahora).getHours()>=14)return err('CERRADO');
      SRV.disp=(SRV.disp||[]).filter(x=>!(x.key===se.key&&x.persona_id===se.pid&&x.fecha===a.p_fecha));
      if(a.p_disponible!==null&&a.p_disponible!==undefined)SRV.disp.push({key:se.key,persona_id:se.pid,fecha:a.p_fecha,disponible:!!a.p_disponible,nota:(a.p_nota||'').trim().slice(0,120)||null});
      return fns.ch_mi_disponibilidad({p_token:a.p_token});},
    ch_personal_salir:a=>{if(SRV.sesPd)delete SRV.sesPd[a.p_token];return{data:null};},
    ch_mis_datos:a=>{const se=(SRV.sesPd||{})[a.p_token],p=se&&SRV.personal.find(x=>x.id===se.pid&&x.activo);if(!p)return err('SESION','28000');const d=a.p_datos||{};
      if(String(d.nombre||'').trim().length<3||String(d.telefono||'').replace(/\D/g,'').length<7)return err('DATOS');if(d.consentimiento!==true)return err('CONSENTIMIENTO');const pg=pagoDe(d);if(!pg)return err('PAGO');
      SRV.registros=SRV.registros||[];const r=SRV.registros.find(x=>x.persona_id===p.id),f={nombre:d.nombre.trim(),telefono:String(d.telefono).replace(/[^0-9+]/g,''),zona:d.zona||'',emergencia:d.emergencia||'',datos:{bodega:d.bodega,bodegaTiempo:d.bodegaTiempo,temporal:d.temporal,previo:d.previo||[],equipos:d.equipos||[],certs:d.certs||[],dias:d.dias||[]}};
      if(r){Object.assign(r,f);ponPago(r,pg);}else SRV.registros.push({key:se.key,id:'rg'+Math.random().toString(36).slice(2,8),cedula:normCed(p.cedula),cedula_fin:null,...f,estado:'aprobado',persona_id:p.id,posiciones:p.posiciones||[p.puesto_def],equipos_ok:[],nota:null,revisado_por:'ya en el personal',creado:new Date().toISOString(),envios:1,banco:pg.banco,tipo_cuenta:pg.tipo,cuenta:pg.cuenta});
      return fns.ch_mi_disponibilidad({p_token:a.p_token});},
    // Convocatoria (20261130_convocatoria.sql)
    ch_convocar:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');if(!['admin','supervisor','responsable'].includes(u.rol))return err('PERMISO','42501');
      const P=a.p_personas||[];if(!P.length)return err('SIN_PERSONAS');SRV.convs=SRV.convs||[];const ahora=SRV.ahoraMs||Date.now(),hoy=fechaPA(ahora);let c;
      if(a.p_conv&&a.p_conv.id){c=SRV.convs.find(x=>x.id===a.p_conv.id);if(!c)return err('NO_EXISTE');}
      else{const k=a.p_conv||{};if(!k.fecha||k.fecha<hoy)return err('FECHA');if(!/^\d\d:\d\d$/.test(k.hora_entrada||'')||!/^\d\d:\d\d$/.test(k.hora_salida||'')||k.hora_salida<=k.hora_entrada)return err('HORAS');
        const d=new Date(k.fecha+'T18:00:00');d.setDate(d.getDate()-1);const lim=d.getTime()>ahora+18e5?d.getTime():ahora+36e5;
        c={key:a.p_key,id:'cv'+Math.random().toString(36).slice(2,8),fecha:k.fecha,hora_entrada:k.hora_entrada,hora_salida:k.hora_salida,lugar:k.lugar||'',cliente:k.cliente||'',supervisor:k.supervisor||u.nombre,nota:k.nota||null,limite:new Date(lim).toISOString(),tope_motivo:null,creado_por:u.username,creado:new Date().toISOString(),personas:[]};}
      const hm=x=>{const[h,m]=x.split(':').map(Number);return h+m/60;},span=hm(c.hora_salida)-hm(c.hora_entrada),hc=Math.max(0,span-(span>6?1:0));
      const hs=pid=>{const t=fns.ch_disponibilidad_tablero({p_token:a.p_token,p_key:a.p_key,p_fecha:c.fecha});const x=(t.data||[]).find(y=>y.id===pid);return x?x.horas:0;};
      const pasan=[];for(const x of P){const per=SRV.personal.find(y=>y.id===x.id&&y.activo);if(!per)return err('PERSONA');const pos=x.posicion||(per.posiciones||[])[0]||per.puesto_def;
        if(u.rol==='responsable'&&(pos!=='linea'||!((per.posiciones||[]).includes('linea')||per.puesto_def==='linea')))return err('SOLO_LINEA','42501');
        if(SRV.convs.some(cv=>cv.fecha===c.fecha&&cv.personas.some(y=>y.id===per.id&&['pendiente','confirmado'].includes(y.estado))))return err('YA_CONVOCADO: '+per.nombre);
        if(hs(per.id)+hc>48)pasan.push(per.nombre);}
      if(pasan.length&&!String(a.p_motivo_tope||'').trim())return err('TOPE: '+pasan.join(', '));
      if(pasan.length)c.tope_motivo=(c.tope_motivo?c.tope_motivo+' · ':'')+a.p_motivo_tope.trim();
      if(!SRV.convs.includes(c))SRV.convs.push(c);
      P.forEach(x=>{const per=SRV.personal.find(y=>y.id===x.id),o={id:per.id,nombre:per.nombre,posicion:x.posicion||(per.posiciones||[])[0]||per.puesto_def,estado:'pendiente',respondido:null,motivo:null,horas_previas:hs(per.id),horas_conv:hc,notificado:null,agregado:new Date().toISOString()};
        const i=c.personas.findIndex(y=>y.id===per.id);if(i>=0)c.personas[i]=o;else c.personas.push(o);});
      return{data:{id:c.id,personas:P.length,limite:c.limite}};},
    ch_convocatorias_list:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');if(!['admin','supervisor','responsable'].includes(u.rol))return err('PERMISO','42501');
      return{data:clone((SRV.convs||[]).filter(c=>c.key===a.p_key&&c.fecha>=a.p_desde&&(u.rol!=='responsable'||c.personas.some(x=>x.posicion==='linea')))).map(c=>({...c,personas:c.personas.map(x=>{const r=(SRV.registros||[]).find(y=>y.persona_id===x.id);return{...x,telefono:r?r.telefono:null,push:(SRV.subsPd||[]).some(y=>y.persona_id===x.id)};})}))};},
    ch_conv_quitar:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');const c=(SRV.convs||[]).find(x=>x.id===a.p_conv),x=c&&c.personas.find(y=>y.id===a.p_persona);if(x){x.estado='quitado';x.respondido=new Date().toISOString();x.motivo='Quitado por '+u.username;}return{data:null};},
    ch_responder_convocatoria:a=>{const se=(SRV.sesPd||{})[a.p_token];if(!se)return err('SESION','28000');const c=(SRV.convs||[]).find(x=>x.id===a.p_conv),x=c&&c.personas.find(y=>y.id===se.pid&&y.estado!=='quitado');
      if(!x)return err('NO_EXISTE');if(c.fecha<fechaPA(SRV.ahoraMs||Date.now()))return err('FECHA');x.estado=a.p_confirma?'confirmado':'rechazado';x.respondido=new Date().toISOString();x.motivo=a.p_confirma?null:(a.p_motivo||'').trim()||null;
      return fns.ch_mi_disponibilidad({p_token:a.p_token});},
    ch_personal_push:a=>{const se=(SRV.sesPd||{})[a.p_token];if(!se)return err('SESION','28000');SRV.subsPd=(SRV.subsPd||[]).filter(x=>x.endpoint!==a.p_endpoint);SRV.subsPd.push({endpoint:a.p_endpoint,persona_id:se.pid});return{data:null};},
    ch_disponibilidad_tablero:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');if(!['admin','supervisor','responsable'].includes(u.rol))return err('PERMISO','42501');
      const d0=new Date(a.p_fecha+'T12:00:00'),lun=new Date(d0);lun.setDate(d0.getDate()-((d0.getDay()+6)%7));const ini=fechaPA(lun.getTime()),fin=(()=>{const x=new Date(lun);x.setDate(x.getDate()+6);return fechaPA(x.getTime());})();
      const horas=pid=>{const M=SRV.marcas.filter(m=>m.persona_id===pid&&!m.anulado&&m.fecha>=ini&&m.fecha<=fin).sort((x,y)=>Date.parse(x.ts)-Date.parse(y.ts));let h=0,st=null;
        M.forEach(m=>{const t=Date.parse(m.ts);if(m.tipo==='entrada'||m.tipo==='regreso_almuerzo'){if(st==null)st=t;}else if(st!=null){h+=t-st;st=null;}});return Math.round(h/36e3)/100;};
      return{data:SRV.personal.filter(p=>p.key===a.p_key&&p.activo&&(!['supervisor','responsable'].includes(p.puesto_def)||(p.posiciones||[]).length)&&(u.rol!=='responsable'||(p.posiciones||[]).includes('linea')||p.puesto_def==='linea')).map(p=>{const d=(SRV.disp||[]).find(x=>x.key===a.p_key&&x.persona_id===p.id&&x.fecha===a.p_fecha),r=(SRV.registros||[]).find(x=>x.persona_id===p.id);
        return{id:p.id,nombre:p.nombre,puesto_def:p.puesto_def,posiciones:p.posiciones||[],disponible:d?d.disponible:null,nota:d?d.nota:null,horas:horas(p.id),telefono:r?r.telefono:null};}).sort((x,y)=>x.nombre.localeCompare(y.nombre))};},
    ch_registro_enviar:a=>{if(!['ctrl_horas','ctrl_horas_test'].includes(a.p_key))return err('KEY');const c=normCed(a.p_cedula),d=a.p_datos||{};SRV.registros=SRV.registros||[];
      if(c.length<4||!/^[0-9A-Z-]+$/.test(c))return err('CEDULA');const nom=String(d.nombre||'').trim().slice(0,80),tel=String(d.telefono||'').replace(/[^0-9+]/g,'').slice(0,15);
      if(nom.length<3||tel.replace(/\D/g,'').length<7)return err('DATOS');if(d.consentimiento!==true)return err('CONSENTIMIENTO');const pg=pagoDe(d);if(!pg)return err('PAGO');
      const lista=(v,ok)=>Array.isArray(v)?[...new Set(v.filter(x=>ok.includes(x)))]:[];
      const lim={bodega:typeof d.bodega==='boolean'?d.bodega:undefined,bodegaTiempo:['menos1','1a3','mas3'].includes(d.bodegaTiempo)?d.bodegaTiempo:undefined,temporal:typeof d.temporal==='boolean'?d.temporal:undefined,
        previo:lista(d.previo,['dpworld','door']),equipos:lista(d.equipos,['pallet_jack','montacargas','reach']),certs:lista(d.certs,['licencia_montacargas','curso_seguridad']),dias:lista(d.dias,['lun','mar','mie','jue','vie','sab','dom'])};
      Object.keys(lim).forEach(k=>lim[k]===undefined&&delete lim[k]);
      const per=SRV.personal.find(x=>x.key===a.p_key&&normCed(x.cedula)===c),f={nombre:nom,telefono:tel,zona:String(d.zona||'').slice(0,60),emergencia:String(d.emergencia||'').slice(0,120),datos:lim};
      const r=SRV.registros.find(x=>x.key===a.p_key&&x.cedula===c);
      if(r){if(['aprobado','descartado'].includes(r.estado))return err('YA_REVISADO');Object.assign(r,f,{persona_id:per?per.id:r.persona_id,envios:r.envios+1});ponPago(r,pg);return{data:{estado:'revision',actualizado:true}};}
      SRV.registros.push({key:a.p_key,id:'rg'+Math.random().toString(36).slice(2,8),cedula:c,cedula_fin:c.slice(-4),...f,estado:'nuevo',persona_id:per?per.id:null,posiciones:[],equipos_ok:[],nota:null,revisado_por:null,creado:new Date().toISOString(),envios:1,banco:pg.banco,tipo_cuenta:pg.tipo,cuenta:pg.cuenta});
      return{data:{estado:'revision',actualizado:false}};},
    ch_mis_datos_get:a=>{const se=(SRV.sesPd||{})[a.p_token],p=se&&SRV.personal.find(x=>x.id===se.pid&&x.activo);if(!p)return err('SESION','28000');const r=(SRV.registros||[]).find(x=>x.persona_id===p.id);
      if(!r)return{data:{nombre:p.nombre}};return{data:{nombre:r.nombre,telefono:r.telefono,zona:r.zona,emergencia:r.emergencia,datos:r.datos,banco:r.banco||null,tipoCuenta:r.tipo_cuenta||null,cuentaFin:r.cuenta?r.cuenta.replace(/\D/g,'').slice(-4):null}};},
    ch_registro_list:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');if(!['admin','supervisor'].includes(u.rol))return err('PERMISO','42501');
      return{data:(SRV.registros||[]).filter(x=>x.key===a.p_key).slice().reverse().map(r=>{const p=SRV.personal.find(x=>x.id===r.persona_id),M=SRV.marcas.filter(m=>m.persona_id===r.persona_id&&m.tipo==='entrada'&&!m.anulado),F=[...new Set(M.map(m=>m.fecha))].sort();
        const o=clone(r);delete o.cedula;if(o.cuenta&&u.rol!=='admin')o.cuenta='••••'+o.cuenta.replace(/\D/g,'').slice(-4);return{...o,en_personal:!!(p&&p.activo),turnos:F.length,ultimo:F.length?F[F.length-1]:null};})};},
    ch_registro_decidir:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');if(!['admin','supervisor'].includes(u.rol))return err('PERMISO','42501');
      if(!['nuevo','espera','aprobado','descartado'].includes(a.p_estado))return err('DATOS');const r=(SRV.registros||[]).find(x=>x.key===a.p_key&&x.id===a.p_id);if(!r)return err('NO_EXISTE');
      const pos=[...new Set((a.p_posiciones||[]).filter(x=>/^[a-z][a-z0-9_]{0,29}$/.test(x)))];let pid=r.persona_id;
      if(a.p_estado==='aprobado'){if(!pos.length)return err('POSICIONES');const p=pid&&SRV.personal.find(x=>x.id===pid);
        if(p){p.activo=true;p.posiciones=pos;p.puesto_def=p.puesto_def||pos[0];}
        else{pid='p'+Math.random().toString(36).slice(2,8);SRV.personal.push({key:a.p_key,id:pid,nombre:r.nombre,cedula:r.cedula,puesto_def:pos[0],activo:true,contingente:true,creado_por:u.username,posiciones:pos});}}
      Object.assign(r,{estado:a.p_estado,posiciones:pos,equipos_ok:(a.p_equipos||[]).filter(x=>['pallet_jack','montacargas','reach'].includes(x)),nota:a.p_nota||null,persona_id:pid,revisado_por:u.username});
      return{data:{persona_id:pid,estado:a.p_estado}};},
    ch_registro_borrar:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');if(u.rol!=='admin')return err('PERMISO','42501');SRV.registros=(SRV.registros||[]).filter(x=>!(x.key===a.p_key&&x.id===a.p_id));return{data:null};},
    ch_operador_login:a=>{const v=(SRV.rows[a.p_key]||{}).value||{},per=SRV.personal.find(x=>x.id===a.p_persona&&x.activo);
      if(!(v.turno&&(v.turno.equipo||[]).some(c=>c.id===a.p_persona))||!per||normCed(per.cedula)!==normCed(a.p_cedula))return err('CEDULA','28000');
      const t='ot'+Math.random();SRV.sesOp=SRV.sesOp||{};SRV.sesOp[t]={key:a.p_key,pid:a.p_persona,nombre:per.nombre};return{data:{token:t,nombre:per.nombre,persona:a.p_persona}};},
    ch_operador_estado:a=>{const se=(SRV.sesOp||{})[a.p_token];if(!se)return err('SESION','28000');const v=SRV.rows[se.key].value;if(!v.turno)return{data:{turno:false,quien:se.nombre}};
      const t=(v.tareasActivas||[]).find(x=>(x.colaboradores||[]).some(c=>c.id===se.pid)),tc=t&&(v.tareasCat||[]).find(x=>x.id===t.tareaId);
      return{data:{turno:true,quien:se.nombre,enTurno:(v.turno.equipo||[]).some(c=>c.id===se.pid),tarea:t?{id:t.id,tarea:t.tarea,cliente:t.cliente,unidad:t.unidad,inicio:t.inicio,cant:t.cantAcum||0,cantTs:t.cantTs||null,especial:!!t.isEspecial,causa:t.causa||null,sinProd:!!t.sinProd,personas:(t.colaboradores||[]).length,prod:tc?tc.prod:t.prod,efic:tc?tc.efic:null}:null}};},
    ch_operador_cant:a=>{const se=(SRV.sesOp||{})[a.p_token];if(!se)return err('SESION','28000');if(!a.p_delta||Math.abs(a.p_delta)>50)return err('DATOS');const r=SRV.rows[se.key],t=(r.value.tareasActivas||[]).find(x=>(x.colaboradores||[]).some(c=>c.id===se.pid));
      if(!t)return err('SIN_TAREA');if(t.isEspecial)return err('PAUSA');t.cantAcum=Math.max(0,(t.cantAcum||0)+a.p_delta);t.cantTs=Date.now();r.version++;return fns.ch_operador_estado({p_token:a.p_token});},
    ch_operador_salir:a=>{if(SRV.sesOp)delete SRV.sesOp[a.p_token];return{data:null};},
    ch_linea_publica:a=>{const v=(SRV.rows[a.p_key]||{}).value||{},hoy=fechaPA(Date.now());return{data:(v.lineas||[]).filter(l=>l.estado!=='cerrada'&&(l.fecha===hoy||l.estado==='corriendo')).map(l=>({id:l.id,letra:l.letra,nombre:l.nombre,estado:l.estado,personas:(l.personas||[]).filter(p=>!p.hasta&&p.personaId).map(p=>({id:p.personaId,nombre:p.nombre}))}))};},
    ch_linea_login:a=>{const v=(SRV.rows[a.p_key]||{}).value||{},l=(v.lineas||[]).find(x=>x.id===a.p_linea&&x.estado!=='cerrada'),per=SRV.personal.find(x=>x.id===a.p_persona&&x.activo);
      if(!l||!(l.personas||[]).some(p=>p.personaId===a.p_persona&&!p.hasta)||!per||normCed(per.cedula)!==normCed(a.p_cedula))return err('CEDULA','28000');
      const t='lt'+Math.random();SRV.sesLinea=SRV.sesLinea||{};SRV.sesLinea[t]={key:a.p_key,linea:a.p_linea,nombre:per.nombre};return{data:{token:t,nombre:per.nombre,linea:a.p_linea}};},
    ch_linea_estado:a=>{const se=(SRV.sesLinea||{})[a.p_token];if(!se)return err('SESION','28000');const l=((SRV.rows[se.key]||{}).value.lineas||[]).find(x=>x.id===se.linea);
      if(!l)return{data:{existe:false}};return{data:{existe:true,id:l.id,letra:l.letra,nombre:l.nombre,cliente:l.cliente,estado:l.estado,meta:l.meta,horas:l.horas,inicio:l.inicio,fin:l.fin,pallets:clone(l.pallets||[]),unidad:(l.unidad||((r0=>(r0.value.lineasTipo||[]).find(t=>t.id===l.tipoId))(SRV.rows[se.key])||{}).unidad)==='unidad'?'unidad':'pallet',paro:l.paroActivo||null,almuerzo:l.almuerzoActivo||null,paros:clone(l.paros||[]),almuerzos:clone(l.almuerzos||[]),personas:(l.personas||[]).filter(p=>!p.hasta).length,quien:se.nombre}};},
    ch_linea_pallet:a=>{const se=(SRV.sesLinea||{})[a.p_token];if(!se)return err('SESION','28000');const r=SRV.rows[se.key],l=(r.value.lineas||[]).find(x=>x.id===se.linea);
      if(!l)return err('LINEA');if(l.estado!=='corriendo')return err('LINEA_NO_CORRE');if(l.almuerzoActivo)return err('ALMUERZO');
      const uni=(l.unidad||((r.value.lineasTipo||[]).find(t=>t.id===l.tipoId)||{}).unidad)==='unidad';if(!a.p_delta||Math.abs(a.p_delta)>(uni?500:20))return err('DATOS');
      l.pallets=l.pallets||[];if(uni){if(a.p_delta>0)l.pallets.push([Date.now(),a.p_delta]);else l.pallets.pop();}else if(a.p_delta>0)for(let k=0;k<a.p_delta;k++)l.pallets.push(Date.now());else l.pallets.splice(Math.max(0,l.pallets.length+a.p_delta));r.version++;
      return fns.ch_linea_estado({p_token:a.p_token});},
    ch_linea_salir:a=>{delete (SRV.sesLinea||{})[a.p_token];return{data:null};},
    ch_marca_bodega:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');if(!['admin','supervisor'].includes(u.rol))return err('PERMISO','42501');const m=SRV.marcas.find(x=>x.id===a.p_id&&x.key===a.p_key);if(m)m.bodega=String(a.p_bodega||'').trim()||null;return{data:null};},
    ch_marca_cliente:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');if(!['admin','supervisor'].includes(u.rol))return err('PERMISO','42501');const m=SRV.marcas.find(x=>x.id===a.p_id&&x.key===a.p_key);if(m)m.cliente=String(a.p_cliente||'').trim().slice(0,80)||null;return{data:null};},
    ch_marcajes:a=>{if(!user(a.p_token))return err('SESION','28000');return{data:clone(SRV.marcas.filter(m=>m.key===a.p_key&&m.fecha>=a.p_desde&&m.fecha<=a.p_hasta).sort((x,y)=>Date.parse(x.ts)-Date.parse(y.ts)))};},
    ch_marcaje_admin:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');if(u.rol!=='admin')return err('PERMISO','42501');if(!String(a.p_motivo||'').trim())return err('MOTIVO');
      if(a.p_id==null){const per=SRV.personal.find(x=>x.key===a.p_key&&x.id===a.p_persona);if(!per)return err('PERSONA');
        const m={id:++SRV.marcaSeq,key:a.p_key,persona_id:per.id,nombre:per.nombre,fecha:a.p_fecha,tipo:a.p_tipo,puesto:a.p_puesto,ts:new Date(a.p_ts).toISOString(),por:u.username,anulado:false,motivo:a.p_motivo,corregido_por:u.username,corregido_en:new Date().toISOString()};SRV.marcas.push(m);return{data:m.id};}
      const m=SRV.marcas.find(x=>x.id===a.p_id&&x.key===a.p_key);if(!m)return{data:null};
      if(a.p_ts)m.ts=new Date(a.p_ts).toISOString();if(a.p_tipo)m.tipo=a.p_tipo;if(a.p_puesto)m.puesto=a.p_puesto;if(a.p_anulado!=null)m.anulado=a.p_anulado;
      Object.assign(m,{motivo:a.p_motivo,corregido_por:u.username,corregido_en:new Date().toISOString()});return{data:m.id};},
    ch_cambiar_puesto:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');if(!['admin','supervisor'].includes(u.rol))return err('PERMISO','42501');if(!/^[a-z][a-z0-9_]{0,29}$/.test(a.p_puesto||''))return err('PUESTO');
      let n=0;SRV.marcas.filter(m=>m.key===a.p_key&&m.persona_id===a.p_persona&&m.fecha===a.p_fecha&&!m.anulado&&m.puesto!==a.p_puesto).forEach(m=>{m.puesto=a.p_puesto;m.corregido_por=u.username;m.corregido_en=new Date().toISOString();m.motivo=(m.motivo?m.motivo+' · ':'')+(a.p_motivo||('Posición cambiada a '+a.p_puesto+' por '+u.username));n++;});return{data:n};},
    ch_uso:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');if(u.rol!=='admin')return err('PERMISO','42501');const r=SRV.rows[a.p_key]||{},hoy=fechaPA(Date.now());
      return{data:{dias:a.p_dias||30,bytes:JSON.stringify(r.value||{}).length,version:r.version||0,serie:[{dia:fechaPA(Date.now()-86400000),bytes:Math.round(JSON.stringify(r.value||{}).length*0.97),guardados:12},{dia:hoy,bytes:JSON.stringify(r.value||{}).length,guardados:7}],
        usuarios:SRV.users.filter(x=>x.activo!==false).map((x,i)=>({usuario:x.username,nombre:x.nombre,rol:x.rol,ultimoIngreso:new Date().toISOString(),ultimoGuardado:new Date().toISOString(),dias:3-i>0?3-i:1,g7:10+i,g:20+i,celular:i,tablet:1,pc:9})),
        marcajes:[...new Set(SRV.marcas.filter(m=>m.key===a.p_key&&!m.anulado).map(m=>m.fecha))].sort().map(f=>({dia:f,n:SRV.marcas.filter(m=>m.key===a.p_key&&!m.anulado&&m.fecha===f).length,auto:SRV.marcas.filter(m=>m.key===a.p_key&&m.fecha===f&&/Salida automática/.test(m.motivo||'')).length}))}};},
    ch_list_archivos:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');if(!['admin','supervisor'].includes(u.rol))return err('PERMISO','42501');
      return{data:Object.keys(SRV.rows).filter(k=>k.startsWith(a.p_key+'_arch_')).sort().map(k=>{const v=JSON.parse(SRV.rows[k].value);return{mes:k.slice(-7),bytes:SRV.rows[k].value.length,version:SRV.rows[k].version,turnos:v.turnos,lineas:v.lineas};})};},
    ch_get_archivo:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');if(!['admin','supervisor'].includes(u.rol))return err('PERMISO','42501');const r=SRV.rows[a.p_key+'_arch_'+a.p_mes];if(!r)return{data:null};const v=JSON.parse(r.value);if(u.rol!=='admin')delete v.costos;return{data:v};},
    ch_respaldo_crear:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');if(u.rol!=='admin')return err('PERMISO','42501');const r=SRV.rows[a.p_key];if(!r)return err('NO_EXISTE');SRV.respaldos=SRV.respaldos||[];SRV.respaldos.push({key:a.p_key,version:r.version,value:JSON.stringify(r.value),motivo:a.p_motivo});return{data:SRV.respaldos.length};},
    ch_save_archivo:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');if(u.rol!=='admin')return err('PERMISO','42501');if(!/^\d{4}-\d{2}$/.test(a.p_mes||''))return err('KEY');
      JSON.parse(a.p_value);if(!Object.keys(SRV.rows).some(k=>k.startsWith(a.p_key+'_arch_'))){SRV.respaldos=SRV.respaldos||[];SRV.respaldos.push({key:a.p_key,version:SRV.rows[a.p_key].version,value:JSON.stringify(SRV.rows[a.p_key].value),motivo:'Antes del primer archivo mensual'});}
      const k=a.p_key+'_arch_'+a.p_mes,r=SRV.rows[k];SRV.rows[k]={value:a.p_value,version:r?r.version+1:1};return{data:SRV.rows[k].version};},
    ch_check_pass:a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');return{data:['admin','supervisor'].includes(u.rol)&&u.pass===a.p_pass};},
    ch_disable_user:a=>{const u=user(a.p_token);if(a.p_id===u.id)return err('ULTIMO_ADMIN');SRV.users.find(x=>x.id===a.p_id).activo=false;return{data:null};},
  };
  // ═══ T13 · Seguridad (igual que 20261208_t13_seguridad.sql) ═══
  // Bloqueo de 15 min tras 5 fallos; los inicios de sesión devuelven {_error} en data
  SRV.intentos={};
  const bloq=cl=>{const i=SRV.intentos[cl];return i&&i.hasta>Date.now()?Math.ceil((i.hasta-Date.now())/60000):0;};
  const fallo=cl=>{const i=SRV.intentos[cl]||(SRV.intentos[cl]={f:0,ult:0,hasta:0});if(Date.now()-i.ult>15*60000||i.hasta){i.f=0;i.hasta=0;}i.f++;i.ult=Date.now();if(i.f>=5){i.hasta=Date.now()+15*60000;i.f=0;return 15;}return 0;};
  const okI=cl=>{delete SRV.intentos[cl];};
  const eB=m=>({data:{_error:'BLOQUEADO',_code:'28000',min:m}});
  const conBloqueo=(fn,clave,motivo)=>a=>{const cl=clave(a),m=bloq(cl);if(m)return eB(m);const r=fn(a);
    if(r.error&&r.error.message===motivo){const mm=fallo(cl);return mm?eB(mm):{data:{_error:motivo,_code:'28000'}};}if(!r.error)okI(cl);return r;};
  const cedCl=a=>'c:'+a.p_key+':'+a.p_persona;
  ['ch_marcar','ch_linea_login','ch_operador_login'].forEach(k=>{fns[k]=conBloqueo(fns[k],cedCl,'CEDULA');});
  const loginBase=fns.ch_login;
  fns.ch_login=conBloqueo(a=>{const r=loginBase(a);if(r.data){const u=SRV.users.find(x=>x.id===r.data.user.id);r.data.user.pin=!!u.pin;okI('p:'+u.username);}return r;},a=>'u:'+String(a.p_username||'').trim().toLowerCase(),'CREDENCIALES');
  const meBase=fns.ch_me;
  fns.ch_me=a=>{const r=meBase(a);if(r.data){r.data.pin=!!user(a.p_token).pin;}return r;};
  fns.ch_login_pin=a=>{const un=String(a.p_username||'').trim().toLowerCase(),m=Math.max(bloq('u:'+un),bloq('p:'+un));if(m)return eB(m);
    const u=SRV.users.find(x=>x.username===un&&x.activo);if(!u||!u.pin)return{data:{_error:'PIN_OFF',_code:'28000'}};
    if(u.pin!==a.p_pin){if(fallo('p:'+un)){u.pin=null;okI('p:'+un);return{data:{_error:'PIN_OFF',_code:'28000'}};}return{data:{_error:'PIN',_code:'28000'}};}
    okI('p:'+un);const t='tok'+Math.random();SRV.sessions[t]=u.id;localStorage.setItem('__mock_sess',JSON.stringify(SRV.sessions));
    return{data:{token:t,user:{id:u.id,username:u.username,nombre:u.nombre,rol:u.rol,pin:true}}};};
  fns.ch_pin_set=a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');if(!['admin','supervisor','responsable'].includes(u.rol))return err('PERMISO','42501');
    const cl='u:'+u.username,m=bloq(cl);if(m)return{data:{_error:'BLOQUEADO',_code:'P0001',min:m}};
    if(u.pass!==a.p_pass){const mm=fallo(cl);return{data:mm?{_error:'BLOQUEADO',_code:'P0001',min:mm}:{_error:'CLAVE',_code:'P0001'}};}okI(cl);
    if(!a.p_pin){u.pin=null;return{data:{pin:false}};}
    if(!/^[0-9]{4}$/.test(a.p_pin))return{data:{_error:'PIN_FORMATO',_code:'P0001'}};
    if(/^(.)\1{3}$/.test(a.p_pin)||'0123456789'.includes(a.p_pin)||'9876543210'.includes(a.p_pin))return{data:{_error:'PIN_FACIL',_code:'P0001'}};
    u.pin=a.p_pin;okI('p:'+u.username);return{data:{pin:true}};};
  // Supervisor y responsable: sin tarifas ni costos al leer; al guardar se repone lo guardado
  const TOP=['tarifasCliente','tarifasOrigen','proformas','cotizaciones','servicios'],CFG=['tarifaAG','tarifaOperador','tarifaSupervisor'],
    ARR={cargos:['costoDia'],lineasTipo:['costo'],lineas:['costo'],turnosHistorial:['costoPagado','costoProductivo','costoPerdido']};
  const sinCostos=v=>{const o=clone(v);TOP.forEach(k=>delete o[k]);if(o.config&&typeof o.config==='object')CFG.forEach(k=>delete o.config[k]);
    Object.entries(ARR).forEach(([k,c])=>{if(Array.isArray(o[k]))o[k].forEach(e=>{if(e&&typeof e==='object')c.forEach(f=>delete e[f]);});});return o;};
  const conCostos=(n,cur)=>{const o=clone(n);cur=cur||{};TOP.forEach(k=>{delete o[k];if(k in cur)o[k]=clone(cur[k]);});
    if(o.config&&typeof o.config==='object'){CFG.forEach(k=>{delete o.config[k];if(cur.config&&k in cur.config)o.config[k]=cur.config[k];});}
    Object.entries(ARR).forEach(([k,c])=>{if(!Array.isArray(o[k]))return;o[k].forEach(e=>{if(!e||typeof e!=='object')return;const m=(cur[k]||[]).find(x=>x&&x.id===e.id);c.forEach(f=>delete e[f]);
      if(m)c.forEach(f=>{if(f in m)e[f]=clone(m[f]);});else if(k==='lineas'&&e.tipoId){const t=(cur.lineasTipo||[]).find(x=>x.id===e.tipoId);e.costo=t&&t.costo!==undefined?clone(t.costo):null;}});});return o;};
  const noVe=u=>u&&['supervisor','responsable'].includes(u.rol);
  const getBase=fns.ch_get_state,saveBase=fns.ch_save_state;
  fns.ch_get_state=a=>{const r=getBase(a);if(r.data&&r.data.value&&noVe(user(a.p_token)))r.data.value=sinCostos(r.data.value);return r;};
  fns.ch_save_state=a=>{const u=user(a.p_token),r=SRV.rows[a.p_key];if(noVe(u)&&r&&r.version===a.p_version)a={...a,p_value:conCostos(a.p_value,r.value)};return saveBase(a);};
  SRV.sinCostos=sinCostos;
  // Edge Function push-marcaje simulada: deja registro de los pedidos
  SRV.push=[]; SRV.subs=[];
  fns.ch_push_subscribe=a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');if(!['admin','supervisor','responsable'].includes(u.rol))return err('PERMISO','42501');SRV.subs=SRV.subs.filter(x=>x.endpoint!==a.p_endpoint);SRV.subs.push({endpoint:a.p_endpoint,usuario_id:u.id,key:a.p_key});return{data:null};};
  SRV.prefs={}; SRV.eventos=new Set();
  fns.ch_avisos_get=a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');const uid=a.p_usuario||u.id;if(uid!==u.id&&u.rol!=='admin')return err('PERMISO','42501');return{data:SRV.prefs[a.p_key+'|'+uid]?clone(SRV.prefs[a.p_key+'|'+uid]):null};};
  fns.ch_avisos_set=a=>{const u=user(a.p_token);if(!u)return err('SESION','28000');const uid=a.p_usuario||u.id;if(uid!==u.id&&u.rol!=='admin')return err('PERMISO','42501');SRV.prefs[a.p_key+'|'+uid]=a.p_prefs;return{data:null};};
  fns.ch_push_unsubscribe=a=>{SRV.subs=SRV.subs.filter(x=>x.endpoint!==a.p_endpoint);return{data:null};};
  const functions={invoke:async(name,{body}={})=>{SRV.push.push({name,body});await new Promise(r=>setTimeout(r,5));
    if(body.accion==='clave')return{data:{publicKey:'BKfake'},error:null};
    const u=user(body.token);if(!u)return{data:null,error:{message:'SESION'}};
    if(body.accion==='marca'){if(u.rol!=='admin')return{data:null,error:{message:'PERMISO'}};const m=SRV.marcas.find(x=>x.id===body.marcaId);if(!m||m.push_enviado)return{data:{ok:true,enviados:0},error:null};m.push_enviado=true;return{data:{ok:true,enviados:SRV.subs.filter(x=>x.key===body.key).length},error:null};}
    if(body.accion==='evento'){if(SRV.eventos.has(body.key+'|'+body.ref))return{data:{ok:true,enviados:0,repetido:true},error:null};SRV.eventos.add(body.key+'|'+body.ref);return{data:{ok:true,enviados:1},error:null};}
    if(body.accion==='estado'){if(u.rol!=='admin')return{data:null,error:{message:'PERMISO'}};const por={};SRV.subs.filter(x=>x.key===body.key).forEach(x=>{por[x.usuario_id]=por[x.usuario_id]||{usuario_id:x.usuario_id,n:0};por[x.usuario_id].n++;});return{data:{ok:true,usuarios:Object.values(por)},error:null};}
    if(body.accion==='convocar'){const c=(SRV.convs||[]).find(x=>x.id===body.convId);if(!c)return{data:null,error:{message:'NO_EXISTE'}};const conApp=[];
      c.personas.filter(x=>x.estado==='pendiente'&&!x.notificado).forEach(x=>{if((SRV.subsPd||[]).some(y=>y.persona_id===x.id)){x.notificado=new Date().toISOString();conApp.push(x.id);}});return{data:{ok:true,enviados:conApp.length,conApp},error:null};}
    if(body.accion==='prueba'){const n=SRV.subs.filter(x=>x.usuario_id===u.id).length;return{data:body.espera?{ok:true,programado:body.espera,celulares:n}:{ok:true,enviados:n,celulares:n},error:null};}
    return{data:null,error:{message:'ACCION'}};}};
  window.supabase={createClient:()=>({functions,rpc:async(fn,args)=>{SRV.calls.push(fn);await new Promise(r=>setTimeout(r,5));
    if(SRV.offline)return{data:null,error:{message:'Failed to fetch',code:''}};
    if(!fns[fn])return err('no fn '+fn);return fns[fn](clone(args||{}));}})};
})();
