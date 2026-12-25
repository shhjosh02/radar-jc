// === BLOQUE 1: Dependencias y reglas de alertas ===
import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { chmod, mkdir, open, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import tls from 'node:tls';
import { promisify } from 'node:util';
import si from 'systeminformation';
import { guardarMetrica, guardarReporte } from './db.mjs';

const execFileAsync = promisify(execFile);
const reiniciosPrevios = new Map();
const cursoresLogs = new Map();
let sslGuardado;
let sslGuardadoEn = 0;
const REGLAS_EXPLICACION = [
  [/HTTP[\s_]*403/i, 'Nginx bloquea la ruta o no puede leer el archivo.'],
  [/HTTP[\s_]*404/i, 'Nginx respondió, pero esa ruta o archivo no existe.'],
  [/HTTP[\s_]*500/i, 'El servidor backend lanzó un error interno.'],
  [/HTTP[\s_]*502/i, 'Nginx no puede contactar con el proceso Node/PM2.'],
  [/HTTP[\s_]*503/i, 'El servicio está saturado o reiniciándose.'],
  [/HTTP[\s_]*504/i, 'El backend excedió el tiempo de respuesta.'],
  [/HTTP[\s_]*0|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|CERT|SSL/i, 'No se pudo completar la conexión de red o TLS.'],
  [/ECONNREFUSED/i, 'No hay un servicio escuchando en ese host o puerto.'],
  [/WA[\s_]*401/i, 'WhatsApp cerró la sesión; hay que volver a vincular el QR.'],
  [/WA[\s_]*405/i, 'WhatsApp detuvo reintentos consecutivos; revisar versión y sesión.'],
  [/PM2.*(STOPPED|ERRORED|MISSING)/i, 'El proceso de Clara está detenido o falló al arrancar.'],
  [/MEM_HIGH/i, 'La memoria RAM del VPS superó el umbral seguro.'],
  [/DISK_HIGH/i, 'El disco raíz se está llenando; revisar logs y backups.'],
  [/SSL_EXPIRING/i, 'El certificado HTTPS está por vencer y necesita renovación.'],
  [/PG_ERROR/i, 'PostgreSQL reportó un error de conexión.'],
  [/GROQ/i, 'Groq agotó sus modelos, llaves o cuota.'],
  [/PM2_ERROR/i, 'No se pudo consultar PM2; verificar instalación y permisos.'],
  [/WA_STATE/i, 'No hay estado reciente de WhatsApp en el log.'],
];

export function explicarCodigo(codigo) {
  const regla = REGLAS_EXPLICACION.find(([patron]) => patron.test(String(codigo)));
  return regla?.[1] || 'Revisar el detalle técnico y los logs del servicio.';
}

export function horaLima(fecha = new Date()) {
  const partes = new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima', day: '2-digit', month: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(fecha);
  const valor = Object.fromEntries(partes.map(({ type, value }) => [type, value]));
  return `${valor.day}/${valor.month} ${valor.hour}:${valor.minute}`;
}

// === BLOQUE 2: Métricas VPS ===
async function medirVps() {
  const [memoria, carga, discos] = await Promise.all([si.mem(), si.currentLoad(), si.fsSize()]);
  const disco = discos.find((item) => item.mount === '/') || discos[0];
  return {
    ramPct: Math.round(((memoria.total - memoria.available) * 100) / memoria.total),
    cpuPct: Math.round(carga.currentLoad || 0),
    discoPct: Math.round(disco?.use || 0),
    ramUsadaMb: Math.round((memoria.total - memoria.available) / 1_048_576),
    ramTotalMb: Math.round(memoria.total / 1_048_576),
  };
}

export async function topProcesos(limite = 5) {
  const { list } = await si.processes();
  return list.sort((a, b) => b.mem - a.mem).slice(0, limite).map((item) => ({
    nombre: item.name, cpu: Math.round(item.cpu), memoria: Math.round(item.mem),
  }));
}

async function reportar(reportarEstado, args) {
  await reportarEstado(...args);
}

// === BLOQUE 3: Salud de PM2, HTTPS, WhatsApp y SSL ===
async function revisarPm2({ config, reportarEstado, avisar }) {
  const nombre = config.servicio.pm2Name;
  try {
    const { stdout } = await execFileAsync('pm2', ['jlist'], { timeout: 10_000, maxBuffer: 2 * 1024 * 1024 });
    const proc = JSON.parse(stdout).find((item) => item.name === nombre);
    const estado = proc?.pm2_env?.status || 'missing';
    const reinicios = proc?.pm2_env?.restart_time || 0;
    const previo = reiniciosPrevios.get(nombre);
    reiniciosPrevios.set(nombre, reinicios);
    await reportar(reportarEstado, ['clara:pm2', estado === 'online', 'Clara · PM2',
      `PM2 ${nombre} -> status=${estado} (${reinicios} reinicios)`, 30 * 60_000, `PM2 ${estado}`]);
    if (previo !== undefined && reinicios - previo >= 2) {
      await avisar(`⚠️ REINICIOS RÁPIDOS [${horaLima()}]\nClara: +${reinicios - previo} en el último minuto (total: ${reinicios}).`);
    }
    return { estado, reinicios };
  } catch (error) {
    await reportar(reportarEstado, ['clara:pm2', false, 'Clara · PM2',
      `PM2 ${nombre} -> ${error.code || error.message.slice(0, 180)}`, 30 * 60_000, 'PM2_ERROR']);
    return { estado: 'error', reinicios: 0 };
  }
}

async function revisarHttps({ config, reportarEstado }) {
  const health = new URL(config.servicio.healthUrl);
  try {
    const respuesta = await fetch(health, { signal: AbortSignal.timeout(8000) });
    await reportarEstado('clara:https', respuesta.status >= 200 && respuesta.status < 400,
      'Clara · HTTPS', `GET ${health.pathname} -> HTTP ${respuesta.status} ${respuesta.statusText}`.trim(),
      30 * 60_000, `HTTP ${respuesta.status}`);
    return respuesta.status;
  } catch (error) {
    const code = error.cause?.code || error.code || 'HTTP 0';
    await reportarEstado('clara:https', false, 'Clara · HTTPS',
      `GET ${health.pathname} -> ${code}: ${error.message.slice(0, 160)}`, 30 * 60_000, code);
    return 0;
  }
}

async function leerTail(ruta, maxBytes = 64_000) {
  const info = await stat(ruta);
  const offset = Math.max(0, info.size - maxBytes);
  const archivo = await open(ruta, 'r');
  try {
    const buffer = Buffer.alloc(info.size - offset);
    const { bytesRead } = await archivo.read(buffer, 0, buffer.length, offset);
    return buffer.subarray(0, bytesRead).toString('utf8');
  } finally {
    await archivo.close();
  }
}

function estaWhatsAppConectado(texto) {
  const ok = [...texto.matchAll(/conectada? a WhatsApp|Conectado/gi)].at(-1)?.index ?? -1;
  const fallo = [...texto.matchAll(/loggedOut|Sesión cerrada/gi)].at(-1)?.index ?? -1;
  return ok > fallo && ok >= 0;
}

async function revisarWhatsApp({ config, reportarEstado }) {
  try {
    const texto = await leerTail(config.servicio.outLog);
    const ok = estaWhatsAppConectado(texto);
    const causa = /cierres 405 consecutivos|Se detienen los reintentos/i.test(texto) ? 'WA 405'
      : /Sesión cerrada \(401\)|loggedOut/i.test(texto) ? 'WA 401' : 'WA_STATE';
    await reportarEstado('clara:wa', ok, 'Clara · WhatsApp', ok ? 'WA -> conectado' : `WA -> ${causa}`,
      30 * 60_000, causa);
    return ok;
  } catch (error) {
    await reportarEstado('clara:wa', false, 'Clara · WhatsApp',
      `WA -> ${error.code || error.message.slice(0, 180)}`, 30 * 60_000, error.code || 'ERROR');
    return false;
  }
}

// Recibe la configuración y devuelve un resumen legible de PM2, salud HTTP y WhatsApp.
export async function resumenClara({ config, reportarEstado, avisar }) {
  const [pm2, http, whatsapp] = await Promise.all([
    revisarPm2({ config, reportarEstado, avisar }),
    revisarHttps({ config, reportarEstado }),
    revisarWhatsApp({ config, reportarEstado }),
  ]);
  const estadoHttp = http ? `HTTP ${http}` : 'sin respuesta (HTTP 0)';
  return [
    '🤖 ESTADO CLARA',
    `• Estado PM2: ${pm2.estado}`,
    `• Reinicios: ${pm2.reinicios}`,
    `• HTTP de salud: ${estadoHttp}`,
    `• WhatsApp: ${whatsapp ? 'conectado' : 'desconectado'}`,
  ].join('\n');
}

function checkSslDias(host) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect(443, host, { servername: host, rejectUnauthorized: false, timeout: 5000 }, () => {
      const validTo = socket.getPeerCertificate()?.valid_to;
      socket.end();
      resolve(validTo ? Math.floor((Date.parse(validTo) - Date.now()) / 86_400_000) : null);
    });
    socket.once('error', reject);
    socket.once('timeout', () => {
      socket.destroy();
      reject(new Error('Tiempo agotado al consultar el certificado SSL'));
    });
  });
}

export async function revisarSsl({ config, reportarEstado }) {
  try {
    const dias = await checkSslDias(config.servicio.sslHost);
    if (dias !== null) await guardarSslSiCambio(dias, config.servicio.sslHost);
    if (dias !== null) await reportarEstado('clara:ssl', dias >= 15, 'Clara · SSL',
      `SSL ${config.servicio.sslHost} -> vence en ${dias} días`, 12 * 60 * 60_000, 'SSL_EXPIRING');
    return dias;
  } catch (error) {
    await reportarEstado('clara:ssl', false, 'Clara · SSL',
      `SSL ${config.servicio.sslHost} -> ${error.code || error.message.slice(0, 180)}`,
      12 * 60 * 60_000, 'ERROR');
    return null;
  }
}

async function guardarSslSiCambio(dias, host) {
  if (dias === sslGuardado && Date.now() - sslGuardadoEn < 60 * 60_000) return;
  try {
    await guardarReporte({ fuente: 'radar', objetivo: host, resumen: { sslDias: dias } });
    sslGuardado = dias;
    sslGuardadoEn = Date.now();
  } catch (error) {
    console.error('No se pudo guardar la vigencia SSL para la gráfica:', error.message);
  }
}

// === BLOQUE 4: Ensamblado de estado e historial ===
export async function resumenInfra({ config, reportarEstado, avisar }) {
  const metricas = await medirVps();
  let pm2;
  let https;
  let whatsapp;
  let ssl;
  try {
    await guardarMetrica(metricas);
  } catch (error) {
    console.error('No se pudo guardar la métrica VPS:', error.message);
  }
  await reportarEstado('vps:ram', metricas.ramPct <= 80, 'VPS · RAM',
    `RAM -> ${metricas.ramUsadaMb}/${metricas.ramTotalMb} MB (${metricas.ramPct}%)`, 30 * 60_000, 'MEM_HIGH');
  await reportarEstado('vps:disco', metricas.discoPct <= 85, 'VPS · Disco',
    `DISK / -> ${metricas.discoPct}% usado`, 30 * 60_000, 'DISK_HIGH');
  [pm2, https, whatsapp, ssl] = await Promise.all([
    revisarPm2({ config, reportarEstado, avisar }),
    revisarHttps({ config, reportarEstado }),
    revisarWhatsApp({ config, reportarEstado }),
    revisarSsl({ config, reportarEstado }),
  ]);
  return `📊 ESTADO VPS + CLARA [${horaLima()}]\n${os.hostname()} | RAM: ${metricas.ramPct}% | Disco: ${metricas.discoPct}% | CPU: ${metricas.cpuPct}%\n\n• Clara · PM2: ${pm2.estado} (${pm2.reinicios}↻) | HTTPS: ${https || '?'} | WhatsApp: ${whatsapp ? 'OK' : 'OFF'} | SSL: ${ssl ?? '?'}d`;
}

// === BLOQUE 5: Logs y backup verificado ===
const PATRONES_LOG = [
  { codigo: 'wa_401', regex: /Sesión cerrada \(401\)|cierres 401/i, desc: 'WhatsApp cerró sesión (401)' },
  { codigo: 'wa_405', regex: /cierres 405 consecutivos|Se detienen los reintentos/i, desc: 'WhatsApp detenido (405)' },
  { codigo: 'groq_down', regex: /Se agotaron los modelos|No hay llaves disponibles/i, desc: 'Groq sin llaves/modelos' },
  { codigo: 'db_err', regex: /ECONNREFUSED|terminating connection|too many clients/i, desc: 'Fallo de conexión PostgreSQL' },
  { codigo: 'http_500', regex: /No se pudo procesar la solicitud:|UnhandledPromiseRejection/i, desc: 'Error 500 o excepción' },
];

export async function vigilarLogsClara({ config, estados, avisar }) {
  for (const ruta of [config.servicio.errorLog, config.servicio.outLog]) {
    const info = await stat(ruta);
    const anterior = cursoresLogs.get(ruta);
    if (!anterior) {
      cursoresLogs.set(ruta, { inode: info.ino, offset: info.size });
      continue;
    }
    const desplazamiento = anterior.inode !== info.ino || info.size < anterior.offset ? 0 : anterior.offset;
    const bytes = Math.min(info.size - desplazamiento, 64_000);
    if (bytes <= 0) continue;
    const file = await open(ruta, 'r');
    let texto;
    try {
      const buffer = Buffer.alloc(bytes);
      const { bytesRead } = await file.read(buffer, 0, bytes, desplazamiento);
      texto = buffer.subarray(0, bytesRead).toString('utf8');
    } finally {
      await file.close();
    }
    cursoresLogs.set(ruta, { inode: info.ino, offset: desplazamiento + Buffer.byteLength(texto) });
    await avisarErroresNuevos(texto, estados, avisar);
  }
}

async function avisarErroresNuevos(texto, estados, avisar) {
  const lineas = texto.split(/\r?\n/u).filter(Boolean);
  for (const patron of PATRONES_LOG) {
    const coincidencia = lineas.find((linea) => patron.regex.test(linea));
    if (!coincidencia) continue;
    const clave = `clara:log:${patron.codigo}`;
    if (Date.now() - (estados.get(clave)?.ultimoAviso || 0) < 10 * 60_000) continue;
    estados.set(clave, { ok: false, ultimoAviso: Date.now() });
    const codigo = patron.codigo === 'db_err'
      ? (/ECONNREFUSED/i.test(coincidencia) ? 'ECONNREFUSED' : 'PG_ERROR') : patron.codigo;
    await avisar(`🔥 ERROR EN VIVO [${horaLima()}]\nClara · ${patron.desc}\n\n${coincidencia.slice(0, 600)}\n💡 Significa: ${explicarCodigo(codigo)}`);
  }
}

export async function backupPostgres(databaseUrl, destino = path.join(os.homedir(), 'backups')) {
  if (!databaseUrl) throw new Error('Falta RADAR_DATABASE_URL; no se puede crear el backup.');
  const url = new URL(databaseUrl);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('RADAR_DATABASE_URL debe ser PostgreSQL.');
  await mkdir(destino, { recursive: true, mode: 0o700 });
  const fecha = new Date().toISOString().replace(/[:.]/gu, '-');
  const archivo = path.join(destino, `radar-${fecha}.dump`);
  const args = ['--format=custom', '--no-password', '--host', url.hostname, '--port', url.port || '5432',
    '--username', decodeURIComponent(url.username), '--dbname', decodeURIComponent(url.pathname.slice(1)), '--file', archivo];
  await execFileAsync('pg_dump', args, {
    timeout: 120_000, maxBuffer: 1024 * 1024,
    env: { ...process.env, PGPASSWORD: decodeURIComponent(url.password) },
  });
  await chmod(archivo, 0o600);
  const sha256 = await hashArchivo(archivo);
  return { archivo, sha256 };
}

function hashArchivo(archivo) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(archivo);
    stream.on('data', (parte) => hash.update(parte));
    stream.once('error', reject);
    stream.once('end', () => resolve(hash.digest('hex')));
  });
}
