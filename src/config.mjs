// === BLOQUE 1: Valores seguros ===
import os from 'node:os';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const CLIENTES_DEFAULT = {
  servicio: {
    pm2Name: 'clara-demo-router',
    publicBaseUrl: 'https://jclabs-demos.duckdns.org',
    healthUrl: 'https://jclabs-demos.duckdns.org/beldent/',
    sslHost: 'jclabs-demos.duckdns.org',
    qrPath: path.join(os.homedir(), 'clara-demo-router/tmp/qr.png'),
    errorLog: path.join(os.homedir(), '.pm2/logs/clara-demo-router-error.log'),
    outLog: path.join(os.homedir(), '.pm2/logs/clara-demo-router-out.log'),
  },
  nginxAccessLog: '/var/log/nginx/access.log',
  ignoredIps: ['127.0.0.1', '::1'],
};

// === BLOQUE 2: Carga de archivos de entorno ===
function parseEnv(texto) {
  const env = {};
  for (const linea of texto.split(/\r?\n/u)) {
    const contenido = linea.trim();
    if (!contenido || contenido.startsWith('#')) continue;
    const separador = contenido.indexOf('=');
    if (separador < 1) continue;
    env[contenido.slice(0, separador).trim()] =
      contenido.slice(separador + 1).trim().replace(/^["']|["']$/gu, '');
  }
  return env;
}

async function leerEnv(ruta) {
  try {
    return parseEnv(await readFile(ruta, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error(`No se pudo leer el archivo de entorno ${ruta}: ${error.message}`);
  }
}

async function leerClientes(ruta) {
  try {
    return JSON.parse(await readFile(ruta, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error(`No se pudo leer la configuración de clientes ${ruta}: ${error.message}`);
  }
}

// === BLOQUE 3: Configuración consolidada ===
export async function cargarConfig({ envPath, clientesPath } = {}) {
  const archivoEnv = envPath || process.env.RADAR_ENV_PATH || path.join(os.homedir(), '.ops-monitor.env');
  const archivoClientes = clientesPath || process.env.RADAR_CLIENTES_PATH || path.join(RAIZ, 'clientes.json');
  const envArchivo = await leerEnv(archivoEnv);
  const env = { ...envArchivo, ...process.env };
  const clientes = await leerClientes(archivoClientes);
  const servicio = { ...CLIENTES_DEFAULT.servicio, ...(clientes.servicio || {}) };
  const config = {
    ...CLIENTES_DEFAULT,
    ...clientes,
    servicio,
    nginxAccessLog: clientes.nginxAccessLog || CLIENTES_DEFAULT.nginxAccessLog,
    ignoredIps: Array.isArray(clientes.ignoredIps) ? clientes.ignoredIps : CLIENTES_DEFAULT.ignoredIps,
  };
  return { env, config, envPath: archivoEnv, clientesPath: archivoClientes };
}
