// Pruebas end-to-end de Control de Horas contra el simulador local
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const MOCK = fs.readFileSync(path.join(__dirname, 'mock_supabase.js'), 'utf8');
const BASE = 'http://localhost:8765/index.html';
const SHOTS = path.join(__dirname, 'shots'); fs.mkdirSync(SHOTS, { recursive: true });
let fails = 0;
// Navegación por el menú desplegable (línea gráfica común): abre el menú y elige la sección
// Menú por categorías: si el nombre es una fila del menú la toca; si es una pestaña, entra por su categoría y toca la pestaña
const irA = async (page, label) => {
  // T7: si es una pantalla dentro de una fila con pestañas (Catálogos, Indicadores, Convocatoria y candidatos, Reportes), se abre por su pestaña
  const enFila = await page.evaluate(l => { for (const c of CATS) { const x = tabsDe(c).find(t => t[1] === l && t[5]); if (x) { irTab(x[0]); return true; } } return false; }, label);
  if (enFila) return;
  await page.click('.dpw-burger');
  const it = page.locator(`.dpw-item:has-text("${label}")`).first();
  if (await it.count()) {   // si está dentro de un submenú cerrado, primero se despliega
    if (!(await it.isVisible())) await page.evaluate(l => { const b = [...document.querySelectorAll('.dpw-item')].find(x => x.textContent.includes(l)), sub = b && b.closest('.dpw-sub');
      if (sub && sub.hidden) document.querySelector('[aria-controls="' + sub.id + '"]').click(); }, label);
    await it.click(); return; }
  const key = await page.evaluate(l => { for (const c of CATS) { const x = tabsDe(c).find(t => t[1] === l); if (x) { DPW.cerrarMenu(); irTab(x[0]); return x[0]; } } return null; }, label);
  if (!key) throw new Error('No está en el menú: ' + label); };
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

async function newPage(browser, opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 420, height: 900 } });
  await ctx.addInitScript(() => { try { if (!sessionStorage.getItem('__tour')) ['u1', 'u2'].forEach(id => localStorage.setItem('ch_tutorial_' + id, 'visto')); } catch (e) {} });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_|net::/.test(m.text())) errors.push(m.text()); });
  await ctx.route('**/*', route => {
    const u = route.request().url();
    if (u.startsWith('http://localhost')) return route.continue();
    if (u.includes('supabase-js')) return route.fulfill({ contentType: 'application/javascript', body: MOCK });
    if (u.includes('xlsx')) return route.fulfill({ contentType: 'application/javascript', body: 'window.XLSX={utils:{book_new:()=>({s:[]}),aoa_to_sheet:a=>a,book_append_sheet:(w,s,n)=>w.s.push([n,s])},writeFile:(w,n)=>{window.__xlsx={w,n}}};' });
    if (/\.(png|jpg|svg)/.test(u)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: 'text/plain', body: '' });
  });
  return { ctx, page, errors };
}

(async () => {
  const browser = await chromium.launch();
  const { page, errors, ctx } = await newPage(browser);
  await page.goto(BASE);
  await page.waitForTimeout(400);
  ok(await page.isVisible('#loginScreen'), 'login visible al abrir');
  ok(await page.isVisible('#modoPrueba'), 'distintivo de MODO PRUEBA visible en local');

  // 1) clave incorrecta
  await page.fill('#loginUser', 'admin'); await page.fill('#loginPass', 'mala');
  await page.click('#loginBtn'); await page.waitForTimeout(300);
  ok((await page.textContent('#loginErr')).includes('incorrectos'), 'clave incorrecta rechazada');
  // admin/admin123 ya no existe
  await page.fill('#loginUser', 'admin'); await page.fill('#loginPass', 'admin123');
  await page.click('#loginBtn'); await page.waitForTimeout(300);
  ok(await page.isHidden('#appScreen'), 'admin/admin123 ya no da acceso');
  await page.screenshot({ path: SHOTS + '/01_login.png' });

  // 2) login correcto
  await page.fill('#loginUser', 'admin'); await page.fill('#loginPass', 'secreto1');
  await page.click('#loginBtn'); await page.waitForTimeout(600);
  ok(await page.isVisible('#appScreen'), 'login admin correcto');
  const disp = await page.textContent('#tDisp'), us = await page.textContent('#tUsadas'), lib = await page.textContent('#tLibres');
  console.log('   banner:', disp, us, lib);
  ok(disp === '24.0h', 'horas disponibles 24.0h (3 personas × 8h)');
  ok(Math.abs(parseFloat(us) - 4.7) < 0.15, 'horas usadas cuentan horas-persona (2h×2 + 0.67h ≈ 4.7h)');
  await page.screenshot({ path: SHOTS + '/02_turno.png', fullPage: true });

  // 3) motor de costos en histórico
  const eng = await page.evaluate(() => { const t = S.turnosHistorial; const a = engTurnoCerrado(t[0]), b = engTurnoCerrado(t[1]); return { a: [a.pagado, a.productivo, a.efic, a.usadas], b: [b.pagado, b.productivo, b.efic] }; });
  console.log('   motor:', JSON.stringify(eng));
  ok(Math.abs(eng.a[0] - 92.02) < 0.05, 'pagado turno martes = $92.02');
  ok(Math.abs(eng.a[1] - 66.07) < 0.05 && eng.a[2] === 72, 'productivo $66.07 · eficiencia 72% (antes daba ~47%)');
  ok(Math.abs(eng.b[0] - 40.13) < 0.05, 'sábado aplica recargo 1.5× ($40.13)');
  const persisted = await page.evaluate(() => Object.keys(persistable()));
  ok(!persisted.includes('usuarios') && !persisted.includes('editingId'), 'no se persisten usuarios ni campos de pantalla');

  // 4) Configuración → Usuarios (antes Insights): usuarios desde servidor
  await irA(page, 'Usuarios y accesos'); await page.waitForTimeout(500);
  const ins = await page.textContent('#insightsContent');
  ok(ins.includes('Admin Prueba') && ins.includes('@super'), 'lista de usuarios viene del servidor');
  ok(!/secreto/.test(await page.content()), 'ninguna clave aparece en la página');
  await page.screenshot({ path: SHOTS + '/03_insights.png', fullPage: true });
  // usuario con clave corta
  await page.evaluate(() => openModalUsuario());
  await page.fill('#uNombre', 'Nuevo'); await page.fill('#uUser', 'nuevo'); await page.fill('#uPass', '123');
  await page.evaluate(() => guardarUsuario()); await page.waitForTimeout(300);
  ok((await page.textContent('#toast')).includes('6 caracteres'), 'valida clave mínima de 6');
  await page.fill('#uPass', 'clave123'); await page.evaluate(() => guardarUsuario()); await page.waitForTimeout(400);
  ok(await page.evaluate(() => window.__SRV.users.some(u => u.username === 'nuevo')), 'crea usuario en servidor');
  await page.evaluate(() => hideModal('modalUsuario'));

  // 5) Concurrencia: otro usuario agrega un cliente mientras yo agrego otro
  await page.evaluate(() => { const r = window.__SRV.rows.ctrl_horas_test; r.value.clientes.push({ id: 'kX', nombre: 'Cliente de otro usuario' }); r.version++; });
  await page.evaluate(() => openModalCliente());
  await page.fill('#clNombre', 'Cliente mío'); await page.evaluate(() => guardarCliente()); await page.waitForTimeout(500);
  const cl = await page.evaluate(() => window.__SRV.rows.ctrl_horas_test.value.clientes.map(c => c.nombre));
  console.log('   clientes en servidor:', cl.join(' | '));
  ok(cl.includes('Cliente de otro usuario') && cl.includes('Cliente mío'), 'conflicto: se conservan los cambios de ambos usuarios');

  // 6) Concurrencia en el turno: otro supervisor cierra una tarea mientras yo inicio otra
  await page.evaluate(() => { const v = window.__SRV.rows.ctrl_horas_test; const a = v.value.tareasActivas.shift(); a.fin = Date.now(); a.durH = (a.fin - a.inicio) / 3600000; v.value.historial.push(a); v.version++; });
  await page.evaluate(async () => { S.tareasActivas.push({ id: 'nueva', tareaId: 't1', tarea: 'Descargue contenedor', clienteId: 'k1', cliente: 'CERNAC', colaboradores: [S.turno.equipo[0]], inicio: Date.now(), prod: 20, unidad: 'pallet' }); await save(); });
  const v = await page.evaluate(() => { const x = window.__SRV.rows.ctrl_horas_test.value; return { act: x.tareasActivas.map(t => t.id), hist: x.historial.map(t => t.id) }; });
  console.log('   activas:', v.act, 'historial:', v.hist);
  ok(v.act.join() === 'nueva' && v.hist.includes('act1'), 'cierre remoto + inicio local se integran sin perder nada');

  // 7) Sin conexión → respaldo local → se sincroniza al volver
  await page.evaluate(async () => { window.__SRV.offline = true; S.clientes.push({ id: 'kOff', nombre: 'Offline' }); await save(); });
  ok(await page.evaluate(async () => hayBk() && localStorage.getItem(BK_FLAG) === 'idb' && !localStorage.getItem(BK_KEY) && (await bkGet()).local.clientes.some(c => c.id === 'kOff')), 'sin conexión: guarda respaldo en el equipo (IndexedDB)');
  await page.evaluate(async () => { window.__SRV.offline = false; await reload(); });
  ok(await page.evaluate(async () => window.__SRV.rows.ctrl_horas_test.value.clientes.some(c => c.id === 'kOff') && !hayBk() && !(await bkGet())), 'al volver la conexión sube los cambios pendientes');
  // E1 · respaldo sin el tope de localStorage: 20 MB se guardan y se recuperan; la base se rearma exacta con una sola copia
  const e1 = await page.evaluate(async () => {
    const r = {}, grande = { relleno: 'x'.repeat(20 * 1048576), clientes: [{ id: 'a' }] }, base = { relleno: 'y', clientes: [{ id: 'a' }], quitado: 1 };
    r.guarda = await bkSet(7, base, grande); const b = await bkGet();
    r.recupera = !!b && b.ver === 7 && b.local.relleno.length === 20 * 1048576 && eqJ(b.base, base);
    const pk = bkEmpacar(7, base, grande); r.unaCopia = !('base' in pk) && Object.keys(pk.cambios).join() === 'relleno,quitado';
    await bkDel(); r.borra = !hayBk() && !(await bkGet());
    // un respaldo viejo (formato anterior en localStorage) se sigue leyendo
    localStorage.setItem(BK_KEY, JSON.stringify({ ver: 3, base: { a: 1 }, local: { a: 2 } })); const v = await bkGet(); r.viejo = v && v.ver === 3 && v.local.a === 2 && v.base.a === 1; await bkDel();
    return r; });
  ok(e1.guarda && e1.recupera && e1.unaCopia && e1.borra && e1.viejo, 'E1 · respaldo sin conexión en IndexedDB: 20 MB se guardan y recuperan, una sola copia completa, y se lee el formato viejo');

  // 8) Excel
  await page.evaluate(() => exportExcel(null));
  const x = await page.evaluate(() => window.__xlsx.w.s.map(s => s[0] + ':' + s[1].length));
  ok(x.length === 15, 'Excel con 15 hojas (T14 causas sin registrar, T15 costo por unidad): ' + x.join(', '));
  const rp = await page.evaluate(async () => {
    const r = {}; _rep = { id: 'asisGeneral', desde: '', hasta: '' };
    // T7: «Reportes» es una sola fila del menú; dentro, el catálogo por bloques con cada reporte (sin selector repetido)
    pintarMenu(); const sub = [...document.querySelectorAll('.dpw-gbtn')].find(b => /Reportes/.test(b.textContent));
    const filasRep = [...document.querySelectorAll('#dpwItems .dpw-item')].filter(b => /Reportes|Asistencia general|Detalle de tareas/.test(b.textContent));
    irTab('rep:tareas'); const box = document.getElementById('repBox');
    r.submenu = !!sub && filasRep.length === 1 && reportesVisibles().every(x => box.querySelector('.rep-cat').textContent.includes(nombreReporte(x))) && !box.querySelector('select[onchange*="rep:"]')
      && /Reportes › Detalle de tareas/.test(document.getElementById('catBar').textContent);
    r.filas = [...document.querySelectorAll('#dpwItems .dpw-item')].map(b => b.textContent);
    r.pantalla = !!box && /Detalle de tareas/.test(box.querySelector('.rep-tit').textContent) && box.querySelectorAll('.rep-tabla tbody tr').length > 0 && !box.querySelector('.rep-lista');
    irTab('rep:turnos'); r.cambia = /Resumen de turnos/.test(document.querySelector('.rep-tit').textContent) && navKey() === 'rep:turnos';
    await descargarReporte('turnos'); r.uno = window.__xlsx.w.s.length === 1 && window.__xlsx.w.s[0][0] === 'Resumen de turnos' && /^Resumen_de_turnos_/.test(window.__xlsx.n);
    await descargarReporte(''); r.todos = window.__xlsx.w.s.length === REPORTES.filter(x => x.id !== 'pago').length;
    // asistencia general y detallada por rango
    irTab('rep:asisGeneral'); await new Promise(res => setTimeout(res, 120));
    const T = tablasReporte(), G = T.asisGeneral || [[]];
    r.asisG = G[0].includes('Días trabajados') && G[G.length - 1][0] === 'TOTAL' && /Asistencia general/.test(document.querySelector('.rep-tit').textContent);
    irTab('rep:asisDetalle'); await new Promise(res => setTimeout(res, 50)); r.asisD = (T.asisDetalle || [[]])[0].includes('Salida a almuerzo') && /Asistencia detallada/.test(document.querySelector('.rep-tit').textContent);
    _rep.desde = '2000-01-01'; _rep.hasta = '2000-01-02'; pintarReportes(); await new Promise(res => setTimeout(res, 120)); r.rango = /Sin datos en estas fechas/.test(document.getElementById('repBox').innerHTML);
    _rep = { id: 'asisGeneral', desde: '', hasta: '' }; setNav('supervisor'); return r; });
  const t7 = await page.evaluate(async () => {
    const r = {}; setNav('supervisor'); pintarMenu(); const F = [...document.querySelectorAll('#dpwItems .dpw-item')].map(b => b.textContent.trim());
    r.n = F.length; r.filas = F;
    irFila('productividad', 'indicadores'); await new Promise(z => setTimeout(z, 80));
    const cb = document.getElementById('catBar'); r.ind = !cb.classList.contains('hidden') && /Indicadores › Productividad y costos/.test(cb.textContent) && ['Resumen', 'Por tarea', 'Por persona', 'Costos por cliente', 'Histórico de turnos'].every(t => [...cb.querySelectorAll('.cat-tab')].some(b => b.textContent.includes(t)));
    [...cb.querySelectorAll('.cat-tab')].find(b => /Por persona/.test(b.textContent)).click(); await new Promise(z => setTimeout(z, 80)); r.tab = navKey() === 'ins:prodPersonas' && document.querySelector('#catBar .cat-tab.on').textContent.includes('Por persona');
    irFila('config', 'catalogos'); await new Promise(z => setTimeout(z, 60)); r.cat = ['Tareas', 'Líneas', 'Clientes', 'Cargos'].every(t => [...document.querySelectorAll('#catBar .cat-tab')].some(b => b.textContent.trim() === t));
    setNav('supervisor'); r.turnoSinTitulo = document.getElementById('catBar').classList.contains('hidden'); return r; });
  ok(t7.n <= 16, 'T7 · menú del administrador con 16 filas o menos (' + t7.n + ': ' + t7.filas.join(' · ') + ')');
  ok(t7.ind && t7.tab && t7.cat && t7.turnoSinTitulo, 'T7 · Indicadores y Catálogos en una fila con pestañas y título «Grupo › Pantalla»; el Turno sin título');
  ok(rp.submenu, 'menú (T7): «Reportes» en una fila; dentro, el catálogo por bloques con cada reporte y el título «Grupo › Pantalla»');
  ok(rp.pantalla && rp.cambia, 'reportes: cada uno se abre desde el menú y se ve en pantalla (sin tarjetas), con filtro de fechas');
  ok(rp.uno && rp.todos && rp.rango, 'reportes: se descarga solo el que se ve o todos juntos; el rango de fechas filtra');
  ok(rp.asisG && rp.asisD, 'reportes: asistencia general (por persona, con total) y detallada (día por día) por rango de fechas');

  // T1 · Uso de la app (solo administrador)
  const uso = await page.evaluate(async () => {
    const r = {}; pintarMenu();
    r.menu = tabsDe(CATS.find(c => c.id === 'config')).some(x => x[0] === 'ins:uso');
    irTab('ins:uso'); await new Promise(res => setTimeout(res, 150));
    const box = document.getElementById('usoBox').innerHTML;
    r.bloques = /Espacio/.test(box) && /de 4 MB/.test(box) && /Qué pesa más/.test(box) && /Adopción/.test(box) && /Admin Prueba/.test(box) && /Calidad del registro/.test(box);
    r.sinCostos = !/\$\d/.test(box);
    await descargarUso(); r.excel = window.__xlsx.w.s.map(x => x[0]).join() === 'Espacio,Crecimiento,Adopción,Marcajes,Calidad';
    // el supervisor no la ve ni puede pedir los datos
    const SRV = window.__SRV, sup = SRV.users.find(x => x.rol === 'supervisor'), u = currentUser;
    SRV.sessions[SESSION.token] = sup.id; currentUser = { id: sup.id, nombre: sup.nombre, username: sup.username, rol: 'supervisor' };
    r.supMenu = !tabsDe(CATS.find(c => c.id === 'config')).some(x => x[0] === 'ins:uso');
    r.supRpc = await rpc('ch_uso', { p_token: SESSION.token, p_key: STATE_KEY, p_dias: 7 }).then(() => false, e => /PERMISO/.test(e.message));
    SRV.sessions[SESSION.token] = u.id; currentUser = u; pintarMenu(); setNav('supervisor'); return r; });
  ok(uso.menu && uso.bloques && uso.sinCostos && uso.excel, 'T1 · Uso de la app: espacio frente a 4 MB (qué pesa más y crecimiento), adopción por usuario, calidad del registro y Excel, sin costos');
  ok(uso.supMenu && uso.supRpc, 'T1 · Uso de la app: solo el administrador la ve y puede pedir los datos');

  // T2 · Compactar al cerrar: turno de referencia (15 personas, 40 tareas) con el formato de hoy contra el compacto
  const t2 = await page.evaluate(async () => {
    const r = {}, H = 3600000, f = fechaMenos(hoyStr(), 2), t0 = Date.parse(f + 'T08:00:00');
    const eq = Array.from({ length: 15 }, (_, i) => ({ id: 'rf' + i, nombre: 'Persona Referencia ' + i, cargo: i === 0 ? 'supervisor' : i % 4 ? 'operador' : 'ag', bodega: 'Bodega 1 CLP', cliente: '', marcaje: true,
      marcas: [{ id: 1000 + i, tipo: 'entrada', ts: t0, anulado: false }, { id: 2000 + i, tipo: 'salida_almuerzo', ts: t0 + 4 * H, anulado: false }, { id: 3000 + i, tipo: 'regreso_almuerzo', ts: t0 + 5 * H, anulado: false }, { id: 4000 + i, tipo: 'salida', ts: t0 + 9 * H, anulado: false }] }));
    const tc = S.tareasCat[0], hist = Array.from({ length: 40 }, (_, j) => { const ini = t0 + (j % 8) * H, fin = ini + 0.75 * H, cols = [eq[1 + j % 14], eq[1 + (j + 5) % 14]].map(c => JSON.parse(JSON.stringify(c))), cant = 10 + j;
      const rp = cant / 0.75; return { id: 'rh' + j, tareaId: tc.id, tarea: tc.nombre, clienteId: 'k1', cliente: 'CERNAC', bodega: 'Bodega 1 CLP', colaboradores: cols, inicio: ini, fin, cant, nota: '', durH: 0.75, realProd: rp, efic: tc.prod ? rp / tc.prod * 100 : null,
        sinProd: false, pctCumplimiento: null, isRutina: undefined, rutinaPasos: undefined, excel: actividadExcel(tc.id, 'k1'), prod: tc.prod, unidad: tc.unidad, lineaId: null, tdId: null, cantPend: false, cantPor: 'super', por: 'super', porFin: 'super' }; });
    const ref = { id: 'tRef', fecha: f, hora: '08:00', inicio: t0, fin: t0 + 9 * H, jornada: 'completa', hpPorPersona: 8, horasProd: 120, equipo: eq, historial: hist, estado: 'cerrado', justCausa: '', justNota: '',
      marcasAplicadas: Object.fromEntries(eq.flatMap(c => c.marcas.map(m => [m.id, 1]))), costoPagado: 1000, costoProductivo: 800, costoPerdido: 200 };
    const viejo = JSON.parse(JSON.stringify(ref)), nuevo = { ...JSON.parse(JSON.stringify(ref)), cmp: 1 }, b = o => new Blob([JSON.stringify(o)]).size;
    const comp = compactarTurno(nuevo); r.bytesViejo = b(viejo); r.bytesNuevo = b(comp); r.ahorro = Math.round((1 - r.bytesNuevo / r.bytesViejo) * 100);
    r.presupuesto = r.bytesNuevo <= r.bytesViejo * 0.5;
    r.sinCopias = comp.historial.every(h => h.colaboradores.every(c => typeof c === 'string') && !('realProd' in h) && !('efic' in h) && !('excel' in h) && !('lineaId' in h) && !('nota' in h)) && !('marcasAplicadas' in comp) && comp.equipo.every(c => c.marcas.every(m => Object.keys(m).join() === 'tipo,ts'));
    // en memoria se ve igual: mismos montos y reportes que con el formato viejo
    const gt = S.turnosHistorial, rep = () => { const R = construirReportes(null, { desde: f, hasta: f }); return JSON.stringify(R.filter(x => ['Detalle Tareas', 'Resumen Turnos', 'Costos por Colaborador', 'Eficiencia por Tarea'].includes(x.nombre)).map(x => x.filas)); };
    S.turnosHistorial = [...gt, viejo]; const rv = rep(), kv = engTurnoCerrado(viejo);
    const exp = expandirTurno(JSON.parse(JSON.stringify(comp))); S.turnosHistorial = [...gt, exp]; const rn = rep(), kn = engTurnoCerrado(exp);
    r.mismos = rv === rn && Math.abs(kv.pagado - kn.pagado) < 0.005 && Math.abs(kv.productivo - kn.productivo) < 0.005 && kv.usadas === kn.usadas;
    // estable: guardar → leer → guardar da lo mismo (no genera guardados de más)
    S.turnosHistorial = [...gt, nuevo]; const p1 = persistable(); applyRemote(p1); r.estable = eqJ(persistable(), p1) && p1.turnosHistorial.find(t => t.id === 'tRef').historial[0].colaboradores[0] === 'rf1';
    // lo cerrado antes de esta versión (sin marca) no se toca (eso es T3)
    S.turnosHistorial = [...gt, viejo]; r.viejoIntacto = eqJ(persistable().turnosHistorial.find(t => t.id === 'tRef'), viejo);
    S.turnosHistorial = gt; return r; });
  console.log('   T2 · turno de referencia:', t2.bytesViejo, 'bytes →', t2.bytesNuevo, 'bytes (−' + t2.ahorro + '%)');
  ok(t2.presupuesto && t2.sinCopias, 'T2 · compactar al cerrar: el turno de referencia (15 personas, 40 tareas) pesa la mitad o menos (ids, sin recalculables ni vacíos, marcas solo tipo y hora)');
  ok(t2.mismos && t2.estable && t2.viejoIntacto, 'T2 · compactar al cerrar: mismos montos y reportes; guardar y leer es estable; lo cerrado antes no se toca');
  // T3 · Compactar lo existente: respaldo, formato liviano y mismos totales al volver a leer
  const t3 = await page.evaluate(async () => {
    const SRV = window.__SRV, r = {}, V = turnosViejos(); r.hay = V.length;
    const antes = Object.fromEntries(V.map(t => [t.id, firmaTurno(t)])), rep = () => JSON.stringify(construirReportes(null, {}).filter(x => !/Líne|Paros|Insumos|Producción/.test(x.nombre)).map(x => x.filas)), rep0 = rep();
    const n0 = (SRV.respaldos || []).length, res = await compactarExistente();
    r.respaldo = (SRV.respaldos || []).length === n0 + 1 && /T3/.test(SRV.respaldos[SRV.respaldos.length - 1].motivo);
    const val = SRV.rows[STATE_KEY].value, mios = val.turnosHistorial.filter(t => antes[t.id]);
    r.compacto = mios.length === V.length && mios.every(t => t.cmp === 1 && !t.marcasAplicadas && (t.historial || []).every(h => h.realProd === undefined && (h.colaboradores || []).every(c => typeof c === 'string' || !c.marcas)));
    applyRemote(val); r.iguales = S.turnosHistorial.filter(t => antes[t.id]).every(t => firmaTurno(t) === antes[t.id]);
    r.reportes = rep() === rep0; r.menos = res.despues < res.antes; r.ya = turnosViejos().length === 0;
    r.bytes = res.antes + ' → ' + res.despues; return r; });
  console.log('   T3 · turnos de prueba compactados:', t3.bytes, 'bytes');
  ok(t3.hay > 0 && t3.respaldo && t3.compacto && t3.menos && t3.ya, 'T3 · compactar lo existente: respaldo en el servidor y turnos viejos al formato liviano');
  ok(t3.iguales && t3.reportes, 'T3 · compactar lo existente: cada turno da las mismas horas y montos, y los reportes no cambian');
  // T6 · Filtro de fechas único en Productividad y costos
  const t6 = await page.evaluate(async () => {
    const r = {}, hoy = hoyStr(), gt = S.turnosHistorial, base = gt[0];
    const mk = (id, f) => ({ ...JSON.parse(JSON.stringify(base)), id, fecha: f, inicio: Date.parse(f + 'T08:00:00'), fin: Date.parse(f + 'T17:00:00') });
    S.turnosHistorial = [...gt, mk('t6a', fechaMenos(hoy, 3)), mk('t6b', fechaMenos(hoy, 20)), mk('t6c', '2025-01-15')];
    const ids = () => turnosCerradosRango().map(t => t.id);
    ponRangoProd({ p: '7' }); r.siete = ids().includes('t6a') && !ids().includes('t6b') && !ids().includes('t6c');
    ponRangoProd({ p: '30' }); r.treinta = ids().includes('t6a') && ids().includes('t6b') && !ids().includes('t6c');
    ponRangoProd({ p: 'rango', desde: '2025-01-01', hasta: '2025-01-31' }); r.rango = ids().join() === 't6c';
    ponRangoProd({ p: 'todo' }); r.todo = ['t6a', 't6b', 't6c'].every(x => ids().includes(x));
    r.guarda = JSON.parse(localStorage.getItem('ch_prod_rango')).p === 'todo';
    ponRangoProd({ p: '7' });
    const sec = async k => { abrirSeccion(k); await new Promise(z => setTimeout(z, 80)); return document.getElementById('insightsContent'); };
    let el = await sec('resumen'); const nT = turnosCerradosRango().length;
    r.resumen = !!el.querySelector('.prod-filtro') && [...el.querySelectorAll('.stat-card')].some(c => /Turnos/.test(c.textContent) && c.querySelector('.stat-val').textContent.trim() === String(nT));
    r.secciones = true; for (const k of ['prodTareas', 'prodPersonas', 'costosCli', 'historico']) { el = await sec(k); if (!el.querySelector('.prod-filtro .chip.selected') || !/7 días/.test(el.querySelector('.prod-filtro .chip.selected').textContent)) r.secciones = false; }
    el = await sec('historico'); r.historico = /Sin turnos en este período|list-item/.test(el.innerHTML) && !el.innerHTML.includes(base.fecha + ' — ') === !enRangoProd(base.fecha);
    ponRangoProd({ p: 'rango', desde: '2025-01-01', hasta: '2025-01-31' }); el = await sec('historico'); r.histRango = el.innerHTML.includes('2025-01-15 — ');
    S.turnosHistorial = gt; ponRangoProd({ p: 'mes' }); setNav('supervisor'); return r; });
  ok(t6.siete && t6.treinta && t6.rango && t6.todo && t6.guarda, 'T6 · filtro de fechas: Hoy / 7 / 30 días / mes / rango / todo filtran los turnos y se recuerda en el equipo');
  ok(t6.resumen && t6.secciones, 'T6 · filtro de fechas: el mismo filtro en Resumen, Por tarea, Por persona, Costos por cliente e Histórico; el Resumen cuenta solo el período');
  ok(t6.histRango, 'T6 · filtro de fechas: el Histórico muestra los turnos del rango elegido');
  // T5 · Un solo rendimiento: horas ganadas ÷ horas-persona en tareas con estándar; % productivo para las horas
  const t5 = await page.evaluate(async () => {
    const r = {};
    const ta = { id: 'x5', tareaId: 'zz', tarea: 'Picking', prod: 60, cant: 120, inicio: 0, fin: 36e5, colaboradores: [{ id: 'a' }, { id: 'b' }] };
    r.ganadas = ganadasTarea(ta) === 2 && ganadasTarea({ ...ta, cantPend: true }) === null && ganadasTarea({ ...ta, prod: 0 }) === null;
    const k = { horasPersonaTarea: () => 4, per: {} }; const rd = rendimientoDe([{ k, hist: [ta] }]);
    r.rend = rd.pct === 50 && Math.abs(rd.ganadas - 2) < 1e-9 && rd.medidas === 4;
    r.prodPct = pctProductivo({ baseH: 8, extra: 2, usadas: 5, prodH: 3 }) === 50 && pctProductivo({ baseH: 0, extra: 0, usadas: 0 }) === null;
    ponRangoProd({ p: 'todo' });
    const sec = async x => { abrirSeccion(x); await new Promise(z => setTimeout(z, 80)); return document.getElementById('insightsContent').innerHTML; };
    const res = await sec('resumen'), pt = await sec('prodTareas'), pp = await sec('prodPersonas');
    r.textos = /Rendimiento/.test(res) && /% productivo/.test(res) && /horas ganadas/.test(res) && /Horas ganadas/.test(pt) && /Rendimiento/.test(pt) && /Rendimiento/.test(pp);
    r.sinEfic = ![res, pt, pp].some(h => />\s*Eficiencia\s*</.test(h));
    const R = construirReportes(null, {}); const ef = R.find(x => x.nombre === 'Eficiencia por Tarea');
    r.reporte = !!ef && ef.filas[0].includes('Horas ganadas') && ef.filas[0].includes('Rendimiento (%)');
    ponRangoProd({ p: 'mes' }); setNav('supervisor'); return r; });
  ok(t5.ganadas && t5.rend && t5.prodPct, 'T5 · rendimiento = horas ganadas ÷ horas-persona con estándar; % productivo = horas en tareas ÷ horas pagadas');
  ok(t5.textos && t5.sinEfic && t5.reporte, 'T5 · Resumen, Por tarea, Por persona y el reporte muestran Rendimiento y % productivo con su explicación (sin «Eficiencia»)');
  // T9 · Meta al asignar y % de cumplimiento al cerrar
  const t9 = await page.evaluate(async () => {
    const r = {}, T0 = S.turno, A0 = S.tareasActivas;
    r.texto = textoMeta(60, 'caja', 2, 4) === 'Meta 120 cajas/h · esperado 480 en 4 h para 2 personas' && textoMeta(0, 'caja', 2, 4) === '';
    S.turno = T0 || { id: 'tT9', fecha: hoyStr(), hora: '08:00', inicio: Date.now() - 2 * 36e5, jornada: 'completa', hpPorPersona: 8, equipo: [{ id: 'q1', nombre: 'Uno Prueba', cargo: 'operador' }, { id: 'q2', nombre: 'Dos Prueba', cargo: 'operador' }], tareasDia: [] };
    const eq = S.turno.equipo.slice(0, 2);
    _sel = new Set(eq.map(c => c.id)); abrirAsignar(); await new Promise(z => setTimeout(z, 50));
    const tc = S.tareasCat.find(t => t.prod > 0 && !t.sinProd);
    r.asignar = new RegExp('Meta ' + fmtCant(tc.prod * eq.length).replace('.', '\\.') + ' .*para ' + eq.length + ' personas').test(document.getElementById('asigTareas').textContent);
    hideModal('modalAsignar'); limpiarSel && limpiarSel();
    const ta = { id: 'taT9', tareaId: tc.id, tarea: tc.nombre, clienteId: 'x', cliente: 'X', colaboradores: eq, inicio: Date.now() - 36e5, prod: 60, unidad: 'caja', cantAcum: 102 };
    S.tareasActivas = [ta];
    prepCerrarTarea('taT9'); const box = () => document.getElementById('eficInfo'), pct = () => box().querySelector('.cumpl-pct');
    r.prefill = document.getElementById('cantEjec').value === '102' && pct() && pct().textContent === '85%' && /var\(--green\)/.test(pct().getAttribute('style'));
    const set = v => { const i = document.getElementById('cantEjec'); i.value = v; i.oninput(); };
    set(90); r.ambar = pct().textContent === '75%' && /var\(--amber\)/.test(pct().getAttribute('style'));
    set(60); r.rojo = pct().textContent === '50%' && /red/.test(pct().getAttribute('style'));
    selPersonaCierre(eq[0].id); await new Promise(z => setTimeout(z, 10)); r.uno = pct().textContent === '100%';
    const m = document.querySelector('#modalCerrarTarea .modal'); r.visible = box().getBoundingClientRect().bottom <= window.innerHeight || m.scrollHeight <= window.innerHeight;
    hideModal('modalCerrarTarea'); S.tareasActivas = A0; S.turno = T0; S.cerrandoId = null;
    return r; });
  ok(t9.texto && t9.asignar, 'T9 · al asignar: «Meta X u/h · esperado Y en Z h para N personas»');
  ok(t9.prefill && t9.ambar && t9.rojo, 'T9 · al cerrar: % de cumplimiento con color (≥85 verde, 70–84 ámbar, <70 rojo) y la cantidad contada ya puesta');
  ok(t9.uno, 'T9 · al cerrar solo una persona, el esperado es el de esa persona');
  // T10 · Banner con un primario y «Más»; Líneas sin tipos con botón
  const t10 = await page.evaluate(async () => {
    const r = {}; setNav('supervisor'); await new Promise(z => setTimeout(z, 50));
    const vis = el => !!el && el.offsetParent !== null, acc = document.querySelector('.turno-actions');
    r.primario = [...acc.querySelectorAll('button')].filter(vis).map(b => b.textContent.trim()).join('|') === '+ Tarea|Más' || /^(Toolbox\|)?\+ Tarea\|Más$/.test([...acc.querySelectorAll('button')].filter(vis).map(b => b.textContent.trim()).join('|'));
    r.oculto = !vis(document.querySelector('#turnoMas button[onclick="prepCerrarTurno()"]'));
    toggleMasTurno(); r.mas = ['Plan del día', 'Plantillas', 'Cerrar turno'].every(t => [...document.querySelectorAll('#turnoMas button')].some(b => vis(b) && b.textContent.trim() === t));
    toggleMasTurno(false);
    const LT = S.lineasTipo, L = S.lineas; S.lineasTipo = []; S.lineas = []; setNav('lineas'); await new Promise(z => setTimeout(z, 80));
    const b = [...document.querySelectorAll('#lineasList button, #viewLineas button')].find(x => /Crear tipo de línea/.test(x.textContent)); r.lineas = !!b;
    S.lineasTipo = LT; S.lineas = L; setNav('supervisor'); return r; });
  ok(t10.primario && t10.oculto && t10.mas, 'T10 · banner del turno: un solo botón principal (+ Tarea) y el resto en «Más»');
  ok(t10.lineas, 'T10 · Líneas sin tipos: botón «Crear tipo de línea»');
  // T11 · Tablas legibles: encabezados sin mayúsculas; Personal como tabla con búsqueda
  const t11 = await page.evaluate(async () => {
    const r = {}; irTab('ins:personal'); await new Promise(z => setTimeout(z, 150));
    const tb = document.getElementById('persTabla'); r.tabla = !!tb && ['Nombre', 'Puesto', 'Bodega', 'Estado', 'Hoy', 'Última asistencia'].every(t => [...tb.querySelectorAll('th')].some(th => th.textContent === t));
    const filas = () => [...tb.querySelectorAll('tr[data-q]')].filter(tr => tr.style.display !== 'none');
    const n0 = filas().length, uno = filas()[0].querySelector('td b').textContent;
    const inp = document.getElementById('persBuscar'); inp.value = uno; inp.dispatchEvent(new Event('input'));
    r.busca = n0 > 1 && filas().length >= 1 && filas().length < n0 && filas().every(tr => tr.dataset.q.includes(normTxt(uno)));
    inp.value = ''; inp.dispatchEvent(new Event('input')); r.limpia = filas().length === n0;
    setPersFiltro('todos'); r.filtro = filas().length >= n0; setPersFiltro('activos');
    r.minus = getComputedStyle(tb.querySelector('th')).textTransform === 'none' && getComputedStyle(document.querySelector('.sec-title')).textTransform === 'uppercase';
    setNav('supervisor'); return r; });
  ok(t11.tabla && t11.busca && t11.limpia && t11.filtro, 'T11 · Personal como tabla con búsqueda y filtros (puesto, bodega, estado, hoy, última asistencia)');
  ok(t11.minus, 'T11 · mayúsculas solo en los títulos: los encabezados de las tablas van en minúscula');

  // E2 · Archivo mensual
  const e2 = await page.evaluate(async () => {
    const r = {}, SRV = window.__SRV, H = 3600000, hoy = hoyStr(), mesAnt = fechaMenos(hoy.slice(0, 8) + '01', 1).slice(0, 7), d1 = mesAnt + '-10', d2 = mesAnt + '-11';
    const gt = S.turnosHistorial, gl = S.lineas, t0 = Date.parse(d1 + 'T08:00:00');
    const tv = (id, f) => ({ id, fecha: f, hora: '08:00', inicio: Date.parse(f + 'T08:00:00'), fin: Date.parse(f + 'T17:00:00'), estado: 'cerrado', equipo: [{ id: 'c1', nombre: 'Juan Pérez', cargo: 'operador' }],
      historial: [{ id: id + 'h', tareaId: 't1', tarea: 'Descargue contenedor', clienteId: 'k1', cliente: 'CERNAC', colaboradores: [{ id: 'c1', nombre: 'Juan Pérez', cargo: 'operador' }], inicio: Date.parse(f + 'T09:00:00'), fin: Date.parse(f + 'T12:00:00'), durH: 3, cant: 40, prod: 20, unidad: 'pallet' }] });
    S.turnosHistorial = [...gt, tv('arT1', d1), tv('arT2', d2)];
    S.lineas = [...gl, { id: 'arL1', fecha: d1, tipoId: 'tx', nombre: 'Línea X', cliente: 'CERNAC', meta: 10, horas: 8, letra: 'A', estado: 'cerrada', inicio: t0, fin: t0 + 8 * H, pallets: Array.from({ length: 9 }, (_, i) => t0 + i * 60000), personas: [] }];
    await save();
    const tot = () => { const R = construirReportes(null, { desde: mesAnt + '-01', hasta: mesAnt + '-31' }); return JSON.stringify(R.filter(x => ['Resumen Turnos', 'Líneas de producción', 'Producción diaria'].includes(x.nombre)).map(x => [x.filas[0], ...x.filas.slice(1).map(f => JSON.stringify(f)).sort()])); };
    const nPrev = gt.filter(t => (t.fecha || '').startsWith(mesAnt)).length, r0 = (SRV.respaldos || []).length;   // T3 ya pudo dejar un respaldo
    const antes = tot(), bytesAntes = JSON.stringify(SRV.rows[STATE_KEY].value).length; await listarArchivos();
    r.candidatos = Object.keys(candidatosArchivo()).includes(mesAnt);   // puede haber meses más viejos en los datos de prueba
    const res = await archivarMeses(true);
    const row = SRV.rows[STATE_KEY + '_arch_' + mesAnt], v = row && JSON.parse(row.value);
    r.archiva = res.meses.some(x => x.mes === mesAnt) && v && v.fmt === 'gz' && v.turnos === nPrev + 2 && v.lineas === 1 + gl.filter(l => l.estado === 'cerrada' && (l.fecha || '').startsWith(mesAnt)).length;
    r.respaldo = (SRV.respaldos || []).length === r0 + 1;
    const val = SRV.rows[STATE_KEY].value; r.liviana = !val.turnosHistorial.some(t => t.fecha.startsWith(mesAnt)) && !val.lineas.some(l => l.id === 'arL1') && JSON.stringify(val).length < bytesAntes;
    r.mismos = tot() === antes;   // en memoria sigue viéndose igual
    // un equipo que entra después: lo archivado no está hasta que un reporte pide esas fechas
    delete S._arch; applyRemote(SRV.rows[STATE_KEY].value); r.noEsta = !S.turnosHistorial.some(t => t.id === 'arT1');
    _rep = { id: 'turnos', desde: mesAnt + '-01', hasta: mesAnt + '-28' }; await listarArchivos(); irTab('rep:turnos');
    r.cargando = /Cargando meses archivados/.test(document.getElementById('repBox').innerHTML);
    await new Promise(res => setTimeout(res, 400)); r.cargado = S.turnosHistorial.some(t => t.id === 'arT1' && t._arch === mesAnt) && !/Cargando meses archivados/.test(document.getElementById('repBox').innerHTML);
    r.mismosDespues = tot() === antes;
    // al guardar, lo archivado no vuelve a la llave principal
    await save(); r.noVuelve = !SRV.rows[STATE_KEY].value.turnosHistorial.some(t => t.id === 'arT1');
    // segundo archivo del mismo mes: se integra sin repetir y no hace otro respaldo
    S.turnosHistorial.push(tv('arT3', d2)); await archivarMeses(true); const v2 = JSON.parse(SRV.rows[STATE_KEY + '_arch_' + mesAnt].value);
    r.integra = v2.turnos === nPrev + 3 && (SRV.respaldos || []).length === r0 + 1;
    // limpieza
    Object.keys(SRV.rows).filter(k => k.includes('_arch_')).forEach(k => delete SRV.rows[k]); SRV.respaldos = []; delete S._arch; _archLista = [];
    S.turnosHistorial = gt; S.lineas = gl; await save(); _rep = { id: 'asisGeneral', desde: '', hasta: '' }; setNav('supervisor'); return r; });
  ok(e2.candidatos && e2.archiva && e2.respaldo && e2.liviana, 'E2 · archivo mensual: los meses anteriores se mueven comprimidos a su llave, con respaldo previo, y la llave principal queda más liviana');
  ok(e2.mismos && e2.noEsta && e2.cargando && e2.cargado && e2.mismosDespues && e2.noVuelve && e2.integra, 'E2 · archivo mensual: los reportes cargan el mes al pedir esas fechas con los mismos totales; lo archivado no vuelve a la llave principal');

  // 9) Configuración con tarifas
  await irA(page, 'Horario y recargos'); await page.evaluate(() => openConfig()); await page.waitForTimeout(200);
  ok(await page.evaluate(() => !document.getElementById('cfgTarOp') && /Ir a Cargos/.test(document.getElementById('modalConfig').innerHTML)), 'configuración: las tarifas se movieron a «Cargos»');
  await page.evaluate(() => hideModal('modalConfig'));
  await page.evaluate(() => { pintarMenu(); if (![...document.querySelectorAll('#dpwItems .dpw-item')].some(b => /^Catálogos/.test(b.textContent.trim())) || !tabsDe(CATS.find(c => c.id === 'config')).some(x => x[0] === 'ins:cargos' && x[5] === 'catalogos')) throw new Error('Cargos no está en Catálogos'); irTab('ins:cargos'); }); await page.waitForTimeout(200);
  const cg = await page.evaluate(async () => {
    const r = {}, it = id => document.querySelector('.cg-item[data-id="' + id + '"]');
    r.lista = ['operador', 'ag', 'supervisor', 'linea', 'responsable'].every(id => !!it(id)) && !it('operador').querySelector('.btn-red');
    openModalCargo('operador'); document.getElementById('cgCosto').value = '60'; await guardarCargo();
    openModalCargo(); document.getElementById('cgNombre').value = 'Verificador'; document.getElementById('cgCosto').value = '40'; await guardarCargo();
    await new Promise(res => setTimeout(res, 200));
    const v = window.__SRV.rows.ctrl_horas_test.value;
    r.guarda = v.config.tarifaOperador === 60 && (v.cargos || []).some(c => c.id === 'verificador' && c.costoDia === 40 && c.nombre === 'Verificador') && !!it('verificador');
    r.puesto = PUESTOS.verificador === 'Verificador' && Math.abs(costoCargo('verificador').dia - 42.8) < 0.01;
    openModalPersona(); r.chip = /Verificador/.test(document.getElementById('pePuestos').innerHTML); hideModal('modalPersona');
    const antes = S.cargos.length; openModalCargo(); document.getElementById('cgNombre').value = 'verificador'; await guardarCargo(); r.dup = S.cargos.length === antes; hideModal('modalCargo');
    renderInsights(); return r; });
  ok(cg.lista && cg.guarda, 'cargos: los cinco de siempre con su costo por día; se agrega uno nuevo («Verificador») y se guarda');
  ok(cg.puesto && cg.chip && cg.dup, 'cargos: el cargo nuevo sale al dar de alta personal y en el costo (día × carga); no se repiten nombres');
  ok(await page.evaluate(() => Math.abs(costoCargo('operador').dia - 64.2) < 0.01), 'nueva tarifa aplica al cálculo ($60 × 1.07)');

  // 9b) Homologación con el Excel de ventas: solo actividades con costo por hora; tareas genéricas + nombre por cliente
  const AOA = [['MAESTRO TARIFAS 2026'], [],
    ['', 'ACTIVIDAD', 'TARIFA', 'CLIENTE', 'ORDEN ', 'COSTE HORA', 'Prod Obj T1', 'Prod Obj T2', 'Prod Obj T3', 'Prod Obj T4', 'CATEGORIA', 'TIPO ACTIVIDAD', 'SUB-ACTIVIDAD', 'COSTE UNIDAD', 'CENTRO'],
    ['', 'DESCARGA DE CONTENEDOR', 108, 'CERNAC', 1, 6.69, '', '', '', '', 'PAYROLL', 'DOOR LOGISTIC', 'MANIP', 0, 'CLP'],
    ['', 'DESCARGA DE CONTENEDOR', 999, 'CERNAC', 2, 6.69, '', '', '', '', 'PAYROLL', 'DOOR LOGISTIC', 'MANIP', 0, 'CLP'],
    ['', 'PICKING DE MERCANCIA', 0, 'CERNAC', 3, 6.69, '', '', '', '', 'PAYROLL', 'DOOR LOGISTIC', 'MANIP', '', ''],
    ['', 'PICKING (ALICORP)', 0.9, 'ALICORP', 4, 6.69, '', '', '', '', 'PAYROLL', 'DOOR LOGISTIC', 'MANIP', '', ''],
    ['', 'TRANSPORTE 1X40', 160, 'CERNAC', 5, 0, 0, 0, 0, 0, 'TRANSPORTES ', 'TRANSPORTES ', 'TRANSPORTES', 150, 'CLP'],
    ['', 'VAS TRASIEGO DE 6 PACK', 10, 'Otro Cliente', 6, 6.69, '', '', '', '', 'OVAS', 'DOOR LOGISTIC', 'MANIP', '', ''],
    ['', '', '', '', '', '']];
  await page.evaluate(aoa => prepImportMaestro(parseMaestroAOA(aoa), 'prueba.xlsx'), AOA); await page.waitForTimeout(200);
  const sug = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#maestroPrev .mVinc')].map(s => [s.dataset.k, s.value])));
  ok(Object.keys(sug).length === 4 && !('transporte 1x40|cernac' in sug), 'Excel: solo actividades con costo por hora (transporte queda fuera)');
  ok(sug['descarga de contenedor|cernac'] === 't1' && sug['picking de mercancia|cernac'] === 't2' && sug['picking alicorp|alicorp'] === 't2', 'Excel: sugiere la tarea genérica para cada cliente');
  ok(sug['vas trasiego de 6 pack|otro cliente'] === 'nueva', 'Excel: sin tarea parecida propone crear una genérica');
  await page.evaluate(() => aplicarImportMaestro()); await page.waitForTimeout(300);
  const st = await page.evaluate(() => ({ n: S.maestro.length, t2: S.tareasCat.find(t => t.id === 't2').excel, cli: S.clientes.map(c => c.nombre),
    nueva: S.tareasCat.find(t => t.nombre === 'Vas trasiego de 6 pack'), dup: S.tareasCat.filter(t => /picking/i.test(t.nombre)).length }));
  ok(st.n === 4 && Object.keys(st.t2).length === 2, 'Excel: una tarea genérica sirve a dos clientes con su propio nombre');
  ok(st.dup === 1, 'Excel: no duplica tareas por cliente');
  ok(st.nueva && st.cli.includes('Otro Cliente') && st.cli.filter(c => /cernac/i.test(c)).length === 1, 'Excel: crea la tarea genérica y solo los clientes que faltan');
  await page.evaluate(() => { S.tareasActivas.push({ id: 'actM', tareaId: 't2', tarea: 'Picking', clienteId: 'k2', cliente: 'Alicorp', colaboradores: [S.turno.equipo[0], S.turno.equipo[1]], inicio: Date.now() - 3600000, prod: 60, unidad: 'caja' });
    prepCerrarTarea('actM'); S._cerrandoPersonaId = 'todos'; document.getElementById('cantEjec').value = '100'; return confirmarCierre(); }); await page.waitForTimeout(300);
  const h = await page.evaluate(() => { const x = S.historial.find(h => h.tareaId === 't2' && h.cant === 100); return { ex: x.excel, hp: engVivo().horasPersonaTarea(x) }; });
  ok(h.ex && h.ex.actividad === 'PICKING (ALICORP)' && h.ex.categoria === 'PAYROLL', 'al cerrar, la tarea guarda su nombre en el Excel según el cliente');
  ok(Math.abs(h.hp - 2) < 0.02, 'horas-persona de la tarea: 1 h × 2 personas = 2 h');
  await page.evaluate(aoa => prepImportMaestro(parseMaestroAOA(aoa), 'prueba2.xlsx'), AOA); await page.waitForTimeout(200);
  ok(await page.evaluate(() => document.querySelector('#maestroPrev .mVinc[data-k="picking alicorp|alicorp"]').value === 't2'), 'reimportar conserva la homologación');
  await page.evaluate(() => { document.querySelector('#maestroPrev .mVinc[data-k="picking de mercancia|cernac"]').value = 't1'; return aplicarImportMaestro(); }); await page.waitForTimeout(200);
  ok(await page.evaluate(() => Object.keys(S.tareasCat.find(t => t.id === 't1').excel).length === 1), 'no permite dos actividades del mismo cliente en una tarea');
  ok(await page.evaluate(() => window.__SRV.rows.ctrl_horas_test.value.maestro.length === 4), 'homologación se guarda en el servidor');

  // 9c) Tablero por persona: cambiar de tarea cierra la anterior; cantidades pendientes; 4 grupos de tiempo
  await page.evaluate(() => hideModal('modalMaestro'));
  await irA(page, 'Turno'); await page.waitForTimeout(200);
  const tb = await page.evaluate(async () => {
    cerrarActividad(S.turno.equipo.map(c => c.id), Date.now()); S.historial.forEach(h => h.cantPend = false);
    await asignarTarea(['c1', 'c2'], 't1', 'k1', 0);
    const a = S.tareasActivas.find(t => t.tareaId === 't1');
    await sumarCant(a.id, 5); await sumarCant(a.id, 5);
    const r = { grupo: a.colaboradores.length, por: a.por };
    await asignarTarea(['c1'], 't2', 'k2', 0);                       // c1 cambia: sale del grupo
    r.parcial = !!S.historial.find(h => h.tareaId === 't1' && h.parcial && h.colaboradores[0].id === 'c1');
    r.sigue = S.tareasActivas.find(t => t.tareaId === 't1').colaboradores.map(c => c.id).join();
    await pausar(['c2'], 'bano', 0);                                 // c2 a pausa: termina t1 con la cantidad contada
    const t1 = S.historial.filter(h => h.tareaId === 't1' && !h.parcial).pop();
    r.cantT1 = t1.cant; r.pendT1 = !!t1.cantPend;
    r.pausa = (actDe('c2') || {}).causa;
    await liberar(['c1']);                                           // Picking sin contar → pendiente
    r.pide = !document.getElementById('modalCantidad').classList.contains('hidden'); hideModal('modalCantidad');
    r.pend = pendientes().map(h => h.tareaId).join();
    r.cards = document.querySelectorAll('#equipoList .pc').length;
    r.libre = !!document.querySelector('#equipoList .pc.st-libre');
    return r;
  });
  ok(tb.grupo === 2 && tb.por === 'admin', 'tablero: asigna una tarea a 2 personas a la vez (registrado por)');
  ok(tb.parcial && tb.sigue === 'c2', 'tablero: asignar otra tarea saca a la persona del grupo y registra sus horas');
  ok(tb.cantT1 === 10 && !tb.pendT1, 'tablero: el contador de la tarjeta queda como cantidad al terminar');
  ok(tb.pausa === 'bano', 'tablero: pausa de un toque (baño) cierra la tarea anterior');
  ok(tb.pend === 't2' && tb.pide, 'tablero: al terminar sin cantidad la pide de inmediato y, si no se pone, queda pendiente');
  ok(tb.cards === 3 && tb.libre, 'tablero: una tarjeta por persona; libre en rojo');
  const sinAct = await page.evaluate(async () => { const n = S.historial.length; await liberar(['c3']); return { n: S.historial.length === n, msg: document.getElementById('toast').textContent }; });
  ok(sinAct.n && /No hay ninguna tarea/.test(sinAct.msg), 'terminar sin tarea en curso avisa y no registra nada');
  ok(await page.evaluate(() => { _sel = new Set(['c3']); pintarSel(); const d = document.getElementById('tbTerminar').disabled; limpiarSel(); return d; }), 'botón Terminar tarea desactivado si nadie seleccionado tiene tarea');
  await page.evaluate(async () => { await liberar(S.turno.equipo.map(c => c.id)); });
  await page.evaluate(() => prepCerrarTurno()); await page.waitForTimeout(200);
  ok(await page.isVisible('#modalCantidad') && await page.isHidden('#modalCerrarTurno'), 'no deja cerrar el turno con cantidades pendientes');
  await page.fill('#cantValor', '40'); await page.evaluate(() => guardarCantidad()); await page.waitForTimeout(200);
  const pk = await page.evaluate(() => { const h = S.historial.filter(h => h.tareaId === 't2').pop(); return { p: pendientes().length, cant: h.cant, efic: h.efic != null }; });
  ok(pk.p === 0 && pk.cant === 40 && pk.efic, 'cantidad pendiente completada calcula productividad');
  const H = 3600000, b = Date.parse('2026-10-20T13:00:00Z');
  const tg = await page.evaluate(({ H, b }) => {
    const c = S.colaboradores[0], T = (id, tareaId, ini, dur, extra) => ({ id, tareaId, tarea: id, colaboradores: [c], inicio: b + ini * H, fin: b + (ini + dur) * H, durH: dur, ...extra });
    const k = calcTurno({ fecha: '2026-10-20', inicio: b, fin: b + 9 * H, equipo: [c], hpPorPersona: 8 },
      [T('p', 't1', 0, 4), T('s', 't3', 4, 1), T('ba', '_bano', 5, .5, { isEspecial: true, causa: 'bano' }), T('al', '_almuerzo', 6, 1, { tarea: 'Almuerzo', isEspecial: true })], [], b + 9 * H);
    const r = k.per[c.id].rate;
    return { prod: k.prodH, apoyo: k.apoyoH, np: k.noprodH, sin: k.libres, okProd: Math.abs(k.productivo - r * 5) < .01, okNP: Math.abs(k.perdidoNP - r * .5) < .01, okSin: Math.abs(k.perdidoSinReg - r * 2.5) < .01 };
  }, { H, b });
  ok(tg.prod === 4 && tg.apoyo === 1 && tg.np === .5 && Math.abs(tg.sin - 2.5) < 1e-9, 'tiempos: 4 h productivas · 1 h apoyo · 0.5 h baño · 2.5 h sin registrar (almuerzo fuera)');
  ok(tg.okProd && tg.okNP && tg.okSin, 'tiempos: costo trabajado 5 h · perdido por pausas 0.5 h · sin registrar 2.5 h');
  ok(await page.evaluate(() => { const k = engVivo(); return k.baseH <= 3 * 3 + 0.1 && k.baseH > 8; }), 'turno en curso: la base son las horas transcurridas (3 h × 3), no la jornada completa');

  // 9d) Avisos y app instalable
  const av = await page.evaluate(() => { const f0 = S.turno.fecha; S.turno.fecha = '2026-10-20';   // fecha pasada: la hora de inicio no limita el aviso
    _avisados.clear(); _avisosApp = []; pintarAvisosApp(); const ok15 = (revisarAlertas(), [..._avisados].some(k => k.startsWith('libre|'))); S.config.alertaLibreMin = 0.001; revisarAlertas(); S.config.alertaLibreMin = 15; S.turno.fecha = f0; if (ok15) return {}; return { libre: [..._avisados].some(k => k.startsWith('libre|')), toast: document.getElementById('avisosApp').textContent }; });
  ok(av.libre && /sin tarea/i.test(av.toast), 'aviso: persona sin tarea pasado el umbral (y no antes)');
  const _rep = await page.evaluate(() => { revisarAlertas(); const a = new Set(_avisados); revisarAlertas(); return [..._avisados].filter(k => !a.has(k)); });
  ok(_rep.length === 0, 'aviso: no se repite el mismo aviso');
  const acc = await page.evaluate(async () => {
    const r = { tarjeta: document.querySelectorAll('#avisosApp .aviso-card').length > 0 };
    const pid = _avisosApp.find(a => a.data && a.data.accion === 'libre').data.pid;
    _avisosApp = _avisosApp.filter(a => !(a.data && a.data.accion === 'libre' && a.data.pid !== pid)); pintarAvisosApp();
    tocarAviso(_avisosVista.findIndex(v => v.data.accion === 'libre')); r.causa = !document.getElementById('modalCausaLibre').classList.contains('hidden'); await elegirCausaLibre('SIN'); r.asignar = r.causa && !document.getElementById('modalAsignar').classList.contains('hidden') && _sel.has(pid) && _sel.size === 1;
    hideModal('modalAsignar'); limpiarSel();
    // Notificación tocada con la app abierta: el service worker manda un mensaje
    S.historial.push({ id: 'pendX', tareaId: 't1', tarea: 'Descargue contenedor', cliente: 'CERNAC', colaboradores: [S.turno.equipo[0]], inicio: Date.now() - 3600000, fin: Date.now(), durH: 1, cant: 0, cantPend: true, prod: 20, unidad: 'pallet' });
    navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { tipo: 'aviso', data: { accion: 'pend' } } }));
    await new Promise(res => setTimeout(res, 100));
    r.cantidad = !document.getElementById('modalCantidad').classList.contains('hidden') && _cantRef && _cantRef.id === 'pendX';
    hideModal('modalCantidad'); S.historial = S.historial.filter(h => h.id !== 'pendX');
    // Al asignarle tarea, la tarjeta del aviso desaparece sola
    await asignarTarea([pid], 't1', 'k1', 0); revisarAlertas();
    r.limpia = !_avisosApp.some(a => a.data && a.data.pid === pid && a.data.accion === 'libre');
    await liberar([pid]); hideModal('modalCantidad'); S.historial.forEach(h => h.cantPend = false);
    return r; });
  ok(acc.tarjeta, 'aviso: aparece como tarjeta en la app');
  const grp = await page.evaluate(() => { _avisosApp = S.turno.equipo.map(c => ({ key: 'libre|' + c.id + '|0', titulo: 'Sin tarea asignada', cuerpo: '', data: { accion: 'libre', pid: c.id, desde: 0 } })); pintarAvisosApp();
    const n = document.querySelectorAll('#avisosApp .aviso-card').length; tocarAviso(0); elegirCausaLibre('SIN'); const r = { n, sel: _sel.size, quedan: _avisosApp.length }; hideModal('modalAsignar'); limpiarSel(); return r; });
  ok(grp.n === 1 && grp.sel === 3 && grp.quedan === 0, 'aviso: varias personas sin tarea en una sola tarjeta que las asigna juntas');
  ok(acc.asignar, 'aviso «sin tarea»: al tocarlo abre Asignar con esa persona');
  ok(acc.cantidad, 'notificación «cantidades pendientes»: al tocarla abre la cantidad');
  ok(acc.limpia, 'aviso: la tarjeta se quita sola cuando se resuelve');
  ok(await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())), 'app instalable: service worker registrado');
  ok(await page.evaluate(async () => (await (await fetch('manifest.webmanifest')).json()).icons.length >= 2), 'app instalable: manifest con íconos');
  await page.evaluate(() => exportExcel(null));
  const x2 = await page.evaluate(() => window.__xlsx.w.s.slice(-15).map(s => s[1][0]));
  ok(x2[0].includes('Tipo de tiempo') && x2[1].includes('Horas sin registrar') && x2.some((h, i) => i > 1 && h.includes('% productivo')), 'Excel: columnas de tiempos y nombre en Excel');

  // Marcajes de apoyo para las pruebas de líneas (personas temporales que se quitan al terminar)
  await page.evaluate(() => {
    window.mkTmp = (id, nombre, puesto, tipo = 'entrada', hace = 0) => { const SRV = window.__SRV;
      if (!SRV.personal.some(x => x.id === id)) SRV.personal.push({ key: STATE_KEY, id, nombre, cedula: 'X' + id, puesto_def: puesto, activo: true });
      SRV.marcas.push({ id: ++SRV.marcaSeq, key: STATE_KEY, persona_id: id, nombre, fecha: hoyStr(), tipo, puesto, ts: new Date(Date.now() - hace).toISOString(), por: 'admin', anulado: false }); };
    window.limpiarTmp = async () => { const SRV = window.__SRV; SRV.personal = SRV.personal.filter(x => !x.id.startsWith('tmp_')); SRV.marcas = SRV.marcas.filter(x => !x.persona_id.startsWith('tmp_')); await cargarPersonal(); await cargarMarcas(); };
  });
  // 9e) Líneas de producción (módulo propio): no dependen del turno; cuadrilla escrita (paletizan + apoyo); cualquier día
  const ln = await page.evaluate(async () => {
    const r = {}, hoy = hoyStr();
    S.lineasTipo = [{ id: 'lt1', nombre: 'Inserto botella', clienteId: 'k1', prod: 0.5, apoyo: [{ nombre: 'Armado de cajas', cant: 2 }, { nombre: 'Etiquetado', cant: 1 }], excel: null }];
    // migración: líneas que vivían en el turno y planes viejos pasan a S.lineas
    S.lineas = []; S.turno.lineas = [{ id: 'old1', tipoId: 'lt1', nombre: 'Inserto botella', estado: 'cerrada', meta: 5, horas: 8, prod: 0.5, apoyo: [], personas: [{ id: 'x', nombre: 'Viejo', pallets: [1, 2] }], inicio: Date.now() - 3600000, fin: Date.now() }];
    S.lineasPlan = [{ id: 'pl0', fecha: '2099-01-01', tipoId: 'lt1', meta: 12, horas: 8 }];
    migrarLineas();
    r.migra = !S.turno.lineas && S.lineas.some(l => l.id === 'old1' && l.fecha === S.turno.fecha) && S.lineas.some(l => l.id === 'pl0' && l.estado === 'pendiente' && l.fecha === '2099-01-01') && S.lineasPlan.length === 0;
    S.lineas = [];
    const c = cuadrilla(40, 0.5, 8);
    r.calc = c.total === 10 && c.ap === 0;
    // planificar otro día de la semana: no aparece hoy
    // día hábil entre 2 y 6 días adelante (sábado y domingo tienen otra jornada y cambian el cálculo)
    const d = new Date(); d.setDate(d.getDate() + 2); while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1); const otroDia = fechaLocal(d);
    abrirPlanLinea(fechaManana()); r.chips = document.querySelectorAll('#plDias .chip').length === 7;
    setPlanFecha(otroDia); document.getElementById('plTipo').value = 'lt1'; document.getElementById('plMeta').value = '40'; calcPlanLinea();
    r.calcTxt = /10 personas/.test(document.getElementById('plCalc').textContent);
    document.getElementById('plPersonas').value = '8'; calcPlanLinea();
    r.inversa = /Con 8 personas alcanzas 32 pallets · faltan 2 personas/.test(document.getElementById('plCalc').textContent);
    await guardarPlanLinea(); setNav('lineas');
    r.otroDia = lineasHoy().length === 0 && S.lineas.some(l => l.fecha === otroDia) && /Inserto botella/.test(document.getElementById('lineasPlanList').innerHTML);
    // una línea futura no se puede arrancar
    const fut = S.lineas.find(l => l.fecha === otroDia); abrirLinea(fut.id); r.futura = !/Arrancar línea/.test(document.getElementById('lineaBody').innerHTML); hideModal('modalLinea');
    // sin turno regular abierto, igual se trabaja la línea de hoy
    const turnoGuardado = S.turno; S.turno = null; renderAll();
    abrirPlanLinea(hoy); setPlanFecha(hoy); document.getElementById('plTipo').value = 'lt1'; document.getElementById('plMeta').value = '20'; document.getElementById('plHoras').value = '8';
    await guardarPlanLinea();
    const l = lineasHoy()[0]; r.hoy = !!l && l.estado === 'pendiente' && document.querySelectorAll('#lineasList .lb').length === 1;
    abrirLinea(l.id);
    // sin marcajes: nadie disponible y no arranca
    const lb = () => document.getElementById('lineaBody').innerHTML;
    r.sinMarcas = /Nadie disponible/.test(lb()) && !document.getElementById('lmNombre') && /disabled="">Arrancar línea/.test(lb());
    mkTmp('tmp_p1', 'Pedro Temporal', 'linea', 'entrada', 3 * 3600000); mkTmp('tmp_p2', 'María Externa', 'linea'); mkTmp('tmp_r', 'Rosa Cajas', 'linea'); mkTmp('tmp_t', 'Tito Etiquetas', 'linea');
    await cargarPersonal(); await cargarMarcas(); renderLineaModal();
    const add = async pid => { renderLineaModal(); await agregarMarcadoLinea(pid); };
    await add('tmp_p1'); await add('tmp_p2'); await add('tmp_p1'); await add('tmp_r'); await add('tmp_t');
    r.nombres = l.personas.map(p => p.nombre).join('|') === 'Pedro Temporal|María Externa|Rosa Cajas|Tito Etiquetas' && !/lmPuesto/.test(lb()) && !S.colaboradores.some(x => x.nombre === 'Pedro Temporal');
    // sin supervisor ni responsable marcados la línea arranca igual (la producción no se detiene por una ausencia)
    r.recuerda = r.sinMarcas && !presentes(['supervisor', 'responsable']).length;
    await arrancarLinea();
    r.corre = l.estado === 'corriendo' && l.responsable === 'Admin Prueba' && !S.turno;
    const p1 = l.personas[0];
    await sumarPallet(1); await sumarPallet(1); await sumarPallet(5); await sumarPallet(-1); await sumarPallet(-1); await sumarPallet(-1); await sumarPallet(-1);
    r.pallets = totalPallets(l) === 3 && /sumarPallet\(5\)/.test(lb()) && !/sumarPallet\('/.test(lb()) && /lp-total/.test(lb());
    r.bloque = /3<\/b> \/ 20 pallets/.test(document.getElementById('lineasList').innerHTML) && /4 personas/.test(document.getElementById('lineasList').innerHTML);
    // letra por día y nombres en la tarjeta
    { const hoyL = S.lineas.filter(x => x.fecha === l.fecha), letras = hoyL.map(x => x.letra);
      const dup = { ...JSON.parse(JSON.stringify(l)), id: 'tmpl2', letra: l.letra, pallets: [], personas: [{ id: 'z1', nombre: 'Eliezer Velázquez' }, { id: 'z2', nombre: 'Eliezer Rodríguez' }, { id: 'z3', nombre: 'Ana Flores' }] };
      S.lineas.push(dup); asignarLetras();
      r.letras = !!l.letra && new Set(letras).size === letras.length && dup.letra && dup.letra !== l.letra && letraN(0) === 'A' && letraN(25) === 'Z' && letraN(26) === 'AA';
      renderLineas(); const html = document.getElementById('lineasList').innerHTML;
      r.tarjeta = html.includes('Línea ' + l.letra + ' · Inserto botella') && /Pedro · María · Rosa · Tito/.test(html) && /Eliezer V\. · Eliezer R\. · Ana/.test(html);
      S.lineas = S.lineas.filter(x => x.id !== 'tmpl2'); renderLineas(); }
    // almuerzo: se ve en la cuadrilla y no cuenta en sus horas de línea
    l.inicio = p1.desde = Date.now() - 2 * 3600000;
    mkTmp('tmp_p1', 'Pedro Temporal', 'linea', 'salida_almuerzo', 3600000); await cargarMarcas(); renderLineaModal();
    r.almBloq = /En almuerzo desde/.test(lb());
    mkTmp('tmp_p1', 'Pedro Temporal', 'linea', 'regreso_almuerzo', 1800000); await cargarMarcas(); renderLineaModal();
    r.almOk = !/En almuerzo desde/.test(lb()) && Math.abs(horasEnLinea(p1, l) - 1.5) < 0.02;
    // almuerzo de la línea: el encargado lo pone a toda la cuadrilla (queda en el marcaje de cada uno) y no cuenta como paro
    { const c0 = window.confirm, SRV = window.__SRV; window.confirm = () => true; renderLineaModal();
      r.btnAlm = !!document.getElementById('lmAlmuerzo');
      const n0 = SRV.marcas.length; await iniciarAlmuerzoLinea();
      r.lineaAlm = !!l.almuerzoActivo && SRV.marcas.slice(n0).filter(m => m.tipo === 'salida_almuerzo').length === 4
        && l.personas.every(p => estadoMarca(p.personaId).estado === 'almuerzo') && /Terminar almuerzo/.test(lb()) && !/sumarPallet\(1\)/.test(lb());
      const t0 = totalPallets(l); await sumarPallet(1);
      r.almSinPallet = totalPallets(l) === t0 && !claveSinRegistro(l, Date.now() + 5 * 3600000) && ritmoLinea(l).paroH === 0;
      await terminarAlmuerzoLinea();
      r.lineaReg = !l.almuerzoActivo && l.almuerzos.length === 1 && SRV.marcas.slice(n0).filter(m => m.tipo === 'regreso_almuerzo').length === 4
        && l.personas.every(p => estadoMarca(p.personaId).estado === 'presente') && /sumarPallet\(1\)/.test(lb()) && /Almuerzo: /.test(lb());
      window.confirm = c0; }
    // una línea en marcha sin pallets (arrancada por error) se puede quitar sin marcar salidas
    { const c0 = window.confirm, SRV = window.__SRV; window.confirm = () => true;
      const l2 = JSON.parse(JSON.stringify(l)); l2.id = 'tmpq'; l2.pallets = []; l2.paros = []; l2.almuerzos = []; S.lineas.push(l2);
      _lineaAbierta = 'tmpq'; renderLineaModal(); r.btnQuitar = !!document.getElementById('lmQuitar');
      _lineaAbierta = l.id; renderLineaModal(); r.sinBtnConPallets = !document.getElementById('lmQuitar');
      _lineaAbierta = 'tmpq'; const n0 = SRV.marcas.length; await eliminarLinea();
      r.quitada = !S.lineas.some(x => x.id === 'tmpq') && SRV.marcas.length === n0 && S.lineas.some(x => x.id === l.id);
      _lineaAbierta = l.id; window.confirm = c0; }
    hideModal('modalLinea');
    // vuelve el turno regular: la línea sigue en marcha, se ve en el resumen y los operadores pueden apoyarla
    S.turno = turnoGuardado; S.tareasActivas = []; renderAll();
    r.resumen = !document.getElementById('secLineas').classList.contains('hidden') && /Inserto botella/.test(document.getElementById('lineasTurno').innerHTML);
    _sel = new Set(['c1']); abrirAsignar(); r.chipLinea = !document.getElementById('asigLineaField').classList.contains('hidden');
    setAsigLinea(l.id); elegirTarea('t1'); await new Promise(res => setTimeout(res, 50));
    const ta = S.tareasActivas.find(t => t.lineaId === l.id); if (ta) ta.inicio = Date.now() - 2 * 3600000;
    r.apoyoOp = ta && Math.abs(apoyoOperadores(l.id).total - 2) < 0.05 && /línea [A-Z]+ · Inserto botella/.test(document.getElementById('equipoList').innerHTML);
    // cerrar el turno regular no cierra la línea
    await liberar(['c1']); hideModal('modalCantidad'); S.historial.forEach(h => h.cantPend = false);
    r.independiente = l.estado === 'corriendo';
    abrirLinea(l.id); await cerrarLinea(); r.pickCierre = !!document.getElementById('lmCierreSalida') && !!document.getElementById('lmCierreSiguen') && l.estado === 'corriendo';
    { const SRV = window.__SRV, n0 = SRV.marcas.length; await cerrarLinea('salida'); const nuevas = SRV.marcas.slice(n0);
      r.salidaLinea = l.estado === 'cerrada' && nuevas.length === 4 && nuevas.every(m => m.tipo === 'salida' && /^Salida con la línea [A-Z]+ · /.test(m.motivo)) && l.personas.every(p => estadoMarca(p.personaId).estado === 'salio'); }
    hideModal('modalLinea');
    r.cierre = l.estado === 'cerrada' && l.fin > 0;
    exportExcel(null);
    const hojas = ['Líneas de producción', 'Cuadrilla de línea'].map(n => window.__xlsx.w.s.find(x => x[0] === n)), lr = hojas[0][1].find(x => /^[A-Z]+ · Inserto botella$/.test(x[1]));
    const det = window.__xlsx.w.s.slice(-15)[0][1]; const cols = det[0];
    const lh = hojas[0][1][0], cu = hojas[1];
    r.excel = lr && lr[lh.indexOf('Pallets')] === 3 && lr[lh.indexOf('Personas')] === 4 && !lh.includes('Paletizan') && Math.abs(lr[lh.indexOf('Horas operadores de apoyo')] - 2) < 0.05 && cu[0] === 'Cuadrilla de línea' && cu[1].length === 5 && det.some(x => x[cols.indexOf('Apoyo a línea')] === 'Inserto botella');
    r.insights = /Horas operadores/.test(buildLineasSection());
    await limpiarTmp(); return r; });
  ok(ln.migra, 'línea: las líneas y planes anteriores se migran solos al módulo propio');
  ok(ln.calc && ln.calcTxt && ln.inversa, 'línea: personas = meta ÷ (productividad × horas) = 10; con 8 personas → 32 pallets y faltan 2');
  ok(ln.chips && ln.otroDia && ln.futura, 'línea: se planifica cualquier día; la futura no se arranca antes de su fecha');
  ok(ln.hoy && ln.corre, 'línea: funciona sin turno regular abierto y guarda quién está a cargo');
  ok(ln.nombres && ln.recuerda, 'línea: la cuadrilla es solo la lista de quienes marcaron (sin puestos ni duplicados); sin marcajes no arranca; sin supervisor ni responsable sí');
  ok(ln.almBloq && ln.almOk, 'línea: quien está en almuerzo se ve en la cuadrilla y su almuerzo no cuenta en sus horas de línea');
  ok(ln.btnAlm && ln.lineaAlm, 'línea: «Almuerzo de la línea» manda a almuerzo a toda la cuadrilla y lo registra en el marcaje de cada uno');
  ok(ln.almSinPallet, 'línea: en almuerzo no se suman pallets, no avisa «sin registrar» y no cuenta como paro');
  ok(ln.lineaReg, 'línea: «Terminar almuerzo» registra el regreso de todos y vuelve a sumar pallets');
  ok(ln.letras, 'línea: cada línea del día lleva su letra (A, B, C…), sin repetirse aunque dos la creen a la vez');
  ok(ln.tarjeta, 'línea: la tarjeta muestra «Línea A · nombre» y el primer nombre de la cuadrilla (con inicial si se repite)');
  ok(ln.btnQuitar && ln.sinBtnConPallets && ln.quitada, 'línea: en marcha y sin pallets se puede quitar, sin marcar la salida de nadie (con pallets, no)');
  ok(ln.pallets && ln.bloque, 'línea: un solo contador de pallets por línea (+1 / +5 / −1); el bloque muestra cuántas personas');
  ok(ln.resumen && ln.chipLinea && ln.apoyoOp, 'línea: resumen en el turno; tarea de operador marcada como apoyo a la línea (2 h)');
  ok(ln.independiente && ln.cierre, 'línea: su ciclo es propio (se cierra con su botón, no con el turno)');
  ok(ln.pickCierre && ln.salidaLinea, 'línea: al cerrar, el encargado da la salida a toda la cuadrilla a la vez (como el almuerzo), como su salida del día');
  ok(ln.excel && ln.insights, 'línea: Excel e Insights con pallets, cuadrilla y horas de operadores de apoyo');
  // 9f) Paros e insumos de línea
  const pi = await page.evaluate(async () => {
    const r = {}, H = 3600000, t0 = Date.now() - 4 * H;
    const c0 = window.confirm; window.confirm = () => true;
    S.lineasTipo[0].insumos = [{ nombre: 'Cajas', unidad: 'unid', porPallet: 84 }, { nombre: 'Stretch', unidad: 'rollo', porPallet: 0.1 }];
    const l = nuevaLinea(S.lineasTipo[0], 20, 8); S.lineas.push(l);
    r.snap = l.insumos.length === 2 && l.insumos[0].porPallet === 84;
    mkTmp('tmp_u1', 'Uno', 'linea'); mkTmp('tmp_j2', 'Jefa Línea', 'responsable'); await cargarPersonal(); await cargarMarcas();
    l.personas.push({ id: 'pp1', nombre: 'Uno', personaId: 'tmp_u1', desde: null });
    abrirLinea(l.id); await arrancarLinea(); l.inicio = t0; l.personas[0].desde = t0;
    for (let k = 0; k < 4; k++) await sumarPallet(1);
    // paro: 30 min por falta de insumo
    renderLineaModal(); r.boton = /Registrar paro/.test(document.getElementById('lineaBody').innerHTML);
    _paroPick = true; renderLineaModal(); document.getElementById('paroNota').value = 'Sin cajas';
    await iniciarParo(causasParo().indexOf('Falta de insumo'));
    l.paroActivo.inicio = Date.now() - 0.5 * H;
    r.enParo = !!l.paroActivo && /En paro/.test(document.getElementById('lineasList').innerHTML) && /Reanudar/.test(document.getElementById('lineaBody').innerHTML);
    // aviso de paro largo (umbral 15 min) que lleva a la línea
    _avisados.clear(); _avisosApp = []; revisarAlertasLineas();
    const av = _avisosApp.find(a => a.data && a.data.accion === 'linea'); r.avisoParo = !!av && /en paro/.test(av.cuerpo);
    await reanudarLinea(); r.reanuda = !l.paroActivo && l.paros.length === 1 && l.paros[0].causa === 'Falta de insumo' && l.paros[0].nota === 'Sin cajas';
    revisarAlertasLineas(); r.avisoSeQuita = !_avisosApp.some(a => a.key.startsWith('paro|'));
    const rt = ritmoLinea(l); r.metricas = Math.abs(rt.paroH - 0.5) < 0.02 && Math.abs(rt.disponibilidad - 0.875) < 0.01;
    // insumos: entrega 400 cajas → esperado 4×84 = 336, alcanza para 0 pallets (64 sobran < 84) → aviso
    abrirLinea(l.id); document.getElementById('insQ_' + l.insumos[0].id).value = '400'; await entregarInsumo(l.insumos[0].id);
    const e1 = estadoInsumo(l.insumos[0], l); r.alcanza = e1.esp === 336 && e1.ent === 400 && e1.alcanza === 0;
    r.agota = insumosPorAgotar(l).length === 1 && /Por agotarse/.test(document.getElementById('lineaBody').innerHTML);
    revisarAlertasLineas(); r.avisoInsumo = _avisosApp.some(a => a.key.startsWith('insumo|'));
    document.getElementById('insQ_' + l.insumos[0].id).value = '200'; await entregarInsumo(l.insumos[0].id);
    r.alcanzaMas = estadoInsumo(l.insumos[0], l).alcanza === 3;
    // nuevo paro abierto se cierra al cerrar la línea; sobrante 250 → consumo 350, diferencia +14 (+4%)
    _paroPick = true; renderLineaModal(); await iniciarParo(0);
    await guardarSobrante(l.insumos[0].id, '250'); { const n0 = window.__SRV.marcas.length; await cerrarLinea('siguen'); r.siguen = l.estado === 'cerrada' && window.__SRV.marcas.length === n0; }
    const e2 = estadoInsumo(l.insumos[0], l);
    r.cierre = l.estado === 'cerrada' && !l.paroActivo && l.paros.length === 2 && e2.real === 350 && e2.dif === 14 && Math.round(e2.difPct) === 4;
    hideModal('modalLinea');
    exportExcel(null); const hs = window.__xlsx.w.s.slice(-2);
    r.excel = hs[0][0] === 'Paros de línea' && hs[0][1].some(x => x[2] === 'Falta de insumo' && x[5] === 30) && hs[1][0] === 'Insumos de línea' && hs[1][1].some(x => x[2] === 'Cajas' && x[9] === 350 && x[10] === 14);
    const ins = buildLineasSection(); r.insights = /Falta de insumo/.test(ins) && /Consumo real/.test(ins);
    // causas configurables
    openModalCausas(); addCausa('Lluvia'); await guardarCausas(); r.causas = causasParo().includes('Lluvia');
    await limpiarTmp(); window.confirm = c0; return r; });
  ok(pi.snap && pi.boton, 'paros/insumos: la línea copia los insumos del tipo; botón Registrar paro');
  ok(pi.enParo && pi.reanuda, 'paro: la línea queda en paro con su causa y nota hasta Reanudar');
  ok(pi.avisoParo && pi.avisoSeQuita, 'paro: aviso si pasa de 15 min (lleva a la línea) y se quita al reanudar');
  ok(pi.metricas, 'paro: 30 min de paro en 4 h → 87.5% corriendo');
  ok(pi.alcanza && pi.agota && pi.avisoInsumo && pi.alcanzaMas, 'insumos: esperado = pallets × estándar; alcanza para N pallets; aviso de insumo por agotarse');
  ok(pi.cierre, 'insumos: consumo real = entregado − sobrante y diferencia; cerrar la línea termina el paro abierto');
  ok(pi.siguen, 'línea: «Cerrar; siguen en otra línea» no registra la salida de nadie');
  const ayer = await page.evaluate(async () => {
    const SRV = window.__SRV, H = 3600000, ay = fechaMenos(hoyStr(), 1), r = {};
    const mk = (id, nombre, fecha, tipo, ts) => { if (!SRV.personal.some(x => x.id === id)) SRV.personal.push({ key: STATE_KEY, id, nombre, cedula: 'X' + id, puesto_def: 'linea', activo: true });
      SRV.marcas.push({ id: ++SRV.marcaSeq, key: STATE_KEY, persona_id: id, nombre, fecha, tipo, puesto: 'linea', ts: new Date(ts).toISOString(), por: 'admin', anulado: false }); };
    const t8 = new Date(ay + 'T08:00:00').getTime();
    mk('tmp_y1', 'Volvio Hoy', ay, 'entrada', t8); mk('tmp_y1', 'Volvio Hoy', hoyStr(), 'entrada', Date.now() - 30 * 60000);
    mk('tmp_y2', 'No Volvio', ay, 'entrada', t8);
    await cargarPersonal(); await cargarMarcas();
    const l = { ...nuevaLinea(S.lineasTipo[0], 10, 8, ay), estado: 'corriendo', inicio: t8, pallets: [t8 + H],
      personas: [{ id: 'q1', nombre: 'Volvio Hoy', personaId: 'tmp_y1', desde: t8 }, { id: 'q2', nombre: 'No Volvio', personaId: 'tmp_y2', desde: t8 }] };
    S.lineas.push(l); _lineaAbierta = l.id; await cerrarLinea(); r.aviso = /se cierra a las 16:00/.test(document.getElementById('lineaBody').innerHTML);
    const n0 = SRV.marcas.length; await cerrarLinea('salida'); const nuevas = SRV.marcas.slice(n0);
    r.ok = nuevas.length === 1 && nuevas[0].persona_id === 'tmp_y2' && new Date(nuevas[0].ts).getHours() === 16 && new Date(l.fin).getHours() === 16 && estadoMarca('tmp_y1').estado === 'presente';
    r.servidor = (await rpc('ch_salida_cierre', { p_token: SESSION.token, p_key: STATE_KEY, p_persona: 'tmp_y1', p_ts: new Date().toISOString(), p_motivo: 'x', p_fecha: ay })) === null;
    S.lineas = S.lineas.filter(x => x.id !== l.id); await limpiarTmp(); hideModal('modalLinea'); return r; });
  ok(ayer.aviso && ayer.ok, 'línea de ayer cerrada hoy: se cierra con sus horas planificadas (8:00 + 8 h), no con el turno; no le da salida a quien ya entró hoy, sí a quien no volvió');
  ok(await page.evaluate(() => { const l = { fecha: hoyStr(), inicio: Date.now() - 3600000, horas: 8, pallets: [] }; return Math.abs(horaCierreLinea(l) - Date.now()) < 2000; }), 'línea de hoy: se cierra en el momento en que se cierra, aunque el turno siga activo');
  ok(ayer.servidor, 'servidor: no da salida por cierre si la entrada abierta es de otro día');
  const tot = await page.evaluate(() => {
    const H = 3600000, t0 = Date.now() - 2 * H, mk = (meta, n, pers, est) => ({ ...nuevaLinea(S.lineasTipo[0], meta, 8, hoyStr()), estado: est, inicio: t0, fin: est === 'cerrada' ? Date.now() - H : null,
      pallets: Array.from({ length: n }, (_, k) => t0 + (k + 1) * 600000), personas: pers.map((x, i) => ({ id: 'z' + x + i, nombre: x, personaId: 'zz' + x, desde: t0 })) });
    const guard = S.lineas; S.lineas = [mk(15, 9, ['Ana', 'Beto', 'Caro'], 'corriendo'), mk(10, 6, ['Dani', 'Eva'], 'corriendo'), mk(8, 2, ['Ana'], 'cerrada')]; asignarLetras();
    const h = htmlResumenLineas(lineasHoy()); S.lineas = guard;
    return /Total del día/.test(h) && /17 <span[^>]*>\/ 33<\/span>/.test(h) && /52% de la meta/.test(h) && /2 en marcha · 1 cerrada/.test(h) && />5<\/div><div class="stat-sub">en líneas ahora/.test(h); });
  ok(tot, 'líneas: tarjeta «Total del día» con pallets / meta, %, proyección, personas, ritmo y paros sumados');
  const qp = await page.evaluate(async () => {
    const c0 = window.confirm; window.confirm = () => true; const r = {}, H = 3600000, t0 = Date.now() - 2 * H;
    ['tmp_q1', 'tmp_q2', 'tmp_q3'].forEach((id, i) => mkTmp(id, ['Ana Uno', 'Beto Dos', 'Caro Tres'][i], 'linea', 'entrada', 3 * H));
    await cargarPersonal(); await cargarMarcas();
    const l = { ...nuevaLinea(S.lineasTipo[0], 12, 8, hoyStr()), estado: 'corriendo', inicio: t0, pallets: [t0 + H],
      personas: [{ id: 'a1', nombre: 'Ana Uno', personaId: 'tmp_q1', desde: t0 }, { id: 'a2', nombre: 'Beto Dos', personaId: 'tmp_q2', desde: t0 }, { id: 'a3', nombre: 'Caro Tres', personaId: 'tmp_q3', desde: Date.now() - 2 * 60000 }] };
    S.lineas.push(l); asignarLetras(); _lineaAbierta = l.id; renderLineaModal();
    r.boton = /quitarPersonaLinea\('a1'\)/.test(document.getElementById('lineaBody').innerHTML);
    const l2 = { ...nuevaLinea(S.lineasTipo[0], 12, 8, hoyStr()), estado: 'corriendo', inicio: t0, pallets: [], personas: [] }; S.lineas.push(l2); asignarLetras();
    const n0 = window.__SRV.marcas.length;
    quitarPersonaLinea('a1'); r.panel = /Pasa a otra línea/.test(document.getElementById('lineaBody').innerHTML) && /Sale de las líneas/.test(document.getElementById('lineaBody').innerHTML);
    _qp.modo = 'sale'; _qp.motivo = 'Pasa al turno u otra tarea'; await confirmarQuitar('sale');
    quitarPersonaLinea('a3'); await confirmarQuitar('error');
    quitarPersonaLinea('a2'); _qp.modo = 'linea'; renderLineaModal(); r.destinos = document.getElementById('lineaBody').innerHTML.includes("confirmarQuitar('linea','" + l2.id + "')");
    await confirmarQuitar('linea', l2.id);
    const a2 = l.personas.find(p => p.id === 'a2');
    r.mueve = a2 && a2.hasta > 0 && a2.pasoA === lin(l2) && activosLinea(l2).some(p => p.personaId === 'tmp_q2') && !activosLinea(l).length;
    const a1 = l.personas.find(p => p.id === 'a1');
    r.ok = !!a1 && a1.hasta > 0 && !l.personas.some(p => p.id === 'a3') && window.__SRV.marcas.length === n0
      && a1.motivoSalida === 'Pasa al turno u otra tarea' && Math.abs(horasEnLinea(a1, l) - 2) < 0.05 && disponiblesLinea().some(p => p.id === 'tmp_q1') && !disponiblesLinea().some(p => p.id === 'tmp_q2')
      && /salió .*Pasa al turno/.test(document.getElementById('lineaBody').innerHTML);
    // «Se fue a casa»: le registra la salida
    _lineaAbierta = l2.id; const b2 = activosLinea(l2)[0]; quitarPersonaLinea(b2.id); _qp.modo = 'sale'; _qp.motivo = 'Se fue a casa'; await confirmarQuitar('sale');
    r.casa = window.__SRV.marcas.slice(n0).some(m => m.persona_id === 'tmp_q2' && m.tipo === 'salida' && /Se fue a casa/.test(m.motivo)) && estadoMarca('tmp_q2').estado === 'salio';
    _lineaAbierta = l.id;
    renderLineas(); const html = document.getElementById('lineasList').innerHTML;
    r.tarjeta = !/>Ana ·|· Ana</.test(html) && cuadrillaSinSalida(l).length === 0;
    S.lineas = S.lineas.filter(x => x.id !== l.id && x.id !== l2.id); await limpiarTmp(); hideModal('modalLinea'); window.confirm = c0; return r; });
  ok(qp.boton && qp.panel && qp.ok, 'línea en marcha: quitar a una persona pregunta qué pasa; «sale de las líneas» pide motivo, guarda sus horas y queda disponible; «por error» la borra');
  ok(qp.destinos && qp.mueve, 'línea en marcha: «pasa a otra línea» la deja en la línea elegida desde ese momento');
  ok(qp.casa, 'línea en marcha: «se fue a casa» le registra la salida');
  const rpl = await page.evaluate(async () => {
    const r = {}, SRV = window.__SRV, H = 3600000, ay = fechaMenos(hoyStr(), 1), guard = S.lineas;
    ['tmp_r1', 'tmp_r2', 'tmp_r3'].forEach((id, i) => mkTmp(id, ['Rosa Uno', 'Raul Dos', 'Rita Tres'][i], 'linea', 'entrada', H));
    if (!SRV.personal.some(x => x.id === 'tmp_r4')) SRV.personal.push({ key: STATE_KEY, id: 'tmp_r4', nombre: 'Ruben Cuatro', cedula: 'X4', puesto_def: 'linea', activo: true });   // no marcó hoy
    await cargarPersonal(); await cargarMarcas();
    const t0 = new Date(ay + 'T08:00:00').getTime(), per = ids => ids.map((id, k) => ({ id: 'o' + id + k, nombre: id, personaId: id, desde: t0 }));
    const o1 = { ...nuevaLinea(S.lineasTipo[0], 20, 8, ay), estado: 'cerrada', inicio: t0, fin: t0 + 9 * H, pallets: [t0 + H], personas: per(['tmp_r1', 'tmp_r2', 'tmp_r4']), bodega: 'B1' };
    const o2 = { ...nuevaLinea(S.lineasTipo[0], 12, 6, ay), estado: 'cerrada', inicio: t0, fin: t0 + 9 * H, pallets: [], personas: per(['tmp_r3']) };
    S.lineas = [o1, o2]; asignarLetras();
    nuevaLineaDialogo(hoyStr()); const body = () => document.getElementById('rpBody').innerHTML;
    r.dialogo = !document.getElementById('modalReplicar').classList.contains('hidden') && /Replicar las líneas/.test(body()) && /con cambios/.test(body()) && /Totalmente nueva/.test(body());
    _rpl.modo = 'igual'; renderReplicar(); await replicarLineas();
    const H1 = S.lineas.filter(l => l.fecha === hoyStr());
    r.hoy = H1.length === 2 && H1.every(l => l.estado === 'pendiente' && l.replicaDe) && H1.find(l => l.replicaDe === o1.id).meta === 20 && H1.find(l => l.replicaDe === o1.id).bodega === 'B1'
      && H1.find(l => l.replicaDe === o1.id).personas.map(p => p.personaId).sort().join() === 'tmp_r1,tmp_r2';   // Rubén no marcó hoy
    // planificar mañana: origen = hoy, la cuadrilla queda completa (propuesta)
    nuevaLineaDialogo(fechaManana()); r.origenHoy = _rpl.origen === hoyStr(); _rpl.modo = 'igual'; renderReplicar(); await replicarLineas();
    const M = S.lineas.filter(l => l.fecha === fechaManana()); r.manana = M.length === 2 && M.every(l => l.estado === 'pendiente') && M.some(l => l.personas.length === 2);
    r.planVer = /Cuadrilla \(2\)/.test(document.getElementById('lineasPlanList').innerHTML);
    // con cambios: abre el formulario con sus datos
    const ant = S.lineas.length; nuevaLineaDialogo(hoyStr()); _rpl.modo = 'cambios'; renderReplicar(); rpConCambios(o2.id);
    r.form = document.getElementById('plMeta').value === '12' && /con cambios/.test(document.getElementById('plTitulo').textContent);
    document.getElementById('plMeta').value = '15'; await guardarPlanLinea();
    const nc = S.lineas[S.lineas.length - 1]; r.cambios = S.lineas.length === ant + 1 && nc.meta === 15 && nc.replicaDe === o2.id;
    S.lineas = guard; await save(); await limpiarTmp(); renderLineas(); return r; });
  ok(rpl.dialogo && rpl.hoy, 'líneas: al crear se ofrece replicar las de ayer (iguales, con cambios o nueva); iguales copian meta, bodega y la cuadrilla que ya marcó');
  ok(rpl.origenHoy && rpl.manana && rpl.planVer, 'líneas: planificar mañana replica las de hoy con la cuadrilla propuesta (se ajusta en «Cuadrilla»)');
  ok(rpl.form && rpl.cambios, 'líneas: «replicar con cambios» abre el formulario con sus datos y guarda la línea nueva');
  const la = await page.evaluate(async () => {
    const r = {}, SRV = window.__SRV, H = 3600000, guard = S.lineas;
    ['tmp_la1', 'tmp_la2'].forEach((id, i) => mkTmp(id, ['Lia Uno', 'Leo Dos'][i], 'linea', 'entrada', H));
    await cargarPersonal(); await cargarMarcas();
    const l = { ...nuevaLinea(S.lineasTipo[0], 10, 8, hoyStr()), estado: 'corriendo', inicio: Date.now() - H, pallets: [Date.now() - 600000],
      personas: [{ id: 'q1', nombre: 'Lia Uno', personaId: 'tmp_la1', desde: Date.now() - H }, { id: 'q2', nombre: 'Leo Dos', personaId: 'tmp_la2', desde: Date.now() - H }] };
    S.lineas = [...guard, l]; asignarLetras(); await save();
    r.boton = !!document.getElementById('btnIngresarLinea');
    await lineaInicio(); const ap = () => document.getElementById('lineaApp');
    r.lineas = !ap().classList.contains('hidden') && /¿En qué línea estás\?/.test(ap().innerHTML) && ap().innerHTML.includes(l.nombre);
    _la.linea = _la.L.find(x => x.id === l.id); _la.paso = 'nombre'; renderLA(); r.nombres = /Lia Uno/.test(ap().innerHTML) && /Leo Dos/.test(ap().innerHTML);
    _la.persona = _la.linea.personas.find(p => p.id === 'tmp_la1'); _la.paso = 'cedula'; renderLA();
    document.getElementById('laCed').value = 'malo'; await lineaEntrar(); r.cedMal = /Cédula incorrecta/.test(ap().innerHTML) && !_la.ses;
    document.getElementById('laCed').value = 'Xtmp_la1'; await lineaEntrar();
    r.tarjeta = _la.paso === 'conteo' && !!document.getElementById('laT1') && /1<\/b><span>de 10 pallets/.test(ap().innerHTML) && /Tiempo en marcha/.test(ap().innerHTML) && /01:00:0\d/.test(document.getElementById('laT1').textContent);
    await sumarLA(5); await sumarLA(1); await sumarLA(-1);
    const srvL = SRV.rows[STATE_KEY].value.lineas.find(x => x.id === l.id);
    r.cuenta = srvL.pallets.length === 6 && _la.est.pallets.length === 6 && /6<\/b><span>/.test(ap().innerHTML);
    // el supervisor lo ve al sincronizar
    await reload(); r.sync = totalPallets(lineaDe(l.id)) === 6;
    // queda guardada en el equipo: al volver a abrir, vuelve al conteo
    const gq = localStorage.getItem(LA_KEY);  r.guarda = !!gq && JSON.parse(gq).linea === l.id;
    // semáforo: pallets contra lo esperado a esta hora (meta 16 en 8 h = 2/h), sin contar paros ni almuerzo
    const t0 = Date.now() - 4 * H, base = { estado: 'corriendo', inicio: t0, meta: 16, horas: 8, paros: [], almuerzos: [] }, pal = k => Array.from({ length: k }, (_, i) => t0 + i * 60000);
    r.verde = semaforoLA({ ...base, pallets: pal(8) }).c === 'verde';
    r.amarillo = semaforoLA({ ...base, pallets: pal(7) }).c === 'amarillo';
    r.rojo = semaforoLA({ ...base, pallets: pal(4) }).c === 'rojo';
    r.sinParos = semaforoLA({ ...base, pallets: pal(6), paros: [{ inicio: t0 + H, fin: t0 + 2 * H }] }).c === 'verde';
    r.arranque = semaforoLA({ ...base, inicio: Date.now() - 600000, pallets: [] }).c === 'neutro' && semaforoLA({ ...base, estado: 'pendiente', pallets: [] }).c === 'neutro';
    r.meta = semaforoLA({ ...base, pallets: pal(16) }).t === 'Meta cumplida';
    _la.est = { ..._la.est, ...base, pallets: pal(4) }; renderLA();
    r.pinta = ap().classList.contains('fondo-rojo') && ap().classList.contains('pintada') && /Muy abajo/.test(ap().innerHTML);
    await salirLA(); r.sale = ap().classList.contains('hidden') && !localStorage.getItem(LA_KEY);
    S.lineas = guard; await save(); await limpiarTmp(); return r; });
  ok(la.boton && la.lineas && la.nombres, 'ingresar como línea: desde el login elige su línea y su nombre (solo la cuadrilla de esa línea)');
  ok(la.cedMal && la.tarjeta, 'ingresar como línea: confirma con la cédula y queda en la tarjeta de conteo con el temporizador');
  ok(la.cuenta && la.sync && la.guarda && la.sale, 'ingresar como línea: −/+1/+5 se guardan en el servidor, el supervisor los ve, y «Salir» cierra la sesión del equipo');
  const lu = await page.evaluate(async () => {
    const r = {}, SRV = window.__SRV, H = 3600000, guard = S.lineas;
    mkTmp('tmp_lu1', 'Uni Uno', 'linea', 'entrada', H); await cargarPersonal(); await cargarMarcas();
    const t = { ...S.lineasTipo[0], id: 'tipoUni', nombre: 'Armado bandeja', unidad: 'unidad' }; const gt = S.lineasTipo; S.lineasTipo = [...gt, t];
    const l = { ...nuevaLinea(t, 4000, 8, hoyStr()), estado: 'corriendo', inicio: Date.now() - H, pallets: [], personas: [{ id: 'u1', nombre: 'Uni Uno', personaId: 'tmp_lu1', desde: Date.now() - H }] };
    r.copia = l.unidad === 'unidad'; S.lineas = [...guard, l]; asignarLetras(); await save();
    // supervisor: +50, +100 y deshacer
    abrirLinea(l.id); r.botones = /onclick="sumarPallet\(50\)"/.test(document.getElementById('modalLinea').innerHTML) && /Unidades/.test(document.getElementById('modalLinea').innerHTML);
    await sumarPallet(50); await sumarPallet(100); await sumarPallet(-1); hideModal('modalLinea');
    r.cuenta = totalPallets(lineaDe(l.id)) === 50 && lineaDe(l.id).pallets.length === 1 && Array.isArray(lineaDe(l.id).pallets[0]);
    // la tarjeta de «Ingresar como línea» también cuenta en unidades
    await lineaInicio(); _la.linea = _la.L.find(x => x.id === l.id); _la.persona = _la.linea.personas[0]; _la.paso = 'cedula'; renderLA();
    document.getElementById('laCed').value = 'Xtmp_lu1'; await lineaEntrar();
    const ap = document.getElementById('lineaApp');
    r.tarjeta = /de 4000 unidades/.test(ap.innerHTML) && /onclick="sumarLA\(100\)"/.test(ap.innerHTML);
    await sumarLA(100); r.la = _la.est.pallets.length === 2 && sumaRegs(_la.est.pallets) === 150;
    await reload(); r.sync = totalPallets(lineaDe(l.id)) === 150;
    await salirLA();
    // no se mezcla con los pallets en el total del día ni en la producción diaria
    r.resumen = /líneas por unidades: <b>150<\/b> de 4000 unidades/.test(htmlResumenLineas([lineaDe(l.id)]));
    _rep = { id: 'produccion', desde: hoyStr(), hasta: hoyStr(), tipo: '' }; const P = tablasReporte().produccion, c = n => P[0].indexOf(n);
    r.reporte = c('Realizado (unidades)') > 0 && P[1][c('Realizado (unidades)')] === 150;
    S.lineas = guard; S.lineasTipo = gt; _rep = { id: 'asisGeneral', desde: '', hasta: '' }; await save(); await limpiarTmp(); return r; });
  ok(lu.copia && lu.botones && lu.cuenta, 'línea por unidades: el tipo se cuenta en unidades (+50/+100/+500, «−» deshace el último registro) y se guarda compacto');
  ok(lu.tarjeta && lu.la && lu.sync, 'línea por unidades: la tarjeta de «Ingresar como línea» cuenta en unidades y el supervisor lo ve');
  ok(lu.resumen && lu.reporte, 'línea por unidades: no se mezcla con los pallets (total del día y Producción diaria con columnas de unidades)');
  const tp = await page.evaluate(async () => {
    const r = {}, SRV = window.__SRV, orig = { turno: S.turno, act: S.tareasActivas, hist: S.historial, prog: [...(S.turnosProgramados || [])] };
    [['tmp_po1', 'Pla Uno', 'operador'], ['tmp_po2', 'Pla Dos', 'operador'], ['tmp_pa1', 'Pla Ayu', 'ag'], ['tmp_pa2', 'Rem Ayu', 'ag'], ['tmp_po3', 'Otro Op', 'operador']]
      .forEach(([id, nombre, puesto]) => { if (!SRV.personal.some(x => x.id === id)) SRV.personal.push({ key: STATE_KEY, id, nombre, cedula: 'X' + id, puesto_def: puesto, activo: true }); });
    await cargarPersonal(); await cargarMarcas();
    // planificar por nombre, con filtro por cargo
    await showModal('modalDimensionador'); await new Promise(res => setTimeout(res, 50));
    const lista = () => [...document.querySelectorAll('#dimPersonal .chip')].map(c => c.dataset.id).filter(Boolean);
    r.filtroOp = lista().includes('tmp_po1') && !lista().includes('tmp_pa1');
    _dimCargo = 'ag'; pintarDimPersonal(); r.filtroAg = lista().includes('tmp_pa1') && !lista().includes('tmp_po1');
    addDimTarea(); const row = document.querySelector('#dimTareasList > div'); row.querySelectorAll('select')[0].value = S.tareasCat[0].id;
    agregarDimPersona('tmp_po1'); agregarDimPersona('tmp_po2'); agregarDimPersona('tmp_pa1'); _dimPers.get('tmp_po1').tareaRow = row.id;
    r.noRepite = !lista().includes('tmp_pa1');
    document.getElementById('dimSobreHasta').value = '21:00'; document.getElementById('dimSobreMotivo').value = 'Despacho'; _dimPers.get('tmp_pa1').sobre = false; pintarDimPersonal();
    r.chipSobre = /Hasta fin de jornada/.test(document.getElementById('dimPlanificados').innerHTML);
    document.getElementById('dimFecha').value = hoyStr(); await guardarPlan();
    const plan = S.turnosProgramados[S.turnosProgramados.length - 1];
    r.plan = plan.estado === 'programado' && plan.personas.length === 3 && plan.personas.find(x => x.pid === 'tmp_po1').tareaRow === row.id;
    // sin turno: al marcar el primer planificado se abre solo y entra al tablero
    S.turno = null; S.tareasActivas = []; S.historial = [];
    mkTmp('tmp_po1', 'Pla Uno', 'operador', 'entrada', 60000); await cargarMarcas();
    r.abre = !!S.turno && S.turno.planId === plan.id && plan.estado === 'iniciado' && S.turno.equipo.some(c => c.id === 'tmp_po1');
    const so = (S.turno.sobre || [])[0]; r.sobre = plan.sobre && plan.sobre.hasta === '21:00' && so && so.personas.join() === 'tmp_po1,tmp_po2' && so.inicio === finJornada(S.turno) && horaHM(so.hasta) === '21:00' && so.motivo === 'Despacho';
    renderEquipo(); const grises = () => [...document.querySelectorAll('#equipoList .pc.st-plan')].map(c => c.dataset.pid);
    r.grises = grises().join() === 'tmp_po2,tmp_pa1';
    r.leToca = /<b>le toca: /.test(document.querySelector('#equipoList .pc[data-pid="tmp_po1"]').innerHTML);
    await marcarTarde('tmp_po2'); r.tarde = /Llegará tarde<\/b>/.test(document.querySelector('#equipoList .pc[data-pid="tmp_po2"]').innerHTML);
    // reemplazo: solo salen de su cargo; el reemplazado sale del turno
    abrirReemplazo('tmp_pa1'); const rz = document.getElementById('rzLista').innerHTML; r.rzFiltro = /Rem Ayu/.test(rz) && !/Otro Op/.test(rz);
    await reemplazar('tmp_pa2'); r.reemplazo = !S.turno.planPersonas.some(x => x.pid === 'tmp_pa1') && S.turno.planPersonas.some(x => x.pid === 'tmp_pa2' && x.reemplazaA === 'Pla Ayu') && grises().join() === 'tmp_po2,tmp_pa2';
    // al marcar el que viene tarde, entra solo y sale de los grises
    mkTmp('tmp_po2', 'Pla Dos', 'operador', 'entrada', 0); await cargarMarcas(); renderEquipo(); r.entra = S.turno.equipo.some(c => c.id === 'tmp_po2') && grises().join() === 'tmp_pa2';
    // la tarea planificada no arranca sola: el supervisor la inicia y vienen seleccionados quienes la tenían
    const td = S.turno.tareasDia[0]; r.pendiente = td.estado === 'pendiente' && !S.tareasActivas.length && td.personasPlan.join() === 'tmp_po1';
    _sel = new Set(); await iniciarTareaDia(td.id); r.inicia = [..._sel].join() === 'tmp_po1';
    document.querySelectorAll('.overlay').forEach(o => o.classList.add('hidden'));
    // cambiar la posición de hoy: marcó como operador y va a la línea (sale del tablero); y de vuelta al turno (entra)
    const lin0 = { ...nuevaLinea(S.lineasTipo[0], 10, 8, hoyStr()), id: 'tmpLinPos', estado: 'corriendo', inicio: Date.now() - 3600000, pallets: [], personas: [] }; const gl = S.lineas; S.lineas = [...gl, lin0];
    abrirLinea(lin0.id); r.ofrece = /Marcaron como operador o ayudante/.test(document.getElementById('modalLinea').innerHTML) && /Pla Dos/.test(document.getElementById('modalLinea').innerHTML);
    await pasarALinea('tmp_po2'); hideModal('modalLinea');
    r.aLinea = !S.turno.equipo.some(c => c.id === 'tmp_po2') && SRV.marcas.filter(m => m.persona_id === 'tmp_po2').every(m => m.puesto === 'linea' && m.corregido_por) && lineaDe(lin0.id).personas.some(p => p.personaId === 'tmp_po2');
    abrirPosicion(['tmp_po2']); r.modalPos = /Pla Dos · Línea de producción/.test(document.getElementById('psPersonas').innerHTML);
    _pos.puesto = 'operador'; await guardarPosicion();
    r.alTurno = S.turno.equipo.some(c => c.id === 'tmp_po2') && SRV.marcas.filter(m => m.persona_id === 'tmp_po2').every(m => m.puesto === 'operador') && lineaDe(lin0.id).personas.find(p => p.personaId === 'tmp_po2').hasta > 0;
    S.lineas = gl;
    S.turno = orig.turno; S.tareasActivas = orig.act; S.historial = orig.hist; S.turnosProgramados = orig.prog; await save(); await limpiarTmp(); renderAll();
    // el planificador toma de referencia el turno anterior: su gente (con la tarea en que más estuvo) y sus tareas con lo que se hizo
    const gh = S.turnosHistorial, gt = S.turno, ga = S.tareasActivas, gH = S.historial, ayer = fechaMenos(hoyStr(), 1), t0 = Date.now() - 86400000;
    ['tmp_r1', 'tmp_r2'].forEach((id, i) => SRV.personal.push({ key: STATE_KEY, id, nombre: ['Ref Uno', 'Ref Dos'][i], cedula: 'X' + id, puesto_def: 'operador', activo: true })); await cargarPersonal();
    const c1 = { id: 'tmp_r1', nombre: 'Ref Uno', cargo: 'operador' }, c2 = { id: 'tmp_r2', nombre: 'Ref Dos', cargo: 'operador' }, tc = S.tareasCat[0], tc2 = S.tareasCat[1] || S.tareasCat[0];
    S.turnosHistorial = [{ id: 'tref', fecha: ayer, hora: '08:00', inicio: t0, fin: t0 + 9 * 3600000, equipo: [c1, c2], estado: 'cerrado',
      historial: [{ id: 'h1', tareaId: tc.id, tarea: tc.nombre, clienteId: '', colaboradores: [c1, c2], inicio: t0, fin: t0 + 2 * 3600000, cant: 30 }, { id: 'h2', tareaId: tc2.id, tarea: tc2.nombre, clienteId: '', colaboradores: [c2], inicio: t0 + 2 * 3600000, fin: t0 + 7 * 3600000, cant: 12 }] }];
    S.turno = null;
    await showModal('modalDimensionador'); await new Promise(res => setTimeout(res, 80));
    const ref = document.getElementById('dimRef'), filas = [...document.querySelectorAll('#dimTareasList > div')];
    r.refTexto = !ref.classList.contains('hidden') && /Tomé de referencia el turno/.test(ref.innerHTML);
    r.refTareas = filas.length === (tc2.id === tc.id ? 1 : 2) && filas[0].querySelector('input[type=number]').value === (tc2.id === tc.id ? '42' : '30');
    r.refGente = _dimPers.has('tmp_r1') && _dimPers.has('tmp_r2') && (tc2.id === tc.id || _dimPers.get('tmp_r2').tareaRow === filas[1].id);
    vaciarPlan(); r.vacio = !_dimPers.size && !document.querySelectorAll('#dimTareasList > div').length;
    hideModal('modalDimensionador'); S.turnosHistorial = gh; S.turno = gt; S.tareasActivas = ga; S.historial = gH; await limpiarTmp(); renderAll(); return r; });
  ok(tp.filtroOp && tp.filtroAg && tp.noRepite && tp.plan, 'planificar turno: por nombre del Personal, filtrado por cargo, con tarea opcional por persona');
  ok(tp.chipSobre && tp.sobre, 'turno planificado: el sobretiempo se planifica (hasta qué hora, motivo y quién se queda) y queda autorizado al abrirse el turno');
  ok(tp.abre && tp.grises && tp.leToca, 'turno planificado: se abre solo con el primer marcaje; quienes no han marcado salen en gris; al que llegó le aparece su tarea');
  ok(tp.tarde && tp.rzFiltro && tp.reemplazo && tp.entra, 'turno planificado: «Llegará tarde» lo deja en gris; «Reemplazar» (mismo cargo) saca al planificado y pone al reemplazo; al marcar entra solo');
  ok(tp.pendiente && tp.inicia, 'turno planificado: la tarea planificada no arranca sola; al iniciarla vienen seleccionados quienes la tenían');
  ok(tp.ofrece && tp.aLinea && tp.modalPos && tp.alTurno, 'posición del día: el supervisor pasa a la línea a quien marcó como operador (sale del tablero) y lo devuelve al turno; queda registrado');
  ok(tp.refTexto && tp.refTareas && tp.refGente && tp.vacio, 'planificar turno: toma de referencia el turno anterior (gente con su tarea principal y tareas con lo hecho); «Empezar vacío» lo limpia');
  const op = await page.evaluate(async () => {
    const r = {}, SRV = window.__SRV, H = 3600000, orig = { turno: S.turno, act: S.tareasActivas, hist: S.historial };
    if (!SRV.personal.some(x => x.id === 'tmp_op1')) SRV.personal.push({ key: STATE_KEY, id: 'tmp_op1', nombre: 'Ope Uno', cedula: 'Xtmp_op1', puesto_def: 'operador', activo: true });
    const c = { id: 'tmp_op1', nombre: 'Ope Uno', cargo: 'operador' }, tc = S.tareasCat.find(t => t.prod > 0) || S.tareasCat[0];
    S.turno = { id: 'tOp', fecha: hoyStr(), hora: '08:00', inicio: Date.now() - 2 * H, equipo: [c, { id: 'tmp_sx', nombre: 'Sup X', cargo: 'supervisor' }], tareasDia: [], hpPorPersona: 8 };
    S.tareasActivas = [{ id: 'taOp', tareaId: tc.id, tarea: tc.nombre, clienteId: '', cliente: 'Cliente Op', colaboradores: [c], inicio: Date.now() - H, cantAcum: 0, unidad: tc.unidad || 'pallet' }]; S.historial = [];
    await save();
    r.boton = !!document.getElementById('btnIngresarOperador');
    await opInicio(); const ap = () => document.getElementById('opApp');
    r.lista = !ap().classList.contains('hidden') && /Ope Uno/.test(ap().innerHTML) && !/Sup X/.test(ap().innerHTML);
    _op.persona = _op.L.find(x => x.id === 'tmp_op1'); _op.paso = 'cedula'; renderOP();
    document.getElementById('opCed').value = 'mala'; await opEntrar(); r.cedMal = /Cédula incorrecta/.test(ap().innerHTML) && !_op.ses;
    document.getElementById('opCed').value = 'Xtmp_op1'; await opEntrar();
    r.tarjeta = _op.paso === 'conteo' && new RegExp(tc.nombre).test(ap().innerHTML) && /Tiempo en la tarea/.test(ap().innerHTML) && /onclick="sumarOP\(5\)"/.test(ap().innerHTML) && !/sumarOP\(10\)/.test(ap().innerHTML);
    await sumarOP(5); await sumarOP(5); await sumarOP(5); await sumarOP(-1);
    r.cuenta = SRV.rows[STATE_KEY].value.tareasActivas[0].cantAcum === 14 && _op.est.tarea.cant === 14;
    await reload(); r.sync = S.tareasActivas[0].cantAcum === 14;
    // el supervisor le asigna otra tarea: la pantalla muestra la nueva y arranca en 0
    const tc2 = S.tareasCat.find(t => t.id !== tc.id) || tc; S.tareasActivas = [{ id: 'taOp2', tareaId: tc2.id, tarea: tc2.nombre + ' (2)', clienteId: '', cliente: 'Otro', colaboradores: [c], inicio: Date.now(), unidad: tc2.unidad || 'pallet' }]; await save();
    await cargarEstadoOP(); r.nueva = _op.est.tarea.id === 'taOp2' && _op.est.tarea.cant === 0 && /\(2\)/.test(ap().innerHTML) && /Nueva tarea asignada/.test(ap().innerHTML) && /<b id="opN">0<\/b>/.test(ap().innerHTML);
    r.guarda = !!localStorage.getItem(OP_KEY);
    // sin tarea: lo dice y espera
    S.tareasActivas = []; await save(); await cargarEstadoOP(); r.sinTarea = /Sin tarea asignada/.test(ap().innerHTML);
    await salirOP(); r.sale = ap().classList.contains('hidden') && !localStorage.getItem(OP_KEY);
    S.turno = orig.turno; S.tareasActivas = orig.act; S.historial = orig.hist; await save(); SRV.personal = SRV.personal.filter(x => x.id !== 'tmp_op1'); return r; });
  ok(op.boton && op.lista && op.cedMal && op.tarjeta, 'ingresar como operador: elige su nombre (solo operadores y ayudantes del turno), confirma con cédula y ve su tarea en curso');
  ok(op.cuenta && op.sync && op.guarda && op.sinTarea && op.sale, 'ingresar como operador: +1/+5 y − se guardan en su tarea (el supervisor lo ve); sin tarea lo indica; «Salir» cierra la sesión');
  ok(op.nueva, 'ingresar como operador: al asignarle otra tarea le sale la nueva con el conteo en 0 y el aviso');
  ok(la.verde && la.amarillo && la.rojo && la.sinParos && la.arranque && la.meta && la.pinta, 'ingresar como línea: semáforo verde/amarillo/rojo según los pallets esperados a esta hora (sin paros ni almuerzo), con toda la pantalla del color');
  const semT = await page.evaluate(async () => {
    const H = 3600000, guard = S.lineas, t0 = Date.now() - 4 * H, mk = (k, nombre) => ({ ...nuevaLinea(S.lineasTipo[0], 16, 8, hoyStr()), nombre, estado: 'corriendo', inicio: t0, pallets: Array.from({ length: k }, (_, i) => t0 + i * 60000) });
    const v = mk(8, 'SemV'), a = mk(7, 'SemA'), rj = mk(4, 'SemR'); S.lineas = [...guard, v, a, rj]; asignarLetras();
    const div = document.createElement('div'); div.innerHTML = htmlBloques([v, a, rj], '');
    const c = [...div.querySelectorAll('.lb')].map(x => ['verde', 'amarillo', 'rojo'].find(k => x.classList.contains('sem-' + k)));
    const tv = tvLineasBody(), r = { lista: c.join() === 'verde,amarillo,rojo' && /Vamos bien/.test(div.innerHTML) && /Muy abajo/.test(div.innerHTML),
      tv: /tvl tvl-corriendo sem sem-verde/.test(tv) && /sem sem-amarillo/.test(tv) && /sem sem-rojo/.test(tv) };
    abrirLinea(rj.id); r.detalle = !!document.querySelector('#modalLinea .lm-sem.sem-rojo'); hideModal('modalLinea');
    // TV · filtros de fecha y tipo de línea
    const ay = fechaMenos(hoyStr(), 1), vieja = { ...mk(12, 'SemAyer'), fecha: ay, estado: 'cerrada', fin: t0 + 8 * H, letra: 'A' }; S.lineas = [...S.lineas, vieja];
    r.tvFiltros = /class="tvl-filtros"/.test(tvLineasBody()) && /En vivo/.test(tvLineasBody());
    _tvTipo = 'noExiste'; r.tvTipo = /Sin líneas de producción hoy de|Sin líneas de producción hoy/.test(tvLineasBody()) && !/SemV/.test(tvLineasBody()); _tvTipo = S.lineasTipo[0].id; r.tvTipo = r.tvTipo && /SemV/.test(tvLineasBody());
    const todo = tvTodoBody(); r.tvTodo = /tvt-panel/.test(todo) && /tvl-grid/.test(todo) && /SemV/.test(todo) && (!S.turno || /en el turno/.test(todo)) && !/\$\d/.test(todo);
    _tvTipo = ''; _tvFecha = ay; const tvA = tvLineasBody(); r.tvFecha = /SemAyer/.test(tvA) && !/SemV/.test(tvA) && /Cierre del/.test(tvA); _tvFecha = '';
    S.lineas = guard; asignarLetras(); return r; });
  ok(semT.lista && semT.tv && semT.detalle, 'líneas: las tarjetas que ven supervisor, administrador y la TV se pintan verde/naranja/rojo según el ritmo (mismo semáforo que la tarjeta de la línea)');
  ok(semT.tvFiltros && semT.tvTipo && semT.tvFecha, 'TV · Líneas: filtro de fecha (ve el cierre de otro día) y de tipo de línea');
  ok(semT.tvTodo, 'TV · Todo: el turno (personas y lo que hacen) y las líneas en la misma pantalla, sin costos');
  const pd = await page.evaluate(async () => {
    const H = 3600000, guard = S.lineas, ay = fechaMenos(hoyStr(), 1), t = Date.parse(ay + 'T09:00:00'), P = k => Array.from({ length: k }, (_, i) => t + i * 60000);
    const mk = (fecha, meta, k, cliente) => ({ ...nuevaLinea(S.lineasTipo[0], meta, 8, fecha), cliente, estado: 'cerrada', inicio: t, fin: t + 8 * H, pallets: P(k), personas: [] });
    S.lineas = [...guard.filter(l => l.fecha !== ay), mk(ay, 15, 14, 'Cli Uno'), mk(ay, 10, 2, 'Cli Dos'), { ...mk(ay, 9, 0, 'X'), estado: 'pendiente' }];
    _rep = { id: 'produccion', desde: ay, hasta: ay }; irTab('rep:produccion');
    const T = tablasReporte().produccion, f = T[1], tot = T[T.length - 1], c = n => T[0].indexOf(n);
    const r = { fila: T[0].join() === 'Fecha,Realizado (pallets),Meta (pallets),Costo de líneas ($)' && f.slice(0, 3).join() === ay + ',16,25',
      total: tot.slice(0, 3).join() === 'TOTAL,16,25',
      pantalla: /Producción diaria/.test(document.querySelector('.rep-tit').textContent) && !!document.querySelector('#repBox tr.rep-total') };
    S.lineas = guard; _rep = { id: 'asisGeneral', desde: '', hasta: '' }; setNav('supervisor'); return r; });
  ok(pd.fila && pd.total && pd.pantalla, 'reportes: «Producción diaria» muestra por fecha lo realizado (todas las líneas) y la meta, con el total');
  const cli = await page.evaluate(async () => {
    const H = 3600000, guard = S.lineas, gt = JSON.parse(JSON.stringify(S.lineasTipo)), ay = fechaMenos(hoyStr(), 2), t = Date.parse(ay + 'T09:00:00'), r = {};
    openModalTipoLinea(S.lineasTipo[0].id); r.campos = !!document.getElementById('tlCosto') && !!document.getElementById('tlUdm');
    document.getElementById('tlCosto').value = '0.25'; document.getElementById('tlUdm').value = 'caja'; pintarTlCosto(); document.getElementById('tlCajas').value = '';
    await guardarTipoLinea(); r.pideCajas = document.getElementById('modalTipoLinea').classList.contains('show') || !S.lineasTipo[0].costo || S.lineasTipo[0].costo.udm !== 'caja';
    document.getElementById('tlCajas').value = '40'; await guardarTipoLinea();
    r.tipo = JSON.stringify(S.lineasTipo[0].costo) === JSON.stringify({ monto: 0.25, udm: 'caja', cajasPorPallet: 40 });
    irTab('ins:lineasCfg'); const cat = document.getElementById('insightsContent').innerHTML; r.catalogo = /Catálogo de líneas de producción/.test(cat) && /\$0\.25/.test(cat) && /por caja · 40 por paleta/.test(cat) && /Prod\. objetivo/.test(cat);
    const mk = (k, ps) => ({ ...nuevaLinea(S.lineasTipo[0], 10, 8, ay), estado: 'cerrada', inicio: t, fin: t + 8 * H, pallets: Array.from({ length: k }, (_, i) => t + i * 60000), personas: ps.map((x, i) => ({ id: 'q' + i, nombre: x, personaId: x, desde: t })) });
    const a = mk(10, ['p1', 'p2', 'p3']); r.copia = a.costo && a.costo.udm === 'caja';
    r.caja = costoLinea(a).total === 100;
    a.costo = { monto: 5, udm: 'paleta' }; r.paleta = costoLinea(a).total === 50;
    a.costo = { monto: 30, udm: 'persona' }; r.persona = costoLinea(a).total === 90;
    S.lineas = [...guard, a]; _rep = { id: 'lineas', desde: ay, hasta: ay };
    const T = tablasReporte(), L = T.lineas, P = T.produccion, c = n => L[0].indexOf(n);
    r.reporte = L[1][c('UdM del costo')] === 'persona' && L[1][c('Cantidad (UdM)')] === 3 && L[1][c('Costo de la línea ($)')] === 90 && P[1][3] === 90;
    // producción diaria por línea: cada línea, total del día y total del período
    const b2 = mk(4, ['p1']); b2.costo = null; b2.meta = 8; asignarLetras(); S.lineas = [...guard, a, b2]; asignarLetras();
    _rep = { id: 'prodLinea', desde: ay, hasta: ay }; irTab('rep:prodLinea');
    const PL = tablasReporte().prodLinea, cp = n => PL[0].indexOf(n), fila = PL.find(x => x[1] === lin(a)), dia = PL.find(x => x[1] === 'Total del día'), tot = PL[PL.length - 1];
    r.porLinea = PL[0].slice(0, 6).join() === 'Fecha,Línea,Realizado,Meta,%,Cliente' && fila && fila[cp('Realizado')] === 10 && fila[cp('Meta')] === 10
      && dia && dia[cp('Realizado')] === 14 && dia[cp('Meta')] === 18 && tot[0] === 'TOTAL' && tot[cp('Realizado')] === 14
      && /Producción diaria por línea/.test(document.querySelector('.rep-tit').textContent) && !!document.querySelector('#repBox tr.rep-sub') && !!document.querySelector('#repBox tr.rep-total');
    // resumen por línea: dos días de la misma línea se suman en una sola fila
    const a2 = { ...mk(6, ['p1']), id: 'a2', fecha: fechaMenos(hoyStr(), 3), costo: null, meta: 10 }; S.lineas = [...guard, a, b2, a2]; asignarLetras();
    _rep = { id: 'resLinea', desde: fechaMenos(hoyStr(), 3), hasta: ay }; irTab('rep:resLinea');
    const RL = tablasReporte().resLinea, cr = n => RL[0].indexOf(n), fl = RL.filter(x => x[0] === a.nombre && x[0] !== 'TOTAL');
    r.resumen = RL[0].slice(0, 5).join() === 'Línea,Realizado,Meta,%,Días' && fl.length === 1 && fl[0][cr('Realizado')] === 20 && fl[0][cr('Meta')] === 28 && fl[0][cr('Días')] === 2
      && RL[RL.length - 1][0] === 'TOTAL' && RL[RL.length - 1][cr('Realizado')] === 20 && /Resumen de producción por línea/.test(document.querySelector('.rep-tit').textContent);
    // línea y cuadrilla: la línea A de dos días suma sus pallets en el rango; debajo, las personas que estuvieron en ella
    a.letra = 'A'; a2.letra = 'A'; b2.letra = 'B'; a2.personas = [{ id: 'z1', nombre: 'p9', personaId: 'p9', desde: Date.parse(a2.fecha + 'T09:00:00') }, { id: 'z2', nombre: 'p1', personaId: 'p1', desde: Date.parse(a2.fecha + 'T09:00:00') }];
    _rep = { id: 'cuadLinea', desde: fechaMenos(hoyStr(), 3), hasta: ay }; irTab('rep:cuadLinea');
    const CQ = tablasReporte().cuadLinea, hA = CQ.findIndex(x => /^Línea A · /.test(x[0])), hB = CQ.findIndex(x => /^Línea B · /.test(x[0]));
    const debajoA = CQ.slice(hA + 1, hB).map(x => x[1]);
    r.cuadrilla = CQ[0].slice(0, 3).join() === 'Línea,Persona,Cantidad' && CQ[hA][2] === 16 && CQ[hA][5] === 2 && debajoA.join() === 'p1,p2,p3,p9'
      && CQ.slice(hA + 1, hB).find(x => x[1] === 'p1')[5] === 2 && CQ[hB][2] === 4 && CQ[CQ.length - 1][0] === 'TOTAL' && CQ[CQ.length - 1][2] === 20
      && document.querySelectorAll('#repBox .cq-linea').length === 2 && /16 pallets/.test(document.querySelector('#repBox .cq-linea .cq-hdr').textContent) && document.querySelectorAll('#repBox .cq-linea')[0].querySelectorAll('.cq-per').length === 4;
    _rep = { id: 'cuadLinea', desde: ay, hasta: ay }; r.rango = tablasReporte().cuadLinea.find(x => /^Línea A · /.test(x[0]))[2] === 10;
    // filtro «Tipo de línea»: con otro tipo, la línea de prueba no aparece; con el suyo, sí
    const otro = { ...JSON.parse(JSON.stringify(S.lineasTipo[0])), id: 'tipoOtro', nombre: 'Otro tipo' }; S.lineasTipo = [...S.lineasTipo, otro];
    const o1 = { ...mk(7, ['p5']), id: 'o1', tipoId: 'tipoOtro', nombre: 'Otro tipo', costo: null, meta: 9 }; S.lineas = [...guard, a, b2, a2, o1];
    _rep = { id: 'produccion', desde: fechaMenos(hoyStr(), 3), hasta: ay, tipo: '' }; irTab('rep:produccion');
    const sel = document.getElementById('repTipo'); r.filtroUI = !!sel && [...sel.options].some(o => o.value === 'tipoOtro');
    const totP = () => { const P = tablasReporte().produccion; return P[P.length - 1][1]; };
    const todos = totP(); _rep.tipo = 'tipoOtro'; const soloOtro = totP(); _rep.tipo = S.lineasTipo[0].id; const soloA = totP();
    r.filtro = todos === 27 && soloOtro === 7 && soloA === 20 && !tablasReporte().cuadLinea.some(x => /Otro tipo/.test(x[0]));
    pintarReportes(); r.etiqueta = /Producción diaria/.test(document.querySelector('.rep-tit').textContent) && /· Empaque|· [^·]+$/.test(document.querySelector('.rep-acc span').textContent);
    _rep.tipo = '';
    S.lineas = guard; S.lineasTipo = gt; _rep = { id: 'asisGeneral', desde: '', hasta: '' }; return r; });
  ok(cli.campos && cli.pideCajas && cli.tipo && cli.copia && cli.catalogo, 'catálogo de líneas (como el de tareas): costo y UdM (persona, paleta o caja; por caja pide cajas por paleta); la línea nueva lo copia');
  ok(cli.caja && cli.paleta && cli.persona && cli.reporte && cli.porLinea && cli.resumen && cli.cuadrilla && cli.rango && cli.filtroUI && cli.filtro, 'costo de la línea: por caja (paletas × cajas), por paleta o por persona; sale en «Líneas de producción» y «Producción diaria»; «Producción diaria por línea» con total del día y del período; «Resumen de producción por línea» con el total de cada línea en el rango; «Producción por línea y cuadrilla» (línea A con su total y las personas debajo); filtro «Tipo de línea»');
  const aj = await page.evaluate(() => {
    const r = {}, dom = '2026-11-22', sab = '2026-11-21', ts = (f, h) => new Date(f + 'T' + h + ':00').toISOString();
    const M = (f, e, sa) => [{ persona_id: 'zz', tipo: 'entrada', ts: ts(f, e) }, ...(e < '13:00' ? [{ persona_id: 'zz', tipo: 'salida_almuerzo', ts: ts(f, '13:00') }, { persona_id: 'zz', tipo: 'regreso_almuerzo', ts: ts(f, '14:00') }] : []), { persona_id: 'zz', tipo: 'salida', ts: ts(f, sa) }];
    const sin = diaAsistencia(M(dom, '08:00', '17:00'), dom); r.antes = sin.descanso && sin.extra === 0;
    S.ajustesAsis = { ['zz|' + dom]: { jornada: 8, extraAut: true }, ['zz|' + sab]: { jornada: 2, extraAut: true, motivo: 'De 8 a 5 regular' } };
    const d = diaAsistencia(M(dom, '08:00', '17:00'), dom), s6 = diaAsistencia(M(sab, '15:00', '21:00'), sab);
    r.domingo = !d.descanso && d.jornada === 8 && d.extra === 0; r.sabado = s6.jornada === 2 && Math.abs(s6.extra - 4) < 0.01 && autorizadoDia('zz', sab) >= 4 && !!s6.ajuste;
    delete S.ajustesAsis; return r; });
  ok(aj.antes && aj.domingo && aj.sabado, 'asistencia: ajuste del administrador por persona y día (jornada regular de ese día y sobretiempo autorizado)');
  await page.setViewportSize({ width: 844, height: 390 });
  const laH = await page.evaluate(async () => {
    const t0 = Date.now() - 2 * 3600000; _la = { ..._la, paso: 'conteo', ses: { nombre: 'Prueba' }, est: { existe: true, letra: 'A', nombre: 'Prueba', estado: 'corriendo', inicio: t0, meta: 16, horas: 8, pallets: [t0], paros: [], almuerzos: [] } };
    mostrarLA(true); renderLA();
    const q = s => document.querySelector('#lineaApp ' + s).getBoundingClientRect(), ring = q('.la-big'), btns = q('.la-btns');
    const r = { fila: getComputedStyle(document.querySelector('.la-cuerpo')).flexDirection === 'row', lado: btns.left >= ring.right - 1, cabe: btns.bottom <= innerHeight + 1 };
    mostrarLA(false); return r; });
  await page.setViewportSize({ width: 420, height: 900 });
  ok(laH.fila && laH.lado && laH.cabe, 'ingresar como línea: en horizontal el conteo queda a la izquierda y los botones a la derecha, sin salirse de la pantalla');
  ok(qp.tarjeta, 'línea en marcha: quien salió de la línea ya no cuenta en la tarjeta ni recibe la salida al cerrar');
  const dn = await page.evaluate(async () => {
    const SRV = window.__SRV, ay = fechaMenos(hoyStr(), 1), r = {};
    if (!SRV.personal.some(x => x.id === 'tmp_dn')) SRV.personal.push({ key: STATE_KEY, id: 'tmp_dn', nombre: 'Dia Nuevo', cedula: '5555', puesto_def: 'linea', activo: true });
    const t = Math.max(Date.now() - 19 * 3600000, new Date(ay + 'T18:00:00').getTime());
    SRV.marcas.push({ id: ++SRV.marcaSeq, key: STATE_KEY, persona_id: 'tmp_dn', nombre: 'Dia Nuevo', fecha: ay, tipo: 'entrada', puesto: 'linea', ts: new Date(t).toISOString(), por: 'admin', anulado: false });
    await cargarPersonal(); await cargarMarcas();
    const h = new Date().getHours(); r.aplica = h >= 5;
    if (!r.aplica) { await limpiarTmp(); return r; }
    r.fuera = estadoMarca('tmp_dn').estado === 'fuera';
    r.servidor = (await rpc('ch_marcar', { p_token: SESSION.token, p_key: STATE_KEY, p_persona: 'tmp_dn', p_cedula: '5555', p_tipo: 'salida' }).catch(e => e.message)) === 'SECUENCIA';
    const m = await rpc('ch_marcar', { p_token: SESSION.token, p_key: STATE_KEY, p_persona: 'tmp_dn', p_cedula: '5555', p_tipo: 'entrada', p_puesto: 'linea' });
    const auto = SRV.marcas.find(x => x.persona_id === 'tmp_dn' && x.tipo === 'salida');
    r.ok = m.fecha === hoyStr() && auto && auto.fecha === ay && /Salida automática/.test(auto.motivo) && Date.parse(auto.ts) < Date.parse(m.ts);
    await limpiarTmp(); return r; });
  ok(!dn.aplica || (dn.fuera && dn.servidor && dn.ok), 'marcaje: desde las 5:00 de un día nuevo se marca entrada; la entrada abierta de ayer se cierra sola (salida automática)');
  const jst = await page.evaluate(async () => {
    const SRV = window.__SRV, f = fechaMenos(hoyStr(), 3), g = fechaMenos(hoyStr(), 4), r = {};
    const mk = (id, nombre, puesto, fecha, h) => { if (!SRV.personal.some(x => x.id === id)) SRV.personal.push({ key: STATE_KEY, id, nombre, cedula: 'X' + id, puesto_def: puesto, activo: true });
      SRV.marcas.push({ id: ++SRV.marcaSeq, key: STATE_KEY, persona_id: id, nombre, fecha, tipo: 'entrada', puesto, ts: new Date(fecha + 'T' + h + ':00').toISOString(), por: 'admin', anulado: false }); };
    mk('tmp_j1', 'Op Sin Turno', 'operador', f, '08:20'); mk('tmp_j2', 'Linea Sin Turno', 'linea', f, '08:10');
    S.turnosHistorial.push({ id: 'tjst', fecha: g, hora: '08:00', inicio: Date.now(), fin: Date.now(), equipo: [], historial: [], estado: 'cerrado' }); await save();
    mk('tmp_j3', 'Op Con Turno', 'operador', g, '08:20');
    Object.keys(localStorage).filter(k => k.startsWith('ch_jst_')).forEach(k => localStorage.removeItem(k));
    const n = await jornadaSinTurnoAuto();
    const de = id => SRV.marcas.filter(m => m.persona_id === id && !m.anulado).map(m => m.tipo + '@' + new Date(m.ts).getHours()).join(',');
    r.op = de('tmp_j1') === 'entrada@8,salida_almuerzo@12,regreso_almuerzo@13,salida@17';
    r.linea = de('tmp_j2') === 'entrada@8';
    r.conTurno = de('tmp_j3') === 'entrada@8';
    r.n = n >= 1; r.unaVez = (await jornadaSinTurnoAuto()) === 0;
    S.turnosHistorial = S.turnosHistorial.filter(t => t.id !== 'tjst'); await save(); await limpiarTmp(); return r; });
  ok(jst.op && jst.n && jst.unaVez, 'día sin turno: la app completa sola la jornada de 8 a 5 (con almuerzo) a supervisor, ayudante y operador sin salida');
  ok(jst.linea && jst.conTurno, 'día sin turno: no toca al personal de línea ni los días que sí tuvieron turno');
  ok(pi.excel && pi.insights && pi.causas, 'paros/insumos: Excel (Paros e Insumos de línea), Insights y causas configurables');

  // 9g) Marcaje de asistencia: personal con cédula, tablet en modo quiosco, turno armado solo, horas pagadas, planilla
  const mk = await page.evaluate(async () => {
    const r = {}, c0 = window.confirm; window.confirm = () => true;
    hideModal('modalLinea'); S.tareasActivas = []; S.historial.forEach(h => h.cantPend = false);
    // alta de personal (admin): colaborador del maestro + supervisor + persona de línea
    const alta = async (id, nombre, ced, puesto) => { openModalPersona(id); document.getElementById('peNombre').value = nombre; document.getElementById('peCedula').value = ced; _pePuesto = puesto; await guardarPersona(); };
    await alta('c1', 'Juan Pérez', '8-111-1111', 'operador'); await alta(null, 'Sara Supervisora', '8-222-2222', 'supervisor'); await alta(null, 'Rosa Línea', 'E-8-333', 'linea');
    openModalPersona(); document.getElementById('peNombre').value = 'Copia'; document.getElementById('peCedula').value = '8-111-1111'; await guardarPersona();
    r.dup = /ya está registrada/.test(document.getElementById('peErr').textContent); hideModal('modalPersona');
    r.cifrada = !JSON.stringify(S).includes('8-111-1111') && !JSON.stringify(window.__SRV.rows.ctrl_horas_test.value).includes('8-111-1111');
    const sara = _personal.find(p => p.nombre === 'Sara Supervisora').id, rosa = _personal.find(p => p.nombre === 'Rosa Línea').id;
    // tablet en modo quiosco
    await activarKiosco();
    r.kiosco = document.body.classList.contains('en-kiosco') && !document.getElementById('viewMarcaje').classList.contains('hidden') && document.querySelectorAll('#kiGrid .ki-p').length === 3;
    const marcar = async (pid, ced, tipo, puesto, bodega) => { abrirMarca(pid); if (tipo) _marca.tipo = tipo; if (puesto) _marca.puesto = puesto; _marca.bodega = bodega || _marca.bodega || bodegas()[0]; document.getElementById('mmCedula').value = ced; await confirmarMarca(); await new Promise(res => setTimeout(res, 20)); };
    abrirMarca('c1'); r.soloEntrada = [...document.querySelectorAll('#mmAcciones button')].map(b => b.dataset.t).join() === 'entrada' && _marca.puesto === 'operador';
    await marcar('c1', '0000', 'entrada'); r.cedulaMala = /Cédula incorrecta/.test(document.getElementById('mmErr').textContent) && window.__SRV.marcas.length === 0;
    hideModal('modalMarca');
    await marcar('c1', '8-111-1111', 'entrada'); r.ok = !document.getElementById('kiOk').classList.contains('hidden') && /Bienvenido, Juan/.test(document.getElementById('kiOkTit').textContent);
    await marcar(sara, '8-222-2222', 'entrada', 'supervisor'); await marcar(rosa, 'e-8-333', 'entrada', 'linea');
    // con el turno abierto: el operador queda con sus marcajes; la supervisora entra al tablero; la de línea no
    const e1 = S.turno.equipo.find(c => c.id === 'c1'), es = S.turno.equipo.find(c => c.id === sara);
    r.turno = e1 && e1.marcas && e1.marcas.length === 1 && es && es.cargo === 'supervisor' && !S.turno.equipo.some(c => c.id === rosa);
    r.linea = disponiblesLinea().some(p => p.id === rosa);
    await marcar('c1', '8-111-1111', 'salida_almuerzo'); r.almuerzo = (actDe('c1') || {}).causa === 'almuerzo';
    abrirMarca('c1'); r.accAlm = [...document.querySelectorAll('#mmAcciones button')].map(b => b.dataset.t).join() === 'salida'; hideModal('modalMarca');
    await marcar('c1', '8-111-1111', 'regreso_almuerzo'); r.regreso = !actDe('c1');
    abrirMarca('c1'); r.accPres = [...document.querySelectorAll('#mmAcciones button')].map(b => b.dataset.t).join() === 'salida'; hideModal('modalMarca');
    // el supervisor pone el almuerzo en el turno: queda en el marcaje, y al terminarlo, el regreso
    await pausar(['c1'], 'almuerzo'); await new Promise(res => setTimeout(res, 40)); r.pausaMarca = estadoMarca('c1').estado === 'almuerzo';
    await liberar(['c1']); await new Promise(res => setTimeout(res, 60)); r.pausaReg = estadoMarca('c1').estado === 'presente' && !actDe('c1');
    await marcar('c1', '8-111-1111', 'salida'); r.salida = !!salioDelTurno(S.turno.equipo.find(c => c.id === 'c1')) && /Salió a las/.test(document.querySelector('.pc[data-pid="c1"]').innerHTML);
    r.secuencia = (await rpc('ch_marcar', { p_token: SESSION.token, p_key: STATE_KEY, p_persona: sara, p_cedula: '8-222-2222', p_tipo: 'regreso_almuerzo' }).catch(e => e.message)) === 'SECUENCIA';
    // salir del modo marcaje: pide la contraseña del administrador
    kioscoAdmin('salir'); document.getElementById('apPass').value = 'mala'; await confirmarAdminPass(); r.salirMal = document.body.classList.contains('en-kiosco');
    document.getElementById('apPass').value = 'secreto1'; await confirmarAdminPass(); r.salirBien = !document.body.classList.contains('en-kiosco') && !enKiosco();
    // horas pagadas desde el marcaje: 8:00–12:00 y 13:00–18:00 = 9 h → 8 h de jornada + 1 h de sobretiempo
    const H = 3600000, b = new Date('2026-10-20T08:00:00').getTime(), c = { id: 'zz', nombre: 'Test', cargo: 'operador', marcas: [{ tipo: 'entrada', ts: b }, { tipo: 'salida_almuerzo', ts: b + 4 * H }, { tipo: 'regreso_almuerzo', ts: b + 5 * H }, { tipo: 'salida', ts: b + 10 * H }] };
    const k = calcTurno({ fecha: '2026-10-20', inicio: b, fin: b + 10 * H, equipo: [c], hpPorPersona: 8 }, [{ id: 'x', tareaId: 't1', tarea: 'x', colaboradores: [c], inicio: b, fin: b + 4 * H, durH: 4 }], [], b + 10 * H), p = k.per.zz;
    r.pagadas = Math.abs(p.pagadasH - 9) < 1e-9 && Math.abs(p.extra - 1) < 1e-9 && Math.abs(p.libre - 5) < 1e-9 && Math.abs(p.pagado - p.rate * (8 + (getConfig().multSobretiempo || 1.5))) < 0.01;
    const d = diaAsistencia([{ tipo: 'entrada', ts: new Date('2026-10-20T08:20:00').getTime() }, { tipo: 'salida', ts: new Date('2026-10-20T16:20:00').getTime() }], '2026-10-20');
    r.tarde = d.tarde === 15 && Math.abs(d.horas - 8) < 1e-9;
    // planilla: período, detalle, corrección con motivo y exportación
    setNav('insights'); await cargarAsistencia(hoyStr(), hoyStr());
    const R = resumenAsistencia(); r.planilla = R.length === 3 && R.find(o => o.id === 'c1').D.length === 1;
    verAsistencia('c1'); const sal = _asist.marcas.find(m => m.persona_id === 'c1' && m.tipo === 'salida');
    abrirCorreccion(sal.id); document.getElementById('coHora').value = '23:59'; await guardarCorreccion(); r.sinMotivo = !sal.corregido_por && !window.__SRV.marcas.find(m => m.id === sal.id).corregido_por;
    document.getElementById('coMotivo').value = 'Olvidó marcar'; await guardarCorreccion();
    const sm = window.__SRV.marcas.find(m => m.id === sal.id); r.correccion = sm.corregido_por === 'admin' && sm.motivo === 'Olvidó marcar';
    exportarAsistencia(); r.excel = window.__xlsx.w.s.slice(-3).map(x => x[0]).join('|') === 'Resumen por persona|Asistencia diaria|Marcajes';
    const resX = window.__xlsx.w.s.slice(-3)[0][1], tot = resX[resX.length - 1], RR = resumenAsistencia();
    r.total = tot[0] === 'TOTAL' && Math.abs(tot[2] - Math.round(RR.reduce((x, o) => x + o.horas, 0) * 100) / 100) < 0.011 && /rt-total/.test(buildAsistenciaSection());
    // aviso de llegada para el supervisor (no en la tablet)
    const nuevo = { id: 999, persona_id: sara, nombre: 'Sara Supervisora', fecha: hoyStr(), tipo: 'entrada', puesto: 'supervisor', ts: new Date().toISOString() };
    avisarMarcas([nuevo]); r.aviso = /Llegó Sara Supervisora/.test(document.getElementById('toast').textContent);
    hideModal('modalAsist'); setNav('supervisor'); window.confirm = c0; return r; });
  ok(mk.dup && mk.cifrada, 'marcaje: alta de personal; cédula repetida rechazada; la cédula no viaja con los datos de la app');
  ok(mk.kiosco, 'marcaje: la tablet queda en modo quiosco con el personal que tiene cédula');
  ok(mk.soloEntrada && mk.cedulaMala && mk.ok, 'marcaje: ofrece solo lo que corresponde, propone la posición, rechaza cédula incorrecta y confirma en grande');
  ok(mk.turno && mk.linea, 'marcaje: operador y supervisor al tablero del turno; la persona de línea a la cuadrilla disponible');
  ok(mk.almuerzo && mk.accAlm && mk.regreso && mk.salida, 'marcaje: almuerzo pone la pausa, el regreso la quita y la salida cierra su día en el tablero');
  ok(mk.accPres && mk.accAlm, 'marcaje: la tablet ya no ofrece marcar almuerzo, solo entrada y salida');
  ok(mk.pausaMarca && mk.pausaReg, 'turno: el almuerzo que pone el supervisor queda en el marcaje (salida y regreso)');
  ok(mk.secuencia, 'marcaje: el servidor rechaza marcajes fuera de secuencia');
  ok(mk.salirMal && mk.salirBien, 'marcaje: salir del modo quiosco pide la contraseña del administrador');
  ok(mk.pagadas && mk.tarde, 'marcaje: horas pagadas desde el marcaje (9 h = 8 + 1 extra); tardanza con tolerancia');
  ok(mk.total, 'asistencia: total de horas trabajadas del período según el marcaje (pantalla y Excel)');
  ok(mk.planilla && mk.sinMotivo && mk.correccion && mk.excel, 'asistencia: resumen del período, corrección solo con motivo (queda quién) y Excel de 3 hojas');
  ok(mk.aviso, 'marcaje: aviso de llegada al supervisor/administrador');

  // 9h) Notificaciones push de llegada
  const pu = await page.evaluate(async () => {
    const r = {}, c0 = window.confirm; window.confirm = () => true; const SRV = window.__SRV;
    SRV.push = []; await activarKiosco();
    const ivan = 'p_push'; await rpc('ch_personal_upsert', { p_token: SESSION.token, p_key: STATE_KEY, p_id: ivan, p_nombre: 'Iván Push', p_cedula: '8-999-0001', p_puesto: 'operador', p_activo: true }); await cargarPersonal();
    abrirMarca(ivan); _marca.bodega = bodegas()[1]; document.getElementById('mmCedula').value = '8-999-0001'; await confirmarMarca(); await new Promise(res => setTimeout(res, 30));
    const m = SRV.marcas.find(x => x.persona_id === ivan && x.tipo === 'entrada');
    r.pide = SRV.push.some(x => x.name === 'push-marcaje' && x.body.accion === 'marca' && x.body.marcaId === m.id) && m.push_enviado;
    const n = SRV.push.length; abrirMarca(ivan); _marca.tipo = 'salida_almuerzo'; document.getElementById('mmCedula').value = '8-999-0001'; await confirmarMarca(); await new Promise(res => setTimeout(res, 30));
    r.soloEntrada = SRV.push.length === n + 1 && SRV.push[n].body.accion === 'marca';
    abrirMarca(ivan); _marca.tipo = 'regreso_almuerzo'; document.getElementById('mmCedula').value = '8-999-0001'; await confirmarMarca(); await new Promise(res => setTimeout(res, 30));
    const rg = SRV.marcas.find(x => x.persona_id === ivan && x.tipo === 'regreso_almuerzo');
    r.regreso = SRV.push.length === n + 2 && SRV.push[n + 1].body.marcaId === rg.id && rg.push_enviado;
    r.unaVez = (await funcionPush({ accion: 'marca', token: SESSION.token, key: STATE_KEY, marcaId: m.id })).enviados === 0;
    r.tabletNoRecibe = avisosEstado() !== 'granted' ? !(await suscribirPush()) : true;   // sin permiso no se registra (en modo marcaje sí, si hay permiso)
    kioscoAdmin('salir'); document.getElementById('apPass').value = 'secreto1'; await confirmarAdminPass();
    r.sinPermiso = avisosEstado() !== 'granted' ? !(await suscribirPush()) : true;
    r.sw = /addEventListener\('push'/.test(await (await fetch('sw.js')).text());
    // admin, supervisor y responsable de línea registran su celular
    const t = SESSION.token, u = currentUser; currentUser = { ...u, rol: 'responsable' }; SRV.users.find(x => x.id === u.id).rol = 'responsable';
    r.permiso = (await rpc('ch_push_subscribe', { p_token: t, p_key: STATE_KEY, p_endpoint: 'https://push.example/x', p_p256dh: 'a', p_auth: 'b' }).catch(e => e.message)) === null;
    SRV.subs = SRV.subs.filter(x => x.endpoint !== 'https://push.example/x');
    SRV.users.find(x => x.id === u.id).rol = 'admin'; currentUser = u;
    window.confirm = c0; return r; });
  ok(pu.pide && pu.soloEntrada && pu.unaVez && pu.regreso, 'push: la tablet pide el aviso en cada marcaje (el servidor decide a quién según sus interruptores) y no se repite');
  ok(pu.tabletNoRecibe && pu.sinPermiso, 'push: los equipos sin permiso no se registran');
  ok(pu.sw && pu.permiso, 'push: el service worker muestra el aviso con la app cerrada; admin, supervisor y responsable registran su celular');

  // 9j) Avisos a elección: interruptores por usuario y avisos de producción
  const avs = await page.evaluate(async () => {
    const r = {}, SRV = window.__SRV, c0 = window.confirm; window.confirm = () => true;
    hideModal('modalAsist'); document.querySelectorAll('.overlay').forEach(o => o.classList.add('hidden'));
    // pantalla propia: todos los momentos con su interruptor, por omisión los del rol
    _misAvisos = null; await abrirAvisos();
    const sw = [...document.querySelectorAll('#avBody input[data-av]')], total = AVISOS_CAT.reduce((a, g) => a + (g.solo && !g.solo() ? 0 : g.items.length), 0);
    r.lista = sw.length === total && total >= 18 && !document.getElementById('modalAvisos').classList.contains('hidden') && /Mis avisos/.test(document.getElementById('avTitulo').textContent);
    r.porRol = sw.find(x => x.dataset.av === 'ent_op').checked && !sw.find(x => x.dataset.av === 'lin_mitad').checked;
    // apagar y encender: se guarda en el servidor y rige los avisos de esta app
    await cambiarAviso('ent_op', false); await cambiarAviso('lin_mitad', true);
    const mio = SRV.prefs[STATE_KEY + '|' + currentUser.id];
    r.guarda = mio && mio.ent_op === false && mio.lin_mitad === true && !avisoOn('ent_op') && avisoOn('lin_mitad');
    // en la app: la entrada de un operador ya no avisa a este usuario; la de un supervisor sí
    const tsAhora = new Date().toISOString(); showToast('-');
    avisarMarcas([{ id: 9101, persona_id: 'x1', nombre: 'Op Uno', fecha: hoyStr(), tipo: 'entrada', puesto: 'operador', ts: tsAhora }]);
    const t1 = document.getElementById('toast').textContent;
    avisarMarcas([{ id: 9102, persona_id: 'x2', nombre: 'Sup Dos', fecha: hoyStr(), tipo: 'entrada', puesto: 'supervisor', ts: tsAhora }]);
    r.filtra = !/Op Uno/.test(t1) && /Llegó Sup Dos/.test(document.getElementById('toast').textContent);
    hideModal('modalAvisos');
    // el administrador elige los avisos de otro usuario desde Usuarios
    const sup = SRV.users.find(u => u.rol === 'supervisor'); _usuarios = SRV.users.map(u => ({ id: u.id, nombre: u.nombre, username: u.username, rol: u.rol }));
    await abrirAvisos(sup.id);
    r.otro = /Avisos de/.test(document.getElementById('avTitulo').textContent) && document.querySelector('#avBody input[data-av="tur_libre"]').checked;
    await cambiarAviso('lin_meta', true);
    r.otroGuarda = SRV.prefs[STATE_KEY + '|' + sup.id].lin_meta === true && SRV.prefs[STATE_KEY + '|' + sup.id].tur_libre === true && avisoOn('lin_mitad');
    hideModal('modalAvisos');
    r.botonUsuarios = (() => { abrirSeccion('usuarios'); return /abrirAvisos\('/.test(document.getElementById('insightsContent').innerHTML); })(); setNav('supervisor');
    // producción: mitad, meta y riesgo salen una sola vez al servidor
    SRV.push = []; _avisados.clear();
    const H = 3600000, l = nuevaLinea(S.lineasTipo[0], 10, 8); S.lineas.push(l);
    Object.assign(l, { estado: 'corriendo', inicio: Date.now() - 4 * H, personas: [{ id: 'q1', nombre: 'Q', desde: Date.now() - 4 * H }], pallets: [] });
    const ev = () => SRV.push.filter(x => x.body.accion === 'evento').map(x => x.body.evento);
    l.pallets = [1, 2]; revisarProduccion(l); r.riesgo = ev().includes('lin_riesgo') && !ev().includes('lin_mitad');
    l.pallets = [1, 2, 3, 4, 5]; revisarProduccion(l); revisarProduccion(l); r.mitad = ev().filter(e => e === 'lin_mitad').length === 1;
    l.pallets = Array.from({ length: 10 }, (_, i) => i); revisarProduccion(l); r.meta = ev().includes('lin_meta');
    const rel = SRV.push.find(x => x.body.evento === 'lin_meta').body; r.texto = /Meta cumplida/.test(rel.titulo) && rel.data.lid === l.id && rel.ref === 'meta|' + l.id;
    l.estado = 'cerrada'; l.fin = Date.now(); revisarProduccion(l); r.cierre = ev().includes('lin_cierre');
    r.unaVezServidor = (await funcionPush({ accion: 'evento', token: SESSION.token, key: STATE_KEY, evento: 'lin_meta', ref: 'meta|' + l.id })).repetido === true;
    S.lineas = S.lineas.filter(x => x.id !== l.id);
    window.confirm = c0; return r; });
  ok(avs.lista && avs.porRol, 'avisos: pantalla con todos los momentos y su interruptor; por omisión los de su rol');

  // Pedidos de personal de clientes (Door Logistic): apagado por omisión; el cliente solo ve los de su empresa
  const ped = await page.evaluate(async () => {
    const r = {}, yo = currentUser, cfg0 = { ...S.config }, ped0 = S.pedidosPersonal, uc0 = S.usuariosCliente;
    S.config.pedidosClientes = false; setNav('pedidos');
    r.apagado = _nav === 'supervisor' && document.getElementById('viewPedidos').classList.contains('hidden') && pedidosBadge() === 0;
    S.config.pedidosClientes = true; S.usuariosCliente = { cli: 'kA' };
    S.clientes.push({ id: 'kA', nombre: 'Cliente A' }, { id: 'kB', nombre: 'Cliente B' });
    const man = fechaManana();
    S.pedidosPersonal = [{ id: 'pa', clienteId: 'kA', fecha: man, inicio: '08:00', fin: '17:00', lineas: [{ tipo: 'ag', cant: 3, conf: 0 }], estado: 'pendiente', log: [] },
      { id: 'pb', clienteId: 'kB', fecha: man, inicio: '08:00', fin: '17:00', lineas: [{ tipo: 'linea', cant: 5, conf: 0 }], estado: 'pendiente', log: [] }];
    r.badge = pedidosBadge() === 2;
    setNav('pedidos'); r.interno = /Cliente A/.test(document.getElementById('pedidosContent').innerHTML) && /Cliente B/.test(document.getElementById('pedidosContent').innerHTML);
    abrirRespuesta('pa', 'confirmar'); document.querySelector('#prLineas input').value = '2'; await responderPedido();
    const pa = S.pedidosPersonal.find(p => p.id === 'pa');
    r.parcial = pa.estado === 'parcial' && pa.lineas[0].conf === 2 && pa.vistoCliente === false && /Confirmó 2 de 3/.test(pa.log[0].a);
    abrirRespuesta('pb', 'rechazar'); document.getElementById('prNota').value = ''; await responderPedido();
    r.motivo = S.pedidosPersonal.find(p => p.id === 'pb').estado === 'pendiente';
    hideModal('modalPedidoResp');
    currentUser = { ...yo, rol: 'cliente', username: 'cli', nombre: 'Cli' }; setNav('supervisor');
    r.cliente = _nav === 'pedidos' && pedidosVisibles().map(p => p.id).join() === 'pa' && !/Cliente B/.test(document.getElementById('pedidosContent').innerHTML);
    currentUser = yo; S.config = cfg0; S.pedidosPersonal = ped0; S.usuariosCliente = uc0; S.clientes = S.clientes.filter(c => !['kA', 'kB'].includes(c.id));
    document.querySelectorAll('.overlay').forEach(o => o.classList.add('hidden')); setNav('supervisor'); await save();
    return r; });
  ok(ped.apagado, 'pedidos de clientes: apagado por omisión (DP World no lo ve)');
  ok(ped.badge && ped.interno, 'pedidos de clientes: la empresa ve los de todos sus clientes con la insignia de por confirmar');
  ok(ped.parcial && ped.motivo, 'pedidos de clientes: confirmar parcial deja historial; rechazar exige motivo');
  ok(ped.cliente, 'pedidos de clientes: el cliente solo entra a sus pedidos y no ve los de otra empresa');

  // Cliente del día en el marcaje (Door): apagado no se pide; encendido es obligatorio y queda en la marca
  const mcl = await page.evaluate(async () => {
    const r = {}, SRV = window.__SRV, cfg0 = { ...S.config }, cli0 = S.clientes.slice();
    SRV.personal.push({ key: STATE_KEY, id: 'pcl1', nombre: 'Prueba Cliente', cedula: '9-999-9999', puesto_def: 'ag', activo: true, contingente: false, creado_por: 'admin' });
    await cargarPersonal(); await cargarMarcas();
    S.config.marcajeCliente = false; abrirMarca('pcl1');
    r.apagado = document.getElementById('mmClienteField').classList.contains('hidden');
    S.clientes = [{ id: 'kq', nombre: 'Cliente Q' }, { id: 'kr', nombre: 'Cliente R' }]; S.config.marcajeCliente = true;
    S.pedidosPersonal = (S.pedidosPersonal || []).concat([{ id: 'pq', clienteId: 'kr', fecha: hoyStr(), lineas: [{ tipo: 'ag', cant: 1, conf: 1 }], estado: 'confirmado', log: [] }]);
    abrirMarca('pcl1');
    const chips = [...document.querySelectorAll('#mmClientes .chip')].map(c => c.textContent);
    r.encendido = !document.getElementById('mmClienteField').classList.contains('hidden') && /Cliente R.*Pedido de hoy/.test(chips[0]) && _marca.cliente === 'Cliente R';
    _marca.cliente = ''; _marca.bodega = bodegas()[0] || ''; pintarMarca();
    document.getElementById('mmCedula').value = '9-999-9999'; await confirmarMarca();
    r.obligatorio = /cliente/.test(document.getElementById('mmErr').textContent) && !SRV.marcas.some(m => m.persona_id === 'pcl1');
    setMarcaCliente(0); await confirmarMarca();
    const m = SRV.marcas.find(x => x.persona_id === 'pcl1' && x.tipo === 'entrada');
    r.guarda = !!m && m.cliente === 'Cliente Q' && /Cliente Q/.test(document.getElementById('kiOkSub').textContent);
    document.getElementById('kiOk').classList.add('hidden');
    S.config = cfg0; S.clientes = cli0; S.pedidosPersonal = S.pedidosPersonal.filter(p => p.id !== 'pq');
    SRV.marcas = SRV.marcas.filter(x => x.persona_id !== 'pcl1'); SRV.personal = SRV.personal.filter(x => x.id !== 'pcl1');
    await cargarPersonal(); await cargarMarcas(); document.querySelectorAll('.overlay').forEach(o => o.classList.add('hidden')); await save();
    return r; });
  ok(mcl.apagado, 'marcaje: sin la función encendida no pide cliente (DP World)');
  ok(mcl.encendido, 'marcaje con cliente: primero los clientes con pedido confirmado de hoy y propone ese');
  ok(mcl.obligatorio && mcl.guarda, 'marcaje con cliente: es obligatorio en la entrada y queda guardado en la marca');

  // Planilla, cobros y proformas (Door): apagado por omisión; rubros por día, sobretiempo y maquila; el cliente aprueba con check
  const fac = await page.evaluate(async () => {
    const r = {}, yo = currentUser, c0 = window.confirm, cfg0 = { ...S.config }, bk = {};
    ['clientes', 'proformas', 'lineas', 'lineasTipo', 'servicios', 'tarifasCliente', 'fichas', 'usuariosCliente'].forEach(k => bk[k] = JSON.parse(JSON.stringify(S[k])));
    window.confirm = () => true;
    S.config.facturacion = false; setNav('planilla'); r.apagado = _nav === 'supervisor' && document.getElementById('viewCobros').classList.contains('hidden');
    S.config.facturacion = true; S.config.itbms = 7; S.config.horaInicio = '08:00'; S.config.horaFin = '17:00'; S.config.horasAlmuerzo = 1; S.config.multSobretiempo = 1.5;
    S.clientes = [{ id: 'kF', nombre: 'Cliente F' }]; S.usuariosCliente = { clif: 'kF' };
    S.servicios = [{ id: 'sa', nombre: 'Ayudante', puesto: 'ag', costoDia: 30, ventaDia: 40 }, { id: 'ss', nombre: 'Supervisor', puesto: 'supervisor', costoDia: 50, ventaDia: 80 }, { id: 'sl', nombre: 'Línea', puesto: 'linea', costoDia: 25, ventaDia: 35 }];
    S.tarifasCliente = { kF: { sa: 44 } }; S.fichas = { fa: { cedula: '8-1-1' } }; S.proformas = [];
    // miércoles fijo (sin recargo de fin de semana); Ana trabaja 08:00–19:00 sin almuerzo marcado: 11 h, 3 de sobretiempo
    const f = '2026-11-18', ts = hm => new Date(f + 'T' + hm + ':00').toISOString();
    const mk = (id, pid, nom, tipo, hm, puesto) => ({ id, persona_id: pid, nombre: nom, fecha: f, tipo, puesto, ts: ts(hm), anulado: false, bodega: 'B1', cliente: 'Cliente F' });
    const M = [mk(1, 'fa', 'Ana F', 'entrada', '08:00', 'ag'), mk(2, 'fa', 'Ana F', 'salida', '19:00', 'ag'),
      mk(3, 'fs', 'Sup F', 'entrada', '07:55', 'supervisor'), mk(4, 'fs', 'Sup F', 'salida', '17:00', 'supervisor'),
      mk(5, 'fl', 'Lin F', 'entrada', '08:00', 'linea'), mk(6, 'fl', 'Lin F', 'salida', '17:00', 'linea')];
    S.lineasTipo = [{ id: 'tF', nombre: 'Kit F', clienteId: 'kF', prod: 1, apoyo: [], insumos: [], venta: { unidad: 'caja', precio: 0.5, porPallet: 10, costeo: 'unidad', costoUnidad: 0.2 } }];
    S.lineas = [{ id: 'lF', fecha: f, tipoId: 'tF', nombre: 'Kit F', clienteId: 'kF', cliente: 'Cliente F', estado: 'cerrada', inicio: Date.parse(ts('08:00')), fin: Date.parse(ts('17:00')), meta: 10, horas: 8,
      personas: [{ id: 'x', nombre: 'Lin F', personaId: 'fl', desde: Date.parse(ts('08:00')) }], pallets: [{ ts: Date.parse(ts('12:00')), n: 4 }], insumos: [], paros: [] }];
    _cob = { desde: f, hasta: f, marcas: M, cargando: false, tab: 'detalle', fCli: 'kF', fBod: '', fEst: 'sin' };
    const O = operacionPeriodo(), ana = O.filas.find(x => x.pid === 'fa'), lin = O.filas.find(x => x.pid === 'fl');
    r.planilla = ana.cedula === '8-1-1' && ana.sup === 'Sup F' && ana.cliente === 'Cliente F' && lin.maq && lin.venta === 0 && lin.costo === 0;
    const pd = O.rubros.find(x => x.id === 'pd|fa|' + f), ex = O.rubros.find(x => x.id === 'ex|fa|' + f), mq = O.rubros.find(x => x.tipo === 'maquila');
    r.rubros = pd && pd.venta === 44 && pd.costo === 30 && ex && Math.abs(ex.cantidad - 3) < 0.01 && Math.abs(ex.venta - 3 * 44 / 8 * 1.5) < 0.02
      && mq && mq.cantidad === totalPallets(S.lineas[0]) * 10 && mq.venta === rd2(mq.cantidad * 0.5) && mq.costo === rd2(mq.cantidad * 0.2) && !O.rubros.some(x => x.id === 'pd|fl|' + f);
    setNav('cobros'); _cob.marcas = M; await crearProforma(); hideModal('modalProforma');
    const p = S.proformas[0]; r.proforma = p && p.estado === 'revision' && p.items.length === O.rubros.filter(x => x.venta > 0).length && estadoRubros()[pd.id].e === 'revision';
    currentUser = { ...yo, rol: 'cliente', username: 'clif', nombre: 'Cli F' };
    verProforma(p.id); r.sinCostos = !/Costo|Margen/.test(document.getElementById('pfBody').innerText);
    document.querySelector(`#pfBody .pf-it[data-id="${ex.id}"]`).checked = false; await confirmarProforma();
    const E = estadoRubros();
    r.confirma = p.estado === 'aprobada' && E[pd.id].e === 'porfacturar' && E[ex.id].e === 'sin' && pfTotales(p).total === rd2((p.items.filter(i => i.id !== ex.id).reduce((a, i) => a + i.venta, 0)) * 1.07);
    currentUser = yo; setNav('cobros'); _cob.marcas = M;
    // Administrador: registra la factura fiscal (pasa a por cobrar) y los cobros (abono y pago final)
    abrirFactura(p.id); document.getElementById('paNum').value = ''; await guardarFactura(p.id);
    const sinNum = p.estado === 'aprobada' && !document.getElementById('paErr').classList.contains('hidden');
    document.getElementById('paNum').value = 'F-001'; document.getElementById('paFecha').value = '2026-11-20'; document.getElementById('paCred').value = '30'; await guardarFactura(p.id);
    r.factura = sinNum && p.estado === 'facturada' && p.factura.numero === 'F-001' && p.factura.vence === '2026-12-20' && estadoRubros()[pd.id].e === 'facturado';
    const tot = pfTotales(p).total;
    abrirCobro(p.id); document.getElementById('paMonto').value = '10'; document.getElementById('paRef').value = 'ACH-1'; await guardarCobro(p.id);
    const abono = p.estado === 'facturada' && pfSaldo(p) === rd2(tot - 10);
    abrirCobro(p.id); document.getElementById('paMonto').value = String(pfSaldo(p) + 5); document.getElementById('paRef').value = 'ACH-2'; await guardarCobro(p.id);
    const pasado = p.estado === 'facturada' && !document.getElementById('paErr').classList.contains('hidden');
    document.getElementById('paMonto').value = String(pfSaldo(p)); await guardarCobro(p.id);
    r.cobro = abono && pasado && p.estado === 'cobrada' && pfSaldo(p) === 0 && estadoRubros()[pd.id].e === 'cobrado' && p.abonos.length === 2;
    hideModal('modalPfAccion'); await crearProforma(); hideModal('modalProforma');
    r.pendiente = S.proformas.length === 2 && S.proformas[1].items.length === 1 && S.proformas[1].items[0].id === ex.id;
    window.confirm = c0; S.config = cfg0; Object.assign(S, bk); _cob = { desde: null, hasta: null, marcas: [], cargando: false, tab: 'detalle', fCli: '', fBod: '', fEst: 'sin' };
    document.querySelectorAll('.overlay').forEach(o => o.classList.add('hidden')); setNav('supervisor'); await save();
    return r; });
  ok(fac.apagado, 'planilla y cobros: apagado por omisión (DP World no lo ve)');
  ok(fac.planilla, 'planilla: cédula, cliente y supervisor de la misma bodega; la cuadrilla de maquila no se cobra por día');
  ok(fac.rubros, 'cobros: persona-día con tarifa del cliente, sobretiempo por hora con recargo y maquila por caja costeada por unidad');
  ok(fac.proforma && fac.sinCostos, 'proforma: junta lo sin facturar del cliente y el cliente no ve costos');
  ok(fac.confirma && fac.pendiente, 'proforma: lo aprobado queda por facturar (con ITBMS) y lo no marcado sigue por cobrar en la siguiente');
  ok(fac.factura, 'factura: el administrador registra el número fiscal (obligatorio) y el vencimiento por días de crédito');
  ok(fac.cobro, 'cobro: abonos parciales, no deja pasar el saldo y al completar queda cobrada');

  // Turno por cliente: filtro del supervisor y Mi turno del cliente (básica o avanzada según el administrador)
  const tpc = await page.evaluate(async () => {
    const r = {}, yo = currentUser, cfg0 = { ...S.config }, bk = {}, turno0 = S.turno, act0 = S.tareasActivas, hist0 = S.historial;
    ['clientes', 'usuariosCliente', 'clientesAvanzado', 'solicitudesAvanzado', 'pedidosPersonal'].forEach(k => bk[k] = JSON.parse(JSON.stringify(S[k] || {})));
    S.config.marcajeCliente = true; S.config.pedidosClientes = true; S.config.facturacion = true;
    S.clientes = [{ id: 'kA', nombre: 'Cli A' }, { id: 'kB', nombre: 'Cli B' }]; S.usuariosCliente = { cla: 'kA' }; S.clientesAvanzado = {}; S.solicitudesAvanzado = {};
    const hoy = hoyStr(), ini = Date.now() - 2 * 3600000;
    S.turno = { id: 'tT', fecha: hoy, inicio: ini, equipo: [{ id: 'q1', nombre: 'Uno A', cargo: 'ag', cliente: 'Cli A' }, { id: 'q2', nombre: 'Dos A', cargo: 'ag', cliente: 'Cli A' }, { id: 'q3', nombre: 'Tres B', cargo: 'operador', cliente: 'Cli B' }], tareasDia: [] };
    S.tareasActivas = [{ id: 'ta1', tareaId: 'x', tarea: 'Picking A', clienteId: 'kA', cliente: 'Cli A', colaboradores: [{ id: 'q1', nombre: 'Uno A' }], inicio: ini, fin: null, cantAcum: 50, unidad: 'caja' }];
    S.historial = [];
    S.pedidosPersonal = [{ id: 'pz', clienteId: 'kA', fecha: hoy, lineas: [{ tipo: 'ag', cant: 3, conf: 3 }], estado: 'confirmado', log: [] }];
    setNav('supervisor'); setClienteFiltro('Cli A');
    const R = resumenClientesTurno(), a = R.find(g => g.n === 'Cli A');
    r.filtro = document.querySelectorAll('#equipoList .pc').length === 2 && a.pres === 2 && a.tarea === 1 && a.libre === 1 && a.conf === 3;
    _sel = new Set(['q2']); abrirAsignar(); r.asigna = _asig.cli === 'kA'; hideModal('modalAsignar'); setClienteFiltro('');
    // Cliente: los marcajes llegan filtrados por su nombre
    const ts = h => new Date(Date.now() - h * 3600000).toISOString();
    const M = [{ id: 901, persona_id: 'q1', nombre: 'Uno A', fecha: hoy, tipo: 'entrada', puesto: 'ag', ts: ts(2), cliente: 'Cli A', anulado: false },
      { id: 902, persona_id: 'q3', nombre: 'Tres B', fecha: hoy, tipo: 'entrada', puesto: 'operador', ts: ts(2), cliente: 'Cli B', anulado: false }];
    window.__SRV.marcas.push(...M.map(m => ({ ...m, key: STATE_KEY })));
    currentUser = { ...yo, rol: 'cliente', username: 'cla', nombre: 'Cliente A' };
    setNav('supervisor'); await cargarMiTurno(hoy);
    const txt = () => document.getElementById('cobContent').innerText;
    r.basica = _nav === 'miturno' && /Uno A/.test(txt()) && !/Tres B/.test(txt()) && !/Tareas y productividad/i.test(txt()) && /Solicitar la versión avanzada/i.test(txt());
    await solicitarAvanzado(); r.solicita = !!S.solicitudesAvanzado.kA;
    currentUser = yo; await toggleAvanzado('kA', true); r.activa = avanzadoDe('kA') && !S.solicitudesAvanzado.kA;
    currentUser = { ...yo, rol: 'cliente', username: 'cla', nombre: 'Cliente A' }; setNav('miturno'); await cargarMiTurno(hoy);
    r.avanzada = /Tareas y productividad/i.test(txt()) && /Picking A/.test(txt()) && /Costo del día a tu tarifa/i.test(txt());
    currentUser = yo; window.__SRV.marcas = window.__SRV.marcas.filter(m => m.id !== 901 && m.id !== 902);
    S.config = cfg0; Object.assign(S, bk); S.turno = turno0; S.tareasActivas = act0; S.historial = hist0; _mt = { fecha: null, marcas: [], cargando: false };
    setNav('supervisor'); await save(); renderAll();
    return r; });
  ok(tpc.filtro && tpc.asigna, 'turno por cliente: el supervisor filtra el tablero, ve el resumen frente a lo confirmado y al asignar se propone el cliente');
  ok(tpc.basica && tpc.solicita, 'Mi turno básico: el cliente ve solo su personal, sin tareas, y puede solicitar la versión avanzada');
  ok(tpc.activa && tpc.avanzada, 'Mi turno avanzado: el administrador la enciende por cliente y el cliente ve tareas, productividad y costo del día');

  // Ficha del cliente: tarifa negociada y versión avanzada se editan en el cliente
  const fic = await page.evaluate(async () => {
    const r = {}, cfg0 = { ...S.config }, bk = {}; ['clientes', 'tarifasCliente', 'clientesAvanzado', 'solicitudesAvanzado', 'servicios'].forEach(k => bk[k] = JSON.parse(JSON.stringify(S[k] || {})));
    S.config.facturacion = true; S.config.marcajeCliente = true;
    S.servicios = [{ id: 'sa', nombre: 'Ayudante', puesto: 'ag', costoDia: 30, ventaDia: 40 }, { id: 'so', nombre: 'Operador', puesto: 'operador', costoDia: 36, ventaDia: 55 }];
    S.clientes = [{ id: 'kF', nombre: 'Cli F' }]; S.tarifasCliente = {}; S.clientesAvanzado = {}; S.solicitudesAvanzado = { kF: { fecha: hoyStr(), por: 'X' } };
    openModalCliente('kF');
    r.campos = document.querySelectorAll('#clFicha input[data-s]').length === 2 && !!document.getElementById('clAvz') && /La solicitó/i.test(document.getElementById('clFicha').innerText);
    document.querySelector('#clFicha input[data-s="sa"]').value = '45'; document.getElementById('clAvz').checked = true; await guardarCliente();
    r.guarda = S.tarifasCliente.kF && S.tarifasCliente.kF.sa === 45 && S.tarifasCliente.kF.so === undefined && avanzadoDe('kF') && !S.solicitudesAvanzado.kF && ventaDiaCliente('kF', S.servicios[0]) === 45;
    openModalCliente('kF'); document.querySelector('#clFicha input[data-s="sa"]').value = ''; await guardarCliente();
    r.vuelve = !S.tarifasCliente.kF && ventaDiaCliente('kF', S.servicios[0]) === 40;
    r.tarifasSinCliente = !/Tarifa de venta por cliente/.test(htmlTarifas());
    S.config = cfg0; Object.assign(S, bk); document.querySelectorAll('.overlay').forEach(o => o.classList.add('hidden')); await save();
    return r; });
  ok(fic.campos && fic.guarda && fic.vuelve && fic.tarifasSinCliente, 'ficha del cliente: tarifa negociada por servicio y versión avanzada (vacío vuelve a la general)');

  // Tarifario: el administrador consulta todos o uno; el cliente solo sus precios de venta
  const tar = await page.evaluate(async () => {
    const r = {}, yo = currentUser, cfg0 = { ...S.config }, bk = {}; ['clientes', 'tarifasCliente', 'servicios', 'usuariosCliente', 'lineasTipo'].forEach(k => bk[k] = JSON.parse(JSON.stringify(S[k] || {})));
    Object.assign(S.config, { facturacion: true, horaInicio: '08:00', horaFin: '17:00', horasAlmuerzo: 1, multSobretiempo: 1.5, multSabado: 1, multDomingo: 2 });
    S.servicios = [{ id: 'sa', nombre: 'Ayudante', puesto: 'ag', costoDia: 30, ventaDia: 40 }];
    S.clientes = [{ id: 'kA', nombre: 'Cli A' }, { id: 'kB', nombre: 'Cli B' }]; S.tarifasCliente = { kA: { sa: 48 } }; S.usuariosCliente = { cla: 'kA' };
    S.lineasTipo = [{ id: 'tA', nombre: 'Kit A', clienteId: 'kA', prod: 1, apoyo: [], insumos: [], venta: { unidad: 'caja', precio: 0.5, porPallet: 10, costeo: 'unidad', costoUnidad: 0.2 } },
      { id: 'tB', nombre: 'Kit B', clienteId: 'kB', prod: 1, apoyo: [], insumos: [], venta: { unidad: 'paleta', precio: 30, porPallet: 1, costeo: 'personal' } }];
    r.pestana = tabsDe(CATS.find(c => c.id === 'clientes')).some(x => x[0] === 'tarifario');
    _tarCli = ''; setNav('tarifario'); const todos = document.getElementById('cobContent').innerText;
    r.admin = /Cli A/.test(todos) && /Cli B/.test(todos) && /48\.00/.test(todos) && /negociada/i.test(todos) && /Costo por día/i.test(todos) && /Kit B/.test(todos);
    currentUser = { ...yo, rol: 'cliente', username: 'cla', nombre: 'Cliente A' }; setNav('tarifario');
    const c = document.getElementById('cobContent').innerText;
    r.cliente = _nav === 'tarifario' && /48\.00/.test(c) && /9\.00/.test(c) && /96\.00/.test(c) && /Kit A/.test(c) && !/Kit B|Cli B|Costo|Margen|negociada/i.test(c) && /ITBMS/.test(c);
    currentUser = yo; S.config = cfg0; Object.assign(S, bk); _tarCli = ''; setNav('supervisor'); await save();
    return r; });
  ok(tar.pestana && tar.admin, 'tarifario: el administrador compara todos los clientes (negociada, costo, maquila) desde Clientes y cobros');
  ok(tar.cliente, 'tarifario del cliente: solo sus precios (día, hora extra, domingo) y su maquila, sin costos ni otros clientes');

  // Costos unificados (Door): el motor del turno usa el costo de la ficha de la persona o el de su servicio
  const cu = await page.evaluate(() => {
    const r = {}, cfg0 = { ...S.config }, bk = { servicios: S.servicios, fichas: S.fichas };
    const T = { id: 'tu', fecha: '2026-11-18', inicio: Date.parse('2026-11-18T08:00:00'), fin: Date.parse('2026-11-18T17:00:00'), hpPorPersona: 8,
      equipo: [{ id: 'u1p', nombre: 'Uno', cargo: 'ag' }, { id: 'u2p', nombre: 'Dos', cargo: 'operador' }] };
    S.config.facturacion = false; const dp = calcTurno(T, [], [], T.fin);
    r.dpworld = Math.abs(dp.per.u1p.rate - costoCargo('ag', T.fecha).hora) < 1e-9;
    S.config.facturacion = true; S.servicios = [{ id: 'sa', nombre: 'Ayudante', puesto: 'ag', costoDia: 32, ventaDia: 45 }, { id: 'so', nombre: 'Operador', puesto: 'operador', costoDia: 40, ventaDia: 60 }];
    S.fichas = { u2p: { costoDia: 48 } };
    const k = calcTurno(T, [], [], T.fin), hp = hpRegular();
    r.door = Math.abs(k.per.u1p.rate - 32 / hp) < 1e-9 && Math.abs(k.per.u2p.rate - 48 / hp) < 1e-9;
    S.config = cfg0; Object.assign(S, bk); return r; });
  ok(cu.dpworld && cu.door, 'costos unificados: con facturación el turno usa el costo del servicio o el propio de la persona; DP World, las tarifas por cargo');

  // Estado de cuenta: facturas pagadas, con abono, pendientes y vencidas; el cliente solo ve las suyas
  const ec = await page.evaluate(async () => {
    const r = {}, yo = currentUser, cfg0 = { ...S.config }, bk = {}; ['clientes', 'proformas', 'usuariosCliente'].forEach(k => bk[k] = JSON.parse(JSON.stringify(S[k] || {})));
    S.config.facturacion = true; S.clientes = [{ id: 'kA', nombre: 'Cli A' }, { id: 'kB', nombre: 'Cli B' }]; S.usuariosCliente = { cla: 'kA' };
    const d = n => fechaMenos(hoyStr(), n), it = (id, v) => ({ id, fecha: d(40), desc: 'R ' + id, cantidad: 1, unidad: 'día', precio: v, venta: v, costo: 0 });
    const pf = (id, cli, est, items, fac, abonos) => ({ id, numero: id, clienteId: cli, desde: d(50), hasta: d(40), estado: est, itbms: 0, items, aprobados: items.map(x => x.id), excluidos: [], abonos: abonos || [], factura: fac, log: [] });
    S.proformas = [pf('P1', 'kA', 'cobrada', [it('a', 100)], { numero: 'F1', fecha: d(40), vence: d(10) }, [{ fecha: d(5), monto: 100 }]),
      pf('P2', 'kA', 'facturada', [it('b', 200)], { numero: 'F2', fecha: d(45), vence: d(15) }, [{ fecha: d(3), monto: 50 }]),
      pf('P3', 'kB', 'facturada', [it('c', 300)], { numero: 'F3', fecha: d(2), vence: d(-28) }),
      pf('P4', 'kB', 'aprobada', [it('e', 80)], null), pf('P5', 'kA', 'aprobada', [it('f', 70)], null)];
    r.estados = estadoFactura(S.proformas[0])[2] === 'pagada' && estadoFactura(S.proformas[1])[0] === 'Vencida · con abono' && estadoFactura(S.proformas[2])[0] === 'Pendiente';
    const A = agingDe(facturasDe('')); r.aging = A.d30 === 150 && A.aldia === 300;
    _ec = { cli: '', est: 'todas' }; setNav('estado'); const t = document.getElementById('cobContent').innerText;
    r.admin = /F1/.test(t) && /F2/.test(t) && /F3/.test(t) && /Por cliente/i.test(t) && /Por facturar/i.test(t) && /150\.00/.test(t) && /Total por cobrar/i.test(t) && /P4/.test(t) && /Registrar factura/i.test(t) && tabsDe(CATS.find(c => c.id === 'clientes')).some(x => x[0] === 'estado');
    currentUser = { ...yo, rol: 'cliente', username: 'cla', nombre: 'Cliente A' }; setNav('estado'); const c = document.getElementById('cobContent').innerText;
    r.cliente = _nav === 'estado' && /F1/.test(c) && /F2/.test(c) && !/F3|P4/.test(c) && !/Registrar cobro|Registrar factura/i.test(c) && /150\.00/.test(c) && /70\.00/.test(c) && /220\.00/.test(c) && /P5/.test(c);
    currentUser = yo; S.config = cfg0; Object.assign(S, bk); _ec = { cli: '', est: 'todas' }; setNav('supervisor'); await save();
    return r; });
  ok(ec.estados && ec.aging, 'estado de cuenta: pagada, vencida con abono, pendiente y antigüedad del saldo');

  // Cotizaciones: cliente registrado (portal) y prospecto (respuesta manual); al aceptar se actualiza la tarifa
  const cot = await page.evaluate(async () => {
    const r = {}, yo = currentUser, c0 = window.confirm, p0 = window.prompt, cfg0 = { ...S.config }, bk = {};
    ['clientes', 'tarifasCliente', 'tarifasOrigen', 'servicios', 'usuariosCliente', 'lineasTipo', 'cotizaciones', 'solicitudesCot'].forEach(k => bk[k] = JSON.parse(JSON.stringify(S[k] || (Array.isArray(S[k]) ? [] : {}))));
    window.confirm = () => true; window.prompt = () => 'Por teléfono';
    Object.assign(S.config, { facturacion: true, itbms: 7, horaInicio: '08:00', horaFin: '17:00', horasAlmuerzo: 1, multSobretiempo: 1.5 });
    S.servicios = [{ id: 'sa', nombre: 'Ayudante', puesto: 'ag', costoDia: 30, ventaDia: 40 }];
    S.clientes = [{ id: 'kA', nombre: 'Cli A' }]; S.tarifasCliente = {}; S.usuariosCliente = { cla: 'kA' }; S.cotizaciones = []; S.solicitudesCot = [];
    S.lineasTipo = [{ id: 'tA', nombre: 'Kit A', clienteId: 'kA', prod: 1, apoyo: [], insumos: [], venta: { unidad: 'caja', precio: 0.5, porPallet: 10, costeo: 'unidad', costoUnidad: 0.2 } }];
    // cliente pide una cotización
    currentUser = { ...yo, rol: 'cliente', username: 'cla', nombre: 'Cliente A' }; setNav('cotizaciones'); pedirCotizacion(); document.getElementById('paSol').value = 'Necesito 5 ayudantes por 10 días'; await enviarSolicitudCot();
    r.solicita = S.solicitudesCot.length === 1 && S.solicitudesCot[0].estado === 'pendiente';
    currentUser = yo; setNav('cotizaciones');
    r.verSol = /Necesito 5 ayudantes/.test(document.getElementById('cobContent').innerText);
    editarCotizacion(null, S.solicitudesCot[0].id); _cotEd.titulo = 'Temporada';
    Object.assign(_cotEd.lineas[0], { personas: 5, dias: 10, precio: 50, horasExtra: 4 });
    _cotEd.lineas.push(nuevaLineaCot('maquila', 'kA')); ctMaquila(1, 'tA'); Object.assign(_cotEd.lineas[1], { cant: 1000, precio: 0.6 });
    await guardarCotizacion(true); hideModal('modalProforma');
    const c = S.cotizaciones[0], T = cotTotales(c);
    // 5×10×50 = 2500 + 4 h × (50/8×1.5=9.375) = 37.5 → 2537.5; maquila 600 → 3137.5; costo 1500 + 4×(30/8×1.5)=22.5 + 200 = 1722.5
    r.calculo = c.estado === 'enviada' && !!c.vence && Math.abs(T.sub - 3137.5) < 0.01 && Math.abs(T.costo - 1722.5) < 0.01 && Math.abs(T.total - 3357.13) < 0.01 && S.solicitudesCot[0].estado === 'atendida';
    // el cliente solo la consulta: sin costos y sin botón para aceptar
    currentUser = { ...yo, rol: 'cliente', username: 'cla', nombre: 'Cliente A' }; setNav('cotizaciones');
    verCotizacion(c.id); const doc = document.getElementById('pfBody').innerText;
    r.clienteVe = /Temporada/i.test(doc) && !/Costo estimado|Margen/i.test(doc) && /3,137\.50/.test(doc) && !/Aceptar cotización|Aprobar/i.test(doc) && /respóndele a Door/i.test(doc);
    hideModal('modalProforma'); currentUser = yo; setNav('cotizaciones');
    // el administrador registra el rechazo sin motivo (no deja) y luego la aprueba: pasa al tarifario
    abrirAprobacionCot(c.id, false); document.getElementById('paRef').value = ''; await guardarAprobacionCot(c.id, false); r.sinMotivo = c.estado === 'enviada';
    abrirAprobacionCot(c.id, true); document.getElementById('paVia').value = 'Correo'; document.getElementById('paRef').value = 'correo de Ana'; await guardarAprobacionCot(c.id, true);
    r.acepta = c.estado === 'aceptada' && c.via === 'Correo' && S.tarifasCliente.kA.sa === 50 && S.tarifasOrigen.kA.sa === c.numero && tipoLinea('tA').venta.precio === 0.6 && tipoLinea('tA').venta.cot === c.numero && tipoLinea('tA').venta.costeo === 'unidad';
    _tarCli = 'kA'; setNav('tarifario'); r.tarifario = new RegExp('según ' + c.numero).test(document.getElementById('cobContent').innerText); _tarCli = '';
    // prospecto: al aprobar se crea como cliente con su tarifa, en un solo paso
    editarCotizacion(); ctDestino(''); Object.assign(_cotEd.prospecto, { empresa: 'Nueva SA', contacto: 'Ana' }); _cotEd.titulo = 'Propuesta';
    Object.assign(_cotEd.lineas[0], { personas: 2, dias: 3, precio: 44 }); await guardarCotizacion(true); hideModal('modalProforma');
    const p = S.cotizaciones[1]; r.prospecto = !p.clienteId && p.prospecto.empresa === 'Nueva SA' && p.lineas[0].precio === 44;
    abrirAprobacionCot(p.id, true); await guardarAprobacionCot(p.id, true);
    const k = S.clientes.find(x => x.nombre === 'Nueva SA');
    r.alta = p.estado === 'aceptada' && !!k && p.clienteId === k.id && S.tarifasCliente[k.id].sa === 44 && ventaDiaCliente(k.id, S.servicios[0]) === 44;
    window.confirm = c0; window.prompt = p0; currentUser = yo; S.config = cfg0; Object.assign(S, bk);
    document.querySelectorAll('.overlay').forEach(o => o.classList.add('hidden')); setNav('supervisor'); await save();
    return r; });
  ok(cot.solicita && cot.verSol && cot.calculo, 'cotización: el cliente la pide; venta (personal, horas extra, maquila), costo, ITBMS y envío con vigencia');
  ok(cot.clienteVe && cot.sinMotivo && cot.acepta && cot.tarifario, 'cotización: el cliente solo la consulta; el administrador la aprueba (el rechazo exige motivo) y pasa al tarifario con su origen');
  ok(cot.prospecto && cot.alta, 'cotización a prospecto: al aprobarla se crea como cliente con su tarifa');
  ok(ec.admin && ec.cliente, 'estado de cuenta: tarjeta y columna por facturar y total por cobrar; el administrador ve todos, el cliente solo lo suyo');
  ok(avs.guarda && avs.filtra, 'avisos: cada interruptor se guarda en el servidor y decide qué avisa (entrada de operador apagada, de supervisor encendida)');
  ok(avs.otro && avs.otroGuarda && avs.botonUsuarios, 'avisos: el administrador elige los avisos de cada usuario desde Usuarios');
  ok(avs.riesgo && avs.mitad && avs.meta && avs.texto && avs.cierre && avs.unaVezServidor, 'avisos de producción: riesgo de no llegar, mitad, meta cumplida y cierre; una sola vez');

  // 9k) Sobretiempo dentro del turno
  const sob = await page.evaluate(async () => {
    const r = {}, SRV = window.__SRV, c0 = window.confirm, fj0 = window.finJornada; window.confirm = () => true;
    document.querySelectorAll('.overlay').forEach(o => o.classList.add('hidden'));
    const orig = { turno: S.turno, act: S.tareasActivas, hist: S.historial, th: S.turnosHistorial }, H = 3600000;
    S.turno = { id: 'tst', fecha: hoyStr(), hora: '08:00', inicio: Date.now() - 8 * H, jornada: 'completa', hpPorPersona: 8, horasProd: 16,
      equipo: [{ id: 's1', nombre: 'Uno Sobre', cargo: 'operador' }, { id: 's2', nombre: 'Dos Sobre', cargo: 'operador' }] };
    S.tareasActivas = []; S.historial = []; setNav('supervisor'); renderAll();
    window.finJornada = () => Date.now() + 10 * 60000;   // la jornada termina en 10 min
    SRV.push = []; _avisados.clear(); _avisosApp = [];
    revisarAlertas();
    const card = _avisosApp.find(a => a.data && a.data.accion === 'sobre');
    r.avisoFin = !!card && /La jornada termina/.test(card.titulo) && SRV.push.some(x => x.body.evento === 'tur_sobre_fin') && /Sobretiempo/.test(document.getElementById('avisosApp').innerHTML);
    // activar: todos vienen marcados; sin motivo no deja
    abrirSobre(); r.preSel = _so.sel.size === 2 && !document.getElementById('modalSobre').classList.contains('hidden');
    _so.sel.delete('s2'); _so.horas = 2; pintarSobre(); await confirmarSobre();
    r.sinMotivo = !(S.turno.sobre || []).length && /motivo/.test(document.getElementById('soErr').textContent);
    document.getElementById('soMotivo').value = 'Carga pendiente'; await confirmarSobre();
    const so = S.turno.sobre[0];
    r.activa = so && so.personas.join() === 's1' && Math.abs(so.hasta - so.inicio - 2 * H) < 1000 && so.inicio > Date.now() && so.motivo === 'Carga pendiente';
    r.barra = !document.getElementById('sobreBar').classList.contains('hidden') && /hasta las/.test(document.getElementById('sobreBar').textContent) && /Sobretiempo/.test(document.querySelector('.pc[data-pid="s1"]').innerHTML) && !/pc-st/.test(document.querySelector('.pc[data-pid="s2"]').innerHTML);
    r.aviso = SRV.push.some(x => x.body.evento === 'tur_sobre' && /Sobretiempo activado/.test(x.body.titulo));
    revisarAlertas(); r.cardSale = !_avisosApp.some(a => a.data && a.data.accion === 'sobre');
    // ampliar 1 h
    const h0 = so.hasta; abrirSobre(); r.modoAmp = _so.modo === 'ampliar'; _so.horas = 1; await confirmarSobre();
    r.amplia = so.hasta === h0 + H && so.amp.length === 1 && SRV.push.some(x => x.body.evento === 'tur_sobre' && /ampliado/.test(x.body.titulo));
    // 15 min antes de que termine: aviso para ampliar
    window.finJornada = () => Date.now() - 3 * H; so.inicio = Date.now() - 3 * H; so.hasta = Date.now() + 10 * 60000; revisarAlertas();
    r.avisoAmp = _avisosApp.some(a => a.data && a.data.accion === 'sobre' && /El sobretiempo termina/.test(a.titulo));
    await terminarSobre(); r.termina = !sobreActivo() && so.terminado > 0;
    // motor: 08:00–20:00 sin almuerzo = 12 h; jornada 8 → 4 h extra; sobretiempo autorizado 17:00–19:00 → 2 h autorizadas, 2 sin autorizar
    const b = new Date('2026-10-20T08:00:00').getTime(), c = { id: 'zz', nombre: 'Test', cargo: 'operador', marcas: [{ tipo: 'entrada', ts: b }, { tipo: 'salida', ts: b + 12 * H }] };
    const T2 = { id: 't2', fecha: '2026-10-20', inicio: b, fin: b + 12 * H, equipo: [c], hpPorPersona: 8, sobre: [{ id: 'x', inicio: b + 9 * H, hasta: b + 11 * H, personas: ['zz'], horas: 2, motivo: 'm' }] };
    const k = calcTurno(T2, [], [], b + 12 * H);
    r.motor = Math.abs(k.per.zz.extra - 4) < 1e-9 && Math.abs(k.extraAut - 2) < 1e-9 && Math.abs(k.extraSinAut - 2) < 1e-9;
    // asistencia: el mismo día queda con 2 h sin autorizar (pantalla y Excel)
    S.turnosHistorial = [T2, ...orig.th]; _asist.desde = '2026-10-20'; _asist.hasta = '2026-10-20';
    _asist.marcas = [{ id: 1, persona_id: 'zz', nombre: 'Test', fecha: '2026-10-20', tipo: 'entrada', puesto: 'operador', ts: new Date(b).toISOString() }, { id: 2, persona_id: 'zz', nombre: 'Test', fecha: '2026-10-20', tipo: 'salida', puesto: 'operador', ts: new Date(b + 12 * H).toISOString() }];
    const R = resumenAsistencia(); r.asist = Math.abs(R[0].extraSin - 2) < 1e-6 && /sin aut/.test(buildAsistenciaSection());
    exportarAsistencia(); const dia = window.__xlsx.w.s.slice(-2)[0][1]; r.excel = dia[0].includes('Extra sin autorizar') && dia[1][dia[0].indexOf('Extra sin autorizar')] === 2 && dia[1][dia[0].indexOf('Extra autorizado')] === 2;
    // catálogo de avisos
    r.catalogo = AVISOS_CAT.some(g => g.items.some(i => i[0] === 'tur_sobre')) && avisosDeRol('admin').tur_sobre && avisosDeRol('supervisor').tur_sobre_fin;
    _misAvisos = { ent_op: true }; r.nuevoSigueRol = avisoOn('tur_sobre') === avisosDeRol(currentUser.rol).tur_sobre;
    _misAvisos = null; _asist.marcas = []; _asist.desde = null;
    S.turno = orig.turno; S.tareasActivas = orig.act; S.historial = orig.hist; S.turnosHistorial = orig.th; window.finJornada = fj0; _avisosApp = []; pintarAvisosApp();
    document.querySelectorAll('.overlay').forEach(o => o.classList.add('hidden'));
    await save(); renderAll(); window.confirm = c0; return r; });
  ok(sob.avisoFin, 'sobretiempo: 15 min antes del fin de jornada avisa para activarlo (tarjeta y aviso)');
  ok(sob.preSel && sob.sinMotivo && sob.activa && sob.aviso && sob.cardSale, 'sobretiempo: se eligen personas y horas, motivo obligatorio; empieza al fin de la jornada y avisa');
  ok(sob.barra, 'sobretiempo: franja en el turno y marca en la tarjeta de quienes se quedan');
  ok(sob.modoAmp && sob.amplia && sob.avisoAmp && sob.termina, 'sobretiempo: se amplía (con aviso), avisa antes de terminar y se puede terminar');
  ok(sob.motor && sob.asist && sob.excel, 'sobretiempo: extra autorizado vs sin autorizar en el costo, la asistencia y el Excel');
  ok(sob.catalogo && sob.nuevoSigueRol, 'sobretiempo: avisos en el catálogo; un aviso nuevo sigue lo de su rol');

  // 9l) Correcciones: reapertura, plantillas, domingo, arrancar línea, unidad caja
  const fx = await page.evaluate(async () => {
    const r = {}, SRV = window.__SRV, c0 = window.confirm, a0 = window.alert; let alerta = ''; window.confirm = () => true; window.alert = m => { alerta = m; };
    document.querySelectorAll('.overlay').forEach(o => o.classList.add('hidden'));
    const orig = { turno: S.turno, act: S.tareasActivas, hist: S.historial, th: S.turnosHistorial, sol: S.solicitudes, pl: S.plantillas };
    // reapertura: con un turno abierto no se aprueba (no se pierde el turno)
    const cerrado = { id: 'tc1', fecha: hoyStr(), hora: '07:00', inicio: Date.now() - 9 * 3600000, fin: Date.now() - 3600000, estado: 'cerrado', equipo: [{ id: 'c1', nombre: 'Juan Pérez', cargo: 'operador' }], historial: [] };
    S.turnosHistorial = [cerrado, ...orig.th]; S.solicitudes = [];
    const abierto = { id: 'tab', fecha: hoyStr(), hora: '14:00', inicio: Date.now(), equipo: [], horasProd: 0 }; S.turno = abierto; S.tareasActivas = []; S.historial = [];
    // el supervisor pide la reapertura desde su vista (lista de turnos cerrados)
    S.turno = null; renderTurnosCerrados(); r.lista = /Pedir reapertura/.test(document.getElementById('turnosCerradosList').innerHTML);
    SRV.push = []; prepSolReap('tc1'); document.getElementById('reapMotivo').value = 'Faltó cerrar una tarea'; await enviarSolicitud();
    r.pide = S.solicitudes.length === 1 && cerrado.estado === 'solicitud_pendiente' && SRV.push.some(x => x.body.evento === 'tur_reap') && /Reapertura pedida/.test(document.getElementById('turnosCerradosList').innerHTML);
    S.turno = abierto; prepAprobar(S.solicitudes[0].id); r.advierte = /Hay un turno abierto/.test(document.getElementById('aprobInfo').innerHTML);
    await resolverSolicitud(true);
    r.noBorra = S.turno && S.turno.id === 'tab' && S.solicitudes[0].estado === 'pendiente' && /Ciérralo antes/.test(alerta) && S.turnosHistorial.some(t => t.id === 'tc1');
    hideModal('modalAprobarReap');
    S.turno = null; prepAprobar(S.solicitudes[0].id); await resolverSolicitud(true);
    r.aprueba = S.turno && S.turno.id === 'tc1' && !S.turnosHistorial.some(t => t.id === 'tc1');
    // plantillas: el botón abre la ventana; «Usar» aplica jornada, personas (entre quienes marcaron) y tareas
    S.turno = null; S.turnosHistorial = orig.th; S.solicitudes = orig.sol;
    const pres = personasMarcadas(); const elegido = pres[0];
    S.plantillas = [{ id: 'pl1', nombre: 'CNP estándar', jornada: 'media', activa: true, colabs: [{ id: elegido.id, nombre: elegido.nombre }], tareas: [{ tareaId: 't1', tarea: 'Descargue', clienteId: 'k1', cliente: 'CERNAC', cantEsperada: 40, horasEsperadas: 2, unidad: 'pallet' }] }];
    openModalPlantilla(); r.ventana = !document.getElementById('modalPlantilla').classList.contains('hidden') && /CNP estándar/.test(document.getElementById('plantillasList').innerHTML) && document.getElementById('plantillaGuardarSec').classList.contains('hidden');
    await iniciarDesdePlantilla('pl1'); await new Promise(res => setTimeout(res, 50));
    const sel = [...document.querySelectorAll('#colabChips .chip.selected')].map(c => c.dataset.id);
    r.aplica = document.querySelector('#jornadaChips .chip.selected').dataset.jornada === 'media' && sel.length === 1 && sel[0] === elegido.id && /Plantilla «CNP estándar»/.test(document.getElementById('colabChipsHint').textContent);
    await abrirTurno(); r.tareas = S.turno && S.turno.plantillaId === 'pl1' && (S.turno.tareasDia || []).length === 1 && S.turno.tareasDia[0].tarea === 'Descargue' && S.turno.jornada === 'media';
    // con turno abierto: guardar el turno como plantilla
    openModalPlantilla(); r.guardarVisible = !document.getElementById('plantillaGuardarSec').classList.contains('hidden') && /Agregar sus tareas/.test(document.getElementById('plantillasList').innerHTML);
    document.getElementById('plantillaNombre').value = 'Desde turno'; await guardarPlantilla();
    const nueva = S.plantillas.find(x => x.nombre === 'Desde turno'); r.guarda = nueva && nueva.tareas.length === 1 && nueva.colabs.length === S.turno.equipo.length;
    hideModal('modalPlantilla'); hideModal('modalToolbox'); document.querySelectorAll('.overlay').forEach(o => o.classList.add('hidden'));
    // domingo (jornada 0 h): las horas no son extra; un día pasado sin salida tampoco suma extra
    const dom = '2026-11-01', H = 3600000, b = new Date(dom + 'T08:00:00').getTime();
    const d1 = diaAsistencia([{ tipo: 'entrada', ts: b }, { tipo: 'salida', ts: b + 6 * H }], dom);
    const d2 = diaAsistencia([{ tipo: 'entrada', ts: new Date('2026-10-28T08:00:00').getTime() }, { tipo: 'salida_almuerzo', ts: new Date('2026-10-28T20:00:00').getTime() }], '2026-10-28');
    r.domingo = d1.extra === 0 && d1.descanso && Math.abs(d1.horas - 6) < 1e-9 && d1.tarde === 0 && d2.extra === 0 && d2.incompleto;
    // arrancar línea: sin meta o sin cuadrilla el botón queda deshabilitado y con el motivo
    const l = nuevaLinea(S.lineasTipo[0], 0, 8); S.lineas.push(l); abrirLinea(l.id);
    const btn = [...document.querySelectorAll('#lineaBody button')].find(x => /Arrancar línea/.test(x.textContent));
    r.arrancar = btn && btn.disabled && /meta del día/.test(document.getElementById('lmArrancar').textContent) && getComputedStyle(btn).opacity < 0.6;
    document.getElementById('lmMeta').value = '10'; lineaMetaHoras(); r.arrancarMotivo = /al menos una persona de las que marcaron/.test(document.getElementById('lmArrancar').textContent);
    hideModal('modalLinea'); S.lineas = S.lineas.filter(x => x.id !== l.id);
    // catálogo: unidad «caja»
    r.caja = [...document.querySelectorAll('#tcUnidad option')].some(o => o.value === 'caja');
    S.turno = orig.turno; S.tareasActivas = orig.act; S.historial = orig.hist; S.turnosHistorial = orig.th; S.solicitudes = orig.sol; S.plantillas = orig.pl;
    await save(); renderAll(); window.confirm = c0; window.alert = a0; return r; });
  ok(fx.lista && fx.pide, 'reapertura: el supervisor la pide desde su vista (turnos cerrados recientes) y al admin le llega el aviso');
  ok(fx.advierte && fx.noBorra && fx.aprueba, 'reapertura: con un turno abierto no se aprueba (avisa y no lo borra); sin turno abierto sí');
  ok(fx.ventana && fx.aplica && fx.tareas, 'plantillas: el botón abre la ventana; «Usar» aplica jornada, personas que marcaron y tareas del día');
  ok(fx.guardarVisible && fx.guarda, 'plantillas: con turno abierto se suman sus tareas o se guarda el turno como plantilla');
  ok(fx.domingo, 'asistencia: domingo (jornada 0 h) y días pasados sin salida no suman extra');
  ok(fx.arrancar && fx.arrancarMotivo, 'línea: «Arrancar línea» deshabilitado (se ve gris) mientras falte la meta o la cuadrilla, con el motivo');
  ok(fx.caja, 'catálogo de tareas: unidad «caja»');

  // 9m) Personal de contingente (supervisor) y tutorial de primera sesión
  const ct = await page.evaluate(async () => {
    const r = {}, SRV = window.__SRV, u = currentUser, sup = SRV.users.find(x => x.rol === 'supervisor');
    document.querySelectorAll('.overlay').forEach(o => o.classList.add('hidden'));
    // como supervisor: alta de contingente desde el menú
    SRV.sessions[SESSION.token] = sup.id; currentUser = { id: sup.id, nombre: sup.nombre, username: sup.username, rol: 'supervisor' }; pintarMenu();
    r.menu = [...document.querySelectorAll('#dpwItems .dpw-gbtn')].some(x => /Personal/.test(x.textContent)) && [...document.querySelectorAll('#dpwItems .dpw-item')].some(x => /Dar de alta personal/.test(x.textContent)) && tabsDe(CATS.find(c => c.id === 'personal')).some(x => /Dar de alta personal/.test(x[1]));
    SRV.push = []; await altaContingente();
    r.modal = /contingente/i.test(document.getElementById('peTitulo').textContent) && !document.getElementById('peContInfo').classList.contains('hidden') && document.getElementById('peActivoRow').classList.contains('hidden');
    document.getElementById('peNombre').value = 'Carlos Contingente'; document.getElementById('peCedula').value = '8-777-0001'; _pePuesto = 'operador'; await guardarPersona();
    const p = SRV.personal.find(x => x.nombre === 'Carlos Contingente');
    r.guarda = p && p.contingente && p.creado_por === sup.username && p.activo && SRV.push.some(x => x.body.evento === 'per_alta');
    // el supervisor no edita personas ya registradas
    openModalPersona(p.id); document.getElementById('peNombre').value = 'Otro'; document.getElementById('peCedula').value = '8-777-0002'; await guardarPersona();
    r.noEdita = /Solo puedes dar de alta personas nuevas/.test(document.getElementById('peErr').textContent) && SRV.personal.find(x => x.id === p.id).nombre === 'Carlos Contingente';
    hideModal('modalPersona');
    // el supervisor activa la tablet de marcaje con su usuario y la cierra con su propia contraseña
    r.tabMarcaje = tabsDe(CATS.find(c => c.id === 'personal')).some(x => x[0] === 'marcaje');
    const c0 = window.confirm; window.confirm = () => true; await activarKiosco(); window.confirm = c0;
    r.kiosco = document.body.classList.contains('en-kiosco') && !document.getElementById('viewMarcaje').classList.contains('hidden');
    const m = await rpc('ch_marcar', { p_token: SESSION.token, p_key: STATE_KEY, p_persona: p.id, p_cedula: '8-777-0001', p_tipo: 'entrada', p_puesto: 'operador' }).catch(e => e.message);
    r.marca = m && m.tipo === 'entrada' && SRV.marcas.some(x => x.id === m.id && x.por === sup.username);
    kioscoAdmin('salir'); r.titulo = document.getElementById('apTitulo').textContent === 'Contraseña de ' + sup.nombre;
    document.getElementById('apPass').value = 'mala'; await confirmarAdminPass(); r.malaNoSale = document.body.classList.contains('en-kiosco');
    document.getElementById('apPass').value = sup.pass; await confirmarAdminPass(); r.sale = !document.body.classList.contains('en-kiosco');
    SRV.marcas = SRV.marcas.filter(x => x.persona_id !== p.id);
    // como administrador: aparece marcado como contingente
    SRV.sessions[SESSION.token] = u.id; currentUser = u; pintarMenu(); await cargarPersonal();
    r.admin = /Contingente/.test(buildPersonalSection()) && /alta por super/.test(buildPersonalSection());
    // tutorial: se muestra la primera vez, recorre las tarjetas y queda como visto
    localStorage.removeItem(TUT_KEY()); r.pendiente = tutorialPendiente();
    iniciarTutorial(); const n = _tour.pasos.length;
    r.tarjeta = !document.getElementById('tour').classList.contains('hidden') && /Bienvenido/.test(document.querySelector('.tour-card').textContent) && n >= 8;
    pasoTutorial(1); r.resalta = /Menú/.test(document.querySelector('.tour-card h3').textContent) && !document.querySelector('.tour-hole').classList.contains('sin');
    let vistos = new Set(); for (let k = 0; k < n; k++) { vistos.add(document.querySelector('.tour-card h3').textContent); pasoTutorial(1); }
    r.admin_pasos = ['Personal y marcaje', 'Asistencia y planilla', 'Usuarios'].every(t => vistos.has(t));
    cerrarTutorial(); r.visto = !tutorialPendiente() && document.getElementById('tour').classList.contains('hidden') && _nav === 'supervisor';
    r.menuTut = [...document.querySelectorAll('#dpwItems *')].some(x => /Ver tutorial/.test(x.textContent));
    return r; });
  ok(ct.menu && ct.modal && ct.guarda, 'contingente: el supervisor da de alta desde el menú; queda como contingente con su nombre y avisa al admin');
  ok(ct.tabMarcaje && ct.kiosco && ct.marca && ct.titulo && ct.malaNoSale && ct.sale, 'supervisor: activa la tablet de marcaje con su usuario, marca entradas y sale solo con su propia contraseña');
  ok(ct.noEdita, 'contingente: el supervisor no puede editar personas ya registradas');
  ok(ct.admin, 'contingente: el administrador lo ve marcado como «Contingente» y quién lo dio de alta');
  ok(ct.pendiente && ct.tarjeta && ct.resalta && ct.admin_pasos, 'tutorial: primera sesión con tarjetas que resaltan cada parte (según el perfil)');
  ok(ct.visto && ct.menuTut, 'tutorial: al terminar no vuelve a salir; se repite desde «Ver tutorial»');
  // T12 · Tutorial por rol: supervisor ≤ 5 tarjetas; el resto en Ayuda › Guía de uso
  const t12 = await page.evaluate(async () => {
    const r = {}, u0 = currentUser; currentUser = { ...u0, rol: 'supervisor' };
    r.cinco = pasosTutorial().length <= 5 && pasosTutorial().length >= 4;
    abrirGuia(); const g = document.getElementById('guiaBody');
    r.guia = !document.getElementById('modalGuia').classList.contains('hidden') && g.querySelectorAll('.guia-item').length > pasosTutorial().length && /Mi gente/.test(g.textContent) && /Ver tutorial \(\d tarjetas\)/.test(g.textContent);
    const k = _guia.findIndex(p => p.sel && typeof p.sel === 'string' && document.querySelector(p.sel)); localStorage.removeItem(TUT_KEY());
    if (k >= 0) { mostrarGuia(k); r.muestra = !document.getElementById('tour').classList.contains('hidden') && /^Guía$/.test(document.querySelector('.tour-paso').textContent); cerrarTutorial(); r.noMarca = tutorialPendiente(); }
    localStorage.setItem(TUT_KEY(), 'visto'); hideModal('modalGuia'); currentUser = u0; setNav('supervisor'); return r; });
  ok(t12.cinco, 'T12 · tutorial del supervisor en 5 tarjetas o menos');
  ok(t12.guia && t12.muestra && t12.noMarca, 'T12 · el resto en Ayuda › Guía de uso, con «Mostrar en la app» (no cuenta como tutorial visto)');

  // 9n) Teléfono sin registrar para avisos: aviso en la app; el admin ve quién tiene teléfono registrado
  const reg = await page.evaluate(async () => {
    const r = {}, SRV = window.__SRV; _avisosApp = []; _pushOk = false; setNav('supervisor');
    localStorage.removeItem('ch_aviso_push_visto'); revisarRegistroAvisos();
    r.card = _avisosApp.some(a => a.key === 'avisos|equipo') && /Este teléfono no recibe avisos/.test(document.getElementById('avisosApp').textContent) && /Activar avisos/.test(document.getElementById('avisosApp').textContent);
    tocarAviso(0); await new Promise(res => setTimeout(res, 80)); r.abre = !document.getElementById('modalAvisos').classList.contains('hidden'); hideModal('modalAvisos');
    _avisosApp = []; revisarRegistroAvisos(); r.unaVez = !_avisosApp.some(a => a.key === 'avisos|equipo');   // T10: la tarjeta sale una sola vez por equipo
    pintarMenu(); r.punto = [...document.querySelectorAll('#dpwItems .dpw-item')].some(b => /Avisos/.test(b.textContent) && b.querySelector('.n, .badge, [class*="badge"]'));
    revisarRegistroAvisos(); _avisosApp.unshift({ key: 'avisos|equipo', titulo: 'x', cuerpo: '' }); _pushOk = true; revisarRegistroAvisos(); r.sale = !_avisosApp.some(a => a.key === 'avisos|equipo');
    SRV.subs = [{ endpoint: 'https://push.example/a', usuario_id: 'u2', key: STATE_KEY }];
    await refreshUsuarios(); const html = _usuarios.map(u => u.username + ':' + equiposTxt(u)).join('|');
    r.usuarios = /super:.*avisos en 1 teléfono/.test(html) && /admin:.*sin teléfono para avisos/.test(html);
    SRV.subs = []; _pushOk = false; _avisosApp = []; pintarAvisosApp(); return r; });
  ok(reg.card && reg.abre && reg.sale, 'avisos: si este teléfono no está registrado, la app lo dice y lleva a activarlos; se quita al registrarse');
  ok(reg.unaVez && reg.punto, 'T10 · avisos: la tarjeta «Este teléfono no recibe avisos» sale una vez; después queda el punto en Avisos del menú');
  ok(reg.usuarios, 'avisos: en Usuarios el admin ve quién tiene teléfono registrado y quién no');

  // 9o) Personal marcado sin turno abierto: aviso a los 15 min (también desde la tablet de marcaje); el kiosco no quita el registro de avisos
  const st2 = await page.evaluate(async () => {
    const r = {}, SRV = window.__SRV, H = 3600000, orig = { turno: S.turno, lineas: S.lineas }, ij0 = window.inicioJornadaTs; window.inicioJornadaTs = () => 0;   // sin límite de hora de inicio: no depende de la hora en que corre
    SRV.push = []; _avisados.clear(); _avisosApp = []; S.turno = null; S.lineas = []; setNav('supervisor');
    mkTmp('tmp_s1', 'Pedro Sinturno', 'operador', 'entrada', 0.5 * H); mkTmp('tmp_s2', 'Lia Linea', 'linea', 'entrada', 0.4 * H); mkTmp('tmp_s3', 'Recien Llega', 'ag', 'entrada', 0.05 * H);
    await cargarPersonal(); await cargarMarcas(); revisarSinTurno();
    const ev = SRV.push.find(x => x.body.evento === 'tur_sin_abrir');
    r.aviso = !!ev && /2 personas marcaron y están sin turno/.test(ev.body.titulo) && /Pedro/.test(ev.body.cuerpo) && /Lia/.test(ev.body.cuerpo) && !/Recien/.test(ev.body.cuerpo);
    r.card = _avisosApp.some(a => a.data && a.data.accion === 'abrir') && /Abrir turno/.test(document.getElementById('avisosApp').textContent);
    revisarSinTurno(); r.unaVez = SRV.push.filter(x => x.body.evento === 'tur_sin_abrir').length === 1;
    const k = _avisosApp.findIndex(a => a.data && a.data.accion === 'abrir'); pintarAvisosApp(); tocarAviso(_avisosVista.findIndex(v => v.data && v.data.accion === 'abrir'));
    await new Promise(res => setTimeout(res, 50)); r.abre = !document.getElementById('modalAbrirTurno').classList.contains('hidden'); hideModal('modalAbrirTurno');
    // con turno abierto y línea en marcha, ya no avisa
    S.turno = orig.turno; S.lineas = [{ id: 'lx', estado: 'corriendo', fecha: hoyStr(), personas: [], pallets: [] }]; r.calla = !sinTurnoAhora();
    // el kiosco no quita el registro de avisos de este equipo
    SRV.calls.length = 0; window.confirm = () => true; await activarKiosco(); r.kioscoNoQuita = !SRV.calls.includes('ch_push_unsubscribe');
    kioscoAdmin('salir'); document.getElementById('apPass').value = 'secreto1'; await confirmarAdminPass();
    r.catalogo = avisosDeRol('supervisor').tur_sin_abrir && avisosDeRol('admin').tur_sin_abrir;
    S.lineas = orig.lineas; window.inicioJornadaTs = ij0; await limpiarTmp(); _avisosApp = []; pintarAvisosApp(); return r; });
  ok(st2.aviso && st2.card && st2.unaVez && st2.abre, 'sin turno: quienes marcaron hace 15 min o más sin turno (o línea) generan aviso y tarjeta «Abrir turno»; una vez por tramo');
  ok(st2.calla && st2.kioscoNoQuita && st2.catalogo, 'sin turno: con turno/línea en marcha no avisa; el modo marcaje ya no quita el registro de avisos del equipo');

  // 9p) Horario base: lo marcado antes de las 8:00 no cuenta; avisos obligatorios; turno sin cerrar; sin tarea no aplica a supervisores
  const hb = await page.evaluate(async () => {
    const r = {}, SRV = window.__SRV, H = 3600000, f = '2026-10-20', at = hm => new Date(f + 'T' + hm + ':00').getTime();
    const d = diaAsistencia([{ tipo: 'entrada', ts: at('07:30') }, { tipo: 'salida_almuerzo', ts: at('12:00') }, { tipo: 'regreso_almuerzo', ts: at('13:00') }, { tipo: 'salida', ts: at('17:00') }], f);
    r.antes = Math.abs(d.horas - 8) < 1e-9 && d.extra === 0 && d.tarde === 0;
    const c = { id: 'zz', nombre: 'T', cargo: 'operador', marcas: [{ tipo: 'entrada', ts: at('07:20') }, { tipo: 'salida', ts: at('16:00') }] };
    const k = calcTurno({ fecha: f, inicio: at('07:20'), fin: at('16:00'), equipo: [c], hpPorPersona: 8 }, [], [], at('16:00'));
    r.motor = Math.abs(k.per.zz.pagadasH - 8) < 1e-9;
    // obligatorios: el supervisor no los puede apagar
    r.oblig = avisoObligatorio('supervisor', 'tur_libre') && avisoObligatorio('admin', 'tur_sin_abrir') && !avisoObligatorio('responsable', 'tur_libre');
    const sup = SRV.users.find(u => u.rol === 'supervisor'); _usuarios = SRV.users.map(u => ({ id: u.id, nombre: u.nombre, username: u.username, rol: u.rol }));
    await abrirAvisos(sup.id); const sw = document.querySelector('#avBody input[data-av="tur_libre"]');
    r.switch = sw.checked && sw.disabled && /Obligatorio para este perfil/.test(document.getElementById('avBody').textContent); hideModal('modalAvisos');
    _misAvisos = { tur_libre: false }; r.avisoOn = avisoOn('tur_libre'); _misAvisos = null;
    // turno abierto después de la salida, sin sobretiempo
    const orig = { turno: S.turno, act: S.tareasActivas }, fj0 = window.finJornada;
    S.turno = { id: 'tsc', fecha: hoyStr(), hora: '08:00', inicio: Date.now() - 10 * H, equipo: [{ id: 'u9', nombre: 'Sup Uno', cargo: 'supervisor' }, { id: 'o9', nombre: 'Op Uno', cargo: 'operador' }], hpPorPersona: 8, horasProd: 16 };
    S.tareasActivas = []; window.finJornada = () => Date.now() - 45 * 60000; SRV.push = []; _avisados.clear(); _avisosApp = [];
    const ij0 = window.inicioJornadaTs; window.inicioJornadaTs = () => 0; S.config.alertaLibreMin = 0.001; revisarAlertas(); S.config.alertaLibreMin = 15; window.inicioJornadaTs = ij0;
    r.sinCerrar = SRV.push.some(x => x.body.evento === 'tur_sin_cerrar') && _avisosApp.some(a => a.data && a.data.accion === 'cerrar');
    r.supSinTarea = !_avisosApp.some(a => a.data && a.data.accion === 'libre' && a.data.pid === 'u9') && _avisosApp.some(a => a.data && a.data.accion === 'libre' && a.data.pid === 'o9');
    S.turno = orig.turno; S.tareasActivas = orig.act; window.finJornada = fj0; _avisosApp = []; pintarAvisosApp(); return r; });
  ok(hb.antes && hb.motor, 'horario: lo marcado antes de las 8:00 no cuenta en horas ni en el pago (7:30–17:00 con almuerzo = 8 h)');
  ok(hb.oblig && hb.switch && hb.avisoOn, 'avisos obligatorios para admin y supervisores (sin turno, sin tarea, tareas largas, pendientes, fin de jornada, turno sin cerrar)');
  ok(hb.sinCerrar && hb.supSinTarea, 'turno abierto después de la salida avisa para cerrarlo; «sin tarea» no aplica a supervisores');

  // 9q) Uso correcto de la línea: pallets sin registrar y línea pasada de sus horas; obligatorios del encargado de línea
  const ul = await page.evaluate(async () => {
    const r = {}, SRV = window.__SRV, H = 3600000, orig = S.lineas;
    const l = { id: 'lu', nombre: 'Inserto', estado: 'corriendo', fecha: hoyStr(), meta: 40, horas: 2, prod: 1, inicio: Date.now() - 3 * H, personas: [], pallets: [Date.now() - 40 * 60000], insumos: [], paros: [] };
    S.lineas = [l]; SRV.push = []; _avisados.clear(); _avisosApp = [];
    revisarAlertasLineas();
    const ev = SRV.push.map(x => x.body.evento);
    r.sinReg = ev.includes('lin_sin_registro') && _avisosApp.some(a => a.key.startsWith('sinreg|'));
    r.sinCerrar = ev.includes('lin_sin_cerrar') && _avisosApp.some(a => a.key.startsWith('lcierre|'));
    l.pallets.push(Date.now()); revisarAlertasLineas(); r.seQuita = !_avisosApp.some(a => a.key.startsWith('sinreg|'));
    l.paroActivo = { id: 'p1', causa: 'Falla', inicio: Date.now() - 60 * 60000 }; l.pallets.pop(); r.paroNo = !claveSinRegistro(l); delete l.paroActivo;
    r.oblig = ['lin_paro', 'lin_insumo', 'lin_riesgo', 'lin_sin_registro', 'lin_sin_cerrar', 'tur_sin_abrir'].every(e => avisoObligatorio('responsable', e) && avisoObligatorio('supervisor', e)) && !avisoObligatorio('responsable', 'tur_libre');
    S.lineas = orig; _avisosApp = []; pintarAvisosApp(); return r; });
  ok(ul.sinReg && ul.seQuita && ul.paroNo, 'línea: 30 min sin registrar pallets (sin paro) avisa; se quita al registrar; en paro no');
  ok(ul.sinCerrar && ul.oblig, 'línea: abierta más allá de sus horas avisa; avisos de línea obligatorios para supervisor y encargado de línea');

  // 9r) Bodegas: se eligen al marcar; el turno, las tareas, el filtro del supervisor, las líneas y los reportes las muestran
  const bod = await page.evaluate(async () => {
    const r = {}, SRV = window.__SRV, c0 = window.confirm; window.confirm = () => true;
    document.querySelectorAll('.overlay').forEach(o => o.classList.add('hidden'));
    r.config = bodegas().join('|') === 'Bodega 1 CLP|Bodega 2 MSL';
    await rpc('ch_personal_upsert', { p_token: SESSION.token, p_key: STATE_KEY, p_id: 'tmp_b1', p_nombre: 'Bea Bodega', p_cedula: '8-555-0001', p_puesto: 'operador', p_activo: true });
    await rpc('ch_personal_upsert', { p_token: SESSION.token, p_key: STATE_KEY, p_id: 'tmp_b2', p_nombre: 'Beto Bodega', p_cedula: '8-555-0002', p_puesto: 'operador', p_activo: true });
    await cargarPersonal(); await activarKiosco();
    // al marcar la entrada pide la bodega
    abrirMarca('tmp_b1'); r.pide = !document.getElementById('mmBodegaField').classList.contains('hidden') && document.querySelectorAll('#mmBodegas .chip').length === 2;
    _marca.bodega = ''; document.getElementById('mmCedula').value = '8-555-0001'; await confirmarMarca();
    r.obliga = /Elige en qué bodega/.test(document.getElementById('mmErr').textContent) && !SRV.marcas.some(m => m.persona_id === 'tmp_b1');
    setMarcaBodega('Bodega 2 MSL'); await confirmarMarca(); await new Promise(res => setTimeout(res, 30));
    const mk = SRV.marcas.find(m => m.persona_id === 'tmp_b1'); r.guarda = mk && mk.bodega === 'Bodega 2 MSL' && /Bodega 2 MSL/.test(document.getElementById('kiOkSub').textContent);
    abrirMarca('tmp_b2'); setMarcaBodega('Bodega 1 CLP'); document.getElementById('mmCedula').value = '8-555-0002'; await confirmarMarca(); await new Promise(res => setTimeout(res, 30));
    // la próxima vez propone la última bodega
    await cargarMarcas(); abrirMarca('tmp_b1'); hideModal('modalMarca');
    kioscoAdmin('salir'); document.getElementById('apPass').value = 'secreto1'; await confirmarAdminPass();
    // en el turno: cada persona con su bodega; filtro del supervisor
    await cargarMarcas(); setNav('supervisor'); renderEquipo();
    const e1 = S.turno.equipo.find(c => c.id === 'tmp_b1'), e2 = S.turno.equipo.find(c => c.id === 'tmp_b2');
    r.equipo = e1 && e1.bodega === 'Bodega 2 MSL' && e2 && e2.bodega === 'Bodega 1 CLP' && /Bodega 2 MSL/.test(document.querySelector('.pc[data-pid="tmp_b1"]').textContent);
    r.filtroUI = /Todas/.test(document.getElementById('bodegaFiltro').textContent) && /Bodega 1 CLP/.test(document.getElementById('bodegaFiltro').textContent);
    setBodegaFiltro('Bodega 2 MSL');
    r.filtra = !!document.querySelector('.pc[data-pid="tmp_b1"]') && !document.querySelector('.pc[data-pid="tmp_b2"]');
    selLibres(); r.selFiltro = _sel.has('tmp_b1') && !_sel.has('tmp_b2');
    // la tarea toma la bodega de la persona; se puede mandar a la otra
    _sel = new Set(['tmp_b1']); abrirAsignar(); r.asigBodega = _asig.bodega === 'Bodega 2 MSL' && !document.getElementById('asigBodegaField').classList.contains('hidden');
    setAsigBodega('Bodega 1 CLP'); elegirTarea('t1'); await new Promise(res => setTimeout(res, 50));
    const ta = S.tareasActivas.find(t => t.colaboradores.some(c => c.id === 'tmp_b1'));
    r.tarea = ta && ta.bodega === 'Bodega 1 CLP';
    // con el filtro en Bodega 2, Bea ya no aparece: está trabajando en Bodega 1
    renderEquipo(); r.mueve = !document.querySelector('.pc[data-pid="tmp_b1"]');
    setBodegaFiltro('Bodega 1 CLP'); r.mueve = r.mueve && !!document.querySelector('.pc[data-pid="tmp_b1"]') && /en Bodega 1 CLP/.test(document.querySelector('.pc[data-pid="tmp_b1"]').textContent);
    setBodegaFiltro('');
    // reportes
    await liberar(['tmp_b1']); hideModal('modalCantidad'); S.historial.forEach(h => h.cantPend = false);
    exportExcel(null); const det = window.__xlsx.w.s.find(x => x[0] === 'Detalle Tareas')[1]; const ib = det[0].indexOf('Bodega');
    r.excel = ib >= 0 && det.some(x => x[ib] === 'Bodega 1 CLP');
    await cargarAsistencia(hoyStr(), hoyStr()); exportarAsistencia(); const dia = window.__xlsx.w.s.find(x => x[0] === 'Asistencia diaria')[1];
    r.asist = dia[0].includes('Bodega') && dia.some(x => x[1] === 'Bea Bodega' && x[dia[0].indexOf('Bodega')] === 'Bodega 2 MSL');
    S.turno.equipo = S.turno.equipo.filter(c => !c.id.startsWith('tmp_')); SRV.personal = SRV.personal.filter(x => !x.id.startsWith('tmp_')); SRV.marcas = SRV.marcas.filter(x => !x.persona_id.startsWith('tmp_'));
    await cargarPersonal(); await cargarMarcas(); setNav('supervisor'); window.confirm = c0; await save(); return r; });
  ok(bod.config && bod.pide && bod.obliga && bod.guarda, 'bodega: al marcar la entrada se elige la bodega (obligatoria) y queda en el marcaje');
  ok(bod.equipo && bod.filtroUI && bod.filtra && bod.selFiltro, 'bodega: en el turno cada persona muestra su bodega; el supervisor filtra el tablero por bodega');
  ok(bod.asigBodega && bod.tarea && bod.mueve, 'bodega: la tarea toma la bodega de la persona y se puede ejecutar en otra; el filtro la sigue');
  ok(bod.excel && bod.asist, 'bodega: Excel de tareas y de asistencia con la bodega');

  // 9s) Cierre de turno con personal sin marcar salida: aviso, confirmación, salida por cierre, notificación y reporte
  const ci = await page.evaluate(async () => {
    const r = {}, SRV = window.__SRV, H = 3600000, a0 = window.alert; let alerta = ''; window.alert = m => { alerta = m; };
    document.querySelectorAll('.overlay').forEach(o => o.classList.add('hidden'));
    const orig = { turno: S.turno, act: S.tareasActivas, hist: S.historial, th: S.turnosHistorial.length };
    mkTmp('tmp_c1', 'Carla Cierre', 'operador', 'entrada', 3 * H); mkTmp('tmp_c2', 'Cesar Cierre', 'ag', 'entrada', 3 * H); mkTmp('tmp_c2', 'Cesar Cierre', 'ag', 'salida', 0.5 * H);
    await cargarPersonal(); await cargarMarcas();
    S.turno = { id: 'tci', fecha: hoyStr(), hora: '08:00', inicio: Date.now() - 3 * H, hpPorPersona: 8, horasProd: 16, equipo: [{ id: 'tmp_c1', nombre: 'Carla Cierre', cargo: 'operador', marcaje: true }, { id: 'tmp_c2', nombre: 'Cesar Cierre', cargo: 'ag', marcaje: true }] };
    S.turno.marcasAplicadas = Object.fromEntries(SRV.marcas.filter(m => !m.persona_id.startsWith('tmp_c')).map(m => [m.id, 1]));   // solo la gente de esta prueba
    S.tareasActivas = []; S.historial = []; aplicarMarcasAlTurno(); SRV.push = []; _avisados.clear();
    prepCerrarTurno();
    const box = document.getElementById('cTurnoSalidas').textContent;
    r.aviso = /1 persona no ha marcado su salida/.test(box) && /Carla Cierre/.test(box) && !/Cesar/.test(box) && /Salida por cierre de turno sin marcaje/.test(box);
    causaCierreTodos('OTR');
    await confirmarCierreTurno(); r.pideConfirmar = !!S.turno && /Confirma que se retiran/.test(alerta);
    document.getElementById('cTurnoRetiro').checked = true; await confirmarCierreTurno();
    const sal = SRV.marcas.find(m => m.persona_id === 'tmp_c1' && m.tipo === 'salida');
    r.salida = !S.turno && sal && sal.motivo === 'Salida por cierre de turno sin marcaje' && sal.push_enviado && !SRV.marcas.some(m => m.persona_id === 'tmp_c2' && m.tipo === 'salida' && m.motivo);
    r.noActivo = estadoMarca('tmp_c1').estado === 'salio';
    r.notif = SRV.push.some(x => x.body.evento === 'tur_cierre_sin_marca' && /Carla Cierre/.test(x.body.cuerpo));
    const tc = S.turnosHistorial[S.turnosHistorial.length - 1]; const ec = tc.equipo.find(e => e.id === 'tmp_c1'); r.horasTurno = ec.salidaPorCierre && ec.marcas.some(m => m.tipo === 'salida');
    // reporte de asistencia
    await cargarAsistencia(hoyStr(), hoyStr()); const R = resumenAsistencia(), oc = R.find(o => o.id === 'tmp_c1');
    r.reporte = oc && oc.cierres === 1 && /Salida por cierre/.test(buildAsistenciaSection());
    exportarAsistencia(); const dia = window.__xlsx.w.s.find(x => x[0] === 'Asistencia diaria')[1]; const obs = dia[0].indexOf('Observaciones');
    r.excel = dia.some(x => x[1] === 'Carla Cierre' && /Salida por cierre de turno sin marcaje/.test(x[obs]));
    // una entrada de otro día sin salida (más de 20 h) ya no cuenta como presente
    mkTmp('tmp_c3', 'Viejo Abierto', 'operador', 'entrada', 30 * H); const mv = SRV.marcas.find(m => m.persona_id === 'tmp_c3'); mv.fecha = fechaMenos(hoyStr(), 1);
    await cargarPersonal(); await cargarMarcas(); r.viejo = estadoMarca('tmp_c3').estado === 'fuera' && !!estadoMarca('tmp_c3').sinSalida;
    r.oblig = avisoObligatorio('supervisor', 'tur_cierre_sin_marca') && avisoObligatorio('responsable', 'tur_cierre_sin_marca');
    S.turnosHistorial.splice(orig.th); S.turno = orig.turno; S.tareasActivas = orig.act; S.historial = orig.hist; _asist.marcas = []; _asist.desde = null;
    window.alert = a0; await limpiarTmp(); document.querySelectorAll('.overlay').forEach(o => o.classList.add('hidden')); await save(); renderAll(); return r; });
  ok(ci.aviso && ci.pideConfirmar, 'cierre: avisa quiénes no marcaron salida y pide confirmar que se retiran');
  ok(ci.salida && ci.noActivo && ci.horasTurno, 'cierre: registra «Salida por cierre de turno sin marcaje» a la hora del cierre; nadie queda activo sin turno');
  ok(ci.notif && ci.oblig, 'cierre: notifica al admin y supervisores (aviso obligatorio)');
  ok(ci.reporte && ci.excel, 'cierre: Asistencia y Excel muestran la salida por cierre');
  ok(ci.viejo, 'marcaje: una entrada de otro día sin salida ya no cuenta como presente');

  // 9i) El turno solo se inicia con personal que marcó entrada
  const tm = await page.evaluate(async () => {
    const r = {}, SRV = window.__SRV, a0 = window.alert; let alerta = ''; window.alert = m => { alerta = m; };
    const orig = { turno: S.turno, act: S.tareasActivas, hist: S.historial }, marcas = SRV.marcas;
    S.turno = null; document.getElementById('tFecha').value = hoyStr(); document.getElementById('tHora').value = '07:00';
    SRV.marcas = []; await cargarMarcas(); prepModalTurno();
    r.bloqueado = document.getElementById('btnAbrirTurno').disabled && document.querySelectorAll('#colabChips .chip').length === 0 && /Nadie ha marcado/.test(document.getElementById('colabChipsHint').textContent);
    await abrirTurno(); r.noAbre = !S.turno && /nadie ha marcado/.test(alerta);
    SRV.marcas = marcas.filter(m => m.puesto !== 'supervisor'); await cargarMarcas(); prepModalTurno();
    r.sinSup = !document.getElementById('btnAbrirTurno').disabled && /Ningún supervisor ha marcado hoy: el turno inicia igual/.test(document.getElementById('colabChipsHint').textContent);
    await abrirTurno(); r.sinSup = r.sinSup && !!S.turno; S.turno = null;
    SRV.marcas = marcas; await cargarMarcas(); prepModalTurno();
    const chips = [...document.querySelectorAll('#colabChips .chip')];
    r.soloMarcados = chips.length === personasMarcadas().length && chips.length > 0 && chips.every(c => c.classList.contains('selected')) && !chips.some(c => c.dataset.id === 'c2');
    r.habilitado = !document.getElementById('btnAbrirTurno').disabled;
    await abrirTurno(); r.abre = !!S.turno && chips.every(c => S.turno.equipo.some(e => e.id === c.dataset.id)) && S.turno.equipo.every(e => e.marcaje);
    hideModal('modalAbrirTurno'); document.querySelectorAll('.overlay').forEach(o => o.classList.add('hidden'));
    S.turno = orig.turno; S.tareasActivas = orig.act; S.historial = orig.hist; await save(); window.alert = a0; renderAll(); return r; });
  ok(tm.sinSup, 'turno: sin supervisor marcado se inicia igual (solo se indica)');
  ok(tm.bloqueado && tm.noAbre, 'turno: sin nadie marcado no se puede iniciar (botón deshabilitado y aviso)');
  ok(tm.soloMarcados && tm.habilitado && tm.abre, 'turno: solo ofrece y arranca con quienes marcaron entrada');

  const resp = await page.evaluate(() => { const u = currentUser; currentUser = { ...u, rol: 'responsable' }; setNav('supervisor'); pintarMenu();
    const r = { vista: !document.getElementById('viewLineas').classList.contains('hidden') && document.getElementById('viewSupervisor').classList.contains('hidden') };
    currentUser = u; setNav('supervisor'); return r; });
  ok(resp.vista, 'rol Responsable de línea: solo entra al módulo de líneas');

  // 10) Sesión persistente
  await page.reload(); await page.waitForTimeout(700);
  ok(await page.isVisible('#appScreen'), 'al recargar no pide login (sesión guardada)');
  ok(errors.length === 0, 'sin errores JS (' + errors.join(' | ') + ')');

  // 11) Supervisor no ve Insights
  const salir = await page.evaluate(() => { const c0 = window.confirm; let pregunto = ''; window.confirm = m => { pregunto = m; return false; }; pedirSalir(); const sigue = !!SESSION; window.confirm = c0; return { pregunto: /deja de recibir los avisos/.test(pregunto), sigue }; });
  const sup = await page.evaluate(() => { const tc = { id: 'tsup', nombre: 'Supervisión', prod: 2, unidad: 'pallet', efic: 85 }; S.tareasCat.push(tc); normalizeS();
    const r = !pideCantidad({ tareaId: 'tsup', tarea: 'Supervisión' }) && tc.sinProd === true && tc.prod === 0; S.tareasCat = S.tareasCat.filter(t => t.id !== 'tsup'); return r; });
  ok(sup, 'supervisión: nunca pide cantidad esperada (aunque esté configurada con productividad)');
  ok(salir.pregunto && salir.sigue, 'salir: avisa que el teléfono deja de recibir avisos y no cierra si se cancela');
  await page.evaluate(() => doLogout()); await page.waitForTimeout(300);
  await page.fill('#loginUser', 'super'); await page.fill('#loginPass', 'secreto2');
  await page.click('#loginBtn'); await page.waitForTimeout(600);
  ok(await page.evaluate(() => ![...document.querySelectorAll('.dpw-item')].some(b => b.textContent.includes('Insights'))), 'supervisor no ve Insights en el menú');
  const nSup = await page.evaluate(() => { pintarMenu(); return [...document.querySelectorAll('#dpwItems .dpw-item')].map(b => b.textContent.trim()); });
  ok(nSup.length <= 8, 'T7 · menú del supervisor con 8 filas o menos (' + nSup.length + ': ' + nSup.join(' · ') + ')');
  ok(await page.evaluate(() => document.getElementById('adminKPI').style.display !== 'flex'), 'supervisor no ve costos');
  const rsup = await page.evaluate(() => {
    const T = tabsDe(CATS.find(c => c.id === 'productividad')).map(x => x[0]), Rp = tabsDe(CATS.find(c => c.id === 'reporteria')).map(x => x[1]);
    irTab('rep:clientes'); const box = document.getElementById('repBox');
    const R = construirReportes(null, {});
    return { tab: T.length === 0 && Rp.length === REPORTES.filter(r => !r.soloAdmin).length && !Rp.includes('Datos de pago del personal') && Rp.includes('Horas por cliente'), ve: !!box && /Horas por cliente/.test(box.querySelector('.rep-tit').textContent),
      sinCostos: !R.some(r => (r.filas[0] || []).some(c => /costo|\(\$\)|pagado|perdido/i.test(c))) && R.some(r => r.nombre === 'Horas por cliente') && !/\$/.test(box.querySelector('thead').textContent) };
  });
  ok(rsup.tab && rsup.ve, 'supervisor: ve el submenú Reportería completo (sin los tableros de costos)');
  ok(rsup.sinCostos, 'supervisor: los reportes salen sin costos (horas por cliente y por colaborador)');
  // T8 · Mi gente: asistencia de hoy y de la semana de SU bodega, solo lectura, sin cédula ni costos
  const t8 = await page.evaluate(async () => {
    const SRV = window.__SRV, hoy = hoyStr(), r = {}, cfg0 = S.config ? { ...S.config } : null;
    S.config = { ...(S.config || {}), bodegas: ['Bodega A', 'Bodega B'] };
    const at = (f, hm) => new Date(f + 'T' + hm + ':00').toISOString(), K = STATE_KEY, M0 = SRV.marcas.length;
    const mk = (id, pid, nom, f, tipo, hm, bod) => SRV.marcas.push({ id, key: K, persona_id: pid, nombre: nom, fecha: f, tipo, puesto: 'operador', ts: at(f, hm), anulado: false, bodega: bod });
    const ayer = fechaMenos(hoy, 1);
    mk(98001, 'psup', currentUser.nombre, hoy, 'entrada', '07:50', 'Bodega A');
    mk(98002, 'pmgA', 'Mía Gente A', hoy, 'entrada', '08:20', 'Bodega A');
    mk(98003, 'pmgB', 'Otra Bodega B', hoy, 'entrada', '08:00', 'Bodega B');
    if (ayer) { mk(98004, 'pmgA', 'Mía Gente A', ayer, 'entrada', '08:00', 'Bodega A'); mk(98005, 'pmgA', 'Mía Gente A', ayer, 'salida', '17:00', 'Bodega A'); }
    const tabs = tabsDe(CATS.find(c => c.id === 'personal')).map(x => x[0]); r.menu = tabs.includes('ins:migente') && !tabs.includes('ins:asistencia');
    _mg.hasta = null; irTab('ins:migente'); await cargarMiGente(); await new Promise(z => setTimeout(z, 100));
    const el = document.getElementById('insightsContent'), html = el.innerHTML, txt = el.textContent;
    r.bodega = bodegaMiGente().b === 'Bodega A' && bodegaMiGente().fija && !el.querySelector('.chip-wrap .chip');
    r.hoy = /Mía Gente A/.test(el.querySelector('.mg-hoy').textContent) && !/Otra Bodega B/.test(txt) && /\+\d+ min/.test([...el.querySelectorAll('.mg-hoy tr')].find(tr => /Mía Gente A/.test(tr.textContent)).textContent);
    r.semana = !ayer || /9/.test([...el.querySelectorAll('.mg-sem tr')].find(tr => /Mía Gente A/.test(tr.textContent)).textContent);
    r.sinCostos = !/\$|costo|tarifa|cédula|cedula/i.test(txt) && !/abrirCorreccion|openModalPersona/.test(html);
    SRV.marcas.splice(M0); if (cfg0) S.config = cfg0; else delete S.config; _mg.hasta = null; setNav('supervisor');
    return r; });
  ok(t8.menu, 'T8 · Mi gente: el supervisor la tiene en el menú (y no ve la planilla del administrador)');
  ok(t8.bodega && t8.hoy, 'T8 · Mi gente: hoy, solo su bodega (la de su propia entrada), con estado, horas y tardanza; no ve otra bodega');
  ok(t8.semana, 'T8 · Mi gente: los últimos 7 días con las horas por día');
  ok(t8.sinCostos, 'T8 · Mi gente: solo lectura, sin cédula ni costos');

  // 12) TV: solo con sesión de administrador
  const tv = await newPage(browser, { viewport: { width: 1600, height: 900 } });
  await tv.page.goto(BASE + '?tv=1'); await tv.page.waitForTimeout(800);
  ok(await tv.page.isVisible('#loginScreen') && await tv.page.isHidden('#dashboardOverlay') && await tv.page.isVisible('#tvLoginAviso'), 'TV sin sesión: pide usuario y no muestra datos');
  ok(await tv.page.evaluate(() => !S.turno && !(S.colaboradores || []).length && typeof window.__SRV.calls === 'object' && !window.__SRV.calls.includes('ch_tv_state')), 'TV sin sesión: no pide datos al servidor');
  // un supervisor no entra a la TV: vuelve a la app normal
  const tvs = await newPage(browser, { viewport: { width: 1200, height: 800 } });
  await tvs.page.goto(BASE + '?tv=1&datos=prueba'); await tvs.page.waitForTimeout(500);
  tvs.page.on('dialog', d => d.accept());
  await tvs.page.fill('#loginUser', 'super'); await tvs.page.fill('#loginPass', 'secreto2'); await tvs.page.click('#loginBtn'); await tvs.page.waitForTimeout(1200);
  const supTv = await tvs.page.evaluate(() => { pintarMenu(); return { menu: [...document.querySelectorAll('#dpwItems *')].some(x => /Vista TV/.test(x.textContent)), app: !document.getElementById('appScreen').classList.contains('hidden') }; });
  ok(!/tv=1/.test(tvs.page.url()) && supTv.app && !supTv.menu, 'TV: un supervisor no entra; vuelve a la app normal y no ve «Vista TV» en el menú');
  await tvs.ctx.close();
  await tv.page.fill('#loginUser', 'admin'); await tv.page.fill('#loginPass', 'secreto1'); await tv.page.click('#loginBtn'); await tv.page.waitForTimeout(1200);
  ok(await tv.page.isVisible('#dashboardOverlay'), 'TV con sesión de administrador: abre el dashboard');
  const tvc = await tv.page.evaluate(async () => { setTvMode('analytics'); const html = document.getElementById('dashboardContent').innerHTML;
    return { sinTab: !document.getElementById('tvTabAnalytics'), sigueVivo: _tvMode === 'live' && !/Costo/.test(html) }; });
  ok(tvc.sinTab && tvc.sigueVivo, 'TV: en la pantalla de la bodega no aparece Analytics ni costos');
  await tv.page.screenshot({ path: SHOTS + '/04_tv.png' });
  const tvl = await tv.page.evaluate(async () => {
    const v = window.__SRV.rows.ctrl_horas_test.value, hoy = fechaLocal(new Date()), t0 = Date.now() - 2 * 3600000;
    v.lineas = [{ id: 'tvl1', fecha: hoy, tipoId: 'x', nombre: 'Inserto botella', cliente: 'CERNAC', meta: 40, horas: 8, prod: 0.5, apoyo: [], estado: 'corriendo', inicio: t0, responsable: 'Super Visor',
      personas: [{ id: 'a', nombre: 'Pedro Gil', puesto: 'pallets', pallets: [t0 + 1, t0 + 2, t0 + 3, t0 + 4, t0 + 5], desde: t0 }, { id: 'b', nombre: 'Rosa Cajas', puesto: 'Armado de cajas', pallets: [], desde: t0 }] },
      { id: 'tvl2', fecha: '2001-01-01', nombre: 'Vieja', estado: 'cerrada', meta: 1, horas: 8, personas: [] }];
    window.__SRV.rows.ctrl_horas_test.version++; await reload(); setTvMode('lineas');
    const html = document.getElementById('dashboardContent').innerHTML;
    const r = { llega: lineasHoy().length === 1, total: /<b>5<\/b><span>\/ 40 pallets/.test(html), marca: /tvl-mark/.test(html), rank: /2 personas/.test(html) && !document.querySelector('.tvl-rank'), necesario: /Necesario/.test(html) && /para la meta/.test(html) };
    // sin turno regular: la TV muestra las líneas sola
    v.turno = null; window.__SRV.rows.ctrl_horas_test.version++; await reload(); setTvMode('live'); r.solo = /tvl-big/.test(document.getElementById('dashboardContent').innerHTML);
    return r; });
  ok(tvl.llega && tvl.total && tvl.marca && tvl.rank && tvl.necesario, 'TV · Líneas: total contra la meta (pallets que estaban por persona pasan al total), marca de dónde debería ir, ritmo necesario y cantidad de personas');
  ok(tvl.solo, 'TV · Líneas: sin turno regular, muestra las líneas en marcha');
  const tv2 = await newPage(browser, { viewport: { width: 1600, height: 900 } });
  await tv2.page.goto(BASE + '?tv=1&vista=lineas'); await tv2.page.waitForTimeout(500);
  await tv2.page.fill('#loginUser', 'admin'); await tv2.page.fill('#loginPass', 'secreto1'); await tv2.page.click('#loginBtn'); await tv2.page.waitForTimeout(1000);
  ok(await tv2.page.evaluate(() => _tvMode === 'lineas' && /Sin líneas de producción hoy|tvl-big/.test(document.getElementById('dashboardContent').innerHTML)), 'TV · Líneas: se abre directo con ?vista=lineas');
  await tv2.ctx.close();
  ok(tv.errors.length === 0, 'TV sin errores JS (' + tv.errors.join(' | ') + ')');

  // 13) Registro de personal (link público) y candidatos
  const rg = await newPage(browser, { viewport: { width: 390, height: 844 } });
  await rg.page.goto(BASE + '?registro'); await rg.page.waitForTimeout(700);
  ok(await rg.page.isVisible('#regApp') && await rg.page.isVisible('#rg_ced'), 'Registro: el link abre la pantalla de registro sin iniciar sesión');
  await rg.page.evaluate(() => { const S0 = window.__SRV; S0.personal.push({ key: 'ctrl_horas_test', id: 'pVieja', nombre: 'Vieja Conocida', cedula: '8-111-222', puesto_def: 'operador', activo: true });
    S0.marcas.push({ id: 900, key: 'ctrl_horas_test', persona_id: 'pVieja', nombre: 'Vieja Conocida', fecha: '2026-07-14', tipo: 'entrada', ts: '2026-07-14T13:00:00Z', anulado: false }); });
  await rg.page.fill('#rg_ced', '8-912-1457'); await rg.page.click('text=Continuar'); await rg.page.waitForTimeout(300);
  ok(await rg.page.isVisible('#rg_nombre'), 'Registro: cédula nueva pasa al paso 1 (datos)');
  await rg.page.click('text=Siguiente'); ok(/nombre completo/i.test(await rg.page.textContent('#regApp .la-err')), 'Registro: no avanza sin nombre');
  await rg.page.fill('#rg_nombre', 'María Fernanda Castillo'); await rg.page.fill('#rg_telefono', '6612-3478'); await rg.page.selectOption('#rg_zona', 'Colón · Sabanitas'); await rg.page.fill('#rg_emergencia', 'Rosa · 6688-2210');
  await rg.page.click('text=Siguiente'); await rg.page.waitForTimeout(150);
  ok(!(await rg.page.textContent('#regApp')).includes('transporte'), 'Registro: no pregunta por transporte');
  await rg.page.click('text=Siguiente'); ok(/bodega/i.test(await rg.page.textContent('#regApp .la-err')), 'Registro: pide responder la experiencia en bodega');
  await rg.page.evaluate(() => { rgSet('bodega', true); }); await rg.page.selectOption('#rg_bodegaTiempo', '1a3');
  await rg.page.evaluate(() => { rgSet('temporal', false); rgToggle('previo', 'dpworld'); rgToggle('equipos', 'montacargas'); rgToggle('certs', 'licencia_montacargas'); });
  await rg.page.click('text=Siguiente'); await rg.page.waitForTimeout(150);
  await rg.page.evaluate(() => { ['lun', 'mar', 'sab'].forEach(d => rgToggle('dias', d)); });
  await rg.page.click('text=Enviar registro'); await rg.page.waitForTimeout(200);
  ok(/autorización/.test(await rg.page.textContent('#regApp .la-err')) && await rg.page.evaluate(() => !(window.__SRV.registros || []).length), 'Registro: sin marcar la autorización (Ley 81) no se envía');
  await rg.page.check('#rg_cons'); await rg.page.click('text=Enviar registro'); await rg.page.waitForTimeout(300);
  const rgSrv = await rg.page.evaluate(() => window.__SRV.registros || []);
  ok(rgSrv.length === 1 && rgSrv[0].estado === 'nuevo' && rgSrv[0].datos.bodega === true && rgSrv[0].datos.bodegaTiempo === '1a3' && rgSrv[0].datos.equipos.join() === 'montacargas' && rgSrv[0].datos.dias.length === 3 && rgSrv[0].cedula_fin === '1457',
    'Registro: queda como candidato nuevo con sus respuestas');
  ok(/en revisión/i.test(await rg.page.textContent('#regApp')), 'Registro: al enviar le dice que está en revisión');
  await rg.page.screenshot({ path: SHOTS + '/13_registro.png' });
  // misma cédula: ve el estado; cédula del personal: lo enlaza
  const est = await rg.page.evaluate(async () => { regInicio(); document.getElementById('rg_ced').value = ' 8-912-1457 '; await rgConsultar(); const a = _rg.paso + ':' + _rg.estado;
    regInicio(); document.getElementById('rg_ced').value = '8-111-222'; await rgConsultar(); const b = _rg.paso + ':' + _rg.estado + ':' + /Completar mis datos/.test(document.getElementById('regApp').textContent); rgSalir();
    await rpc('ch_registro_enviar', { p_key: STATE_KEY, p_cedula: '8-111-222', p_datos: { nombre: 'Vieja Conocida', telefono: '66001122', zona: 'Panamá', consentimiento: true, previo: ['dpworld', 'x'], equipos: ['reach', 'avion'] } });
    let sinCons = ''; try { await rpc('ch_registro_enviar', { p_key: STATE_KEY, p_cedula: '9-999-999', p_datos: { nombre: 'Sin Permiso', telefono: '66001122' } }); } catch (e) { sinCons = e.message; }
    return { a, b, sinCons, n: window.__SRV.registros.length, vieja: window.__SRV.registros.find(r => r.nombre === 'Vieja Conocida') }; });
  ok(est.a === 'estado:revision', 'Registro: con la misma cédula ve que su registro está en revisión');
  ok(est.b === 'disp:personal:true', 'Registro: quien ya está en el personal entra a su disponibilidad y puede completar sus datos');
  ok(est.vieja && est.vieja.persona_id === 'pVieja' && est.vieja.datos.equipos.join() === 'reach' && est.vieja.datos.previo.join() === 'dpworld', 'Registro: se enlaza con el personal por la cédula y solo guarda respuestas de la lista');
  ok(/CONSENTIMIENTO/.test(est.sinCons) && est.n === 2, 'Registro: el servidor rechaza un registro sin consentimiento');
  ok(rg.errors.length === 0, 'Registro sin errores JS (' + rg.errors.join(' | ') + ')');
  // supervisor: Candidatos en el menú, ficha y aprobación
  await rg.page.evaluate(() => rgSalir()); await rg.page.waitForTimeout(200);
  await rg.page.fill('#loginUser', 'super'); await rg.page.fill('#loginPass', 'secreto2'); await rg.page.click('#loginBtn'); await rg.page.waitForTimeout(1200);
  const cd1 = await rg.page.evaluate(async () => { await cargarCandidatos(true); const t = tabsDe(CATS.find(c => c.id === 'personal')).find(x => x[0] === 'ins:candidatos');
    return { menu: !!t, badge: t ? +t[3]() : 0 }; });
  ok(cd1.menu && cd1.badge === 2, 'Candidatos: el supervisor los ve en Personal con la insignia de nuevos (' + cd1.badge + ')');
  await irA(rg.page, 'Candidatos'); await rg.page.waitForTimeout(600);
  const lista = await rg.page.textContent('#candBox');
  ok(/María Fernanda Castillo/.test(lista) && /Ya está en el personal/.test(lista) && /Vieja Conocida/.test(lista), 'Candidatos: la lista muestra a los registrados y quién ya está en el personal');
  ok(await rg.page.evaluate(() => { _cand.f = ['montacargas']; pintarListaCand(true); const t = document.getElementById('cdLista').textContent; _cand.f = []; pintarListaCand(true); return /María/.test(t) && !/Vieja/.test(t); }), 'Candidatos: el filtro por equipo funciona');
  await rg.page.screenshot({ path: SHOTS + '/13_candidatos.png' });
  const ap = await rg.page.evaluate(async () => { const c = _cand.L.find(x => x.nombre.startsWith('María')); abrirCandidato(c.id); await new Promise(r => setTimeout(r, 200));
    const ficha = document.getElementById('cdBody').textContent; await decidirCandidato('aprobado'); const sinPos = window.__SRV.registros.find(r => r.id === c.id).estado;
    _cand.pos = ['operador', 'ag']; await decidirCandidato('aprobado'); const r = window.__SRV.registros.find(x => x.id === c.id), p = window.__SRV.personal.find(x => x.id === r.persona_id);
    return { ficha: /termina en 1457/.test(ficha) && !/8-912-1457/.test(ficha) && /Montacargas/.test(ficha), sinPos, r, p, wa: !!document.querySelector('#cdBody a[href*="wa.me/50766123478"]') }; });
  ok(ap.ficha, 'Candidatos: la ficha muestra sus datos sin la cédula completa');
  ok(ap.sinPos === 'nuevo', 'Candidatos: no se aprueba sin posiciones');
  ok(ap.r.estado === 'aprobado' && ap.p && ap.p.activo && ap.p.puesto_def === 'operador' && ap.p.posiciones.join() === 'operador,ag' && ap.p.cedula === '8-912-1457', 'Candidatos: al aprobar queda en el personal con sus posiciones y su cédula');
  ok(ap.wa, 'Candidatos: después de aprobar ofrece avisarle por WhatsApp');
  const tras = await rg.page.evaluate(async () => { hideModal('modalCandidato'); regInicio(); document.getElementById('rg_ced').value = '8-912-1457'; await rgConsultar(); const e = _rg.estado + ':' + _rg.paso; rgSalir();
    abrirLinkRegistro(); const link = document.getElementById('rgLink').value, qr = !!document.querySelector('#rgQr canvas,#rgQr img,#rgQr table'); hideModal('modalLinkRegistro');
    let borrar = ''; try { await rpc('ch_registro_borrar', { p_token: SESSION.token, p_key: STATE_KEY, p_id: _cand.L[0].id }); } catch (x) { borrar = x.message; }
    return { e, link, qr, borrar }; });
  ok(tras.e === 'personal:disp', 'Registro: después de aprobar, la persona entra con su cédula a su disponibilidad');
  ok(/\?registro/.test(tras.link), 'Candidatos: el link de registro se puede copiar (' + tras.link + ')');
  ok(/PERMISO/.test(tras.borrar), 'Candidatos: solo el administrador borra datos de un registro');
  // 14) Disponibilidad: la persona aprobada marca sus días; el supervisor ve el tablero
  const dp = await rg.page.evaluate(async () => {
    const SRV = window.__SRV, hoy = hoyStr(), man = fechaMenos(hoy, -1), pas = fechaMenos(hoy, -2);
    SRV.ahoraMs = new Date(hoy + 'T10:00:00').getTime();
    regInicio(); document.getElementById('rg_ced').value = '8-912-1457'; await rgConsultar();
    const r = { paso: _rg.paso, pos: /Operador/.test(document.getElementById('regApp').textContent) && /Ayudante general/.test(document.getElementById('regApp').textContent),
      ley: /no es una convocatoria/.test(document.getElementById('regApp').textContent), dias: (_rg.disp.dias || []).length, primero: _rg.disp.dias[0].fecha === man,
      guardada: !!localStorage.getItem(PD_KEY) };
    await marcarMiDia(man, true); await marcarMiDia(pas, false); await marcarMiDia(man, true, 'solo hasta las 5');
    r.srv = SRV.disp.map(x => x.fecha + ':' + x.disponible + ':' + (x.nota || '')).sort();
    // vuelve a entrar sin escribir la cédula (sesión guardada en el teléfono)
    mostrarRG(false); regInicio(); await new Promise(z => setTimeout(z, 100)); r.directo = _rg.paso === 'disp';
    // después de las 2:00 p. m. ya no se marca mañana
    SRV.ahoraMs = new Date(hoy + 'T15:00:00').getTime(); await cargarMiDisp();
    r.cerrado = !!document.querySelector('#regApp .dsp-dia.cerrado button[disabled]');
    let e = ''; try { await rpc('ch_marcar_disponibilidad', { p_token: _rg.ses.token, p_fecha: man, p_disponible: false }); } catch (x) { e = x.message; } r.errCerrado = e;
    await marcarMiDia(pas, null); r.borrado = !SRV.disp.some(x => x.fecha === pas);
    SRV.ahoraMs = null; rgSalir(); r.salio = !localStorage.getItem(PD_KEY);
    return r; });
  ok(dp.paso === 'disp' && dp.pos && dp.ley && dp.guardada, 'Disponibilidad: la persona aprobada entra con su cédula, ve sus posiciones y la leyenda');
  ok(dp.dias === 7 && dp.primero, 'Disponibilidad: muestra los próximos 7 días desde mañana');
  ok(dp.srv.some(x => /:true:solo hasta las 5$/.test(x)) && dp.srv.some(x => /:false:$/.test(x)), 'Disponibilidad: guarda Sí con nota y No por día (' + dp.srv.join(' | ') + ')');
  ok(dp.directo, 'Disponibilidad: en el mismo teléfono vuelve a entrar sin escribir la cédula');
  ok(dp.cerrado && /CERRADO/.test(dp.errCerrado), 'Disponibilidad: después de las 2:00 p. m. ya no se puede marcar mañana');
  ok(dp.borrado && dp.salio, 'Disponibilidad: tocar otra vez quita la respuesta; Salir olvida la sesión');
  const tbd = await rg.page.evaluate(async () => {
    const SRV = window.__SRV, hoy = hoyStr(), man = fechaMenos(hoy, -1), mar = SRV.personal.find(x => x.cedula === '8-912-1457');
    // Vieja Conocida: disponible y con 45 h en la semana; otra persona sin responder
    SRV.disp.push({ key: 'ctrl_horas_test', persona_id: 'pVieja', fecha: man, disponible: true, nota: null });
    const lun = new Date(man + 'T12:00:00'); lun.setDate(lun.getDate() - ((lun.getDay() + 6) % 7));
    for (let i = 0; i < 4; i++) { const d = new Date(lun); d.setDate(d.getDate() + i); const f = fechaLocal(d);
      SRV.marcas.push({ id: 950 + 2 * i, key: 'ctrl_horas_test', persona_id: 'pVieja', nombre: 'Vieja Conocida', fecha: f, tipo: 'entrada', ts: new Date(f + 'T07:00:00').toISOString(), anulado: false },
        { id: 951 + 2 * i, key: 'ctrl_horas_test', persona_id: 'pVieja', nombre: 'Vieja Conocida', fecha: f, tipo: 'salida', ts: new Date(f + 'T18:15:00').toISOString(), anulado: false }); }
    SRV.personal.push({ key: 'ctrl_horas_test', id: 'pSin', nombre: 'Zoila Sinresponder', cedula: '7-1-1', puesto_def: 'ag', activo: true });
    SRV.personal.push({ key: 'ctrl_horas_test', id: 'pSup', nombre: 'Supervisor Fijo', cedula: '7-1-2', puesto_def: 'supervisor', activo: true });
    abrirSeccion('disponibilidad'); await new Promise(z => setTimeout(z, 400)); await cargarDispTablero();
    const box = document.getElementById('dispBox'), txt = box.textContent, filas = [...box.querySelectorAll('.tb-p')];
    const disp = filas.filter(f => !f.classList.contains('no') && !f.classList.contains('sr')).map(f => f.querySelector('b').textContent);
    const r = { disp, mar: !!mar, sr: /Sin responder · /.test(txt) && /Zoila Sinresponder/.test(txt), sinSup: !/Supervisor Fijo/.test(txt), nota: /solo hasta las 5/.test(txt),
      roja: !!filas.find(f => /Vieja/.test(f.textContent) && f.querySelector('.tb-h.rojo')), cierra: /cierra a las 2:00 p\. m\./.test(txt) };
    _disp.pos = 'ag'; box.innerHTML = htmlDispTablero(); r.filtro = /Zoila/.test(box.textContent) && !/Vieja Conocida/.test(box.textContent); _disp.pos = ''; box.innerHTML = htmlDispTablero();
    return r; });
  const viejaPrimero = tbd.disp[0] === 'Vieja Conocida';
  ok(tbd.disp.includes('Vieja Conocida') && tbd.disp.includes('María Fernanda Castillo') && viejaPrimero, 'Disponibilidad · tablero: disponibles ordenados por horas de la semana (' + tbd.disp.join(', ') + ')');
  ok(tbd.sr && tbd.sinSup && tbd.nota && tbd.cierra, 'Disponibilidad · tablero: sin responder, sin supervisores, con la nota y la hora de cierre');
  ok(tbd.roja, 'Disponibilidad · tablero: en rojo quien está cerca del tope de 48 h');
  ok(tbd.filtro, 'Disponibilidad · tablero: filtro por posición');
  await rg.page.screenshot({ path: SHOTS + '/14_disponibilidad_tablero.png' });
  ok(rg.errors.length === 0, 'Candidatos sin errores JS (' + rg.errors.join(' | ') + ')');
  // 15) Convocatoria: convocar desde el tablero, tope de 48 h con motivo, confirmar / no puedo, avisos y reemplazo
  const ccv = await rg.page.evaluate(async () => {
    const SRV = window.__SRV, hoy = hoyStr(), man = fechaMenos(hoy, -1), maria = SRV.personal.find(x => x.cedula === '8-912-1457');
    SRV.personal.push({ key: 'ctrl_horas_test', id: 'pPedro', nombre: 'Pedro Reemplazo', cedula: '7-1-3', puesto_def: 'operador', posiciones: ['operador'], activo: true });
    SRV.disp.push({ key: 'ctrl_horas_test', persona_id: 'pPedro', fecha: man, disponible: true, nota: null });
    SRV.subsPd = [{ endpoint: 'https://push/maria', persona_id: maria.id }];
    _disp.fecha = man; _disp.L = null; await cargarDispTablero(); const r = {};
    r.ck = document.querySelectorAll('#dispBox .tb-ck').length;
    selConv('pVieja'); selConv(maria.id); r.barra = /Convocar a 2/.test(document.getElementById('dispBox').textContent);
    abrirConvocar(); await new Promise(z => setTimeout(z, 200));
    document.getElementById('cvEnt').value = '08:00'; document.getElementById('cvSal').value = '21:00'; leerConvocar(); pintarConvocar();
    document.getElementById('cvLugar').value = 'Bodega 1 CLP'; document.getElementById('cvCliente').value = 'CERNAC'; document.getElementById('cvNota').value = 'Traer botas';
    const body = document.getElementById('cvBody').textContent; r.tope = /Pasan del tope de 48 h/.test(body) && /Vieja Conocida: lleva 45 h, quedaría en 57 h/.test(body) && !/María Fernanda Castillo: lleva/.test(body);
    await guardarConvocar(); r.sinMotivo = (SRV.convs || []).length;
    document.getElementById('cvMotivo').value = 'Descarga urgente de 6 contenedores'; await guardarConvocar(); await new Promise(z => setTimeout(z, 300));
    const c = SRV.convs[0]; r.conv = c && { n: c.personas.length, motivo: c.tope_motivo, lugar: c.lugar, cliente: c.cliente, sal: c.hora_salida, notifMaria: !!c.personas.find(x => x.id === maria.id).notificado, notifVieja: !!c.personas.find(x => x.id === 'pVieja').notificado };
    r.pushConv = SRV.push.some(x => x.body && x.body.accion === 'convocar');
    const plan = (S.turnosProgramados || []).find(p => p.fecha === man && p.estado === 'programado');
    r.plan = plan && { per: plan.personas.map(x => x.pid).sort().join(), sobre: plan.sobre && plan.sobre.hasta, sobreP: plan.sobre && plan.sobre.personas.length };
    r.convocado = /Convocado · sin confirmar/.test(document.getElementById('dispBox').textContent) && /Convocatorias de este día · 1/.test(document.getElementById('dispBox').textContent);
    let dup = ''; try { await rpc('ch_convocar', { p_token: SESSION.token, p_key: STATE_KEY, p_conv: { fecha: man, hora_entrada: '08:00', hora_salida: '17:00' }, p_personas: [{ id: 'pVieja' }], p_motivo_tope: 'x' }); } catch (e) { dup = e.message; } r.dup = dup;
    // el encargado de línea solo convoca personal de línea
    SRV.users.push({ id: 'u3', username: 'resp', nombre: 'Encargado Línea', rol: 'responsable', pass: 'secreto3', activo: true });
    const tr = (await window.supabase.createClient().rpc('ch_login', { p_username: 'resp', p_pass: 'secreto3' })).data.token;
    let sl = ''; try { await rpc('ch_convocar', { p_token: tr, p_key: STATE_KEY, p_conv: { fecha: man, hora_entrada: '08:00', hora_salida: '17:00' }, p_personas: [{ id: 'pPedro' }] }); } catch (e) { sl = e.message; } r.soloLinea = sl;
    r.oblig = ['admin', 'supervisor', 'responsable'].every(rol => avisoObligatorio(rol, 'conv_no') && avisoObligatorio(rol, 'conv_sin'));
    return r; });
  ok(ccv.ck >= 2 && ccv.barra, 'Convocatoria: se marca a los disponibles y aparece «Convocar a 2»');
  ok(ccv.tope && ccv.sinMotivo === 0, 'Convocatoria: avisa quién pasa de 48 h y sin motivo no convoca');
  ok(ccv.conv && ccv.conv.n === 2 && /contenedores/.test(ccv.conv.motivo) && ccv.conv.lugar === 'Bodega 1 CLP' && ccv.conv.cliente === 'CERNAC' && ccv.conv.sal === '21:00', 'Convocatoria: con el motivo queda guardada con sus datos (' + JSON.stringify(ccv.conv) + ')');
  ok(ccv.pushConv && ccv.conv.notifMaria && !ccv.conv.notifVieja, 'Convocatoria: el aviso le llega a quien tiene la app; los demás quedan para WhatsApp');
  ok(ccv.plan && ccv.plan.per.split(',').length === 2 && ccv.plan.sobre === '21:00' && ccv.plan.sobreP === 2, 'Convocatoria: los convocados quedan en el plan del turno con el sobretiempo (' + JSON.stringify(ccv.plan) + ')');
  ok(ccv.convocado, 'Convocatoria: el tablero muestra la convocatoria del día y a los convocados');
  ok(/YA_CONVOCADO/.test(ccv.dup), 'Convocatoria: no se convoca dos veces a la misma persona el mismo día');
  ok(/SOLO_LINEA/.test(ccv.soloLinea), 'Convocatoria: el encargado de línea solo convoca personal de línea');
  ok(ccv.oblig, 'Convocatoria: los avisos «no puede» y «sin confirmar» son obligatorios para administrador, supervisor y encargado de línea');
  await rg.page.screenshot({ path: SHOTS + '/15_convocatoria_tablero.png' });
  // La persona responde desde su disponibilidad
  const cpr = await rg.page.evaluate(async () => {
    const SRV = window.__SRV, sesSup = SESSION; window.prompt = () => 'Cita médica';
    regInicio(); document.getElementById('rg_ced').value = '8-912-1457'; await rgConsultar();
    const txt = document.getElementById('regApp').textContent, r = { ve: /Mis convocatorias/.test(txt) && /Bodega 1 CLP/.test(txt) && /Traer botas/.test(txt) && /9:00 p\. m\./.test(txt) && /Confirmo/.test(txt), push: !/Recibir mis convocatorias/.test(txt) };
    const cid = SRV.convs[0].id; await responderConv(cid, true); r.conf = SRV.convs[0].personas.find(x => x.nombre.startsWith('María')).estado;
    await responderConv(cid, false); const m = SRV.convs[0].personas.find(x => x.nombre.startsWith('María')); r.no = m.estado + ':' + m.motivo;
    rgSalir(); return r; });
  ok(cpr.ve && cpr.push, 'Convocatoria · personal: ve su convocatoria con hora, lugar, nota y salida estimada');
  ok(cpr.conf === 'confirmado' && cpr.no === 'rechazado:Cita médica', 'Convocatoria · personal: confirma o dice que no puede (con motivo)');
  const cav = await rg.page.evaluate(async () => {
    const SRV = window.__SRV, man = fechaMenos(hoyStr(), -1), r = {};
    _conv.disp = {}; await revisarConvocatorias(); const ev = SRV.push.filter(x => x.body && x.body.evento === 'conv_no');
    r.aviso = ev.length === 1 && /no puede/.test(ev[0].body.titulo) && /Pedro Reemplazo/.test(ev[0].body.cuerpo) && /Cita médica/.test(ev[0].body.cuerpo);
    r.app = _avisosApp.some(a => /^conv_no\|/.test(a.key)); r.badge = convPendientesAviso();
    const plan = S.turnosProgramados.find(p => p.fecha === man && p.estado === 'programado'); r.planSinMaria = plan.personas.length === 1;
    // Reemplazo: Pedro entra a la misma convocatoria
    _disp.fecha = man; _disp.L = null; await cargarDispTablero(); const c = SRV.convs[0], mid = c.personas.find(x => x.nombre.startsWith('María')).id;
    reemplazarConv(c.id, mid); await new Promise(z => setTimeout(z, 200)); r.rz = /Reemplaza a María Fernanda Castillo con/.test(document.getElementById('cvBody').textContent);
    await guardarConvocar(); await new Promise(z => setTimeout(z, 300));
    r.pedro = !!c.personas.find(x => x.id === 'pPedro' && x.estado === 'pendiente'); r.badge2 = convPendientesAviso();
    r.plan2 = S.turnosProgramados.find(p => p.fecha === man && p.estado === 'programado').personas.map(x => x.pid).includes('pPedro');
    // Hora límite vencida con pendientes: aviso «sin confirmar»
    c.limite = new Date(Date.now() - 60000).toISOString(); await revisarConvocatorias();
    r.sin = SRV.push.some(x => x.body && x.body.evento === 'conv_sin' && /sin confirmar/.test(x.body.titulo));
    return r; });
  ok(cav.aviso && cav.app && cav.badge === 1, 'Convocatoria: si alguien no puede, aviso al supervisor con los disponibles de esa posición');
  ok(cav.planSinMaria, 'Convocatoria: quien no puede sale del plan del turno');
  ok(cav.rz && cav.pedro && cav.badge2 === 0 && cav.plan2, 'Convocatoria: el reemplazo entra a la misma convocatoria y al plan; el aviso queda resuelto');
  ok(cav.sin, 'Convocatoria: a la hora límite, aviso de los que no han confirmado');
  ok(rg.errors.length === 0, 'Convocatoria sin errores JS (' + rg.errors.join(' | ') + ')');
  // 17) Actualizar datos ya registrados + datos de pago (banco, tipo de cuenta, número)
  const pgo = await rg.page.evaluate(async () => {
    const SRV = window.__SRV, r = {}, txt = () => document.getElementById('regApp').textContent;
    regInicio(); document.getElementById('rg_ced').value = '8-912-1457'; await rgConsultar();
    r.boton = /Actualizar mis datos/.test(txt());
    await editarMisDatos(); r.precarga = _rg.paso === 'datos' && document.getElementById('rg_nombre').value === 'María Fernanda Castillo' && document.getElementById('rg_telefono').value === '66123478' && /Celular \(con WhatsApp\)/.test(txt());
    document.getElementById('rg_banco').value = 'Banco General'; rgLeer(); rgIr('exp'); r.faltaCuenta = /número de cuenta/.test(_rg.err);
    rgSet('tipoCuenta', 'ahorros'); document.getElementById('rg_cuenta').value = '04-12-01-123456-7'; rgIr('exp'); rgIr('final');
    document.getElementById('rg_cons').checked = true; await rgEnviar();
    const reg = () => SRV.registros.find(x => x.nombre.startsWith('María'));
    r.guardo = reg().banco === 'Banco General' && reg().tipo_cuenta === 'ahorros' && reg().cuenta === '04-12-01-1234567'.replace(/(\d{6})(\d)$/, '$1-$2') || reg().cuenta === '04-12-01-123456-7';
    r.volver = /Volver a mi disponibilidad/.test(txt());
    // Segunda vez: la cuenta se ve con sus últimos 4 dígitos; si no se escribe, se conserva
    await cargarMiDisp(); await editarMisDatos(); r.fin4 = /terminada en 4567/.test(txt()) && document.getElementById('rg_cuenta').value === '';
    document.getElementById('rg_telefono').value = '6699-0000'; rgIr('exp'); rgIr('final'); document.getElementById('rg_cons').checked = true; await rgEnviar();
    r.conserva = reg().telefono === '66990000' && reg().cuenta === '04-12-01-123456-7';
    let e = ''; try { await rpc('ch_mis_datos', { p_token: _rg.ses.token, p_datos: { nombre: 'María F', telefono: '66990000', consentimiento: true, cuenta: '123456789' } }); } catch (x) { e = x.message; } r.servidorPide = /PAGO/.test(e);
    rgSalir();
    // Quien está en revisión actualiza con su cédula (sin ver lo guardado)
    await rpc('ch_registro_enviar', { p_key: STATE_KEY, p_cedula: '8-777-1', p_datos: { nombre: 'Rosa Revisión', telefono: '66112233', zona: 'Panamá', consentimiento: true } });
    regInicio(); document.getElementById('rg_ced').value = '8-777-1'; await rgConsultar(); r.revBoton = /Actualizar mis datos/.test(txt()) && /escribe todos tus datos otra vez/.test(txt());
    await rpc('ch_registro_enviar', { p_key: STATE_KEY, p_cedula: '8-777-1', p_datos: { nombre: 'Rosa Revisión', telefono: '66112233', zona: 'Panamá', consentimiento: true, banco: 'Banistmo', tipoCuenta: 'corriente', cuenta: '0101999888' } });
    const ro = SRV.registros.find(x => x.nombre === 'Rosa Revisión'); r.revGuardo = ro.banco === 'Banistmo' && ro.cuenta === '0101999888'; rgSalir();
    // El supervisor ve la cuenta con sus últimos 4; el administrador, completa
    await cargarCandidatos(true); const cs = _cand.L.find(x => x.nombre.startsWith('María')); r.sup = cs.cuenta === '••••4567';
    abrirCandidato(cs.id); await new Promise(z => setTimeout(z, 150)); r.ficha = /Banco General · ahorros · ••••4567/.test(document.getElementById('cdBody').textContent); hideModal('modalCandidato');
    const ta = (await window.supabase.createClient().rpc('ch_login', { p_username: 'admin', p_pass: 'secreto1' })).data.token;
    const la = await rpc('ch_registro_list', { p_token: ta, p_key: STATE_KEY }); r.admin = la.find(x => x.nombre.startsWith('María')).cuenta === '04-12-01-123456-7';
    return r; });
  ok(pgo.boton && pgo.precarga, 'Mis datos: quien ya está en el personal entra con su cédula y ve sus datos para actualizarlos');
  ok(pgo.faltaCuenta && pgo.guardo && pgo.volver, 'Mis datos: guarda banco, tipo de cuenta y número de cuenta (los tres juntos)');
  ok(pgo.fin4 && pgo.conserva, 'Mis datos: la cuenta se muestra con sus últimos 4 dígitos y se conserva si no se escribe otra');
  ok(pgo.servidorPide, 'Mis datos: el servidor no acepta una cuenta sin banco ni tipo');
  ok(pgo.revBoton && pgo.revGuardo, 'Registro en revisión: puede volver a enviar sus datos con la cuenta');
  ok(pgo.sup && pgo.ficha && pgo.admin, 'Candidatos: el supervisor ve la cuenta con sus últimos 4 dígitos; el administrador, completa');
  ok(rg.errors.length === 0, 'Datos de pago sin errores JS (' + rg.errors.join(' | ') + ')');
  // Reportería · Datos de pago (solo administrador, con la cuenta completa)
  const rpg = await rg.page.evaluate(async () => {
    const r = {}; r.supNo = !tabsDe(CATS.find(c => c.id === 'reporteria')).some(x => x[0] === 'rep:pago');
    const ta = (await window.supabase.createClient().rpc('ch_login', { p_username: 'admin', p_pass: 'secreto1' })).data.token;
    const ses = SESSION, cu = currentUser; SESSION = { ...ses, token: ta }; currentUser = { ...cu, rol: 'admin' }; _cand.L = null; await cargarPersonal();
    r.adminSi = tabsDe(CATS.find(c => c.id === 'reporteria')).some(x => x[0] === 'rep:pago');
    irTab('rep:pago'); await new Promise(z => setTimeout(z, 500));
    const box = document.getElementById('repBox').textContent, T = tablasReporte().pago || [];
    r.tabla = /Datos de pago del personal/.test(box) && /Número de cuenta/.test(box) && T.some(f => f[0].startsWith('María') && f[5] === 'Banco General' && f[6] === 'Ahorros' && f[7] === '04-12-01-123456-7');
    r.sinDatos = T.some(f => /sin datos/.test(f[3]));
    await descargarReporte('pago'); r.excel = window.__xlsx && /^Datos_de_pago_/.test(window.__xlsx.n) && window.__xlsx.w.s.length === 1;
    await descargarReporte(''); r.todosSinPago = !window.__xlsx.w.s.some(x => /pago/i.test(x[0]));
    SESSION = ses; currentUser = cu; _cand.L = null; setNav('supervisor'); return r; });
  ok(rpg.supNo && rpg.adminSi, 'Reportería · Datos de pago: solo el administrador lo ve');
  ok(rpg.tabla && rpg.sinDatos, 'Reportería · Datos de pago: banco, tipo y cuenta completa; quien no los ha dado sale «sin datos»');
  ok(rpg.excel && rpg.todosSinPago, 'Reportería · Datos de pago: se descarga en Excel (y no va en «Descargar todos»)');
  await rg.ctx.close();

  // 16) Cierre automático del turno: todos marcaron salida y no hay líneas abiertas
  const ca = await newPage(browser, { viewport: { width: 420, height: 900 } });
  await ca.page.goto(BASE); await ca.page.waitForTimeout(500);
  await ca.page.fill('#loginUser', 'admin'); await ca.page.fill('#loginPass', 'secreto1'); await ca.page.click('#loginBtn'); await ca.page.waitForTimeout(1200);
  const cauto = await ca.page.evaluate(async () => {
    const SRV = window.__SRV, r = {}, ahora = Date.now(), hoy = fechaLocal(new Date(ahora - 9 * 36e5));   // la fecha de la entrada: las horas no dependen de la hora de la prueba
    const per = [['pa1', 'Ana Uno', 'operador'], ['pa2', 'Beto Dos', 'ag']];
    per.forEach(([id, n, c]) => SRV.personal.push({ key: 'ctrl_horas_test', id, nombre: n, cedula: id, puesto_def: c, activo: true }));
    const m = (id, pid, tipo, ms) => SRV.marcas.push({ id, key: 'ctrl_horas_test', persona_id: pid, nombre: pid, fecha: hoy, tipo, puesto: 'operador', ts: new Date(ms).toISOString(), anulado: false });
    m(9001, 'pa1', 'entrada', ahora - 9 * 36e5); m(9002, 'pa2', 'entrada', ahora - 9 * 36e5);
    await cargarPersonal(); await cargarMarcas();
    S.turno = { id: 'tAuto', fecha: hoy, hora: '08:00', inicio: ahora - 9 * 36e5, jornada: 'completa', hpPorPersona: 8, horasProd: 16, tareasDia: [],
      equipo: per.map(([id, n, c]) => ({ id, nombre: n, cargo: c, marcaje: true, marcas: [] })) };
    S.tareasActivas = [{ id: 'taAuto', tareaId: 't2', tarea: 'Picking', clienteId: 'k2', cliente: 'Alicorp', colaboradores: [S.turno.equipo[0]], inicio: ahora - 3 * 36e5, prod: 60, unidad: 'caja', cantAcum: 120 }];
    S.historial = []; S.lineas = (S.lineas || []).filter(l => l.estado === 'cerrada' || l.estado === 'pendiente'); await save();
    // Uno sigue adentro: no se cierra
    m(9003, 'pa1', 'salida', ahora - 20 * 60000); await cargarMarcas(); await cerrarTurnoAuto(); r.adentro = !!S.turno;
    // Ya salieron los dos, pero la última salida fue hace 2 min: espera
    m(9004, 'pa2', 'salida', ahora - 2 * 60000); await cargarMarcas(); await cerrarTurnoAuto(); r.espera = !!S.turno;
    // Una línea abierta: no se cierra
    SRV.marcas.find(x => x.id === 9004).ts = new Date(ahora - 10 * 60000).toISOString(); await cargarMarcas();
    S.lineas = [...(S.lineas || []), { id: 'lAuto', fecha: hoy, nombre: 'Línea X', estado: 'corriendo', meta: 10, horas: 8, personas: [], pallets: [] }];
    await cerrarTurnoAuto(); r.linea = !!S.turno;
    S.lineas = S.lineas.filter(l => l.id !== 'lAuto'); await save();
    r.dbg = { listo: cierreAutoListo(), turno: !!S.turno, lin: (S.lineas || []).filter(l => !['cerrada', 'pendiente'].includes(l.estado)).map(l => l.id + ':' + l.estado), plan: pendientesPlan().length,
      m: S.turno && S.turno.equipo.map(c => marcasDe(c.id).filter(x => x.fecha === S.turno.fecha).map(x => x.tipo).join('>')) };
    const tf = Date.now(); while (_cierreAuto && Date.now() - tf < 8000) await new Promise(z => setTimeout(z, 50)); r.esperaFlag = Date.now() - tf + ':' + _cierreAuto;
    r.ok = await cerrarTurnoAuto() || !S.turno;
    const t = S.turnosHistorial.find(x => x.id === 'tAuto');
    r.cerrado = !S.turno && !!t && t.cierreAuto === true && Math.abs(t.fin - (ahora - 10 * 60000)) < 2000 && /Cierre automático/.test(t.justNota);
    r.tarea = !!t && (t.historial || []).some(h => (h.id === 'taAuto' || h.tareaId === 't2') && Math.abs(h.fin - (ahora - 20 * 60000)) < 2000 && h.cant === 120);   // a la hora de SU salida
    r.costos = !!t && t.costoPagado > 0;
    return r; });
  ok(cauto.adentro, 'Cierre automático: si alguien sigue adentro, el turno sigue abierto');
  ok(cauto.espera, 'Cierre automático: espera ' + 5 + ' min después de la última salida');
  ok(cauto.linea, 'Cierre automático: con una línea abierta, el turno sigue abierto');
  ok(cauto.ok && cauto.cerrado && cauto.costos, 'Cierre automático: todos marcaron salida y no hay líneas: se cierra a la hora de la última salida' + (cauto.ok && cauto.cerrado && cauto.costos ? '' : ' ' + JSON.stringify(cauto)));
  ok(cauto.tarea, 'Cierre automático: la tarea en curso termina a la hora de la salida de quien la hacía, con lo que llevaba contado');
  const cpend = await ca.page.evaluate(async () => {
    const SRV = window.__SRV, hoy = hoyStr(), ahora = Date.now(), r = {};
    SRV.marcas.push({ id: 9101, key: 'ctrl_horas_test', persona_id: 'pa1', nombre: 'pa1', fecha: hoy, tipo: 'entrada', puesto: 'operador', ts: new Date(ahora - 5 * 60000).toISOString(), anulado: false },
      { id: 9102, key: 'ctrl_horas_test', persona_id: 'pa1', nombre: 'pa1', fecha: hoy, tipo: 'salida', puesto: 'operador', ts: new Date(ahora - 4 * 60000 + 1000).toISOString(), anulado: false });
    S.turno = { id: 'tAuto2', fecha: hoy, hora: '08:00', inicio: ahora - 36e5, jornada: 'completa', hpPorPersona: 8, horasProd: 8, tareasDia: [], equipo: [{ id: 'pa1', nombre: 'Ana Uno', cargo: 'operador', marcaje: true, marcas: [] }] };
    S.tareasActivas = [{ id: 'taP', tareaId: 't2', tarea: 'Picking', clienteId: 'k2', cliente: 'Alicorp', colaboradores: [S.turno.equipo[0]], inicio: ahora - 30 * 60000, prod: 60, unidad: 'caja' }];
    S.historial = []; await save(); await cargarMarcas();
    const t0 = Date.now; Date.now = () => t0() + 2 * 60000;   // pasan los 5 min
    try { await cerrarTurnoAuto(); r.sigue = !!S.turno && pendientes().length === 1 && SRV.push.some(x => x.body && x.body.evento === 'tur_pend' && /cierreauto_pend/.test(x.body.ref));
      const h = pendientes()[0]; completarCantidad(h, 40); delete h.cantPend; await save(); await cerrarTurnoAuto(); r.cierra = !S.turno && S.turnosHistorial.some(x => x.id === 'tAuto2');
    } finally { Date.now = t0; }
    return r; });
  ok(cpend.sigue, 'Cierre automático: si faltan cantidades, avisa al supervisor y espera');
  ok(cpend.cierra, 'Cierre automático: al poner la cantidad, el turno se cierra solo');
  ok(ca.errors.length === 0, 'Cierre automático sin errores JS (' + ca.errors.join(' | ') + ')');
  await ca.ctx.close();

  // T14 · Causa del tiempo sin registrar
  {
    const cl = await newPage(browser);
    cl.page.on('dialog', d => d.accept());
    await cl.page.goto(BASE); await cl.page.waitForTimeout(400);
    await cl.page.fill('#loginUser', 'admin'); await cl.page.fill('#loginPass', 'secreto1'); await cl.page.click('#loginBtn'); await cl.page.waitForTimeout(1500);
    const a = await cl.page.evaluate(async () => {
      const r = {}; S.tareasActivas = []; await save();
      // aviso «Sin tarea» → causa en un toque → Asignar tarea
      manejarAviso({ accion: 'libre', pids: ['c1', 'c2'] }); await new Promise(x => setTimeout(x, 200));
      r.modal = !document.getElementById('modalCausaLibre').classList.contains('hidden') && document.querySelectorAll('#clChips .chip').length === CAUSAS_LIBRE.length;
      await elegirCausaLibre('ESP'); await new Promise(x => setTimeout(x, 300));
      const e1 = (S.turno.causasLibre || []).find(x => x[0] === 'c1');
      r.anota = !!e1 && e1[2] === 'ESP' && e1[1] >= 55 && (S.turno.causasLibre || []).some(x => x[0] === 'c2' && x[2] === 'ESP');
      r.asignar = !document.getElementById('modalAsignar').classList.contains('hidden') && _sel.has('c1') && _sel.has('c2');
      hideModal('modalAsignar'); limpiarSel();
      // tope de 1 KB por turno
      const tt = { causasLibre: [] }; for (let i = 0; i < 120; i++) anotarCausaLibre(tt, 'persona' + i, 10 + i, CAUSAS_LIBRE[i % 7][0]);
      r.tope = JSON.stringify(tt.causasLibre).length <= 1024 && tt.causasLibre.length > 20 && !tt.causasLibre.some(x => x[1] === 10);
      // cierre: cada persona con tiempo sin causa la elige; sin elegir no cierra
      S.turno.equipo.forEach(c => { c.marcas = []; });
      prepCerrarTurno(); await new Promise(x => setTimeout(x, 300));
      const filas = [...document.querySelectorAll('#clCierre .cl-fila[data-pid]')].map(f => f.dataset.pid);
      const kc = calcTurno({ ...S.turno, fin: Date.now() }, S.historial, [], Date.now()), L1 = (_clCierre._L || []).find(x => x.c.id === 'c1');
      r.filas = filas.includes('c3') && !!L1 && L1.min === Math.round(kc.per.c1.libre * 60) - minCausados(S.turno, 'c1') && minCausados(S.turno, 'c1') >= 55 && !!document.querySelector('#clCierre .cl-todos') && document.getElementById('justWrap').style.display === 'flex';
      const n0 = S.turnosHistorial.length; await confirmarCierreTurno(); r.bloquea = S.turnosHistorial.length === n0 && !!S.turno;
      causaCierreTodos('EQP'); causaCierre('c3', 'SIN');
      r.marcados = document.querySelectorAll('#clCierre .chip.selected').length >= 2;
      await confirmarCierreTurno(); await new Promise(x => setTimeout(x, 300));
      const t = S.turnosHistorial[S.turnosHistorial.length - 1];
      r.cierra = !S.turno && t.causasLibre.some(x => x[0] === 'c1' && x[2] === 'ESP') && !t.causasLibre.some(x => x[0] === 'c3') && JSON.stringify(t.causasLibre).length <= 1024;
      // Pareto: todas las horas sin registrar tienen causa o «Sin causa»
      const k = engTurnoCerrado(t), libres = Object.values(k.per).reduce((x, p) => x + Math.round(p.libre * 60), 0);
      const R = construirReportes(t.id), P = R.find(x => x.id === 'causasLibre').filas, cuerpo = P.slice(1).filter(f => f[0] !== 'TOTAL');
      r.pareto = cuerpo.length >= 2 && cuerpo.some(f => f[0] === 'Sin causa') && cuerpo.some(f => f[0] === 'Espera de carga o contenedor') && Math.abs(cuerpo.reduce((x, f) => x + f[1], 0) - libres / 60) < 0.05
        && cuerpo.every((f, i) => i === 0 || f[1] <= cuerpo[i - 1][1]) && cuerpo[cuerpo.length - 1][3] === 100;
      // turno viejo con causa única: sus horas van a esa causa
      const v = { causasLibre: undefined, justCausa: 'paro_equipo' }, cv = causasDeTurno(v, { per: { a: { c: { id: 'a' }, libre: 1 } } });
      r.viejo = cv.EQP && cv.EQP.min === 60;
      _rep = { id: 'causasLibre', desde: fechaMenos(hoyStr(), 29), hasta: hoyStr() }; irTab('rep:causasLibre'); await new Promise(x => setTimeout(x, 500));
      r.vista = document.querySelectorAll('#repBox .pareto .pa-fila').length >= 2 && /Tiempo sin registrar por causa/.test(document.getElementById('repBox').textContent);
      return r; });
    ok(a.modal && a.anota && a.asignar, 'T14 · al atender «Sin tarea» se pide la causa en un toque y sigue a Asignar tarea');
    ok(a.tope, 'T14 · la causa se guarda como [persona, minutos, código] con tope de 1 KB por turno');
    ok(a.filas && a.bloquea && a.marcados && a.cierra, 'T14 · al cerrar el turno cada persona con tiempo sin registrar tiene causa (o «Sin causa»), con un toque para toda la cuadrilla; lo ya explicado en el aviso se descuenta');
    ok(a.pareto && a.viejo, 'T14 · Pareto por causa: suma todas las horas sin registrar, de mayor a menor hasta 100% acumulado');
    ok(a.vista, 'T14 · el reporte «Tiempo sin registrar por causa» se ve como Pareto en pantalla');
    await cl.page.setViewportSize({ width: 390, height: 844 }); await cl.page.waitForTimeout(300);
    await cl.page.screenshot({ path: SHOTS + '/t14_pareto.png', fullPage: false });
    ok(cl.errors.length === 0, 'T14 sin errores JS (' + cl.errors.join(' | ') + ')');
    await cl.ctx.close();
  }

  // T15 · Estándar por cliente y costo por unidad por cliente y mes
  {
    const cu = await newPage(browser);
    await cu.page.goto(BASE); await cu.page.waitForTimeout(400);
    await cu.page.fill('#loginUser', 'admin'); await cu.page.fill('#loginPass', 'secreto1'); await cu.page.click('#loginBtn'); await cu.page.waitForTimeout(1500);
    const a = await cu.page.evaluate(async () => {
      const r = {}, t1 = S.tareasCat.find(t => t.id === 't1');
      // editor del catálogo: un estándar por cliente, vacío = el general
      openModalTareaCat('t1'); await new Promise(x => setTimeout(x, 200));
      const ins = [...document.querySelectorAll('#tcProdCli input')];
      r.editor = ins.length === S.clientes.length && ins.every(i => i.placeholder === 'General');
      ins.find(i => i.dataset.cli === 'k2').value = '40'; ins.find(i => i.dataset.cli === 'k1').value = String(t1.prod);
      await guardarTareaCat();
      r.guarda = t1.prodCli && t1.prodCli.k2 === 40 && !('k1' in t1.prodCli) && /Estándar propio/.test(document.body.innerHTML);
      // al asignar se usa el estándar del cliente
      r.std = stdTarea(t1, 'k2') === 40 && stdTarea(t1, 'k1') === t1.prod;
      _asig.cli = 'k2'; _sel = new Set(['c1']); const meta2 = (() => { renderAsigTareas(); return document.getElementById('asigTareas').textContent; })();
      _asig.cli = 'k1'; renderAsigTareas(); const meta1 = document.getElementById('asigTareas').textContent; _sel = new Set();
      r.meta = /Meta 40 /.test(meta2) && new RegExp('Meta ' + t1.prod + ' ').test(meta1);
      const libre = S.turno.equipo.find(c => !actDe(c.id)); await asignarTarea([libre.id], 't1', 'k2', 0);
      r.tarea = (S.tareasActivas.find(t => t.colaboradores.some(c => c.id === libre.id)) || {}).prod === 40;
      // reporte: totales cuadran con «Costos por cliente» y con «Por tarea»
      const R = construirReportes(null, { desde: '2000-01-01', hasta: hoyStr() }), F = R.find(x => x.id === 'costoUnidad').filas, C = R.find(x => x.id === 'clientes').filas;
      const tot = F.find(f => f[0] === 'TOTAL'), totCli = C.slice(1).reduce((x, f) => x + f[3], 0);
      let porTarea = 0; R.turnos.forEach(t => { const k = t.fin ? engTurnoCerrado(t) : calcTurno(t, t.historial || [], [], Date.now()); (t.historial || []).forEach(ta => { if (!esAlmuerzo(ta) && !ta.isEspecial) porTarea += k.costoTarea(ta); }); });
      r.cuadra = !!tot && Math.abs(tot[7] - totCli) < 0.05 && Math.abs(tot[7] - porTarea) < 0.05 && tot[7] > 0;
      const fila = F.find(f => f[2] === 'Descargue contenedor' && f[5] > 0);
      r.unidad = !!fila && Math.abs(fila[8] - fila[7] / fila[5]) < 0.01 && /^\d{4}-\d{2}$/.test(fila[0]) && F.some(f => f[2] === 'Total del cliente en el mes');
      _rep = { id: 'costoUnidad', desde: '2000-01-01', hasta: hoyStr() }; irTab('rep:costoUnidad'); await new Promise(x => setTimeout(x, 400));
      r.vista = /Costo por unidad por cliente y mes/.test(document.getElementById('repBox').textContent) && (document.querySelectorAll('#repBox tr.rep-sub').length > 0 || document.querySelectorAll('#repBox .cu-card .cu-fila').length > 0);
      return r; });
    ok(a.editor && a.guarda, 'T15 · catálogo: estándar opcional por cliente (vacío o igual al general = usa el general)');
    ok(a.std && a.meta && a.tarea, 'T15 · al asignar a ese cliente, la meta y la tarea usan su estándar');
    ok(a.cuadra && a.unidad && a.vista, 'T15 · costo por unidad por cliente y mes: el total cuadra con «Por tarea» y «Costos por cliente»');
    await cu.page.evaluate(() => { document.querySelector('.rep-cat') && (document.querySelector('.rep-cat').open = false); });
    await cu.page.screenshot({ path: SHOTS + '/t15_costo_unidad.png' });
    ok(cu.errors.length === 0, 'T15 sin errores JS (' + cu.errors.join(' | ') + ')');
    await cu.ctx.close();
  }

  // T16 · Límite legal del sobretiempo: 3 h al día y 9 a la semana; lo que pasa se paga ×1.75; aviso 30 min antes
  {
    const so = await newPage(browser);
    await so.page.goto(BASE); await so.page.waitForTimeout(400);
    await so.page.fill('#loginUser', 'admin'); await so.page.fill('#loginPass', 'secreto1'); await so.page.click('#loginBtn'); await so.page.waitForTimeout(1500);
    const a = await so.page.evaluate(async () => {
      const r = {}, cfg = getConfig(), hist0 = S.turnosHistorial;
      const lun = lunesDe(hoyStr()), dia = i => { const d = new Date(lun + 'T12:00:00'); d.setDate(d.getDate() + i); return fechaLocal(d); };
      const per = { id: 'pX', nombre: 'Prueba Sobretiempo', cargo: 'operador' };
      // turno cerrado de 8 h de jornada; la persona trabaja 8 + extra horas en una tarea
      const mk = (i, extra) => { const ini = new Date(dia(i) + 'T08:00:00').getTime(), h = 8 + extra;
        return { id: 'tS' + i, fecha: dia(i), inicio: ini, fin: ini + h * 3600000, hpPorPersona: 8, equipo: [{ ...per }],
          historial: [{ id: 'hS' + i, tarea: 'Carga', tareaId: 't1', inicio: ini, fin: ini + h * 3600000, colaboradores: [{ ...per }] }] }; };
      const rate = costoHora('pX', 'operador', dia(0)), mST = cfg.multSobretiempo || 1.5;
      // un día con 4 h extra: 3 a ×1.5 y 1 a ×1.75
      S.turnosHistorial = [mk(0, 4)];
      let p = engTurnoCerrado(S.turnosHistorial[0]).per.pX;
      r.dia = Math.abs(p.extraNormal - 3) < 1e-6 && Math.abs(p.exceso - 1) < 1e-6 && Math.abs(p.pagado - (rate * 8 + rate * mST * 3 + rate * 1.75)) < 0.01;
      // semana: lunes a jueves 2.5 h extra cada día = 10 h; el jueves 1.5 h quedan a ×1.5 (hasta 9) y 1 h a ×1.75
      S.turnosHistorial = [0, 1, 2, 3].map(i => mk(i, 2.5));
      const e3 = engTurnoCerrado(S.turnosHistorial[3]); p = e3.per.pX;
      r.semana = Math.abs(p.extraSemPrev - 7.5) < 1e-6 && Math.abs(p.extraNormal - 1.5) < 1e-6 && Math.abs(p.exceso - 1) < 1e-6 && Math.abs(e3.exceso - 1) < 1e-6
        && engTurnoCerrado(S.turnosHistorial[1]).per.pX.exceso === 0;
      // la semana siguiente empieza de cero
      const sig = mk(7, 2.5); S.turnosHistorial.push(sig); r.reinicia = engTurnoCerrado(sig).per.pX.extraSemPrev === 0;
      // configurable
      S.config = { ...(S.config || {}), multExceso: 2 }; S.turnosHistorial = [mk(0, 4)]; p = engTurnoCerrado(S.turnosHistorial[0]).per.pX;
      r.config = Math.abs(p.pagado - (rate * 8 + rate * mST * 3 + rate * 2)) < 0.01; delete S.config.multExceso;
      r.cfgCampo = !!document.getElementById('cfgMultExceso') && CFG_FIELDS.some(f => f[1] === 'multExceso') && DEFAULT_CONFIG.multExceso === 1.75;
      // aviso obligatorio: 2.5 h extra hoy → «cerca»; 3 h → «pasó»
      S.turnosHistorial = hist0;
      r.oblig = AVISOS_OBLIG.supervisor.includes('tur_sobre_lim') && AVISOS_OBLIG.admin.includes('tur_sobre_lim') && AVISOS_CAT.some(g => g.items.some(x => x[0] === 'tur_sobre_lim'));
      const c = S.turno.equipo.find(x => x.cargo !== 'supervisor'), ini = Date.now() - 10.6 * 3600000;
      const t0 = { ...S.turno }, h0 = S.historial, a0 = S.tareasActivas;
      S.turno.hpPorPersona = 8; S.turno.inicio = ini; S.historial = []; S.tareasActivas = [{ id: 'aS', tarea: 'Carga', tareaId: 't1', inicio: ini, colaboradores: [{ id: c.id, nombre: c.nombre, cargo: c.cargo }] }];
      _avisosApp = []; avisarLimiteSobre(Date.now());
      const av = _avisosApp.find(x => x.key.startsWith('lim|') && x.data.pid === c.id);
      r.cerca = !!av && /Cerca del límite legal/.test(av.titulo) && /75 %/.test(av.cuerpo) && av.data.accion === 'limite';
      S.tareasActivas[0].inicio = Date.now() - 11.2 * 3600000; S.turno.inicio = S.tareasActivas[0].inicio; avisarLimiteSobre(Date.now());
      r.paso = _avisosApp.some(x => /Pasó el límite legal/.test(x.titulo) && x.data.pid === c.id);
      Object.assign(S.turno, t0); S.historial = h0; S.tareasActivas = a0; _avisosApp = []; pintarAvisosApp();
      // asistencia: columna nueva en el Excel
      const T = tablasAsistencia(); r.excel = T && JSON.stringify(T).includes('Extra sobre el límite legal');
      return r; });
    ok(a.dia, 'T16 · en el día: las primeras 3 h extra con el recargo normal y lo que pasa ×1.75');
    ok(a.semana && a.reinicia, 'T16 · en la semana (lunes a domingo): lo que pasa de 9 h extra ×1.75; la semana siguiente empieza de cero');
    ok(a.config && a.cfgCampo, 'T16 · el recargo sobre el límite se configura (1.75 por omisión)');
    ok(a.oblig && a.cerca && a.paso, 'T16 · aviso obligatorio a supervisores: cerca del límite (30 min antes) y al pasarlo');
    ok(a.excel, 'T16 · asistencia: columna «Extra sobre el límite legal»');
    ok(so.errors.length === 0, 'T16 sin errores JS (' + so.errors.join(' | ') + ')');
    await so.ctx.close();
  }

  // T17 · Certificaciones con vencimiento (bloquean la asignación) y ficha de desempeño
  {
    const ce = await newPage(browser);
    await ce.page.goto(BASE); await ce.page.waitForTimeout(400);
    await ce.page.fill('#loginUser', 'admin'); await ce.page.fill('#loginPass', 'secreto1'); await ce.page.click('#loginBtn'); await ce.page.waitForTimeout(1500);
    const a = await ce.page.evaluate(async () => {
      const r = {}, SRV = window.__SRV, k = 'ctrl_horas_test', espera = ms => new Promise(x => setTimeout(x, ms));
      const [c1, c2] = S.turno.equipo.filter(c => c.cargo !== 'supervisor');
      [c1, c2].forEach((c, i) => { if (!SRV.personal.some(x => x.key === k && x.id === c.id)) SRV.personal.push({ key: k, id: c.id, nombre: c.nombre, cedula: '8-100-' + (200 + i), puesto_def: 'operador', activo: true }); });
      await cargarPersonal();
      // la tarea pide licencia de montacargas (catálogo)
      openModalTareaCat('t1'); await espera(150);
      r.selCert = [...document.querySelectorAll('#tcCert option')].length === Object.keys(CERT_TIPOS).length + 1;
      document.getElementById('tcCert').value = 'licencia_montacargas'; await guardarTareaCat();
      const t1 = S.tareasCat.find(t => t.id === 't1'); irTab('ins:tareas'); await espera(200); r.cat = t1.certReq === 'licencia_montacargas' && /Requiere Licencia de montacargas/.test(document.body.innerHTML);
      // ficha de la persona: c1 con licencia vencida, c2 sin licencia
      openModalPersona(c1.id); await espera(100);
      r.campo = !document.getElementById('peCertsField').classList.contains('hidden') && document.querySelectorAll('#peCerts .pe-cert').length === Object.keys(CERT_TIPOS).length;
      const chk = document.querySelector('#peCerts input[data-c="licencia_montacargas"]'); chk.checked = true; chk.dispatchEvent(new Event('change'));
      document.querySelector('#peCerts input[data-v="licencia_montacargas"]').value = fechaMenos(hoyStr(), 3);
      await guardarPersona(); await espera(100);
      r.guardada = (SRV.personal.find(x => x.id === c1.id).certs || []).some(x => x.c === 'licencia_montacargas' && x.v === fechaMenos(hoyStr(), 3)) && estadoCert(c1.id, 'licencia_montacargas').e === 'vencida';
      // bloqueo con motivo visible
      for (const id of [c1.id, c2.id]) await liberar([id]);
      const n0 = S.tareasActivas.length; let toast = '';
      const st = window.showToast; window.showToast = (m, t) => { toast = m; st(m, t); };
      await asignarTarea([c1.id, c2.id], 't1', S.clientes[0].id, 0);
      r.bloqueo = S.tareasActivas.length === n0 && /requiere Licencia de montacargas/.test(toast) && toast.includes(c1.nombre + ' (vencida el') && toast.includes(c2.nombre + ' (sin la certificación)');
      _sel = new Set([c1.id]); _asig.cli = S.clientes[0].id; renderAsigTareas();
      const b = [...document.querySelectorAll('#asigTareas .asig-btn.bloq')].find(x => x.textContent.includes(t1.nombre));
      r.lista = !!b && /Requiere Licencia de montacargas: .*vencida/.test(b.textContent); _sel = new Set();
      // vigente: sí se asigna (por vencer = aviso, no bloqueo)
      await rpc('ch_personal_certs', { p_token: SESSION.token, p_key: k, p_id: c1.id, p_certs: [{ c: 'licencia_montacargas', v: fechaMenos(hoyStr(), -10) }] }); await cargarPersonal();
      await asignarTarea([c1.id], 't1', S.clientes[0].id, 0);
      r.vigente = S.tareasActivas.length === n0 + 1 && estadoCert(c1.id, 'licencia_montacargas').e === 'vence';
      window.showToast = st;
      // tabla del personal: etiqueta y filtro de por vencer
      irTab('ins:personal'); await espera(200);
      r.tabla = /Licencia de montacargas · vence/.test(document.getElementById('persTabla').textContent) && [...document.querySelectorAll('#persFiltros .chip')].some(x => /Certificación por vencer \(1\)/.test(x.textContent));
      // ficha de desempeño
      verFicha(c1.id); await espera(100);
      const fb = document.getElementById('fiBody').textContent;
      r.ficha = !document.getElementById('modalFicha').classList.contains('hidden') && ['Esta semana', 'Este mes', '% productivo', 'Rendimiento', 'Horas extra', 'Certificaciones'].every(x => fb.includes(x)) && fb.includes(t1.nombre) && !/\$/.test(fb);
      const f = fichaPersona(c1.id, '2000-01-01', hoyStr()); r.calc = f.turnos >= 1 && f.pag > 0;
      hideModal('modalFicha');
      // el supervisor no cambia certificaciones; ve la lista
      const sup = SRV.users.find(u => u.rol === 'supervisor'); const tok = 'tsup17'; SRV.sessions[tok] = sup.id;
      let e = ''; try { await rpc('ch_personal_certs', { p_token: tok, p_key: k, p_id: c2.id, p_certs: [{ c: 'curso_seguridad', v: null }] }); } catch (x) { e = x.message; }
      r.permiso = /PERMISO/.test(e);
      return r; });
    ok(a.selCert && a.cat, 'T17 · catálogo: la tarea puede pedir una certificación');
    ok(a.campo && a.guardada, 'T17 · la ficha de la persona guarda sus certificaciones con vencimiento (en ch_personal)');
    ok(a.bloqueo && a.lista, 'T17 · no se asigna con certificación vencida o faltante; el motivo se ve al asignar');
    ok(a.vigente && a.tabla, 'T17 · vigente se asigna; por vencer se marca en Personal con su filtro');
    ok(a.ficha && a.calc, 'T17 · ficha de desempeño (semana y mes) sin costos');
    ok(a.permiso, 'T17 · solo el administrador cambia certificaciones');
    await ce.page.screenshot({ path: SHOTS + '/t17_personal.png' });
    ok(ce.errors.length === 0, 'T17 sin errores JS (' + ce.errors.join(' | ') + ')');
    await ce.ctx.close();
  }

  // Planificar por operación: producción + entradas + salidas en una sola plantilla
  {
    const po = await newPage(browser);
    await po.page.goto(BASE); await po.page.waitForTimeout(400);
    await po.page.fill('#loginUser', 'admin'); await po.page.fill('#loginPass', 'secreto1'); await po.page.click('#loginBtn'); await po.page.waitForTimeout(1500);
    const a = await po.page.evaluate(async () => {
      const r = {}, SRV = window.__SRV, k = 'ctrl_horas_test', espera = ms => new Promise(x => setTimeout(x, ms));
      const T = o => calcPlanOp(o, {}, 8).tot;
      // CLP 12 pack 60 + 1 sider + 3 cargues
      const x = T({ prod: { 'Bodega 1 CLP': { tipo: '12', pal: 60, serv: false } }, siders: 1, cargues: 3 });
      r.mixto = x.linea === 6 && x.reach === 1 && x.op === 2 && x.ag === 2 && x.total === 11;
      // MSL: los movimientos van dentro del servicio
      const m = T({ prod: { 'Bodega 2 MSL': { tipo: '6', pal: 80 } } });
      r.msl = m.linea === 5 && m.reach === 0 && m.op === 0 && m.ag === 0;
      // cargues: 1 → 1+1 · 4 → 1+1 · 5 y 8 → 2+1 · 9 → 3+2
      const c = n => { const y = T({ cargues: n }); return y.op + '+' + y.ag; };
      r.cargues = [c(1), c(4), c(5), c(8), c(9)].join(' ');
      // cuello de botella: el reach con 4 siders y 12 pack en CLP pasa de 8 h
      const R = calcPlanOp({ prod: { 'Bodega 1 CLP': { tipo: '12', pal: 60, serv: false } }, siders: 4 }, {}, 8);
      r.cuello = R.A.some(a => /reach necesita/.test(a)) && R.A.some(a => /buffer de 12 a 16/.test(a));
      // personal: 3 operadores (licencia vigente, vencida, sin licencia) y 2 ayudantes
      const add = (id, nombre, puesto, certs) => { SRV.personal = SRV.personal.filter(z => !(z.key === k && z.id === id)); SRV.personal.push({ key: k, id, nombre, cedula: '8-9-' + id.length, puesto_def: puesto, activo: true, certs: certs || [] }); };
      add('po1', 'Ana Operadora', 'operador', [{ c: 'licencia_montacargas', v: null }]);
      add('po2', 'Beto Vencido', 'operador', [{ c: 'licencia_montacargas', v: '2020-01-01' }]);
      add('po3', 'Ciro Sinlic', 'operador');
      add('pa1', 'Dora Ayudante', 'ag'); add('pa2', 'Eli Ayudante', 'ag');
      await cargarPersonal();
      showModal('modalDimensionador'); await espera(300); vaciarPlan();
      const blk = [...document.querySelectorAll('#poProd .po-b')].find(b => b.dataset.b === 'Bodega 1 CLP');
      [...blk.querySelectorAll('.chip')].find(ch => ch.textContent === '12 pack').click(); await espera(50);
      document.getElementById('poSiders').value = 1; document.getElementById('poCargues').value = 3; leerPo(); await espera(50);
      const res = document.getElementById('poRes').textContent;
      r.ui = /Total\s*11/.test(res) && /60 paletas ÷ 10 por persona = 6/.test(res) && /Un ayudante atiende 2 contenedores/.test(res) && /Movimientos rack/.test(document.getElementById('poRes').innerHTML) === false;
      let toast = ''; const st = window.showToast; window.showToast = (mm, tt) => { toast = mm; st(mm, tt); };
      await proponerPo(); window.showToast = st;
      const ids = [..._dimPers.keys()];
      r.propone = ids.includes('po1') && !ids.includes('po2') && !ids.includes('po3') && ids.includes('pa1') && ids.includes('pa2') && /Faltan 2 operadores certificados/.test(toast);
      // día tipo
      const pr = window.prompt; window.prompt = () => '12 pack CLP'; await guardarDiaTipo(); window.prompt = pr;
      r.diaTipo = (getConfig().diasTipo || []).some(d => d.n === '12 pack CLP' && d.o.cargues === 3) && /12 pack CLP/.test(document.getElementById('poTipos').textContent);
      initPo(); r.vacio = document.getElementById('poRes').textContent === '';
      [...document.querySelectorAll('#poTipos .chip')].find(ch => ch.textContent === '12 pack CLP').click(); await espera(50);
      r.carga = +document.getElementById('poCargues').value === 3 && /Total\s*11/.test(document.getElementById('poRes').textContent);
      // velocidades: solo admin, se guardan en la configuración
      document.getElementById('pv_hCargue').value = 4; await guardarVelPo();
      r.vel = getConfig().planOp.hCargue === 4 && calcPlanOp({ cargues: 3 }, velPo(), 8).tot.op === 2;
      document.getElementById('pv_hCargue').value = 2; await guardarVelPo();
      // guardar el plan con la operación
      const n0 = S.turnosProgramados.length; await guardarPlan();
      const pl = S.turnosProgramados[n0];
      r.plan = !!pl && pl.operacion && pl.operacion.tot.total === 11 && /12 pack 60 pal\. en Bodega 1 CLP · 1 sider · 3 cargues → 6 de producción, 1 reach, 2 operadores, 2 ayudantes/.test(resumenPo(pl.operacion));
      return r; });
    ok(a.mixto && a.msl, 'Plan por operación · CLP 12 pack + sider + cargues = 6 producción, 1 reach, 2 operadores, 2 AG; MSL solo producción');
    ok(a.cargues === '1+1 1+1 2+1 2+1 3+2', 'Plan por operación · cuadrilla de cargues por horas (' + a.cargues + ')');
    ok(a.cuello, 'Plan por operación · avisa el cuello de botella del reach y la espera en rampa');
    ok(a.ui && a.propone, 'Plan por operación · la tabla dice cuántos y por qué; propone solo operadores con licencia vigente');
    ok(a.diaTipo && a.vacio && a.carga && a.vel, 'Plan por operación · días tipo con un clic y velocidades editables por el administrador');
    ok(a.plan, 'Plan por operación · el plan guardado lleva la operación y su resumen');
    ok(po.errors.length === 0, 'Plan por operación sin errores JS (' + po.errors.join(' | ') + ')');
    await po.ctx.close();
  }

  // T13 · Seguridad: supervisor sin tarifas; bloqueo tras 5 intentos; PIN opcional
  {
    const sg = await newPage(browser);
    await sg.page.goto(BASE); await sg.page.waitForTimeout(400);
    await sg.page.evaluate(() => { const v = window.__SRV.rows.ctrl_horas_test.value;
      Object.assign(v.config, { tarifaOperador: 52, tarifaAG: 38, tarifaSupervisor: 61 });
      v.cargos = [{ id: 'operador', nombre: 'Operador', costoDia: 52 }, { id: 'ag', nombre: 'Ayudante general', costoDia: 38 }];
      v.lineasTipo = [{ id: 'tipoS', nombre: 'Etiquetado', unidad: 'pallet', costo: { monto: 7.5, udm: 'paleta', cajasPorPallet: 0 }, prod: 10, apoyo: [] }];
      v.lineas = []; v.tarifasCliente = { k1: { s1: 99 } }; v.proformas = [{ id: 'pf1', numero: 'PF-0001', estado: 'revision', items: [] }];
      v.turnosHistorial[0].costoPagado = 123.45; });
    // 6.º intento bloqueado: 5 claves malas y luego la buena
    for (let i = 0; i < 5; i++) { await sg.page.fill('#loginUser', 'super'); await sg.page.fill('#loginPass', 'mala' + i); await sg.page.click('#loginBtn'); await sg.page.waitForTimeout(150); }
    const tras5 = await sg.page.textContent('#loginErr');
    await sg.page.fill('#loginUser', 'super'); await sg.page.fill('#loginPass', 'secreto2'); await sg.page.click('#loginBtn'); await sg.page.waitForTimeout(400);
    const tras6 = await sg.page.textContent('#loginErr');
    ok(/Demasiados intentos/.test(tras5) && /Demasiados intentos fallidos\. Espera 15 minutos/.test(tras6) && await sg.page.isHidden('#appScreen'), 'T13 · login: tras 5 intentos fallidos, el 6.º (aunque sea correcto) queda bloqueado 15 minutos');
    // pasados los 15 minutos entra
    await sg.page.evaluate(() => { Object.values(window.__SRV.intentos).forEach(i => { i.hasta = Date.now() - 1; }); });
    await sg.page.fill('#loginUser', 'super'); await sg.page.fill('#loginPass', 'secreto2'); await sg.page.click('#loginBtn'); await sg.page.waitForTimeout(1200);
    ok(await sg.page.isVisible('#appScreen'), 'T13 · login: pasado el bloqueo, la contraseña correcta entra');
    // Supervisor sin tarifas ni costos en lo que recibe
    const sup = await sg.page.evaluate(async () => {
      const r = {}, g = await rpc('ch_get_state', { p_token: SESSION.token, p_key: STATE_KEY }), txt = JSON.stringify(g.value);
      r.sinTarifas = !/tarifaOperador|tarifaAG|tarifaSupervisor|costoDia|"costo"|costoPagado|tarifasCliente|proformas|123\.45|"monto"/.test(txt);
      r.enMemoria = !/123\.45|"monto"|tarifasCliente":\{"k1/.test(JSON.stringify({ c: (S.cargos || []), t: S.lineasTipo, h: S.turnosHistorial, tc: S.tarifasCliente }));
      // al guardar (y al crear una línea de ese tipo) no se borra nada de lo que no ve
      S.lineas.push({ ...nuevaLinea(tipoLinea('tipoS'), 50, 8, hoyStr()), id: 'linS' }); await save();
      const v = window.__SRV.rows.ctrl_horas_test.value;
      r.conserva = v.config.tarifaOperador === 52 && v.config.tarifaSupervisor === 61 && v.cargos[0].costoDia === 52 && v.lineasTipo[0].costo.monto === 7.5
        && v.tarifasCliente.k1.s1 === 99 && v.proformas.length === 1 && v.turnosHistorial[0].costoPagado === 123.45;
      r.lineaNueva = (v.lineas.find(l => l.id === 'linS') || {}).costo?.monto === 7.5;
      r.pinBtn = !document.getElementById('pinCfgBtn').classList.contains('hidden');
      return r; });
    ok(sup.sinTarifas && sup.enMemoria, 'T13 · el supervisor no recibe tarifas, costos ni proformas (0 en el JSON)');
    ok(sup.conserva && sup.lineaNueva, 'T13 · al guardar el supervisor se conservan tarifas y costos; la línea nueva toma el costo de su tipo');
    ok(sup.pinBtn, 'T13 · «PIN de entrada» al pie del menú');
    // Cédula en la tablet: 5 errores bloquean a esa persona 15 minutos
    const ced = await sg.page.evaluate(async () => {
      window.__SRV.personal.push({ key: STATE_KEY, id: 'pz', nombre: 'Zoila Prueba', cedula: '8-123-456', activo: true, puesto_def: 'ag' });
      const intento = async c => { try { await rpc('ch_marcar', { p_token: SESSION.token, p_key: STATE_KEY, p_persona: 'pz', p_cedula: c, p_tipo: 'entrada', p_puesto: 'ag' }); return 'ok'; } catch (e) { return esBloqueo(e) ? 'bloq' : e.message; } };
      const r = []; for (let i = 0; i < 4; i++) r.push(await intento('0-0-' + i));
      r.push(await intento('0-0-9')); r.push(await intento('8-123-456'));
      const linea = await (async () => { try { await rpc('ch_linea_login', { p_key: STATE_KEY, p_linea: 'x', p_persona: 'pz', p_cedula: '8-123-456' }); return 'ok'; } catch (e) { return esBloqueo(e) ? 'bloq' : e.message; } })();
      return { r, linea, msg: msgBloqueo({ min: 15 }) }; });
    ok(ced.r.slice(0, 4).every(x => x === 'CEDULA') && ced.r[4] === 'bloq' && ced.r[5] === 'bloq' && ced.linea === 'bloq', 'T13 · tablet: 5 cédulas erradas bloquean a esa persona 15 minutos (marcaje, línea y operador) (' + ced.r.join(',') + ')');
    // PIN opcional
    await sg.page.evaluate(() => abrirPin()); await sg.page.waitForTimeout(200);
    await sg.page.fill('#pnPass', 'secreto2'); await sg.page.fill('#pnPin', '1234'); await sg.page.fill('#pnPin2', '1234'); await sg.page.evaluate(() => guardarPin()); await sg.page.waitForTimeout(200);
    const facil = await sg.page.textContent('#pnErr');
    await sg.page.fill('#pnPin', '4826'); await sg.page.fill('#pnPin2', '4826'); await sg.page.evaluate(() => guardarPin()); await sg.page.waitForTimeout(300);
    const guardado = await sg.page.evaluate(() => localStorage.getItem(PIN_KEY) === 'super' && currentUser.pin === true && document.getElementById('modalPin').classList.contains('hidden'));
    ok(/fácil/.test(facil) && guardado, 'T13 · PIN: se crea con la contraseña actual; no acepta uno fácil (1234)');
    await sg.page.evaluate(() => doLogout()); await sg.page.waitForTimeout(400);
    const pantallaPin = await sg.page.evaluate(() => !document.getElementById('pinLogin').classList.contains('hidden') && document.getElementById('claveLogin').classList.contains('hidden') && /super/.test(document.getElementById('pinUserLbl').textContent));
    await sg.page.screenshot({ path: SHOTS + '/t13_login_pin.png' });
    await sg.page.fill('#loginPin', '4826'); await sg.page.waitForTimeout(1200);
    ok(pantallaPin && await sg.page.isVisible('#appScreen'), 'T13 · PIN: en su teléfono entra con los 4 dígitos');
    await sg.page.evaluate(() => doLogout()); await sg.page.waitForTimeout(400);
    for (let i = 0; i < 5; i++) { await sg.page.fill('#loginPin', '000' + i); await sg.page.waitForTimeout(200); }
    const off = await sg.page.evaluate(() => ({ txt: document.getElementById('loginErr').textContent, clave: !document.getElementById('claveLogin').classList.contains('hidden'), sinMarca: !localStorage.getItem(PIN_KEY), user: document.getElementById('loginUser').value }));
    await sg.page.fill('#loginPass', 'secreto2'); await sg.page.click('#loginBtn'); await sg.page.waitForTimeout(1200);
    ok(/desactivado/.test(off.txt) && off.clave && off.sinMarca && off.user === 'super' && await sg.page.isVisible('#appScreen'), 'T13 · PIN: 5 PIN errados lo desactivan y entra con su contraseña');
    ok(sg.errors.length === 0, 'T13 sin errores JS (' + sg.errors.join(' | ') + ')');
    await sg.ctx.close();
  }

  await browser.close();
  console.log(fails ? `\n${fails} FALLAS` : '\nTODO OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
