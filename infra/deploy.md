# Despliegue en Google Cloud

## Recursos necesarios

```bash
PROJECT=tu-proyecto
REGION=us-central1

gcloud config set project $PROJECT

# APIs
gcloud services enable run.googleapis.com firestore.googleapis.com \
  cloudtasks.googleapis.com speech.googleapis.com secretmanager.googleapis.com \
  artifactregistry.googleapis.com cloudbuild.googleapis.com

# Firestore (modo nativo)
gcloud firestore databases create --location=$REGION

# Cola de recordatorios
gcloud tasks queues create reminders --location=$REGION
```

## Índice de Firestore

La consulta de eventos necesita un índice compuesto:

```bash
gcloud firestore indexes composite create \
  --collection-group=events \
  --field-config field-path=userId,order=ascending \
  --field-config field-path=status,order=ascending \
  --field-config field-path=start,order=ascending
```

## Secretos

```bash
for s in WHATSAPP_TOKEN WHATSAPP_APP_SECRET ANTHROPIC_API_KEY INTERNAL_TOKEN; do
  gcloud secrets create $s --replication-policy=automatic || true
done
# cargar valores: printf 'valor' | gcloud secrets versions add WHATSAPP_TOKEN --data-file=-
```

## Build + deploy a Cloud Run

```bash
gcloud run deploy agenda \
  --source . \
  --region $REGION \
  --allow-unauthenticated \
  --set-env-vars MESSAGING_PROVIDER=whatsapp,NLU_PROVIDER=anthropic,PERSISTENCE=firestore,TRANSCRIBER=google,SCHEDULER=cloudtasks \
  --set-env-vars GOOGLE_CLOUD_PROJECT=$PROJECT,CLOUD_TASKS_LOCATION=$REGION,CLOUD_TASKS_QUEUE=reminders \
  --set-env-vars WHATSAPP_PHONE_NUMBER_ID=...,WHATSAPP_VERIFY_TOKEN=... \
  --set-env-vars PUBLIC_URL=https://agenda-XXXX-uc.a.run.app \
  --set-secrets WHATSAPP_TOKEN=WHATSAPP_TOKEN:latest,WHATSAPP_APP_SECRET=WHATSAPP_APP_SECRET:latest \
  --set-secrets ANTHROPIC_API_KEY=ANTHROPIC_API_KEY:latest,INTERNAL_TOKEN=INTERNAL_TOKEN:latest
```

Nota: `PUBLIC_URL` se conoce tras el primer deploy; haz un segundo deploy (o
`gcloud run services update`) con la URL definitiva para que Cloud Tasks pueda
llamar de vuelta al endpoint de recordatorios.

## Webhook de WhatsApp

En Meta for Developers → tu app → WhatsApp → Configuration:

- Callback URL: `https://<PUBLIC_URL>/webhooks/whatsapp`
- Verify token: el mismo valor de `WHATSAPP_VERIFY_TOKEN`
- Suscribirse al campo `messages`
