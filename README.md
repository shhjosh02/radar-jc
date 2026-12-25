# RADAR JC v2

Centro de mando operativo en Telegram construido en Node.js (ESM) por **JC Labs (Estudio Independiente de Software)** para monitorear infraestructura Linux/VPS, bots, métricas y reportes de seguridad desde un solo canal.

## Capacidades principales

- **Menú jerárquico interactivo (`/menu`):** navegación por botones para infraestructura, demos/CRM, gráficas oscuras y seguridad.
- **Control por voz y texto natural:** 20 acciones ejecutables tanto por texto como por notas de voz transcritas con Whisper vía API de Groq.
- **Telemetría y gráficas oscuras:** consumo de RAM/CPU en tiempo real (`systeminformation`), análisis de tráfico y tarjetas de estado (`quickchart-js`).
- **Puente HTTP interno en loopback (`127.0.0.1:3099`):** recibe reportes JSON autenticados por token (`x-radar-token`) desde herramientas CLI externas como **Escarabajo** y **Centinela-Web**, disparando alertas automáticas ante hallazgos graves.

## Configuración segura

1. Copia los archivos de ejemplo sin subir credenciales reales al repositorio:

    cp .env.example .env
    cp clientes.example.json clientes.json

2. Configura tus variables (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `RADAR_DATABASE_URL`, `RADAR_INTERNAL_PORT`, `RADAR_INTERNAL_TOKEN`, `GROQ_API_KEY`).
3. Instala dependencias de producción y ejecuta:

    npm install --omit=dev
    node vigia.mjs

## Pruebas

    node --test

Verificado con pruebas unitarias y 100/100 en Escarabajo v3.2.0.
