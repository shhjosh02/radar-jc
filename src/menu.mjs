// === BLOQUE 1: Menú principal ===
import { InlineKeyboard } from 'grammy';

// Recibe una lista vacía y devuelve el teclado principal, sin clínicas.
export function crearTecladoMenuPrincipal() {
  return new InlineKeyboard()
    .text('🖥️ Infra & Clara', 'cat:infra')
    .text('🔥 Demos & Clínicas', 'cat:demos')
    .row()
    .text('📊 Gráficas', 'cat:graficas')
    .text('📋 CRM Seguimientos', 'cat:crm')
    .row()
    .text('🛡️ Seguridad & SSL', 'cat:seguridad')
    .text('🎙️ Comandos Voz/Texto', 'cat:comandos')
    .row()
    .text('⚡ Resumen Ejecutivo', 'act:resumen');
}

// === BLOQUE 2: Teclados de categorías ===
// Recibe nada y devuelve los botones de infraestructura y Clara.
function tecladoInfra() {
  return new InlineKeyboard()
    .text('📊 Estado VPS + Clara', 'act:estado')
    .text('🔥 Top 5 Procesos', 'act:top')
    .row()
    .text('🤖 Estado Clara', 'act:clara')
    .text('📄 Últimos Errores', 'act:errores')
    .row()
    .text('📷 QR Clara', 'clara:qr')
    .text('🔄 Reiniciar Clara', 'clara:ask_restart')
    .row()
    .text('💾 Backup PostgreSQL', 'act:backup')
    .text('⬅️ Menú principal', 'menu');
}

// Recibe demos activas y devuelve sus botones en pares.
function tecladoDemos(demos) {
  const teclado = new InlineKeyboard()
    .text('👀 Visitas de Hoy', 'act:visitas_hoy')
    .text('🏆 Gráfica Ranking', 'act:ranking')
    .row();
  for (let indice = 0; indice < demos.length; indice += 2) {
    teclado.text(`🏥 ${demos[indice].nombre}`, `demo:${demos[indice].slug}`);
    if (demos[indice + 1]) {
      teclado.text(`🏥 ${demos[indice + 1].nombre}`, `demo:${demos[indice + 1].slug}`);
    }
    teclado.row();
  }
  return teclado.text('⬅️ Menú principal', 'menu');
}

// Recibe nada y devuelve los botones de gráficas y el regreso al menú.
function tecladoGraficas() {
  return new InlineKeyboard()
    .text('📈 RAM y CPU (24h)', 'act:grafica_servidor')
    .text('🏆 Ranking Demos', 'act:ranking')
    .row()
    .text('🛡️ Gráfica Ataques', 'act:grafica_ataques')
    .text('🎯 Tarjeta Estado', 'act:scorecard')
    .row()
    .text('⬅️ Menú principal', 'menu');
}

// Recibe nada y devuelve los botones de CRM y el regreso al menú.
function tecladoCrm() {
  return new InlineKeyboard()
    .text('📌 Pendientes de Hoy', 'act:pendientes')
    .text('➕ Cómo anotar seguimiento', 'ayuda:crm')
    .row()
    .text('⬅️ Menú principal', 'menu');
}

// Recibe nada y devuelve los botones de seguridad y el regreso al menú.
function tecladoSeguridad() {
  return new InlineKeyboard()
    .text('🔒 Certificados SSL', 'act:ssl')
    .text('🚨 Ataques Hoy (24h)', 'act:ataques_hoy')
    .row()
    .text('🛡️ Cómo pasar Centinela', 'ayuda:centinela')
    .text('⬅️ Menú principal', 'menu');
}

// Recibe nada y devuelve el botón común de regreso al menú principal.
function tecladoVolverMenu() {
  return new InlineKeyboard().text('⬅️ Menú principal', 'menu');
}

// Recibe una categoría y demos disponibles; devuelve el teclado de esa sección.
export function crearTecladoCategoria(categoria, demos = []) {
  const teclados = {
    infra: tecladoInfra,
    demos: () => tecladoDemos(demos.filter((demo) => demo.activo)),
    graficas: tecladoGraficas,
    crm: tecladoCrm,
    seguridad: tecladoSeguridad,
    comandos: tecladoVolverMenu,
  };
  return teclados[categoria]?.() ?? crearTecladoMenuPrincipal();
}

// === BLOQUE 3: Guía de comandos y textos de ayuda ===
const GRUPOS_COMANDOS = [
  ['Infra / Clara', [
    'Estado del servidor', 'Qué consume más recursos', 'Cómo está Clara',
    'Reinicia Clara', 'Últimos errores de Clara',
  ]],
  ['Demos / CRM', [
    'Quién vio las demos hoy', 'Detalle de [demo]', 'Ignora mi IP [IP]',
    'Anota seguimiento [cliente]: [nota]', 'Pendientes de hoy',
    'Marcar seguimiento [ID] hecho',
  ]],
  ['Gráficas', [
    'Ranking de demos más calientes', 'Gráfica del servidor',
    'Gráfica de ataques', 'Tarjeta de estado',
  ]],
  ['Seguridad / Ops', [
    'Pasa Centinela a [URL]', 'Revisa certificados SSL',
    'Intentos de ataque hoy', 'Backup de base de datos',
    'Resumen ejecutivo completo',
  ]],
];

// Recibe nada y devuelve las veinte frases de la lista blanca agrupadas.
export function textoGuiaComandos() {
  const grupos = GRUPOS_COMANDOS.map(([titulo, comandos]) =>
    `${titulo}\n${comandos.map((comando) => `• ${comando}`).join('\n')}`);
  return [
    '🎙️ COMANDOS DE VOZ Y TEXTO',
    'Las mismas frases funcionan como nota de voz o texto normal, con mayúsculas o minúsculas.',
    ...grupos,
  ].join('\n\n');
}

// Recibe una categoría y el texto de demos opcional; devuelve el encabezado informativo.
export function textoCategoria(categoria, resumenDemos = '') {
  const titulos = {
    infra: '🖥️ Infra & Clara',
    demos: '🔥 Demos & Clínicas',
    graficas: '📊 Gráficas',
    crm: '📋 CRM Seguimientos',
    seguridad: '🛡️ Seguridad & SSL',
    comandos: textoGuiaComandos(),
  };
  if (categoria === 'demos') return resumenDemos;
  return titulos[categoria] || 'RADAR JC';
}

// Recibe una demo y devuelve los botones para actualizar o regresar a la lista.
export function crearTecladoDetalleDemo(slug) {
  return new InlineKeyboard()
    .text('🔄 Actualizar', `demo:${slug}`)
    .text('⬅️ Volver a Demos', 'cat:demos');
}

// Expone el teclado común para volver desde cualquier mensaje de ayuda.
export { tecladoVolverMenu as crearTecladoAyuda };
