// Orquestador de conversaciones: recibe cada WhatsApp, lo guarda, agrupa mensajes seguidos,
// llama al agente recepcionista, envía la respuesta y luego pide al agente de memoria que
// actualice la ficha del cliente.
import {
  crearOObtenerCliente, guardarMensaje, negocio, actualizarCliente, clientePorId, registrarEvento,
  normalizarTelefono, bd,
} from './db.js';
import { entorno } from './config.js';
import { responder } from './agents/recepcionista.js';
import { responderGuiado } from './agents/guiado.js';
import { actualizarMemoria } from './agents/memoria.js';
import { manejarConfirmacion, procesarMensajeDueno } from './respuestas.js';
import { describirError } from './agents/claude.js';

const temporizadores = new Map(); // agrupar mensajes seguidos por cliente
const temporizadoresMemoria = new Map();
const candados = new Map(); // una respuesta a la vez por cliente

function enSerie(clave, fn) {
  const anterior = candados.get(clave) || Promise.resolve();
  const siguiente = anterior.then(fn, fn);
  candados.set(clave, siguiente.catch(() => {}));
  return siguiente;
}

export function botPausado(cliente) {
  return cliente.bot_pausado_hasta && new Date(cliente.bot_pausado_hasta) > new Date();
}

export function crearConversacion(canal) {
  async function enviarYGuardar(clienteId, telefono, texto, rol = 'bot') {
    const waId = await canal.enviar(telefono, texto);
    guardarMensaje(clienteId, rol, texto, waId);
    return waId;
  }

  async function avisarDueno(texto) {
    const cfg = negocio();
    if (!cfg.telefono_dueno) return;
    try {
      await canal.enviar(normalizarTelefono(cfg.telefono_dueno), texto);
    } catch (e) {
      registrarEvento('aviso_dueno_error', e.message);
    }
  }

  function programarMemoria(clienteId, inmediato = false) {
    clearTimeout(temporizadoresMemoria.get(clienteId));
    temporizadoresMemoria.set(clienteId, setTimeout(() => {
      temporizadoresMemoria.delete(clienteId);
      enSerie(`mem-${clienteId}`, () => actualizarMemoria(clienteId))
        .catch((e) => registrarEvento('memoria_error', describirError(e)));
    }, inmediato ? 1000 : 3 * 60_000));
  }

  /** Texto de los mensajes del cliente que aún no tienen respuesta. */
  function textoPendiente(clienteId) {
    const ultimoNoCliente = bd().prepare(`SELECT MAX(id) AS id FROM mensajes WHERE cliente_id = ? AND rol != 'cliente'`).get(clienteId)?.id || 0;
    return bd().prepare(`SELECT texto FROM mensajes WHERE cliente_id = ? AND rol = 'cliente' AND id > ? ORDER BY id`)
      .all(clienteId, ultimoNoCliente).map((m) => m.texto).join('\n');
  }

  let ultimoAvisoFalloIA = 0;

  async function procesar(clienteId) {
    const cliente = clientePorId(clienteId);
    if (botPausado(cliente)) return;
    const pendiente = textoPendiente(clienteId);
    if (!pendiente) return;

    const usarIA = entorno.hayIA && entorno.asistente !== 'guiado';
    let r = manejarConfirmacion(clienteId, pendiente);
    if (!r && usarIA) {
      try {
        r = await responder(clienteId);
      } catch (e) {
        // Si la IA falla (sin saldo, sin internet, clave vencida...), contesta el asistente guiado.
        const detalle = describirError(e);
        registrarEvento('recepcionista_error', `cliente ${clienteId}: ${detalle} -> se usa el asistente guiado`);
        if (Date.now() - ultimoAvisoFalloIA > 6 * 3600_000) {
          ultimoAvisoFalloIA = Date.now();
          await avisarDueno(`⚠️ La IA no está respondiendo (${detalle}). El asistente sigue atendiendo en modo guiado (menús).`);
        }
      }
    }
    if (!r) r = responderGuiado(clienteId, pendiente);

    if (r.texto) await enviarYGuardar(clienteId, cliente.telefono, r.texto);
    for (const aviso of r.avisosDueno) await avisarDueno(aviso);
    if (r.pasarAHumano) {
      const horas = Number(negocio().pausa_bot_horas || 6);
      actualizarCliente(clienteId, { bot_pausado_hasta: new Date(Date.now() + horas * 3600_000).toISOString() });
      registrarEvento('pasado_a_humano', `cliente ${clienteId}: ${r.pasarAHumano}`);
      await avisarDueno(`🙋 ${cliente.nombre || cliente.nombre_perfil || cliente.telefono} (+${cliente.telefono}) necesita atención personal: ${r.pasarAHumano}. El asistente queda en pausa con este cliente ${horas} h.`);
    }
    if (usarIA) programarMemoria(clienteId, r.huboReserva);
  }

  const api = { enviarYGuardar, avisarDueno, programarMemoria, tareas: null };

  /** Mensajes del dueño: comandos (agenda, corte sin cita, respuesta al cierre). */
  async function atenderDueno(texto, telefonoRespuesta) {
    const respuesta = procesarMensajeDueno(texto, { reenviarCierre: () => api.tareas?.enviarCierreDia() });
    if (respuesta) await canal.enviar(telefonoRespuesta, respuesta);
    return Boolean(respuesta) || /^cierre$/i.test(texto.trim());
  }

  canal.on('mensaje', async ({ telefono, nombrePerfil, texto, waId }) => {
    try {
      const cfg = negocio();
      if (cfg.telefono_dueno && normalizarTelefono(telefono) === normalizarTelefono(cfg.telefono_dueno)) {
        if (await atenderDueno(texto, normalizarTelefono(telefono))) return;
      }
      const cliente = crearOObtenerCliente(telefono, { nombre_perfil: nombrePerfil || undefined });
      guardarMensaje(cliente.id, 'cliente', texto, waId);
      if (botPausado(cliente)) return;
      clearTimeout(temporizadores.get(cliente.id));
      temporizadores.set(cliente.id, setTimeout(() => {
        temporizadores.delete(cliente.id);
        enSerie(cliente.id, () => procesar(cliente.id)).catch((e) => registrarEvento('conversacion_error', e.message));
      }, entorno.esperaAgruparSeg * 1000));
    } catch (e) {
      registrarEvento('conversacion_error', e.message);
    }
  });

  // Si el dueño responde a mano desde el celular, el bot se hace a un lado con ese cliente.
  canal.on('mensaje_propio', ({ telefono, texto, waId }) => {
    try {
      const cliente = crearOObtenerCliente(telefono);
      guardarMensaje(cliente.id, 'barbero', texto, waId);
      const horas = Number(negocio().pausa_bot_horas || 6);
      actualizarCliente(cliente.id, { bot_pausado_hasta: new Date(Date.now() + horas * 3600_000).toISOString() });
      programarMemoria(cliente.id);
    } catch (e) {
      registrarEvento('conversacion_error', e.message);
    }
  });

  // El dueño se escribe a sí mismo (cuando el WhatsApp del negocio es su propio número).
  canal.on('mensaje_dueno', async ({ telefono, texto }) => {
    try { await atenderDueno(texto, telefono); } catch (e) { registrarEvento('conversacion_error', e.message); }
  });

  return api;
}
