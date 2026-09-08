/**
 * Corre los 10 casos de uso y los imprime como una conversacion legible.
 * Uso: npm run casos [-- <id>]   (por ejemplo `npm run casos -- 7`)
 */
import { CASOS, correrCaso, type Paso } from '../test/casos/casos.js';

const ESC = '\u001b';
const color = (codigo: string, texto: string) =>
  process.stdout.isTTY ? `${ESC}[${codigo}m${texto}${ESC}[0m` : texto;
const dim = (t: string) => color('2', t);
const bold = (t: string) => color('1', t);
const verde = (t: string) => color('32', t);
const rojo = (t: string) => color('31', t);

function imprimir(paso: Paso): void {
  const prefijo = paso.actor === 'usuario' ? '[usuario]  ' : paso.actor === 'asistente' ? '[asistente]' : '[sistema]  ';
  const [primera, ...resto] = paso.texto.split('\n');
  const pintar = (t: string) => (paso.actor === 'sistema' ? dim(t) : t);
  console.log(pintar(`   ${prefijo} ${primera}`));
  for (const linea of resto) console.log(pintar(`               ${linea}`));
}

const soloId = Number(process.argv[2]);
const seleccion = Number.isInteger(soloId) ? CASOS.filter((c) => c.id === soloId) : CASOS;

let fallidos = 0;
for (const caso of seleccion) {
  console.log(`\n${bold(`Caso ${caso.id}: ${caso.titulo}`)}\n   ${dim(caso.capacidad)}`);
  try {
    for (const paso of await correrCaso(caso)) imprimir(paso);
    console.log(`   ${verde('OK')}`);
  } catch (err) {
    fallidos++;
    console.log(`   ${rojo('FALLO')}: ${(err as Error).message}`);
  }
}

const total = seleccion.length;
console.log(
  `\n${bold('Resultado')}: ${total - fallidos}/${total} casos OK${fallidos ? rojo(` - ${fallidos} con fallos`) : ''}`,
);
process.exit(fallidos ? 1 : 0);
