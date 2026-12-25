import { execFile } from 'node:child_process';
import { access, open, stat } from 'node:fs/promises';
import os from 'node:os';
import { isIP } from 'node:net';
import { promisify } from 'node:util';
import { Bot, InlineKeyboard, InputFile } from 'grammy';
import cron from 'node-cron';
import {
  agregarIpIgnorada,
  cerrarDb,
  detalleDemo,
  desactivarDemo,
  guardarReporte,
  initDb,
  listarDemos,
  resumenTodasLasDemos,
  asegurarDemo,
  toggleDemo,
} from './src/db.mjs';
import { vigilarVisitas } from './src/visitas.mjs';
import { explicarCodigo, horaLima, resumenInfra, vigilarLogsClara } from './src/sistema.mjs';
import { ejecutarAccion } from './src/acciones.mjs';
import { cargarConfig } from './src/config.mjs';
import { iniciarPuente } from './src/puente.mjs';
import { procesarNotaVoz, procesarTexto } from './src/voz.mjs';
import {
  crearTecladoAyuda, crearTecladoCategoria, crearTecladoDetalleDemo,
  crearTecladoMenuPrincipal, textoCategoria,
} from './src/menu.mjs';
import { normalizarComando } from './src/texto.mjs';

// === BLOQUE 1: Configuración, acceso y dependencias del bot ===
const execFileAsync = promisify(execFile);

const { env, config } = await cargarConfig();
const TOKEN = env.TELEGRAM_BOT_TOKEN;
const CHAT_ID = String(env.TELEGRAM_CHAT_ID || '');
if (!TOKEN || !CHAT_ID) {
  throw new Error('Configura TELEGRAM_BOT_TOKEN y TELEGRAM_CHAT_ID en ~/.ops-monitor.env');
}
await initDb(env.RADAR_DATABASE_URL);

const estados = new Map();
const bot = new Bot(TOKEN);
bot.use(async (ctx, next) => {
  if (String(ctx.chat?.id) !== CHAT_ID) return;
  await next();
});
bot.use(async (ctx, next) => {
  const texto = ctx.message?.text;
  if (texto?.startsWith('/')) ctx.message.text = normalizarComando(texto);
  await next();
});

function recortar(texto, limite = 4000) {
  return texto.length > limite ? `${texto.slice(0, limite - 20)}\n… (mensaje truncado)` : texto;
}

// Recibe una ruta; lee y devuelve las últimas líneas disponibles del archivo.
async function leerUltimasLineas(ruta, maxBytes = 64_000) {
  const info = await stat(ruta);
  const offset = Math.max(0, info.size - maxBytes);
  const archivo = await open(ruta, 'r');
  try {
    const buffer = Buffer.alloc(info.size - offset);
    const { bytesRead } = await archivo.read(buffer, 0, buffer.length, offset);
    return buffer.subarray(0, bytesRead).toString('utf8').trim().split('\n').slice(-20).join('\n') || '(vacío)';
  } finally {
    await archivo.close();
  }
}

async function avisar(texto, options = {}) {
  await bot.api.sendMessage(CHAT_ID, recortar(texto), options);
}

async function reportarEstado(clave, ok, titulo, detalle, cooldownMs = 30 * 60_000, codigo = detalle) {
  const previo = estados.get(clave) ?? { ok: true, ultimoAviso: 0 };
  const ahora = Date.now();
  if (!ok && (previo.ok || ahora - previo.ultimoAviso >= cooldownMs)) {
    await avisar(`🚨 ALERTA [${horaLima()}]\n${titulo}\n\n${detalle}\n💡 Significa: ${explicarCodigo(codigo)}`);
    estados.set(clave, { ok: false, ultimoAviso: ahora });
  } else if (ok && !previo.ok) {
    await avisar(`✅ RECUPERADO [${horaLima()}]\n${titulo}\n${detalle}`);
    estados.set(clave, { ok: true, ultimoAviso: ahora });
  }
}

async function leerErrores() {
  try {
    return `📄 Últimos errores de Clara:\n\n${await leerUltimasLineas(config.servicio.errorLog)}`;
  } catch (error) {
    return `No se pudieron leer los logs de Clara: ${error.message.slice(0, 300)}`;
  }
}

const dependenciasAcciones = {
  config,
  env,
  reportarEstado,
  avisar,
  leerErrores,
};

// Recibe una acción ya validada; la ejecuta y envía su texto o gráfica al chat.
async function responderAccion(ctx, accion, texto = '') {
  const salida = await ejecutarAccion(accion, texto, dependenciasAcciones);
  if (salida.imagen) {
    await ctx.replyWithPhoto(new InputFile(salida.imagen, 'radar.png'), {
      caption: salida.texto,
      reply_markup: salida.teclado,
    });
    return;
  }
  await ctx.reply(recortar(salida.texto), { reply_markup: salida.teclado });
}

// === BLOQUE 2: Textos, navegación y presentación del menú ===
// Recibe los datos de visitas; devuelve un resumen legible de todas las demos.
async function textoResumenDemos() {
  const demos = await resumenTodasLasDemos();
  if (!demos.length) return `🔥 RESUMEN DEMOS [${horaLima()}]\nNo hay demos registradas.`;
  const lineas = demos.map((demo) =>
    `• ${demo.nombre} (${demo.slug})${demo.activo ? '' : ' · inactiva'}\n` +
    `  Web hoy: ${demo.visitas_web_hoy} | Web total: ${demo.visitas_web_total} | Previews WhatsApp: ${demo.previews_whatsapp_total}`,
  );
  return `🔥 RESUMEN DEMOS [${horaLima()}]\n\n${lineas.join('\n\n')}`;
}

// Recibe los datos de visitas; devuelve el resumen de las demos activas del submenú.
async function textoResumenDemosActivas() {
  const demos = (await resumenTodasLasDemos()).filter((demo) => demo.activo);
  if (!demos.length) return `🔥 DEMOS ACTIVAS [${horaLima()}]\nNo hay clínicas activas.`;
  const lineas = demos.map((demo) =>
    `• ${demo.nombre} · hoy: ${demo.visitas_web_hoy} · total: ${demo.visitas_web_total}` +
    ` · previews: ${demo.previews_whatsapp_total}`);
  return `🔥 VISITAS DE TODAS LAS DEMOS ACTIVAS [${horaLima()}]\n\n${lineas.join('\n')}`;
}

// Recibe un callback y su texto; edita el mensaje o envía uno nuevo como respaldo.
async function editarMensaje(ctx, texto, teclado) {
  if (ctx.callbackQuery?.message) {
    try {
      await ctx.editMessageText(recortar(texto), { reply_markup: teclado });
      return;
    } catch (error) {
      console.warn('No se pudo editar el mensaje del menú; se enviará uno nuevo:', error.message);
    }
  }
  await ctx.reply(recortar(texto), { reply_markup: teclado });
}

// Recibe una actualización de Telegram y muestra el menú principal.
async function mostrarMenuPrincipal(ctx) {
  await editarMensaje(ctx, '🟢 RADAR JC v2 · Centro de mando', crearTecladoMenuPrincipal());
}

// Recibe el callback de categoría; carga sus datos y actualiza el mismo mensaje.
async function mostrarCategoria(ctx, categoria) {
  const demos = categoria === 'demos' ? await listarDemos() : [];
  const texto = categoria === 'demos'
    ? await textoResumenDemosActivas()
    : textoCategoria(categoria);
  await editarMensaje(ctx, texto, crearTecladoCategoria(categoria, demos));
}

// Recibe un slug; consulta y devuelve los detalles recientes de esa demo.
async function textoDetalleDemo(slug) {
  const demo = await detalleDemo(slug);
  if (!demo) return `No encuentro la demo “${slug}”.`;
  const visitas = demo.visitas.length
    ? demo.visitas.map((visita) =>
      `• ${visita.hora} · ${visita.dispositivo} · ${visita.tipo} · ${visita.ip}`,
    ).join('\n')
    : 'Sin visitas registradas.';
  return [
    `🏥 ${demo.nombre}${demo.activo ? '' : ' · inactiva'}`,
    Number(demo.visitas_web_total) > 0
      ? '🟢 Prospecto ya abrió la demo'
      : '⚪ Sin visitas web aún',
    `Web hoy: ${demo.visitas_web_hoy} | Web total: ${demo.visitas_web_total} | Previews WhatsApp: ${demo.previews_whatsapp_total}`,
    '',
    'Últimas 10 visitas:',
    visitas,
  ].join('\n');
}

async function reporteDiario() {
  return `${await resumenInfra({ config, reportarEstado, avisar })}\n\n${await textoResumenDemos()}`;
}

async function notificarVisita({ demo, dispositivo, ip, tipo, hora, ciudad, pais }) {
  const teclado = new InlineKeyboard().text(`🔎 Ver detalle de ${demo.nombre}`, `demo:${demo.slug}`);
  await avisar(
    `👀 NUEVA VISITA [${hora}]\n${demo.nombre}\n${dispositivo}\n` +
    `Ubicación: ${ciudad || 'desconocida'}, ${pais || 'desconocido'}\nIP: ${ip}\nTipo: ${tipo}`,
    { reply_markup: teclado },
  );
}

const tareasActivas = new Set();
const tareasOcupadas = new Set();

// === BLOQUE 3: Comandos administrativos y entradas naturales ===
// Recibe una clave y una tarea; evita duplicados y devuelve la promesa de ejecución.
function iniciarTarea(clave, ejecutar, mensajeError) {
  if (tareasOcupadas.has(clave)) return Promise.resolve();
  tareasOcupadas.add(clave);
  const tarea = Promise.resolve()
    .then(ejecutar)
    .catch((error) => console.error(mensajeError, error))
    .finally(() => tareasOcupadas.delete(clave));
  tareasActivas.add(tarea);
  void tarea.finally(() => tareasActivas.delete(tarea));
  return tarea;
}

bot.command(['start', 'menu'], mostrarMenuPrincipal);

bot.command('agregardemo', async (ctx) => {
  const entrada = ctx.match.trim();
  const separador = entrada.indexOf(' ');
  const slug = separador < 0 ? entrada : entrada.slice(0, separador);
  const nombre = separador < 0 ? '' : entrada.slice(separador + 1).trim();
  if (!/^[a-z0-9][a-z0-9-]*$/u.test(slug) || !nombre) {
    await ctx.reply('Uso: /agregardemo <slug> <Nombre>');
    return;
  }
  const demo = await asegurarDemo(slug, nombre);
  await ctx.reply(`✅ Demo registrada/actualizada: ${demo.nombre} (${demo.slug})\n${demo.url}`);
});

bot.command('borrardemo', async (ctx) => {
  const slug = ctx.match.trim();
  if (!/^[a-z0-9][a-z0-9-]*$/u.test(slug)) {
    await ctx.reply('Uso: /borrardemo <slug>');
    return;
  }
  const demo = await desactivarDemo(slug);
  if (!demo) {
    await ctx.reply(`No encuentro la demo “${slug}”.`);
    return;
  }
  await ctx.reply(`✅ Demo desactivada: ${demo.nombre} (${demo.slug}). Se conservaron sus visitas e historial.`);
});

bot.command('toggledemo', async (ctx) => {
  const slug = ctx.match.trim();
  if (!/^[a-z0-9][a-z0-9-]*$/u.test(slug)) {
    await ctx.reply('Uso: /toggleDemo <slug>');
    return;
  }
  const demo = await toggleDemo(slug);
  await ctx.reply(demo
    ? `✅ Demo ${demo.activo ? 'activada' : 'desactivada'}: ${demo.nombre}.`
    : `No encuentro la demo “${slug}”.`);
});

bot.command('ignorarip', async (ctx) => {
  const ip = ctx.match.trim();
  if (!isIP(ip)) {
    await ctx.reply('Uso: /ignorarip <ip válida>');
    return;
  }
  await agregarIpIgnorada(ip, 'Agregada desde Telegram');
  await ctx.reply(`✅ La IP ${ip} será ignorada en el conteo de visitas.`);
});

bot.on('message:text', async (ctx) => {
  if (ctx.message.text.startsWith('/')) return;
  await procesarTexto(ctx, { texto: ctx.message.text, deps: dependenciasAcciones });
});

bot.callbackQuery(/^act:(estado|top|clara|reiniciar_clara|errores|visitas_hoy|ranking|detalle_demo|ignorar_ip|crear_seguimiento|pendientes|completar_seguimiento|grafica_servidor|grafica_ataques|scorecard|centinela|ssl|ataques_hoy|backup|resumen)$/u, async (ctx) => {
  await ctx.answerCallbackQuery();
  await responderAccion(ctx, ctx.match[1]);
});

bot.on('message:voice', async (ctx) => {
  await procesarNotaVoz(ctx, {
    token: TOKEN,
    apiKey: env.GROQ_API_KEY,
    deps: dependenciasAcciones,
  });
});

// === BLOQUE 4: Callbacks y acciones de las categorías ===
bot.callbackQuery(/^demo:([a-z0-9][a-z0-9-]*)$/u, async (ctx) => {
  await ctx.answerCallbackQuery();
  const texto = await textoDetalleDemo(ctx.match[1]);
  await editarMensaje(ctx, texto, crearTecladoDetalleDemo(ctx.match[1]));
});

bot.callbackQuery('menu', async (ctx) => {
  await ctx.answerCallbackQuery();
  await mostrarMenuPrincipal(ctx);
});

bot.callbackQuery(/^cat:(infra|demos|graficas|crm|seguridad|comandos)$/u, async (ctx) => {
  await ctx.answerCallbackQuery();
  await mostrarCategoria(ctx, ctx.match[1]);
});

bot.callbackQuery(/^ayuda:(crm|centinela)$/u, async (ctx) => {
  await ctx.answerCallbackQuery();
  const texto = ctx.match[1] === 'crm'
    ? '➕ ANOTAR SEGUIMIENTO\n' +
      'Envía una nota de voz o escribe, por ejemplo:\n' +
      '• Anota seguimiento Liandent: volver el lunes\n' +
      '• Anota seguimiento Liandent nota volver el lunes\n' +
      '• Anota seguimiento para Liandent volver el lunes'
    : '🛡️ CENTINELA\n' +
      'Envía una nota de voz o escribe: “Pasa Centinela a https://ejemplo.com”. ' +
      'Se analiza únicamente una URL http(s) válida.';
  await editarMensaje(ctx, texto, crearTecladoAyuda());
});

bot.callbackQuery('clara:logs', async (ctx) => {
  await ctx.answerCallbackQuery();
  const ruta = config.servicio.errorLog;
  try {
    const lineas = await leerUltimasLineas(ruta);
    await ctx.reply(recortar(`📄 Últimos errores de Clara:\n\n${lineas}`, 3900));
  } catch (error) {
    await ctx.reply(`No se pudieron leer los logs de Clara: ${error.message.slice(0, 300)}`);
  }
});

bot.callbackQuery('clara:qr', async (ctx) => {
  await ctx.answerCallbackQuery();
  const ruta = config.servicio.qrPath;
  try {
    await access(ruta);
    await stat(ruta);
    await ctx.replyWithPhoto(new InputFile(ruta), { caption: 'QR actual de Clara' });
  } catch (error) {
    if (error.code === 'ENOENT') {
      await ctx.reply('No hay QR pendiente en Clara (WhatsApp ya está vinculado).');
      return;
    }
    await ctx.reply(`No se pudo leer el QR de Clara: ${error.message.slice(0, 300)}`);
  }
});

bot.callbackQuery('clara:ask_restart', async (ctx) => {
  await ctx.answerCallbackQuery();
  const teclado = new InlineKeyboard()
    .text('✅ Sí, reiniciar', 'clara:do_restart')
    .text('❌ Cancelar', 'cancel');
  await ctx.reply('¿Seguro que quieres reiniciar clara-demo-router?', { reply_markup: teclado });
});

bot.callbackQuery('clara:do_restart', async (ctx) => {
  await ctx.answerCallbackQuery('Reiniciando Clara…');
  try {
    await execFileAsync('pm2', ['restart', config.servicio.pm2Name], { timeout: 15_000 });
    await ctx.editMessageText('🔄 Clara reiniciada.');
  } catch (error) {
    await ctx.editMessageText(`No se pudo reiniciar Clara: ${(error.stderr || error.message).slice(0, 500)}`);
  }
});

bot.callbackQuery('cancel', async (ctx) => {
  await ctx.answerCallbackQuery('Cancelado');
  await ctx.editMessageText('Acción cancelada.');
});

bot.catch(async (error) => {
  console.error('Error en el bot de Telegram:', error);
  try {
    await error.ctx.reply(`Error procesando la solicitud: ${error.message.slice(0, 300)}`);
  } catch (replyError) {
    console.error('No se pudo informar el error al chat:', replyError);
  }
});

// === BLOQUE 5: Monitoreo, arranque y cierre ordenado ===
const cronReporte = cron.schedule('0 8,20 * * *', async () => {
  await iniciarTarea('reporte', async () => avisar(await reporteDiario()),
    'Error generando el reporte programado:');
}, { timezone: 'America/Lima' });

let puente;
if (env.RADAR_INTERNAL_TOKEN) {
  puente = await iniciarPuente({
    token: env.RADAR_INTERNAL_TOKEN,
    port: env.RADAR_INTERNAL_PORT,
    guardarReporte,
    avisar,
  });
} else {
  console.warn('Puente interno desactivado: configura RADAR_INTERNAL_TOKEN para habilitarlo.');
}

const timerVisitas = setInterval(() => {
  void iniciarTarea('visitas', () => vigilarVisitas({ config, onVisita: notificarVisita }),
    'Error vigilando visitas Nginx:');
}, 5_000);

const timerLogs = setInterval(() => {
  void iniciarTarea('logs', () => vigilarLogsClara({ config, estados, avisar }),
    'Error vigilando logs de Clara:');
}, 10_000);

const timerResumen = setInterval(() => {
  void iniciarTarea('resumen', () => resumenInfra({ config, reportarEstado, avisar }),
    'Error monitoreando infraestructura:');
}, 60_000);

await vigilarVisitas({ config, onVisita: notificarVisita });
await vigilarLogsClara({ config, estados, avisar });
void bot.start({
  onStart: () => void avisar(`🟢 RADAR JC v2 en línea en ${os.hostname()}. Escribe /menu o manda una nota de voz/texto.`),
}).catch((error) => console.error('No se pudo iniciar el polling de Telegram:', error));

let detenido = false;
async function detener() {
  if (detenido) return;
  detenido = true;
  bot.stop();
  cronReporte.stop();
  clearInterval(timerVisitas);
  clearInterval(timerLogs);
  clearInterval(timerResumen);
  await Promise.allSettled([...tareasActivas]);
  if (puente) await new Promise((resolve, reject) => puente.close((error) => error ? reject(error) : resolve()));
  await cerrarDb();
  console.info('RADAR JC apagado correctamente.');
}
process.once('SIGINT', () => { void detener().catch((error) => { console.error(error); process.exitCode = 1; }); });
process.once('SIGTERM', () => { void detener().catch((error) => { console.error(error); process.exitCode = 1; }); });
