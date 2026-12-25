# Arquitectura: radar-jc

Generado: 2026-12-25T04:17:03.308Z
Commit: No disponible
Dependencias: geoip-lite, grammy, node-cron, pg, quickchart-js, systeminformation, ua-parser-js

## Árbol de archivos
```text
├── .env.example (11L)
├── .gitignore (0L)
├── clientes.example.json (17L)
├── db.mjs (3L)
├── package.json (22L)
├── sistema.mjs (3L)
├── src/
│   ├── acciones.mjs (215L)
│   ├── config.mjs (72L)
│   ├── db.mjs (238L)
│   ├── graficas.mjs (87L)
│   ├── puente.mjs (164L)
│   ├── sistema.mjs (302L)
│   ├── visitas.mjs (178L)
│   └── voz.mjs (64L)
├── test/
│   └── radar.test.mjs (131L)
├── vigia.mjs (434L)
└── visitas.mjs (3L)
```

## Módulos
| Archivo | Rol | Líneas | Exports |
| --- | --- | ---: | --- |
| `db.mjs` | Archivo auxiliar | 3 | — |
| `sistema.mjs` | Archivo auxiliar | 3 | — |
| `src/acciones.mjs` | Módulo (4 exports) | 215 | ACCIONES_VOZ, OPCIONES_VOZ, clasificarVoz, ejecutarAccion |
| `src/config.mjs` | Módulo (1 exports) | 72 | cargarConfig |
| `src/db.mjs` | Módulo (20 exports) | 238 | initDb, listarDemos, asegurarDemo, toggleDemo |
| `src/graficas.mjs` | Módulo (3 exports) | 87 | crearConfiguracionesGraficas, generarGrafica, urlGrafica |
| `src/puente.mjs` | Módulo (4 exports) | 164 | validarToken, validarPayload, crearServidorPuente, iniciarPuente |
| `src/sistema.mjs` | Módulo (9 exports) | 302 | explicarCodigo, COMANDOS_SEGUROS, horaLima, topProcesos |
| `src/visitas.mjs` | Módulo (3 exports) | 178 | detectarPatronAtaque, parsearLinea, vigilarVisitas |
| `src/voz.mjs` | Módulo (1 exports) | 64 | procesarNotaVoz |
| `test/radar.test.mjs` | Archivo auxiliar | 131 | — |
| `vigia.mjs` | Archivo auxiliar | 434 | — |
| `visitas.mjs` | Archivo auxiliar | 3 | — |

## Flujo
```mermaid
flowchart LR
  %% Capas ordenadas de izquierda a derecha
  subgraph entrada["ENTRADA · Triggers / CLI / Rutas"]
    direction TB
    n_src_puente_mjs["puente.mjs · 164 líneas · Entrada"]
    n_test_radar_test_mjs["radar.test.mjs · 131 líneas · Entrada"]
    n_vigia_mjs["vigia.mjs · 434 líneas · Entrada"]
  end
  subgraph proceso["PROCESO · Lógica y Servicios"]
    direction TB
    n_sistema_mjs["sistema.mjs · 3 líneas · Lógica"]
    n_src_acciones_mjs["acciones.mjs · 215 líneas · Lógica"]
    n_src_graficas_mjs["graficas.mjs · 87 líneas · Lógica"]
    n_visitas_mjs["visitas.mjs · 3 líneas · Lógica"]
  end
  subgraph salida["SALIDA · Datos y Externos"]
    direction TB
    n_db_mjs["db.mjs · 3 líneas · Datos/API"]
    n_src_config_mjs["config.mjs · 72 líneas · Datos/API"]
    n_src_db_mjs["db.mjs · 238 líneas · Datos/API"]
    n_src_sistema_mjs["sistema.mjs · 302 líneas · Datos/API"]
    n_src_visitas_mjs["visitas.mjs · 178 líneas · Datos/API"]
    n_src_voz_mjs["voz.mjs · 64 líneas · Datos/API"]
  end
  n_src_acciones_mjs --> n_src_db_mjs
  n_src_acciones_mjs --> n_src_sistema_mjs
  n_src_graficas_mjs --> n_src_db_mjs
  n_src_acciones_mjs --> n_src_voz_mjs
  n_test_radar_test_mjs --> n_src_acciones_mjs
  n_test_radar_test_mjs --> n_src_graficas_mjs
  n_test_radar_test_mjs --> n_src_visitas_mjs
  n_vigia_mjs --> n_src_db_mjs
  n_vigia_mjs --> n_src_visitas_mjs
  n_vigia_mjs --> n_src_sistema_mjs
  n_vigia_mjs --> n_src_acciones_mjs
  n_vigia_mjs --> n_src_config_mjs
  n_vigia_mjs --> n_src_voz_mjs
  classDef entrada fill:#14532d,stroke:#4ade80,color:#f8fafc,stroke-width:2px
  classDef proceso fill:#4c1d95,stroke:#c4b5fd,color:#f8fafc,stroke-width:2px
  classDef salida fill:#0c4a6e,stroke:#38bdf8,color:#f8fafc,stroke-width:2px
  linkStyle default stroke:#94a3b8,stroke-width:1.5px
  class n_db_mjs salida
  class n_sistema_mjs proceso
  class n_src_acciones_mjs proceso
  class n_src_config_mjs salida
  class n_src_db_mjs salida
  class n_src_graficas_mjs proceso
  class n_src_puente_mjs entrada
  class n_src_sistema_mjs salida
  class n_src_visitas_mjs salida
  class n_src_voz_mjs salida
  class n_test_radar_test_mjs entrada
  class n_vigia_mjs entrada
  class n_visitas_mjs proceso
```
