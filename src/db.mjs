// === BLOQUE 1: Conexión y esquema ===
import pg from 'pg';

let pool;

export async function initDb(databaseUrl) {
  if (!databaseUrl) throw new Error('Falta RADAR_DATABASE_URL en ~/.ops-monitor.env');
  if (!pool) pool = new pg.Pool({ connectionString: databaseUrl, max: 5, idleTimeoutMillis: 30_000 });
  await pool.query(`
    CREATE TABLE IF NOT EXISTS demos (
      slug TEXT PRIMARY KEY, nombre TEXT NOT NULL, url TEXT NOT NULL,
      activo BOOLEAN NOT NULL DEFAULT true, creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS visitas_demo (
      id BIGSERIAL PRIMARY KEY, demo_slug TEXT NOT NULL REFERENCES demos(slug) ON DELETE CASCADE,
      tipo TEXT NOT NULL, dispositivo TEXT NOT NULL, ip TEXT NOT NULL, user_agent TEXT,
      creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE visitas_demo ADD COLUMN IF NOT EXISTS ciudad TEXT;
    ALTER TABLE visitas_demo ADD COLUMN IF NOT EXISTS pais TEXT;
    CREATE INDEX IF NOT EXISTS visitas_demo_slug_creado_idx ON visitas_demo (demo_slug, creado_en DESC);
    CREATE TABLE IF NOT EXISTS ips_ignoradas (
      ip TEXT PRIMARY KEY, motivo TEXT, creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS seguimientos (
      id BIGSERIAL PRIMARY KEY, cliente TEXT NOT NULL, nota TEXT NOT NULL,
      fecha_objetivo TIMESTAMPTZ, completado BOOLEAN NOT NULL DEFAULT false,
      creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS metricas_vps (
      id BIGSERIAL PRIMARY KEY, ram_pct INT NOT NULL, cpu_pct INT NOT NULL,
      disco_pct INT NOT NULL, creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS metricas_vps_creado_idx ON metricas_vps (creado_en DESC);
    CREATE TABLE IF NOT EXISTS reportes_auditoria (
      id BIGSERIAL PRIMARY KEY, fuente TEXT NOT NULL, objetivo TEXT NOT NULL,
      puntaje INT, grado TEXT, resumen JSONB NOT NULL DEFAULT '{}'::jsonb,
      creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS eventos_seguridad (
      id BIGSERIAL PRIMARY KEY, ip TEXT NOT NULL, ruta TEXT NOT NULL,
      tipo TEXT NOT NULL, creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS eventos_seguridad_creado_idx ON eventos_seguridad (creado_en DESC);
    INSERT INTO demos (slug, nombre, url) VALUES
      ('periodent', 'Perio Dent', 'https://jclabs-demos.duckdns.org/periodent/'),
      ('beldent', 'BelDent', 'https://jclabs-demos.duckdns.org/beldent/')
    ON CONFLICT (slug) DO NOTHING;
  `);
}

function db() {
  if (!pool) throw new Error('La base de datos no está inicializada; llama a initDb() primero');
  return pool;
}

// === BLOQUE 2: Demos y visitas ===
export async function listarDemos() {
  const { rows } = await db().query('SELECT slug, nombre, url, activo, creado_en FROM demos ORDER BY nombre, slug');
  return rows;
}

export async function asegurarDemo(slug, nombre) {
  const url = `https://jclabs-demos.duckdns.org/${encodeURIComponent(slug)}/`;
  const { rows } = await db().query(
    `INSERT INTO demos (slug, nombre, url) VALUES ($1, $2, $3)
     ON CONFLICT (slug) DO UPDATE SET nombre = COALESCE($4, demos.nombre)
     RETURNING slug, nombre, url, activo, creado_en`,
    [slug, nombre || slug, url, nombre || null],
  );
  return rows[0];
}

export async function toggleDemo(slug) {
  const { rows } = await db().query(
    'UPDATE demos SET activo = NOT activo WHERE slug = $1 RETURNING slug, nombre, url, activo, creado_en',
    [slug],
  );
  return rows[0] ?? null;
}

export async function desactivarDemo(slug) {
  const { rows } = await db().query(
    'UPDATE demos SET activo = false WHERE slug = $1 RETURNING slug, nombre, url, activo, creado_en',
    [slug],
  );
  return rows[0] ?? null;
}

export async function registrarVisita({ slug, tipo, dispositivo, ip, userAgent, ciudad, pais }) {
  const { rows } = await db().query(
    `INSERT INTO visitas_demo (demo_slug, tipo, dispositivo, ip, user_agent, ciudad, pais)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, creado_en`,
    [slug, tipo, dispositivo, ip, userAgent || null, ciudad || null, pais || null],
  );
  return rows[0];
}

export async function resumenTodasLasDemos() {
  const { rows } = await db().query(`
    SELECT d.slug, d.nombre, d.url, d.activo,
      COUNT(v.id) FILTER (WHERE v.tipo = 'web'
        AND (v.creado_en AT TIME ZONE 'America/Lima')::date =
            (NOW() AT TIME ZONE 'America/Lima')::date)::int AS visitas_web_hoy,
      COUNT(v.id) FILTER (WHERE v.tipo = 'web')::int AS visitas_web_total,
      COUNT(v.id) FILTER (WHERE v.tipo = 'whatsapp_preview')::int AS previews_whatsapp_total,
      MAX(v.creado_en) AS ultima_visita
    FROM demos d LEFT JOIN visitas_demo v ON v.demo_slug = d.slug
    GROUP BY d.slug ORDER BY d.nombre, d.slug
  `);
  return rows;
}

export async function detalleDemo(slug) {
  const { rows } = await db().query(`
    SELECT d.slug, d.nombre, d.url, d.activo,
      COUNT(v.id) FILTER (WHERE v.tipo = 'web')::int AS visitas_web_total,
      COUNT(v.id) FILTER (WHERE v.tipo = 'whatsapp_preview')::int AS previews_whatsapp_total,
      COUNT(v.id) FILTER (WHERE v.tipo = 'web'
        AND (v.creado_en AT TIME ZONE 'America/Lima')::date =
            (NOW() AT TIME ZONE 'America/Lima')::date)::int AS visitas_web_hoy
    FROM demos d LEFT JOIN visitas_demo v ON v.demo_slug = d.slug
    WHERE d.slug = $1 GROUP BY d.slug
  `, [slug]);
  if (!rows[0]) return null;
  const visitas = await db().query(`
    SELECT to_char(creado_en AT TIME ZONE 'America/Lima', 'DD/MM HH24:MI') AS hora,
      tipo, dispositivo, ip, ciudad, pais
    FROM visitas_demo WHERE demo_slug = $1 ORDER BY creado_en DESC LIMIT 10
  `, [slug]);
  return { ...rows[0], visitas: visitas.rows };
}

// === BLOQUE 3: CRM y seguridad ===
export async function obtenerIpsIgnoradas(baseIps = []) {
  const { rows } = await db().query('SELECT ip FROM ips_ignoradas');
  return new Set([...baseIps, ...rows.map((row) => row.ip)]);
}

export async function agregarIpIgnorada(ip, motivo) {
  const { rows } = await db().query(
    `INSERT INTO ips_ignoradas (ip, motivo) VALUES ($1, $2)
     ON CONFLICT (ip) DO UPDATE SET motivo = EXCLUDED.motivo RETURNING ip, motivo, creado_en`,
    [ip, motivo || null],
  );
  return rows[0];
}

export async function registrarAtaque({ ip, ruta, tipo }) {
  await db().query('INSERT INTO eventos_seguridad (ip, ruta, tipo) VALUES ($1, $2, $3)', [ip, ruta, tipo]);
}

export async function crearSeguimiento({ cliente, nota, fechaObjetivo }) {
  const { rows } = await db().query(
    `INSERT INTO seguimientos (cliente, nota, fecha_objetivo) VALUES ($1, $2, $3) RETURNING *`,
    [cliente, nota, fechaObjetivo || null],
  );
  return rows[0];
}

export async function listarSeguimientos({ pendientes = true, hoy = false } = {}) {
  const { rows } = await db().query(
    `SELECT * FROM seguimientos WHERE completado = $1
     AND ($2 = false OR (fecha_objetivo AT TIME ZONE 'America/Lima')::date <=
       (NOW() AT TIME ZONE 'America/Lima')::date)
     ORDER BY fecha_objetivo NULLS LAST, id`,
    [!pendientes, hoy],
  );
  return rows;
}

export async function completarSeguimiento(id) {
  const { rows } = await db().query('UPDATE seguimientos SET completado = true WHERE id = $1 RETURNING *', [id]);
  return rows[0] ?? null;
}

// === BLOQUE 4: Métricas, reportes y gráficas ===
export async function guardarMetrica({ ramPct, cpuPct, discoPct }) {
  await db().query('INSERT INTO metricas_vps (ram_pct, cpu_pct, disco_pct) VALUES ($1, $2, $3)', [ramPct, cpuPct, discoPct]);
  await db().query("DELETE FROM metricas_vps WHERE creado_en < NOW() - INTERVAL '7 days'");
}

export async function guardarReporte({ fuente, objetivo, puntaje, grado, resumen }) {
  const { rows } = await db().query(
    `INSERT INTO reportes_auditoria (fuente, objetivo, puntaje, grado, resumen)
     VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING *`,
    [fuente, objetivo, puntaje ?? null, grado ?? null, JSON.stringify(resumen)],
  );
  return rows[0];
}

export async function datosGrafica(tipo) {
  const consultas = {
    demos: `SELECT d.nombre, COUNT(v.id)::int AS visitas FROM demos d
      LEFT JOIN visitas_demo v ON v.demo_slug = d.slug AND v.creado_en >= NOW() - INTERVAL '7 days'
      WHERE d.activo = true GROUP BY d.slug ORDER BY visitas DESC LIMIT 10`,
    servidor: `SELECT creado_en, ram_pct, cpu_pct FROM metricas_vps
      WHERE creado_en >= NOW() - INTERVAL '24 hours' ORDER BY creado_en`,
    scorecard: `SELECT fuente, puntaje, grado, resumen, creado_en FROM (
      SELECT DISTINCT ON (fuente) fuente, puntaje, grado, resumen, creado_en
      FROM reportes_auditoria WHERE fuente IN ('escarabajo', 'centinela', 'radar')
      ORDER BY fuente, creado_en DESC
    ) AS ultimo ORDER BY creado_en DESC`,
    ataques: `SELECT tipo, COUNT(*) FILTER (WHERE creado_en >= NOW() - INTERVAL '24 hours')::int AS horas_24,
      COUNT(*)::int AS total_7d FROM eventos_seguridad
      WHERE creado_en >= NOW() - INTERVAL '7 days' GROUP BY tipo ORDER BY total_7d DESC`,
  };
  const consulta = consultas[tipo];
  if (!consulta) throw new Error(`Gráfica desconocida: ${tipo}`);
  const { rows } = await db().query(consulta);
  return rows;
}

export async function visitasDeHoy() {
  const { rows } = await db().query(`
    SELECT d.nombre, v.ip, v.dispositivo, v.ciudad, v.pais, v.creado_en
    FROM visitas_demo v JOIN demos d ON d.slug = v.demo_slug
    WHERE v.creado_en >= date_trunc('day', NOW() AT TIME ZONE 'America/Lima') AT TIME ZONE 'America/Lima'
    ORDER BY v.creado_en DESC
  `);
  return rows;
}

export async function conteoAtaques(horas = 24) {
  const { rows } = await db().query(
    'SELECT COUNT(*)::int AS cantidad FROM eventos_seguridad WHERE creado_en >= NOW() - $1::int * INTERVAL \'1 hour\'',
    [horas],
  );
  return rows[0].cantidad;
}

// === BLOQUE 5: Cierre del pool ===
export async function cerrarDb() {
  if (!pool) return;
  await pool.end();
  pool = undefined;
}
