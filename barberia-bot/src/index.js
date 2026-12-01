// Punto de entrada: abre la base de datos, conecta WhatsApp, activa los agentes y el panel.
import { entorno } from './config.js';
import { abrirBD, registrarEvento, negocio } from './db.js';
import { CanalWhatsApp } from './whatsapp/index.js';
import { crearConversacion } from './conversacion.js';
import { crearTareas } from './tareas.js';
import { crearServidor } from './web/server.js';

abrirBD();
const canal = new CanalWhatsApp(entorno.modoWhatsapp);
const conversacion = crearConversacion(canal);
const tareas = crearTareas(canal);
conversacion.tareas = tareas;
const app = crearServidor({ canal, conversacion, tareas });

app.listen(entorno.puerto, entorno.host, () => {
  const url = `http://${entorno.host === '0.0.0.0' ? 'localhost' : entorno.host}:${entorno.puerto}`;
  console.log(`\n💈 ${negocio().nombre} — panel abierto en ${url}`);
  console.log(`   WhatsApp: modo ${entorno.modoWhatsapp} | Asistente: ${entorno.hayIA && entorno.asistente !== 'guiado' ? `con IA (${entorno.modelo})` : 'guiado (sin IA)'}\n`);
});

tareas.iniciar();
canal.iniciar().catch((e) => {
  registrarEvento('whatsapp_error', `No se pudo iniciar WhatsApp: ${e.message}`);
  canal.estado.detalle = `Error al iniciar: ${e.message}`;
});

async function apagar() {
  console.log('\nCerrando...');
  tareas.detener();
  await canal.cerrar();
  process.exit(0);
}
process.on('SIGINT', apagar);
process.on('SIGTERM', apagar);
process.on('unhandledRejection', (e) => registrarEvento('error', e?.message || String(e)));
