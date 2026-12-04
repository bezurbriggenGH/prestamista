// Servidor local: sirve la interfaz, consulta la API pública del BCRA y guarda los datos en data/datos.json.
// Uso: node server.js  →  http://localhost:5179
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 5179;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'datos.json');
const BCRA_BASE = 'https://api.bcra.gob.ar/CentralDeDeudores/v1.0';
const MAX_BODY = 5 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

async function consultarBcra(endpoint, cuit) {
  try {
    const r = await fetch(`${BCRA_BASE}/${endpoint}/${cuit}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(20000),
    });
    const text = await r.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = null; }
    return { status: r.status, body };
  } catch (e) {
    return { status: 0, error: String(e && e.message || e) };
  }
}

// Si el archivo no existe, se arranca vacío. Si existe pero está dañado, se informa el error
// en lugar de devolver datos vacíos (que la app guardaría encima, perdiendo todo).
function leerDatos() {
  let txt;
  try {
    txt = fs.readFileSync(DATA_FILE, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { ajustes: null, prestamos: [] };
    throw new Error('No se pudo leer data/datos.json: ' + e.message);
  }
  try {
    const d = JSON.parse(txt);
    if (!d || !Array.isArray(d.prestamos)) throw new Error('formato inválido');
    return d;
  } catch (e) {
    throw new Error('data/datos.json está dañado (' + e.message + '). Restaurá una copia de data/respaldos.');
  }
}

const BACKUP_DIR = path.join(DATA_DIR, 'respaldos');
const MAX_BACKUPS = 30;
const sello = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

// Guarda una copia del archivo actual antes de reemplazarlo (al restaurar o si estaba dañado)
function copiarActual(prefijo) {
  if (!fs.existsSync(DATA_FILE)) return;
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  fs.copyFileSync(DATA_FILE, path.join(BACKUP_DIR, `${prefijo}-${sello()}.json`));
}

const versionDe = (d) => Number(d && d.version) || 0;

// Cada guardado sube la versión. Si la app manda datos basados en una versión vieja (porque otra
// pestaña o ventana guardó en el medio), se rechaza para no borrar esos cambios.
// Se ejecuta de corrido (sin await), así que dos guardados no se pueden intercalar.
function guardarDatos(datos, opciones) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const restaurar = !!(opciones && opciones.restaurar);
  let actual = null;
  try { actual = leerDatos(); } catch { copiarActual('danado'); }
  if (actual && !restaurar && versionDe(datos) !== versionDe(actual)) {
    return { conflicto: true, version: versionDe(actual) };
  }
  if (restaurar) copiarActual('antes-de-restaurar');
  datos.version = versionDe(actual) + 1;
  const json = JSON.stringify(datos, null, 2);
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, json, 'utf8');
  fs.renameSync(tmp, DATA_FILE);

  // Copia diaria local (se conservan las últimas 30)
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const d = new Date();
  const dia = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  fs.writeFileSync(path.join(BACKUP_DIR, `datos-${dia}.json`), json, 'utf8');
  const viejos = fs.readdirSync(BACKUP_DIR).filter((f) => /^datos-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  for (const f of viejos.slice(0, Math.max(0, viejos.length - MAX_BACKUPS))) fs.unlinkSync(path.join(BACKUP_DIR, f));

  // Copia en carpeta externa (OneDrive, Google Drive, pendrive) si está configurada
  const ext = datos.ajustes && typeof datos.ajustes.carpetaRespaldo === 'string' ? datos.ajustes.carpetaRespaldo.trim() : '';
  if (!ext) return { externo: null, version: datos.version };
  try {
    if (!fs.statSync(ext).isDirectory()) throw new Error('no es una carpeta');
    fs.writeFileSync(path.join(ext, 'prestamista-respaldo.json'), json, 'utf8');
    return { externo: 'ok', version: datos.version };
  } catch (e) {
    return { externo: 'error', version: datos.version, error: `No se pudo copiar a "${ext}": ${e.code === 'ENOENT' ? 'la carpeta no existe' : e.message}` };
  }
}

// ---------- Mercado: tasas e inflación del BCRA (API de estadísticas v4) ----------
const STATS_BASE = 'https://api.bcra.gob.ar/estadisticas/v4.0/monetarias';
const VAR = { plazoFijo: 12, prestamosPersonales: 14, inflacionMensual: 27, inflacionInteranual: 28, expectativa: 29 };
const cacheMercado = new Map();
const CACHE_MS = 6 * 60 * 60 * 1000;

async function getJson(url) {
  const r = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(25000) });
  if (!r.ok) throw new Error(`BCRA respondió ${r.status}`);
  return r.json();
}

async function serie(id, desde, hasta) {
  const j = await getJson(`${STATS_BASE}/${id}?desde=${desde}&hasta=${hasta}&limit=3000`);
  const det = (j.results && j.results[0] && j.results[0].detalle) || [];
  return det.map((x) => ({ fecha: x.fecha, valor: Number(x.valor) })).sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
}

async function mercado(desde) {
  const key = desde;
  const c = cacheMercado.get(key);
  if (c && Date.now() - c.t < CACHE_MS) return c.data;
  const hoy = new Date().toISOString().slice(0, 10);
  const [lista, seriePlazoFijo, serieInflacion] = await Promise.all([
    getJson(`${STATS_BASE}?categoria=${encodeURIComponent('Principales Variables')}&limit=200`),
    serie(VAR.plazoFijo, desde, hoy),
    serie(VAR.inflacionMensual, desde.slice(0, 8) + '01', hoy),
  ]);
  const ult = {};
  for (const v of lista.results || []) {
    for (const [k, id] of Object.entries(VAR)) {
      if (v.idVariable === id) ult[k] = { valor: Number(v.ultValorInformado), fecha: v.ultFechaInformada, descripcion: v.descripcion };
    }
  }
  const data = { actualizado: new Date().toISOString(), ...ult, seriePlazoFijo, serieInflacion };
  cacheMercado.set(key, { t: Date.now(), data });
  return data;
}

function leerCuerpo(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('Cuerpo demasiado grande')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  // Solo se atiende a esta misma computadora: evita que una página web externa lea o cambie
  // los datos apuntando un dominio propio a 127.0.0.1 (DNS rebinding).
  const host = String(req.headers.host || '').toLowerCase();
  if (host !== `localhost:${PORT}` && host !== `127.0.0.1:${PORT}`) return send(res, 403, { error: 'Prohibido' });
  const url = new URL(req.url, `http://${host}`);
  const p = url.pathname;

  try {
    // Consulta al BCRA (3 endpoints en paralelo)
    const m = p.match(/^\/api\/bcra\/(\d{11})$/);
    if (m && req.method === 'GET') {
      const cuit = m[1];
      const [deudas, historicas, cheques] = await Promise.all([
        consultarBcra('Deudas', cuit),
        consultarBcra('Deudas/Historicas', cuit),
        consultarBcra('Deudas/ChequesRechazados', cuit),
      ]);
      return send(res, 200, { cuit, consultado: new Date().toISOString(), deudas, historicas, cheques });
    }

    if (p === '/api/mercado' && req.method === 'GET') {
      let desde = url.searchParams.get('desde') || '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(desde)) {
        const d = new Date(); d.setFullYear(d.getFullYear() - 1);
        desde = d.toISOString().slice(0, 10);
      }
      try {
        return send(res, 200, await mercado(desde));
      } catch (e) {
        return send(res, 502, { error: 'No se pudieron obtener las tasas del BCRA: ' + (e && e.message || e) });
      }
    }

    // Versión actual, para que cada pestaña sepa si otra guardó cambios
    if (p === '/api/datos/version' && req.method === 'GET') {
      try { return send(res, 200, { version: versionDe(leerDatos()) }); } catch (e) { return send(res, 500, { error: e.message }); }
    }

    if (p === '/api/datos') {
      if (req.method === 'GET') {
        try { return send(res, 200, leerDatos()); } catch (e) { return send(res, 500, { error: e.message }); }
      }
      if (req.method === 'PUT') {
        let datos;
        try { datos = JSON.parse(await leerCuerpo(req)); } catch { datos = null; }
        if (!datos || typeof datos !== 'object' || !Array.isArray(datos.prestamos)) {
          return send(res, 400, { error: 'Formato inválido' });
        }
        const r = guardarDatos(datos, { restaurar: url.searchParams.get('restaurar') === '1' });
        if (r.conflicto) return send(res, 409, { error: 'Los datos cambiaron en otra pestaña o ventana.', version: r.version });
        return send(res, 200, { ok: true, ...r });
      }
      return send(res, 405, { error: 'Método no permitido' });
    }

    // Archivos estáticos
    if (req.method !== 'GET') return send(res, 405, { error: 'Método no permitido' });
    const rel = p === '/' ? 'index.html' : decodeURIComponent(p).replace(/^\/+/, '');
    const file = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, { error: 'Prohibido' });
    fs.readFile(file, (err, data) => {
      if (err) return send(res, 404, { error: 'No encontrado' });
      send(res, 200, data, MIME[path.extname(file)] || 'application/octet-stream');
    });
  } catch (e) {
    send(res, 500, { error: String(e && e.message || e) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Prestamista corriendo en http://localhost:${PORT}`);
});
