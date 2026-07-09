import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { buildContainer } from './container.js';

const config = loadConfig();
const container = buildContainer(config);
const app = buildApp(container);

app.listen(config.port, () => {
  console.log(`Agenda WhatsApp Assistant escuchando en :${config.port}`);
  console.log(
    `Adaptadores -> mensajería: ${config.messagingProvider} · nlu: ${config.nluProvider} · persistencia: ${config.persistence} · voz: ${config.transcriber} · recordatorios: ${config.scheduler}`,
  );
});
