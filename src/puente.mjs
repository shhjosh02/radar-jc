// === BLOQUE 1: Validaciones de acceso y reportes ===
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

const MAX_BYTES = 1_000_000;

export function validarToken(recibido, esperado) {
  if (typeof recibido !== 'string' || !recibido || typeof esperado !== 'string' || !esperado) return false;
  const hashRecibido = createHash('sha256').update(recibido).digest();
  const hashEsperado = createHash('sha256').update(esperado).digest();
  return timingSafeEqual(hashRecibido, hashEsperado) && recibido.length === esperado.length;
}

function esObjeto(valor) {
  return valor !== null && typeof valor === 'object' && !Array.isArray(valor);
}

function valorNumero(...valores) {
  const elegido = valores.find((valor) => Number.isFinite(Number(valor)));
  return elegido === undefined ? null : Number(elegido);
}

const VALIDADORES_REPORTE = {
  escarabajo: validarEscarabajo,
  centinela: validarCentinela,
};

export function validarPayload(fuente, payload) {
  const validar = VALIDADORES_REPORTE[fuente];
  if (!validar) return { valido: false, error: 'Fuente desconocida.' };
  if (!esObjeto(payload)) return { valido: false, error: 'El cuerpo debe ser un objeto JSON.' };
  return validar(payload);
}

function validarEscarabajo(payload) {
  const puntaje = valorNumero(payload.puntaje, payload.score, payload.salud, payload.health?.score);
  if (puntaje === null || puntaje < 0 || puntaje > 100) {
    return { valido: false, error: 'Escarabajo requiere puntaje, score o salud entre 0 y 100.' };
  }
  return resultadoValidado('escarabajo', payload, puntaje, null);
}

function validarCentinela(payload) {
  const grado = String(payload.grado || payload.grade || payload.result?.grade || '').toUpperCase();
  if (!/^[A-F]$/u.test(grado)) {
    return { valido: false, error: 'Centinela requiere grado A, B, C, D o F.' };
  }
  return resultadoValidado('centinela', payload, null, grado);
}

function resultadoValidado(fuente, payload, puntaje, grado) {
  return {
    valido: true,
    reporte: {
      fuente,
      objetivo: String(payload.objetivo || payload.target || payload.proyecto || 'proyecto').slice(0, 500),
      puntaje,
      grado: grado || null,
      resumen: payload,
    },
  };
}

function hayHallazgosGraves(payload) {
  const hallazgos = payload.hallazgos || payload.findings || payload.issues || [];
  if (!Array.isArray(hallazgos)) return false;
  return hallazgos.some((item) => /critical|high|cr[ií]tico|alto/i.test(
    String(item?.severidad || item?.severity || item?.nivel || ''),
  ));
}

function archivosExpuestos(payload) {
  const lista = payload.archivos_expuestos || payload.exposedFiles || payload.exposures;
  return Array.isArray(lista) ? lista.length > 0 : Boolean(lista);
}

function debeAlertar(fuente, payload, reporte) {
  if (fuente === 'escarabajo') return reporte.puntaje < 80 || hayHallazgosGraves(payload);
  return ['C', 'D', 'F'].includes(reporte.grado) || archivosExpuestos(payload);
}

// === BLOQUE 2: Recepción HTTP loopback ===
function responder(respuesta, status, datos) {
  respuesta.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  respuesta.end(JSON.stringify(datos));
}

async function leerJson(solicitud) {
  const partes = [];
  let tamano = 0;
  for await (const parte of solicitud) {
    tamano += parte.length;
    if (tamano > MAX_BYTES) throw Object.assign(new Error('El cuerpo supera 1 MB.'), { status: 413 });
    partes.push(parte);
  }
  try {
    return JSON.parse(Buffer.concat(partes).toString('utf8'));
  } catch {
    throw Object.assign(new Error('El cuerpo no contiene JSON válido.'), { status: 400 });
  }
}

function origenReporte(path) {
  if (path === '/api/reporte/escarabajo') return 'escarabajo';
  if (path === '/api/reporte/centinela') return 'centinela';
  return null;
}

async function atenderReporte(solicitud, respuesta, deps, fuente) {
  if (solicitud.method !== 'POST') {
    responder(respuesta, 405, { ok: false, error: 'Método no permitido.' });
    return;
  }
  const payload = await leerJson(solicitud);
  const validacion = validarPayload(fuente, payload);
  if (!validacion.valido) {
    responder(respuesta, 400, { ok: false, error: validacion.error });
    return;
  }
  await deps.guardarReporte(validacion.reporte);
  if (debeAlertar(fuente, payload, validacion.reporte)) {
    await deps.avisar(`🚨 Auditoría ${fuente}: ${validacion.reporte.objetivo}\n` +
      `Puntaje: ${validacion.reporte.puntaje ?? 'n/d'} · Grado: ${validacion.reporte.grado ?? 'n/d'}`);
  }
  responder(respuesta, 202, { ok: true, fuente, guardado: true });
}

export function crearServidorPuente({ token, guardarReporte, avisar }) {
  if (typeof guardarReporte !== 'function' || typeof avisar !== 'function') {
    throw new TypeError('El puente requiere guardarReporte() y avisar().');
  }
  return createServer(async (solicitud, respuesta) => {
    const ruta = new URL(solicitud.url, 'http://127.0.0.1').pathname;
    if (!validarToken(solicitud.headers['x-radar-token'], token)) {
      responder(respuesta, 401, { ok: false, error: 'No autorizado.' });
      return;
    }
    if (solicitud.method === 'GET' && ruta === '/health') {
      responder(respuesta, 200, { ok: true, service: 'radar-jc-v2' });
      return;
    }
    const fuente = origenReporte(ruta);
    if (!fuente) {
      responder(respuesta, 404, { ok: false, error: 'Ruta no encontrada.' });
      return;
    }
    try {
      await atenderReporte(solicitud, respuesta, { guardarReporte, avisar }, fuente);
    } catch (error) {
      responder(respuesta, error.status || 500, { ok: false, error: error.message });
    }
  });
}

export function iniciarPuente(deps) {
  const port = Number(deps.port || process.env.RADAR_INTERNAL_PORT || 3099);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('RADAR_INTERNAL_PORT debe estar entre 1 y 65535.');
  const server = crearServidorPuente(deps);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}
