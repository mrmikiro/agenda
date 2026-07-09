# Agenda WhatsApp Assistant

Asistente de agenda por WhatsApp: maneja tu calendario con mensajes de texto y
notas de voz, y consúltalo en una web que se actualiza casi en tiempo real.

> "Agrégame una presentación el jueves a las 10 en Polanco" · "¿Qué tengo hoy?"
> · "Mueve la junta con Carlos al viernes a las 12" · "Cancela mi comida de
> mañana" · "Ponme recordatorio 30 minutos antes"

Arquitectura y decisiones técnicas: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
Despliegue en Google Cloud: [`infra/deploy.md`](infra/deploy.md).

## Estructura

```
server/   API + webhook de WhatsApp (Node 20, TypeScript, Express)
  src/core/       dominio, puertos y servicios (sin dependencias de proveedores)
  src/adapters/   WhatsApp Cloud API, Anthropic, Firestore, Google STT, Cloud Tasks
  src/api/        rutas HTTP (webhook, API web, SSE, interno)
web/      vista de agenda (React + Vite): hoy, próximos, detalle
infra/    notas de despliegue (Cloud Run, Firestore, Cloud Tasks, secretos)
```

## Desarrollo local

Requisitos: Node 20+.

```bash
npm install
npm run dev          # servidor en :8080 (adaptadores en memoria/consola)
npm run dev:web      # web en :5173 (proxy /api -> :8080)
npm test             # tests del núcleo (vitest)
```

Por defecto **no necesitas ninguna credencial**: mensajería por consola,
persistencia en memoria, transcripción mock y NLU por reglas (solo entiende
consultas básicas). Para probar el flujo completo de lenguaje natural exporta:

```bash
export ANTHROPIC_API_KEY=sk-ant-...
export NLU_PROVIDER=anthropic
```

Simula un mensaje entrante de WhatsApp:

```bash
curl -X POST localhost:8080/webhooks/whatsapp \
  -H 'Content-Type: application/json' \
  -d '{"entry":[{"changes":[{"value":{"messages":[{"from":"5215512345678","id":"m1","type":"text","text":{"body":"Agéndame una presentación el jueves a las 10 en Polanco sobre IA aplicada a ventas"}}]}}]}]}'
```

La respuesta del asistente se imprime en la consola del servidor, y la web
(`http://localhost:5173`, usando `5215512345678` como número) se actualiza sola.

## Configuración

Todas las opciones están en [`.env.example`](.env.example). Los adaptadores se
eligen por env vars:

| Variable | Opciones | Producción |
|---|---|---|
| `MESSAGING_PROVIDER` | `console` / `whatsapp` | `whatsapp` |
| `NLU_PROVIDER` | `rules` / `anthropic` | `anthropic` |
| `PERSISTENCE` | `memory` / `firestore` | `firestore` |
| `TRANSCRIBER` | `mock` / `google` | `google` |
| `SCHEDULER` | `memory` / `cloudtasks` | `cloudtasks` |

## Capacidades del MVP

- ✅ Webhook de WhatsApp (verificación + firma HMAC) con respuesta por texto
- ✅ Notas de voz: descarga del audio + transcripción (Google STT o mock)
- ✅ Crear, consultar, mover y cancelar eventos; bloquear tiempo
- ✅ Recordatorios ("30 minutos antes") vía Cloud Tasks
- ✅ Preguntas de seguimiento cuando falta información (estado conversacional)
- ✅ Desambiguación con lista numerada y confirmación antes de cancelar
- ✅ Web con eventos de hoy, próximos y detalle; actualización por SSE + polling
- ✅ Zona horaria del usuario en todo el flujo (almacenamiento en UTC)
