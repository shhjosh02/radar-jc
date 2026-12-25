// === BLOQUE 1: Estilo común de las gráficas ===
import QuickChart from 'quickchart-js';
import { datosGrafica } from './db.mjs';

const FONDO = '#0f172a';
const TEXTO = '#e2e8f0';
const VERDE = '#10b981';
const AMBAR = '#f59e0b';
const ROJO = '#ef4444';

function opcionesBase() {
  return {
    responsive: true,
    plugins: {
      legend: { labels: { color: TEXTO } },
      title: { display: true, color: TEXTO, font: { size: 18 } },
    },
    scales: {
      x: { ticks: { color: TEXTO }, grid: { color: '#334155' } },
      y: { ticks: { color: TEXTO }, grid: { color: '#334155' } },
    },
  };
}

function configRanking(rows) {
  return { type: 'bar', data: { labels: rows.map((row) => row.nombre),
    datasets: [{ label: 'Visitas · 7 días', data: rows.map((row) => row.visitas), backgroundColor: VERDE }] },
  options: { ...opcionesBase(), indexAxis: 'y', plugins: { ...opcionesBase().plugins, title: { ...opcionesBase().plugins.title, text: 'Demos más visitadas · 7 días' } } } };
}

function configServidor(rows) {
  return { type: 'line', data: { labels: rows.map((row) => new Date(row.creado_en).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })),
    datasets: [
      { label: 'RAM %', data: rows.map((row) => row.ram_pct), borderColor: VERDE, backgroundColor: VERDE, tension: 0.25 },
      { label: 'CPU %', data: rows.map((row) => row.cpu_pct), borderColor: AMBAR, backgroundColor: AMBAR, tension: 0.25 },
    ] }, options: { ...opcionesBase(), plugins: { ...opcionesBase().plugins, title: { ...opcionesBase().plugins.title, text: 'RAM y CPU · 24 horas' } } } };
}

function configScorecard(rows) {
  const escarabajo = rows.find((row) => row.fuente === 'escarabajo');
  const centinela = rows.find((row) => row.fuente === 'centinela');
  const radar = rows.find((row) => row.fuente === 'radar');
  const seguridad = centinela?.grado || 'Sin dato';
  const escScore = Number(escarabajo?.puntaje) || 0;
  const gradeScore = ({ A: 100, B: 80, C: 60, D: 40, F: 0 })[seguridad] || 0;
  const sslDays = Number(radar?.resumen?.sslDias) || 0;
  return { type: 'bar', data: { labels: ['Escarabajo', `Centinela ${seguridad}`, 'SSL · días'],
    datasets: [{ label: 'Salud / días', data: [escScore, gradeScore, sslDays], backgroundColor: [VERDE, AMBAR, sslDays < 15 ? ROJO : VERDE] }] },
  options: { ...opcionesBase(), plugins: { ...opcionesBase().plugins, title: { ...opcionesBase().plugins.title, text: 'Calidad y seguridad' } } } };
}

function configAtaques(rows) {
  return { type: 'bar', data: { labels: rows.map((row) => row.tipo),
    datasets: [
      { label: 'Últimas 24 h', data: rows.map((row) => row.horas_24), backgroundColor: ROJO },
      { label: 'Últimos 7 días', data: rows.map((row) => row.total_7d), backgroundColor: AMBAR },
    ] }, options: { ...opcionesBase(), plugins: { ...opcionesBase().plugins, title: { ...opcionesBase().plugins.title, text: 'Intentos sospechosos · Nginx' } } } };
}

// === BLOQUE 2: Cuatro configuraciones y render PNG ===
export function crearConfiguracionesGraficas(datos = {}) {
  return [
    configRanking(datos.demos || []),
    configServidor(datos.servidor || []),
    configScorecard(datos.scorecard || []),
    configAtaques(datos.ataques || []),
  ].map((config) => ({ ...config, backgroundColor: FONDO }));
}

const TIPOS = ['demos', 'servidor', 'scorecard', 'ataques'];

export async function generarGrafica(tipo) {
  if (!TIPOS.includes(tipo)) throw new Error(`Gráfica desconocida: ${tipo}`);
  const conjunto = {};
  for (const grafica of TIPOS) conjunto[grafica] = grafica === tipo ? await datosGrafica(grafica) : [];
  const config = crearConfiguracionesGraficas(conjunto)[TIPOS.indexOf(tipo)];
  const chart = new QuickChart();
  chart.setConfig(config).setWidth(900).setHeight(500).setBackgroundColor(FONDO);
  return chart.toBinary();
}

export function urlGrafica(config) {
  const chart = new QuickChart();
  chart.setConfig(config).setWidth(900).setHeight(500).setBackgroundColor(FONDO);
  return chart.getUrl();
}
