#!/usr/bin/env python3
"""Genera el prototipo de Control de Horas para Door Logistic en demo-door/dist/.

Parte de la app real (index.html, kit dpw/ y el servidor simulado de las pruebas) y le aplica:
- la marca de Door Logistic (logo, colores del logo sobre la base blanca de la línea gráfica, textos);
- el servidor simulado en el navegador (tests/mock_supabase.js) con datos ficticios (door/demo-data.js),
  de modo que no se conecta a ninguna base de datos ni toca datos reales.

Uso:  python3 demo-door/build.py      (volver a correrlo cada vez que cambie la app)
"""
import json, re, shutil
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
DEMO = RAIZ / 'demo-door'
DIST = DEMO / 'dist'

# Paleta tomada del logo de Door. La app usa la paleta petróleo propia (sin colores de DP World); aquí se cambia por la de Door.
COLORES = {
    '0f3b45': '1B3F95',
    '12606b': '2453B8',
    '14707e': '2F5FC4',
    '0a2a31': '14306F',
    '0f4f5a': '1B3170',
    '0b1519': '0A1022',
    '11222a': '101A33',
    '172d36': '16223F',
    '1e3a45': '1D2C52',
    '10232a': '0F1830',
    '0d1c22': '0C142B',
    '153038': '15213D',
    '8fd0da': '7CC4FF',
    '178494': '3A6FD6',
    '6fb6c1': '6FA8E8',
    '17323a': '1F3F8A',
    '136a76': '1E4FA8',
    '2fb380': '0596DC',
    '27996c': '0484C4',
    '1f8f63': '0377BE',
    '1a7a55': '03679F',
    '2f7f8c': '1D6FD1',
    '4fa3b3': '4C8FE0',
    'a8d5dc': 'A9D3FF',
    '2a6f7b': '1F5FB0',
    'e5484d': 'E30613',
    'ff7a7e': 'FF5A66',
    'e8f3f5': 'E8F1FB',
    'c9e3e8': 'C9D9F5',
}
RGB = {'15,59,69': '27,63,149', '20,112,126': '47,95,196', '47,179,128': '5,150,220', '31,143,99': '3,119,190', '143,208,218': '124,196,255', '229,72,77': '227,6,19', '11,21,25': '10,16,34', '6,13,16': '6,10,24', '8,30,35': '12,20,43'}


def recolor(txt):
    for a, b in COLORES.items():
        txt = re.sub('#' + a + r'(?![0-9A-Fa-f])', '#' + b, txt, flags=re.I)
    for a, b in RGB.items():
        txt = txt.replace(a, b)
    return txt


def cambiar(txt, viejo, nuevo, minimo=1):
    n = txt.count(viejo)
    if n < minimo:
        raise SystemExit(f'No encontré en index.html: {viejo[:70]!r}')
    return txt.replace(viejo, nuevo)


CSS_DOOR = """
<style id="door-marca">
/* ═══ Door Logistic · prototipo ═══ base blanca de la línea gráfica con los colores del logo */
:root,[data-theme="dark"]{--accent:#7CC4FF;--blue:#3BA7EE;--red:#FF2A3D;--rg:rgba(255,42,61,.4);--on-green:#fff}
[data-theme="light"]{--accent:#0587D3;--blue:#0587D3;--red:#E30613;--rg:rgba(227,6,19,.2);--red-t:#C10512;--bg:#F3F6FB}
:root{--dpw-red:#E30613;--dpw-blue:#0587D3}
.dpw-logo img{height:40px}
.dpw-lg-logo img{height:112px;margin-bottom:8px}
.ki-logo,.ki-top img{height:56px}
#printQRPage img{height:40px}
.tv-hdr-logo img{background:#fff;border-radius:8px;padding:3px 5px}
.dpw-hdr{border-bottom:3px solid #E30613}
.door-cred{margin:10px 0 2px;padding:9px 11px;border-radius:10px;background:rgba(5,135,211,.08);border:1px dashed rgba(5,135,211,.45);font-size:.78rem;color:#334155;line-height:1.45}
.door-cred b{font-family:'Barlow Condensed',sans-serif;letter-spacing:.4px;color:#1B3F95}
.door-cred code{font-family:inherit;font-weight:700;color:#0F172A}
.door-demo-tag{position:fixed;left:10px;bottom:10px;z-index:9000;display:flex;align-items:center;gap:8px;padding:5px 6px 5px 11px;border-radius:999px;
  background:#1B3F95;color:#fff;font:700 11px/1 'Barlow Condensed',sans-serif;letter-spacing:.6px;text-transform:uppercase;box-shadow:0 4px 14px rgba(15,23,42,.25)}
.door-demo-tag button{border:0;border-radius:999px;background:#E30613;color:#fff;font:inherit;padding:5px 9px;cursor:pointer}
body.en-kiosco .door-demo-tag{display:none}
@media(max-width:600px){.door-demo-tag{left:6px;bottom:6px;font-size:9.5px;padding:4px 4px 4px 8px}.door-demo-tag button{padding:4px 7px}}
@media print{.door-demo-tag{display:none}}
</style>
"""

CREDENCIALES = """    <div class="door-cred"><b>USUARIOS DE PRUEBA</b> · contraseña <code>demo123</code><br>
      <code>admin</code> administrador · <code>supervisor</code> supervisor · <code>linea</code> encargada de línea<br>
      <code>cliente</code> (versión avanzada) o <code>atlantico</code> (básica): clientes de Door<br>
      Marcaje en tablet: la cédula de todo el personal es <code>1234</code></div>
"""


def construir():
    if DIST.exists():
        shutil.rmtree(DIST)
    (DIST / 'dpw').mkdir(parents=True)
    (DIST / 'assets').mkdir()
    shutil.copytree(DEMO / 'door', DIST / 'door')
    shutil.copy(RAIZ / 'tests' / 'mock_supabase.js', DIST / 'door' / 'mock_supabase.js')

    # Kit de la línea gráfica con la paleta de Door
    for f in ('dpw-shell.css', 'dpw-shell.js', 'dpw-escenas.js'):
        (DIST / 'dpw' / f).write_text(recolor((RAIZ / 'dpw' / f).read_text(encoding='utf-8')), encoding='utf-8')
    # Íconos de la app instalada
    for f in ('icon-192.png', 'icon-512.png', 'apple-touch-icon.png', 'favicon-32.png'):
        shutil.copy(DEMO / 'door' / f, DIST / 'assets' / f)

    h = (RAIZ / 'index.html').read_text(encoding='utf-8')
    # Servidor simulado y datos de demostración en lugar de Supabase
    h = cambiar(h, '<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>',
                '<script src="door/mock_supabase.js"></script>\n<script src="door/demo-data.js"></script>')
    h = re.sub(r"const STATE_KEY=[^\n]*", "const STATE_KEY='ctrl_horas';", h, count=1)
    if "const STATE_KEY='ctrl_horas';" not in h:
        raise SystemExit('No pude fijar STATE_KEY')
    # Marca: el monograma CH de la app se cambia por el logo de Door
    h = cambiar(h, '<title>Control de Horas</title>', '<title>Control de Horas — Door Logistic</title>')
    h = cambiar(h, '<div class="dpw-lg-kick">Control de Horas</div>', '<div class="dpw-lg-kick">Door Logistic · Control de Horas</div>')
    h = cambiar(h, '<span class="marca marca-lg" aria-hidden="true">CH</span>', '<img src="door/door-logo.png" alt="Door Logistic">')
    h = cambiar(h, 'DAL · Colón Logistics Park · Panamá', 'Prototipo de demostración')
    h = cambiar(h, '<div class="dpw-lg-foot">Uso interno exclusivo</div>',
                CREDENCIALES + '    <div class="dpw-lg-foot">Demostración para Door Logistic · datos ficticios</div>')
    h = cambiar(h, '<div class="dpw-title"><span class="sync-dot" id="syncDot" title="Sincronizado"></span>Control de Horas</div><div class="dpw-sub">DAL Colón Logistics Park</div>',
                '<div class="dpw-title">DOOR LOGISTIC</div><div class="dpw-sub">Control de Horas <span class="sync-dot" id="syncDot" title="Sincronizado"></span></div>')
    h = cambiar(h, '<div class="dpw-title">Control de Horas</div><div class="dpw-sub">DAL Colón Logistics Park</div>',
                '<div class="dpw-title">DOOR LOGISTIC</div><div class="dpw-sub">Control de Horas</div>')
    h = cambiar(h, '<div class="li-sub" style="color:#475569">Control de Horas</div>', '<div class="li-sub" style="color:#475569">Door Logistic</div>')
    h = cambiar(h, '<span class="marca" aria-hidden="true">CH</span>', '<img src="door/door-logo-sm.png" alt="Door Logistic">')
    h = cambiar(h, 'DAL · Colón Logistics Park', 'Door Logistic')
    h = h.replace('Bodega · Tiempo real', 'Door Logistic · Tiempo real')
    h = re.sub(r'DAL\s*·?\s*Col[oó]n( Logistics Park)?', 'Door Logistic', h)
    h = recolor(h)
    h = cambiar(h, '</head>', CSS_DOOR + '</head>')
    (DIST / 'index.html').write_text(h, encoding='utf-8')

    # PWA propia (otro nombre y otra caché: no se mezcla con la app de DP World)
    man = json.loads((RAIZ / 'manifest.webmanifest').read_text(encoding='utf-8'))
    man.update({'name': 'Control de Horas — Door Logistic', 'short_name': 'Door Horas',
                'description': 'Prototipo de Control de Horas para Door Logistic · datos ficticios',
                'theme_color': '#1B3F95', 'background_color': '#FFFFFF'})
    (DIST / 'manifest.webmanifest').write_text(json.dumps(man, ensure_ascii=False, indent=2), encoding='utf-8')
    sw = (RAIZ / 'sw.js').read_text(encoding='utf-8')
    sw = re.sub(r"const CACHE = '[^']+';", "const CACHE = 'door-demo-1';", sw)
    sw = re.sub(r"const BASE = \[.*?\];", "const BASE = ['./', './index.html', './manifest.webmanifest', './assets/icon-192.png', './assets/icon-512.png',\n"
                "  './door/door-logo.png', './door/door-logo-sm.png', './door/mock_supabase.js', './door/demo-data.js',\n"
                "  './dpw/dpw-shell.css', './dpw/dpw-shell.js', './dpw/dpw-escenas.js'];", sw, flags=re.S)
    sw = sw.replace('Control de Horas', 'Door · Control de Horas')
    (DIST / 'sw.js').write_text(sw, encoding='utf-8')
    (DIST / 'robots.txt').write_text('User-agent: *\nDisallow: /\n', encoding='utf-8')

    restos = [m.group(0) for m in re.finditer(r'.{0,40}(DP World|dpworld|DAL Col).{0,40}', (DIST / 'index.html').read_text(encoding='utf-8'))]
    print('Listo:', DIST)
    if restos:
        print('Menciones que quedan (revisar):', *restos[:10], sep='\n  ')


if __name__ == '__main__':
    construir()
