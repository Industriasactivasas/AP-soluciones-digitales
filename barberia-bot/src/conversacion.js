// Orquestador de conversaciones: recibe cada WhatsApp, lo guarda, agrupa mensajes seguidos,
// llama al agente recepcionista, envía la respuesta y luego pide al agente de memoria que
// actualice la ficha del cliente.
import {
  crearOObtenerCliente, guardarMensaje, negocio, actualizarCliente, clientePorId, registrarEvento,
  normalizarTelefono, bd,
} from './db.js';
import { entorno } from './config.js';
import { responder } from './agents/recepcionista.js';
import { actualizarMemoria } from './agents/memoria.js';
import { textoAgenda } from './agents/agenda-diaria.js';
import { describirError } from './agents/claude.js';
import { ahora, sumarDias } from './tiempo.js';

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

  async function procesar(clienteId) {
    const cliente = clientePorId(clienteId);
    if (botPausado(cliente)) return;
    if (!entorno.hayIA) {
      // Sin IA: responde el mensaje de bienvenida (máximo uno cada 12 h) y avisa al dueño.
      const cfg = negocio();
      const reciente = bd().prepare(`SELECT 1 FROM mensajes WHERE cliente_id = ? AND rol = 'bot'
        AND fecha > ?`).get(clienteId, new Date(Date.now() - 12 * 3600_000).toISOString());
      if (!reciente) {
        await enviarYGuardar(clienteId, cliente.telefono, cfg.mensaje_sin_ia);
        await avisarDueno(`💬 Nuevo mensaje de ${cliente.nombre || cliente.nombre_perfil || cliente.telefono} (la IA no está configurada).`);
      }
      return;
    }
    let r;
    try {
      r = await responder(clienteId);
    } catch (e) {
      const detalle = describirError(e);
      registrarEvento('recepcionista_error', `cliente ${clienteId}: ${detalle}`);
      actualizarCliente(clienteId, { bot_pausado_hasta: new Date(Date.now() + 3600_000).toISOString() });
      await enviarYGuardar(clienteId, cliente.telefono, negocio().mensaje_sin_ia);
      await avisarDueno(`⚠️ El asistente no pudo responder a ${cliente.nombre || cliente.telefono} (${detalle}). Atiéndelo directamente por favor.`);
      return;
    }
    if (r.texto) await enviarYGuardar(clienteId, cliente.telefono, r.texto);
    for (const aviso of r.avisosDueno) await avisarDueno(aviso);
    if (r.pasarAHumano) {
      const horas = Number(negocio().pausa_bot_horas || 6);
      actualizarCliente(clienteId, { bot_pausado_hasta: new Date(Date.now() + horas * 3600_000).toISOString() });
      registrarEvento('pasado_a_humano', `cliente ${clienteId}: ${r.pasarAHumano}`);
      await avisarDueno(`🙋 ${cliente.nombre || cliente.nombre_perfil || cliente.telefono} (+${cliente.telefono}) necesita atención personal: ${r.pasarAHumano}. El asistente queda en pausa con este cliente ${horas} h.`);
    }
    programarMemoria(clienteId, r.huboReserva);
  }

  async function comandoDueno(texto) {
    const t = texto.trim().toLowerCase();
    if (!t.startsWith('agenda')) return false;
    const cfg = negocio();
    const hoy = ahora(cfg.zona_horaria).fecha;
    const fecha = t.includes('mañana') || t.includes('manana') ? sumarDias(hoy, 1) : hoy;
    await canal.enviar(normalizarTelefono(cfg.telefono_dueno), textoAgenda(fecha));
    return true;
  }

  canal.on('mensaje', async ({ telefono, nombrePerfil, texto, waId }) => {
    try {
      const cfg = negocio();
      if (cfg.telefono_dueno && normalizarTelefono(telefono) === normalizarTelefono(cfg.telefono_dueno)) {
        if (await comandoDueno(texto)) return;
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

  return { enviarYGuardar, avisarDueno, programarMemoria };
}
