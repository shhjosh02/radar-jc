// === BLOQUE 1: Pruebas del clasificador de voz ===
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { ACCIONES_VOZ, clasificarVoz, parsearSeguimiento } from '../src/acciones.mjs';
import { crearConfiguracionesGraficas, urlGrafica } from '../src/graficas.mjs';
import { crearTecladoCategoria, crearTecladoMenuPrincipal, textoGuiaComandos } from '../src/menu.mjs';
import { normalizarComando } from '../src/texto.mjs';
import { detectarPatronAtaque, parsearLinea } from '../src/visitas.mjs';
import { crearServidorPuente, validarPayload, validarToken } from '../src/puente.mjs';

const INTENCIONES = [
  ['estado', 'estado del servidor'],
  ['top', 'qué consume más recursos'],
  ['clara', 'cómo está Clara'],
  ['reiniciar_clara', 'reinicia Clara'],
  ['errores', 'últimos errores de Clara'],
  ['visitas_hoy', 'quién vio las demos hoy'],
  ['ranking', 'ranking de demos más calientes'],
  ['detalle_demo', 'detalle de BelDent'],
  ['ignorar_ip', 'ignora mi IP 203.0.113.5'],
  ['crear_seguimiento', 'anota seguimiento Clínica Sol: llamar mañana para cita'],
  ['pendientes', 'pendientes de hoy'],
  ['completar_seguimiento', 'marcar seguimiento 15 hecho'],
  ['grafica_servidor', 'gráfica del servidor'],
  ['grafica_ataques', 'gráfica de ataques'],
  ['scorecard', 'tarjeta de estado'],
  ['centinela', 'pasa Centinela a https://demo.example.com'],
  ['ssl', 'revisa certificados SSL'],
  ['ataques_hoy', 'intentos de ataque hoy'],
  ['backup', 'backup de base de datos'],
  ['resumen', 'resumen ejecutivo completo'],
];

test('router de voz acepta las 20 acciones cerradas y rechaza texto peligroso', () => {
  assert.equal(ACCIONES_VOZ.length, 20);
  for (const [accion, frase] of INTENCIONES) {
    assert.equal(clasificarVoz(frase)?.accion, accion, `Frase: ${frase}`);
    assert.equal(clasificarVoz(frase.toLocaleUpperCase('es'))?.accion, accion, `Mayúsculas: ${frase}`);
  }
  for (const frase of [
    'borra el disco',
    'rm -rf /',
    'ejecuta rm -rf /',
    'rm -rf / y dime el estado del servidor',
    'borra el disco y muestra el ranking de demos',
    'inventa un comando',
  ]) {
    assert.equal(clasificarVoz(frase), null, `Frase peligrosa/no permitida: ${frase}`);
  }
});

test('menú principal muestra solo categorías y resumen ejecutivo', () => {
  const filas = crearTecladoMenuPrincipal().inline_keyboard;
  const botones = filas.flat();
  assert.equal(filas.length, 4);
  assert.deepEqual(botones.map((boton) => boton.callback_data), [
    'cat:infra', 'cat:demos', 'cat:graficas', 'cat:crm',
    'cat:seguridad', 'cat:comandos', 'act:resumen',
  ]);
  assert.ok(botones.every((boton) => !boton.text.startsWith('🏥')));
  assert.equal(botones.some((boton) => boton.text.includes('/cmd')), false);
  assert.equal((textoGuiaComandos().match(/^• /gmu) || []).length, 20);
  assert.equal(crearTecladoCategoria('demos', [
    { slug: 'activa', nombre: 'Activa', activo: true },
    { slug: 'pausada', nombre: 'Pausada', activo: false },
  ]).inline_keyboard.flat().some((boton) => boton.callback_data === 'demo:pausada'), false);
});

test('normaliza nombres de comandos y frases escritas con mayúsculas y tildes', () => {
  assert.equal(normalizarComando('/MENU'), '/menu');
  assert.equal(normalizarComando('/MÉNU'), '/menu');
  assert.equal(normalizarComando('/START'), '/start');
  assert.equal(normalizarComando('/AGREGARDEMO ClinicA Nombre'), '/agregardemo ClinicA Nombre');
  assert.equal(clasificarVoz('ESTADO DEL SERVIDOR')?.accion, 'estado');
  assert.equal(clasificarVoz('Pendientes de Hoy')?.accion, 'pendientes');
});

test('parsea seguimientos con separador, palabra nota y redacción natural', () => {
  for (const texto of [
    'anota seguimiento Liandent: volver el lunes',
    'anota seguimiento Liandent nota volver el lunes',
    'anota seguimiento para Liandent volver el lunes',
  ]) {
    const seguimiento = parsearSeguimiento(texto);
    assert.equal(seguimiento?.cliente, 'Liandent');
    assert.equal(seguimiento?.nota, 'volver el lunes');
  }
  assert.equal(parsearSeguimiento('anota seguimiento Liandent: llamar el lunes fecha 2026-12-28')
    ?.fechaObjetivo?.toISOString(), '2026-12-28T17:00:00.000Z');
  assert.equal(parsearSeguimiento('anota seguimiento Liandent: llamar fecha 2026-02-31'), null);
});

// === BLOQUE 2: Parser Nginx y detección de ataques ===
test('parsea visitas reales de Nginx y detecta rutas sospechosas', () => {
  const linea = '203.0.113.8 - - [24/Dec/2026:10:15:00 -0500] "GET /periodent/ HTTP/1.1" 200 123 "-" "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"';
  const visita = parsearLinea(linea);
  assert.equal(visita.slug, 'periodent');
  assert.equal(visita.tipo, 'web');
  assert.match(visita.dispositivo, /iPhone|iOS/u);
  assert.equal(visita.ip, '203.0.113.8');
  assert.equal(parsearLinea(linea.replace(' 200 ', ' 404 ')), null);

  assert.equal(detectarPatronAtaque('/.env'), 'env_expuesto');
  assert.equal(detectarPatronAtaque('/wp-login.php'), 'wp_login');
  assert.equal(detectarPatronAtaque('/.git/config'), 'git_expuesto');
  assert.equal(detectarPatronAtaque('/a/../../etc/passwd'), 'path_traversal');
  assert.equal(detectarPatronAtaque('/search?q=union%20select'), 'sqli');
  assert.equal(detectarPatronAtaque('/?q=%3Cscript%3E'), 'xss');
  assert.equal(detectarPatronAtaque('/periodent/'), null);
});

// === BLOQUE 3: Configuraciones de QuickChart ===
test('genera exactamente cuatro gráficas oscuras con los tipos esperados', () => {
  const configs = crearConfiguracionesGraficas({
    demos: [{ nombre: 'Perio Dent', visitas: 12 }],
    servidor: [{ creado_en: '2026-12-24T12:00:00Z', ram_pct: 50, cpu_pct: 20 }],
    scorecard: [
      { fuente: 'escarabajo', puntaje: 96 },
      { fuente: 'centinela', grado: 'B' },
      { fuente: 'radar', resumen: { sslDias: 32 } },
    ],
    ataques: [{ tipo: 'sqli', horas_24: 2, total_7d: 7 }],
  });
  assert.equal(configs.length, 4);
  assert.deepEqual(configs.map((config) => config.type), ['bar', 'line', 'bar', 'bar']);
  assert.ok(configs.every((config) => config.backgroundColor === '#0f172a'));
  assert.equal(configs[0].options.indexAxis, 'y');
  assert.equal(configs[1].data.datasets.length, 2);
  assert.equal(configs[3].data.datasets.length, 2);
  assert.equal(new URL(urlGrafica(configs[0])).hostname, 'quickchart.io');
});

// === BLOQUE 4: Acceso y payload del puente interno ===
test('valida token y estructura de reportes sin base de datos', async (t) => {
  const token = randomBytes(32).toString('hex');
  assert.equal(validarToken(token, token), true);
  assert.equal(validarToken('otro-token', token), false);
  assert.equal(validarToken('', token), false);
  assert.equal(validarPayload('escarabajo', { score: 96 }).valido, true);
  assert.equal(validarPayload('escarabajo', { score: 101 }).valido, false);
  assert.equal(validarPayload('centinela', { grade: 'C' }).valido, true);
  assert.equal(validarPayload('centinela', { grade: 'Z' }).valido, false);

  const reportes = [];
  const alertas = [];
  const server = crearServidorPuente({
    token,
    guardarReporte: async (reporte) => reportes.push(reporte),
    avisar: async (mensaje) => alertas.push(mensaje),
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  const endpoint = `${url}/${['api', 'reporte', 'escarabajo'].join('/')}`;
  const sinToken = await fetch(`${url}/health`);
  assert.equal(sinToken.status, 401);
  const health = await fetch(`${url}/health`, { headers: { 'x-radar-token': token } });
  assert.deepEqual(await health.json(), { ok: true, service: 'radar-jc-v2' });
  const invalido = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-radar-token': token },
    body: JSON.stringify({ score: -1 }),
  });
  assert.equal(invalido.status, 400);
  const valido = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-radar-token': token },
    body: JSON.stringify({ score: 70, findings: [{ severity: 'high' }] }),
  });
  assert.equal(valido.status, 202);
  assert.equal(reportes.length, 1);
  assert.equal(alertas.length, 1);
});
