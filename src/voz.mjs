// === BLOQUE 1: Descarga y transcripción de notas ===
import { InputFile } from 'grammy';
import { OPCIONES_VOZ, clasificarVoz, ejecutarAccion } from './acciones.mjs';

async function descargarAudio(ctx, token) {
  const archivo = await ctx.api.getFile(ctx.message.voice.file_id);
  if (!archivo.file_path) throw new Error('Telegram no entregó la ruta del audio.');
  const url = `https://api.telegram.org/file/bot${token}/${archivo.file_path}`;
  const respuesta = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!respuesta.ok) throw new Error(`Telegram no pudo descargar la nota (${respuesta.status}).`);
  const bytes = Buffer.from(await respuesta.arrayBuffer());
  if (!bytes.length || bytes.length > 25 * 1024 * 1024) throw new Error('La nota de voz está vacía o supera 25 MB.');
  return bytes;
}

async function transcribir(bytes, apiKey) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'audio/ogg' }), 'nota.ogg');
  form.append('model', 'whisper-large-v3-turbo');
  form.append('language', 'es');
  form.append('response_format', 'json');
  const respuesta = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(90_000),
  });
  if (!respuesta.ok) {
    const detalle = await respuesta.text();
    throw new Error(`Groq no pudo transcribir la nota (${respuesta.status}): ${detalle.slice(0, 300)}`);
  }
  const resultado = await respuesta.json();
  if (typeof resultado.text !== 'string' || !resultado.text.trim()) throw new Error('Groq devolvió una transcripción vacía.');
  return resultado.text.trim();
}

// === BLOQUE 2: Enrutamiento cerrado y respuesta en Telegram ===
function textoOpciones() {
  return `Acciones de voz válidas:\n• ${OPCIONES_VOZ.join('\n• ')}`;
}

async function enviarResultado(ctx, resultado) {
  if (resultado.imagen) {
    await ctx.replyWithPhoto(new InputFile(resultado.imagen, 'radar.png'), {
      caption: resultado.texto, reply_markup: resultado.teclado,
    });
    return;
  }
  await ctx.reply(resultado.texto, { reply_markup: resultado.teclado });
}

export async function procesarNotaVoz(ctx, { token, apiKey, deps }) {
  try {
    await ctx.reply('🎙️ Transcribiendo nota de voz...');
    if (!apiKey) throw new Error('La función de voz no está configurada; falta GROQ_API_KEY.');
    const audio = await descargarAudio(ctx, token);
    const transcripcion = await transcribir(audio, apiKey);
    await ctx.reply(`Entendí: “${transcripcion}”`);
    await resolverEntrada(ctx, transcripcion, deps);
  } catch (error) {
    await ctx.reply(`❌ No pude procesar la nota de voz: ${mensajeError(error)}`);
  }
}

// Recibe un texto normal y responde con la acción permitida o con las opciones válidas.
export async function procesarTexto(ctx, { texto, deps }) {
  try {
    await resolverEntrada(ctx, texto, deps);
  } catch (error) {
    await ctx.reply(`❌ No pude completar la solicitud: ${mensajeError(error)}`);
  }
}

// Recibe texto y dependencias; ejecuta solo la intención clasificada o explica opciones.
async function resolverEntrada(ctx, texto, deps) {
  const intencion = clasificarVoz(texto);
  if (!intencion) {
    await ctx.reply(`No reconocí una acción permitida.\n${textoOpciones()}`);
    return;
  }
  await enviarResultado(ctx, await ejecutarAccion(intencion.accion, texto, deps));
}

// Recibe cualquier error y devuelve un mensaje corto para el chat.
function mensajeError(error) {
  return (error instanceof Error ? error.message : String(error)).slice(0, 500);
}
