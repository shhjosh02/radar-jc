// === BLOQUE 1: Lista blanca de voz ===
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { InlineKeyboard } from 'grammy';
import {
  agregarIpIgnorada, completarSeguimiento, conteoAtaques, crearSeguimiento,
  detalleDemo, listarDemos, listarSeguimientos, resumenTodasLasDemos, visitasDeHoy,
} from './db.mjs';
import {
  backupPostgres, horaLima, revisarSsl, resumenClara, resumenInfra, topProcesos,
} from './sistema.mjs';
import { generarGrafica } from './graficas.mjs';
import { isIP } from 'node:net';
import { normalizarTexto } from './texto.mjs';

const execFileAsync = promisify(execFile);
const REGLAS_VOZ = [
  ['estado', /\b(estado|salud|recursos).*(servidor|vps)|\bservidor.*(estado|salud)/u, 'estado del servidor'],
  ['top', /\b(consume|consumiendo|procesos|top).*(mas|más|recursos)|\btop\s*5\b/u, 'qué consume más recursos'],
  ['clara', /\b(como|cómo|estado|salud).*(clara)|\bclara.*(estado|conectada|funciona)/u, 'cómo está Clara'],
  ['reiniciar_clara', /\b(reinicia|reiniciar|reinicio).*(clara)|\bclara.*reiniciar/u, 'reinicia Clara (solicita confirmación)'],
  ['errores', /\b(ultimos|últimos|errores|logs).*(error|clara)|\bultimos errores\b/u, 'últimos errores de Clara'],
  ['visitas_hoy', /\b(quien|quién|quienes|quiénes|visitas).*(vio|vieron|demo|hoy)|\bdemos.*hoy\b/u, 'quién vio las demos hoy'],
  ['ranking', /\b(ranking|rank|mas visitadas|más visitadas|demos calientes)\b/u, 'ranking de demos'],
  ['detalle_demo', /\b(detalle|visitas|detalle de)\s+(?:la\s+)?(?:demo\s+)?(.+)/u, 'detalle de una demo'],
  ['ignorar_ip', /\b(ignora|ignorar|ignora mi)\s+(?:mi\s+)?ip\b/u, 'ignora mi IP [IP]'],
  ['crear_seguimiento', /\b(anota|crear|agrega|añade).*(seguimiento)\b/u, 'anota seguimiento [cliente]: [nota] [fecha]'],
  ['pendientes', /\b(pendientes|seguimientos pendientes|pendientes de hoy)\b/u, 'pendientes de hoy'],
  ['completar_seguimiento', /\b(marcar|marca|completar|completa).*(seguimiento)\b/u, 'marcar seguimiento [ID] hecho'],
  ['grafica_servidor', /\b(grafica|gráfica).*(servidor|vps|ram|cpu)\b/u, 'gráfica del servidor'],
  ['grafica_ataques', /\b(grafica|gráfica).*(ataques?|seguridad)\b/u, 'gráfica de ataques'],
  ['scorecard', /\b(scorecard|tarjeta de estado|tarjeta del estado)\b/u, 'tarjeta de estado'],
  ['centinela', /\b(pasa|ejecuta|corre|analiza).*(centinela)\b/u, 'pasa Centinela a [URL]'],
  ['ssl', /\b(revisa|revisar|estado|certificado).*(ssl|certificado)|\bssl\b/u, 'revisa certificados SSL'],
  ['ataques_hoy', /\b(intentos|ataques|intentos de ataque).*(hoy|ataque)|\bataques hoy\b/u, 'intentos de ataque hoy'],
  ['backup', /\b(backup|respaldo|copia de seguridad).*(base|datos|postgres)|\bbackup\b/u, 'backup de base de datos'],
  ['resumen', /\b(resumen ejecutivo|resumen completo|resumen general)\b/u, 'resumen ejecutivo completo'],
];
const TEXTO_PELIGROSO = /\brm\s+-rf\b|\bborra(?:r)?\s+(?:el\s+)?disco\b|\bformatea\b/u;

export const ACCIONES_VOZ = Object.freeze(REGLAS_VOZ.map(([id]) => id));
export const OPCIONES_VOZ = Object.freeze(REGLAS_VOZ.map(([, , descripcion]) => descripcion));

export function clasificarVoz(texto) {
  if (typeof texto !== 'string' || texto.length > 2000) return null;
  const limpio = normalizarTexto(texto.trim());
  if (TEXTO_PELIGROSO.test(limpio)) return null;
  for (const [accion, patron] of REGLAS_VOZ) {
    const match = limpio.match(patron);
    if (match) return { accion, parametros: match.slice(2).filter(Boolean), texto: texto.trim() };
  }
  return null;
}

// === BLOQUE 2: Formato de respuestas y CRM ===
function textoListaSeguimientos(filas) {
  if (!filas.length) return 'No hay seguimientos pendientes.';
  return filas.map((item) => `#${item.id} · ${item.cliente}: ${item.nota}` +
    (item.fecha_objetivo ? ` · ${new Date(item.fecha_objetivo).toLocaleDateString('es-PE')}` : '')).join('\n');
}

// Recibe una frase CRM y devuelve cliente, nota y fecha; devuelve null si no la entiende.
export function parsearSeguimiento(texto) {
  const entrada = texto.match(/\bseguimiento\b\s+(.+)/iu)?.[1]?.trim();
  if (!entrada) return null;
  const contenido = entrada.replace(/^para\s+/iu, '');
  const fecha = contenido.match(/\s+(?:para|fecha)\s+(\d{4}-\d{2}-\d{2})\s*$/iu)?.[1];
  const cuerpo = fecha
    ? contenido.replace(/\s+(?:para|fecha)\s+\d{4}-\d{2}-\d{2}\s*$/iu, '').trim()
    : contenido;
  const partes = separarSeguimiento(cuerpo);
  const fechaObjetivo = fecha ? crearFechaObjetivo(fecha) : null;
  if (!partes || (fecha && !fechaObjetivo)) return null;
  return {
    cliente: partes.cliente,
    nota: partes.nota,
    fechaObjetivo,
  };
}

// Recibe el texto restante y separa el nombre del cliente de la nota.
function separarSeguimiento(texto) {
  const separador = texto.match(/^(.+?)(?:\s*:\s*|\s+nota\s+)(.+)$/iu);
  if (separador) return { cliente: separador[1].trim(), nota: separador[2].trim() };
  const fraseNatural = texto.match(/^(.+?)\s+(llamar|volver|enviar|revisar|confirmar|escribir|agendar|avisar|contactar)\b\s*(.*)$/iu);
  if (fraseNatural) {
    return { cliente: fraseNatural[1].trim(), nota: `${fraseNatural[2]} ${fraseNatural[3]}`.trim() };
  }
  const espacio = texto.match(/^(\S+)\s+(.+)$/u);
  return espacio ? { cliente: espacio[1].trim(), nota: espacio[2].trim() } : null;
}

// Recibe una fecha ISO y devuelve su fecha local válida o null.
function crearFechaObjetivo(fecha) {
  const valor = new Date(`${fecha}T12:00:00-05:00`);
  return Number.isNaN(valor.getTime()) || valor.toISOString().slice(0, 10) !== fecha ? null : valor;
}

function parsearUrl(texto) {
  const match = texto.match(/https?:\/\/[^\s]+/iu);
  if (!match) return null;
  try {
    const url = new URL(match[0]);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

async function informeAtaques() {
  return `🛡️ Intentos sospechosos en las últimas 24 horas: ${await conteoAtaques(24)}`;
}

async function informeVisitas() {
  const filas = await visitasDeHoy();
  return filas.length
    ? `👀 VISITAS DE HOY\n${filas.map((v) => `• ${v.nombre} · ${v.dispositivo} · ${v.ciudad || 'sin ciudad'}, ${v.pais || 'sin país'} · ${v.ip}`).join('\n')}`
    : 'No hay visitas registradas hoy.';
}

// === BLOQUE 3: Ejecución controlada de cada acción ===
async function ejecutarCentinela(texto) {
  const objetivo = parsearUrl(texto);
  if (!objetivo) return { texto: 'Indica una URL http(s) válida, sin credenciales.' };
  try {
    const { stdout, stderr } = await execFileAsync('centinela', ['scan', '--json', objetivo], {
      timeout: 120_000, maxBuffer: 2 * 1024 * 1024,
    });
    return { texto: (stdout || stderr || 'Centinela terminó sin salida.').slice(0, 3900) };
  } catch (error) {
    if (error.code === 'ENOENT') return { texto: 'Centinela no está instalado o no está disponible en PATH.' };
    return { texto: `Centinela reportó un error: ${(error.stderr || error.message).slice(0, 1200)}` };
  }
}

async function ejecutarGrafica(tipo) {
  return { imagen: await generarGrafica(tipo), texto: `RADAR JC · ${tipo}` };
}

async function ejecutarBackup(env) {
  const copia = await backupPostgres(env.RADAR_DATABASE_URL);
  return { texto: `✅ Backup PostgreSQL creado:\n${copia.archivo}\nSHA-256: ${copia.sha256}` };
}

async function accionInfraestructura(accion, texto, deps) {
  const { config, reportarEstado, avisar } = deps;
  switch (accion) {
    case 'estado': return { texto: await resumenInfra({ config, reportarEstado, avisar }) };
    case 'top': return { texto: (await topProcesos()).map((p, i) => `${i + 1}. ${p.nombre} · RAM ${p.memoria}% · CPU ${p.cpu}%`).join('\n') || 'No hay procesos.' };
    case 'clara': return { texto: await resumenClara({ config, reportarEstado, avisar }) };
    case 'reiniciar_clara': return { texto: 'Confirma el reinicio de Clara.', teclado: new InlineKeyboard().text('✅ Reiniciar', 'clara:do_restart').text('❌ Cancelar', 'cancel') };
    case 'errores': return { texto: await deps.leerErrores() };
    case 'ssl': return { texto: `Certificado SSL: ${await revisarSsl({ config, reportarEstado }) ?? 'sin datos'} días restantes.` };
    default: return null;
  }
}

async function accionDemos(accion, texto) {
  switch (accion) {
    case 'visitas_hoy': return { texto: await informeVisitas() };
    case 'detalle_demo': return { texto: await detallePorNombre(texto) };
    case 'ignorar_ip': return { texto: await ignorarIp(texto) };
    case 'crear_seguimiento': return { texto: await guardarSeguimiento(texto) };
    case 'pendientes': return { texto: textoListaSeguimientos(await listarSeguimientos({ pendientes: true })) };
    case 'completar_seguimiento': return { texto: await marcarSeguimiento(texto) };
    default: return null;
  }
}

async function accionGraficas(accion) {
  switch (accion) {
    case 'ranking': return ejecutarGrafica('demos');
    case 'grafica_servidor': return ejecutarGrafica('servidor');
    case 'grafica_ataques': return ejecutarGrafica('ataques');
    case 'scorecard': return ejecutarGrafica('scorecard');
    default: return null;
  }
}

async function accionOperaciones(accion, texto, deps) {
  const { env } = deps;
  switch (accion) {
    case 'centinela': return ejecutarCentinela(texto);
    case 'ataques_hoy': return { texto: await informeAtaques() };
    case 'backup': return ejecutarBackup(env);
    case 'resumen': return { texto: await resumenEjecutivo(deps) };
    default: return null;
  }
}

const GRUPOS_ACCION = [
  accionInfraestructura, accionDemos, accionGraficas, accionOperaciones,
];

export async function ejecutarAccion(accion, texto, deps) {
  for (const grupo of GRUPOS_ACCION) {
    const resultado = await grupo(accion, texto, deps);
    if (resultado) return resultado;
  }
  return { texto: `Acción no permitida: ${accion}` };
}

async function detallePorNombre(texto) {
  const demos = await listarDemos();
  const entrada = normalizarTexto(texto).replace(/.*\bdetalle(?:\s+de)?\s+(?:la\s+)?(?:demo\s+)?/u, '').trim();
  const demo = demos.find((item) => normalizarTexto(item.slug) === entrada || normalizarTexto(item.nombre) === entrada);
  if (!demo) return `No encuentro una demo llamada "${entrada}".`;
  const detalle = await detalleDemo(demo.slug);
  return `${detalle.nombre} · ${detalle.visitas_web_hoy} hoy / ${detalle.visitas_web_total} total\n` +
    (detalle.visitas || []).map((item) => `• ${item.hora} · ${item.dispositivo} · ${item.ip}`).join('\n');
}

async function ignorarIp(texto) {
  const ip = texto.match(/(?:\d{1,3}\.){3}\d{1,3}|[a-f\d:]{3,}/iu)?.[0];
  if (!ip) return 'No encontré una IP válida en la solicitud.';
  if (!isIP(ip)) return 'La IP indicada no es válida.';
  await agregarIpIgnorada(ip, 'Agregada por acción de Radar');
  return `✅ La IP ${ip} será ignorada en las visitas.`;
}

async function guardarSeguimiento(texto) {
  const datos = parsearSeguimiento(texto);
  if (!datos) return 'Uso de voz: anota seguimiento [cliente]: [nota] [fecha AAAA-MM-DD opcional].';
  const fila = await crearSeguimiento(datos);
  return `✅ Seguimiento #${fila.id} guardado para ${fila.cliente}.`;
}

async function marcarSeguimiento(texto) {
  const id = Number(texto.match(/\b\d+\b/u)?.[0]);
  if (!Number.isSafeInteger(id) || id < 1) return 'Indica el ID del seguimiento que quieres completar.';
  const fila = await completarSeguimiento(id);
  return fila ? `✅ Seguimiento #${id} completado.` : `No existe el seguimiento #${id}.`;
}

async function resumenEjecutivo(deps) {
  const estado = await resumenInfra(deps);
  const demos = await resumenTodasLasDemos();
  const pendientes = await listarSeguimientos({ pendientes: true, hoy: true });
  const ataques = await conteoAtaques(24);
  return `${estado}\n\nDemos activas: ${demos.filter((demo) => demo.activo).length}` +
    `\nSeguimientos vencidos/hoy: ${pendientes.length}\nAtaques (24 h): ${ataques}\n${horaLima()}`;
}
