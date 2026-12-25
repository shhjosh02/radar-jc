// === BLOQUE 1: Dependencias y reglas de visitas ===
import { open, stat } from 'node:fs/promises';
import { isIP } from 'node:net';
import geoip from 'geoip-lite';
import { UAParser } from 'ua-parser-js';
import { asegurarDemo, obtenerIpsIgnoradas, registrarAtaque, registrarVisita } from './db.mjs';
import { horaLima } from './sistema.mjs';

const SLUGS_TECNICOS = new Set(['api', 'assets', 'img', 'favicon', 'robots', 'sitemap', 'well-known']);
const BOT_UA = /node|curl|wget|python|go-http|bot|spider|crawl|bingpreview|ahrefs|semrush|uptimerobot|pingdom|headless/i;
const PATRONES_ATAQUE = [
  ['env_expuesto', /(?:^|\/)\.env(?:[/?#]|$)/i],
  ['wp_login', /\/wp-login(?:\.php)?(?:[/?#]|$)/i],
  ['git_expuesto', /(?:^|\/)\.git(?:[/?#]|$)/i],
  ['path_traversal', /\.\.(?:\/|%2f|\\)/i],
  ['sqli', /\bunion(?:\s|%20|\+)+select\b/i],
  ['xss', /<script|%3cscript/i],
];
const cursores = new Map();
const cooldowns = new Map();
const COOLDOWN_MS = 10 * 60_000;

// === BLOQUE 2: Análisis puro de logs Nginx ===
function analizarLineaNginx(linea) {
  const match = linea.match(/^(\S+) \S+ \S+ \[([^\]]+)\] "([A-Z]+) ([^ ]+) HTTP\/[^"]+" (\d{3}) \S+ "[^"]*" "([^"]*)"/u);
  if (!match || !isIP(match[1])) return null;
  return { ip: match[1], ruta: match[4], method: match[3], status: Number(match[5]), userAgent: match[6] };
}

export function detectarPatronAtaque(ruta) {
  const coincidencia = PATRONES_ATAQUE.find(([, regex]) => regex.test(decodeSafe(ruta)));
  return coincidencia?.[0] ?? null;
}

function decodeSafe(texto) {
  try {
    return decodeURIComponent(texto.replace(/\+/gu, ' '));
  } catch {
    return texto;
  }
}

function describirAgente(userAgent = '') {
  const resultado = new UAParser(userAgent).getResult();
  const dispositivo = resultado.device.model
    || resultado.device.type
    || resultado.os.name
    || 'PC';
  const sistema = [resultado.os.name, resultado.os.version].filter(Boolean).join(' ');
  const navegador = [resultado.browser.name, resultado.browser.version].filter(Boolean).join(' ');
  return [dispositivo, sistema, navegador].filter(Boolean).join(' · ');
}

function slugDesdeRuta(ruta) {
  let pathname;
  try {
    pathname = new URL(ruta, 'http://localhost').pathname;
  } catch {
    return null;
  }
  const path = pathname.match(/^\/([^/]+)\/?$/u);
  if (!path) return null;
  let slug;
  try {
    slug = decodeURIComponent(path[1]).toLowerCase();
  } catch {
    return null;
  }
  return /^[a-z0-9][a-z0-9-]*$/u.test(slug) && !SLUGS_TECNICOS.has(slug) ? slug : null;
}

function clasificarTipoVisita(request) {
  if (![200, 304].includes(request.status)) return null;
  const whatsapp = /whatsapp/i.test(request.userAgent);
  if (!whatsapp && BOT_UA.test(request.userAgent)) return null;
  return whatsapp ? 'whatsapp_preview' : 'web';
}

function ubicarIp(ip) {
  const geo = geoip.lookup(ip);
  const pais = geo?.country
    ? new Intl.DisplayNames(['es'], { type: 'region' }).of(geo.country)
    : null;
  return { ciudad: geo?.city || null, pais: pais || geo?.country || null };
}

function enriquecerVisita(linea) {
  const request = analizarLineaNginx(linea);
  if (!request) return null;
  const tipo = clasificarTipoVisita(request);
  if (!tipo) return null;
  const slug = slugDesdeRuta(request.ruta);
  if (!slug) return null;
  return {
    ...request, slug, tipo,
    dispositivo: describirAgente(request.userAgent),
    ...ubicarIp(request.ip),
  };
}

export function parsearLinea(linea) {
  const visita = enriquecerVisita(linea);
  if (!visita) return null;
  return {
    ip: visita.ip, slug: visita.slug, tipo: visita.tipo,
    dispositivo: visita.dispositivo, userAgent: visita.userAgent,
    ciudad: visita.ciudad, pais: visita.pais,
  };
}

// === BLOQUE 3: Lectura incremental de archivos ===
async function leerDesde(ruta, offset, cantidad) {
  const archivo = await open(ruta, 'r');
  try {
    const buffer = Buffer.alloc(cantidad);
    const { bytesRead } = await archivo.read(buffer, 0, cantidad, offset);
    return buffer.subarray(0, bytesRead);
  } finally {
    await archivo.close();
  }
}

async function guardarAtaque(linea) {
  const request = analizarLineaNginx(linea);
  if (!request) return;
  const tipo = detectarPatronAtaque(request.ruta);
  if (tipo) await registrarAtaque({ ip: request.ip, ruta: request.ruta.slice(0, 2048), tipo });
}

function limpiarCooldowns(ahora) {
  for (const [clave, tiempo] of cooldowns) {
    if (ahora - tiempo >= COOLDOWN_MS) cooldowns.delete(clave);
  }
}

async function guardarVisita(linea, ipsIgnoradas, ahora, onVisita) {
  const visita = enriquecerVisita(linea);
  if (!visita || ipsIgnoradas.has(visita.ip)) return;
  const clave = `${visita.ip}\0${visita.slug}\0${visita.tipo}`;
  if (ahora - (cooldowns.get(clave) ?? 0) < COOLDOWN_MS) return;
  const demo = await asegurarDemo(visita.slug);
  await registrarVisita({ ...visita, slug: demo.slug });
  cooldowns.set(clave, ahora);
  if (onVisita) await onVisita({ ...visita, demo, hora: horaLima() });
}

// === BLOQUE 4: Barrido con cursor inode/offset ===
export async function vigilarVisitas({ config, onVisita }) {
  const ruta = config.nginxAccessLog;
  const info = await stat(ruta);
  const anterior = cursores.get(ruta);
  if (!anterior) {
    cursores.set(ruta, { inode: info.ino, offset: info.size });
    return;
  }
  const rotado = anterior.inode !== info.ino || info.size < anterior.offset;
  const offset = rotado ? 0 : anterior.offset;
  const cantidad = Math.min(info.size - offset, 1_048_576);
  if (cantidad <= 0) return;
  const buffer = await leerDesde(ruta, offset, cantidad);
  const finLinea = buffer.lastIndexOf(0x0a);
  if (finLinea < 0) return;
  const completos = buffer.subarray(0, finLinea + 1);
  const lineas = completos.toString('utf8').split(/\r?\n/u).filter(Boolean);
  const ignoradas = await obtenerIpsIgnoradas(config.ignoredIps);
  const ahora = Date.now();
  limpiarCooldowns(ahora);
  for (const linea of lineas) {
    await guardarAtaque(linea);
    try {
      await guardarVisita(linea, ignoradas, ahora, onVisita);
    } catch (error) {
      console.error('No se pudo procesar una visita de Nginx:', error);
    }
  }
  cursores.set(ruta, { inode: info.ino, offset: offset + completos.length });
}
