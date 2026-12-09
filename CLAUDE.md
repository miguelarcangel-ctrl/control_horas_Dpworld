## Marca propia (sin DP World)
Por decisión del dueño, esta app no usa logos, nombre de marca ni colores de DP World (DP World lo ve como uso no autorizado). Se identifica como **Control de Horas** con el monograma `CH` (`.marca` en `dpw/dpw-shell.css`) sobre la paleta petróleo de DP Bridge: #0f3b45 (principal), #14707e, #6fb6c1, verde #2fb380, rojo #e5484d; fondos oscuros #0b1519 / #11222a. Esta regla manda sobre el skill `linea-grafica` y sobre el kit de HubApp: si se vuelve a copiar el kit, no se traen logos (`dpworld-logo-*`), íconos ni colores índigo/morado de DP World. La estructura (login con frase y escena, tarjeta blanca, cinta, menú lateral) sigue igual. Los textos para el personal hablan de «la bodega», no de DP World. Las claves internas de datos (p. ej. `previo: 'dpworld'`) se mantienen para no romper registros guardados.

## Línea gráfica
Esta app sigue la línea gráfica común de las apps (molde: **Last Mile** / DP Bridge), con la marca propia de arriba: login con la frase de la app, una escena animada propia y la tarjeta blanca; cinta superior blanca; menú desplegable lateral con todas las secciones; sin íconos ni emojis. Antes de tocar el login, la cinta, la navegación o crear pantallas, sigue el skill `.claude/skills/linea-grafica/` (copia del que vive en HubApp: https://github.com/miguelarcangel-ctrl/HubApp/tree/main/.claude/skills/linea-grafica). El kit (`dpw-shell.css`, `dpw-shell.js`, escenas) se cambia en HubApp y se vuelve a copiar aquí; no se edita solo en esta app.

## Publicar cambios
El dueño del repo autoriza de forma permanente, en cualquier sesión: al terminar un cambio, subirlo a una rama, abrir el pull request a `main` y fusionarlo sin pedir confirmación, siempre que las pruebas y el despliegue de vista previa de Vercel estén en verde. Si algo falla, se arregla antes de fusionar; si no se puede, se avisa sin fusionar.

## Principio de uso y avisos
El funcionamiento diario de la app (más allá del control del administrador) depende de los **supervisores** y del **encargado de la línea**. Todo cambio debe mantener que ellos reciban los avisos que sostienen ese uso correcto, y que esos avisos **no se puedan apagar**:
- Supervisores (y administrador): turno sin abrir con personal marcado, personas sin tarea, tareas o pausas largas, cantidades pendientes, fin de jornada / sobretiempo, turno abierto después de la salida, y los de línea.
- Encargado de la línea: personal de línea sin línea en marcha, paros largos, insumos por agotarse, productividad en riesgo, pallets sin registrar y línea abierta más allá de sus horas.
La lista vive en `AVISOS_OBLIG` (index.html) y `OBLIG` (supabase/functions/push-marcaje); deben coincidir. Un aviso nuevo de operación se agrega a ambas.
Horario base: 8:00 a 17:00 (Configuración). Lo marcado antes de la hora de inicio no cuenta.

## Comunicación con el dueño
- Escribir siempre en **español**.
- Las capturas de pantalla que se le muestran son de la app **Control de Horas** (marca propia CH, paleta petróleo), con datos de prueba; no las del prototipo de Door Logistic, salvo que lo pida.

## Planes pendientes
- **Plan Adecuación Door** (`demo-door/PLAN_ADECUACION_DOOR.md`): unificar lo de DP World y Door sin duplicidades y agregar el comprobante de pago del empleado. **No se ejecuta hasta que el dueño diga «ejecutar Plan Adecuación Door»** (o una fase). Antes de la fase 2, preguntar cómo se reparten las paletas compartidas.
- **Plan Mejoras Auditoría** (`PLAN_MEJORAS_AUDITORIA.md`): auditoría del 28-nov-2026 con las tareas T1–T17 y E1–E2 bajo el presupuesto de 4 MB. **No se ejecuta hasta que el dueño diga «ejecutar Plan Mejoras Auditoría»** (o una tarea, p. ej. «ejecutar T1»). Seguir el orden del plan (T1 → E1 → E2 → T2 → T3 → T5…T17) y detenerse a pedir confirmación donde el plan lo indica (E2 antes del primer movimiento, T3, T4 y el multiplicador de T16).
