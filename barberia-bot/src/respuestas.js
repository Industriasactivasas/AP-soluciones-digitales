// Respuestas cortas que no necesitan una conversación completa:
//  - el cliente responde "1"/"2" al aviso de su cita (confirma o cancela)
//  - el dueño responde el cierre del día, registra cortes sin cita o pide la agenda
import {
  bd, negocio, leerAjuste, guardarAjuste, crearOObtenerCliente, clientePorId, actualizarCliente, registrarEvento,
  normalizarTelefono,
} from './db.js';
import {
  cambiarEstadoCita, citaPorId, registrarCorteSinCita, agendaDelDia,
} from './agenda.js';
import { esSi, esNo, normalizar, interpretarIntencion, interpretarServicio } from './interprete.js';
import { textoAgenda } from './agents/agenda-diaria.js';
import { ahora, sumarDias, fechaLarga, horaBonita } from './tiempo.js';

/**
 * Si el último mensaje que recibió el cliente fue el aviso de su cita y responde sí/no,
 * se confirma o cancela directamente. Devuelve null si el mensaje es otra cosa.
 */
export function manejarConfirmacion(clienteId, texto, cfg = negocio()) {
  const ultimo = bd().prepare(`SELECT rol FROM mensajes WHERE cliente_id = ? AND rol != 'cliente' ORDER BY id DESC LIMIT 1`).get(clienteId);
  if (ultimo?.rol !== 'recordatorio') return null;
  const hoy = ahora(cfg.zona_horaria).fecha;
  const cita = bd().prepare(`SELECT * FROM citas WHERE cliente_id = ? AND estado = 'reservada' AND confirmacion = 'pendiente'
    AND fecha BETWEEN ? AND ? ORDER BY fecha, hora LIMIT 1`).get(clienteId, hoy, sumarDias(hoy, 1));
  if (!cita) return null;

  const t = normalizar(texto);
  // "¿la puedo cambiar para el viernes?" -> lo maneja la conversación normal
  if (interpretarIntencion(texto) === 'reprogramar' || /\b(cambiar|mover|otro dia|otra hora|mas tarde|mas temprano)\b/.test(t)) return null;
  const cliente = clientePorId(clienteId);
  const nombre = cliente.nombre || cliente.nombre_perfil || cliente.telefono;
  const r = { texto: null, avisosDueno: [], pasarAHumano: null, huboReserva: false };

  if (esSi(texto) || /\b(confirmo|confirmado|alla (estare|estoy|voy)|ahi (estare|voy)|si voy|si se[nñ]or|cuenta conmigo|nos vemos)\b/.test(t)) {
    bd().prepare("UPDATE citas SET confirmacion = 'confirmada', actualizado = datetime('now') WHERE id = ?").run(cita.id);
    registrarEvento('cita_confirmada', `#${cita.id} ${nombre}`);
    r.texto = `¡Perfecto! Te esperamos ${cita.fecha === hoy ? 'hoy' : `el ${fechaLarga(cita.fecha)}`} a las ${horaBonita(cita.hora)}. 💈`;
    return r;
  }
  if (esNo(texto) || /\b(no (puedo|voy a poder|alcanzo|llego|voy)|cancel|no podre|imposible)\b/.test(t)) {
    cambiarEstadoCita(cita.id, 'cancelada');
    actualizarCliente(clienteId, { estado_chat: null });
    r.huboReserva = true;
    r.avisosDueno.push(`❌ ${nombre} canceló su cita de ${cita.fecha === hoy ? 'hoy' : fechaLarga(cita.fecha)} a las ${horaBonita(cita.hora)} con ${cita.barbero} (respondió al aviso). El espacio quedó libre.`);
    r.texto = 'Listo, cancelé tu cita. Gracias por avisar 🙏\n¿Te agendo otro día? Escríbeme el día y la hora que te sirven.';
    return r;
  }
  return null;
}

/** Lee "2", "1,3", "2 y 4" -> [2, 4]. */
function leerNumeros(t) {
  if (!/^[\d\s,y.-]+$/.test(t)) return null;
  const nums = (t.match(/\d+/g) || []).map(Number);
  return nums.length ? [...new Set(nums)] : null;
}

const AYUDA_DUENO = `🤖 *Comandos para el dueño*
• *agenda* — cortes de hoy
• *agenda mañana* — cortes de mañana
• *corte 3001234567 Nombre* — registrar a alguien que vino sin cita
• *cierre* — volver a recibir la lista del día para marcar quién no vino
• Al mensaje de cierre respondes con los números de quienes *no vinieron* (ej: 2,4) o *todos*`;

/**
 * Procesa un mensaje que llegó del WhatsApp del dueño. Devuelve el texto de respuesta,
 * o null si no es un comando (entonces se atiende como un cliente más, útil para probar).
 */
export function procesarMensajeDueno(texto, { reenviarCierre } = {}) {
  const cfg = negocio();
  const t = normalizar(texto);
  const hoy = ahora(cfg.zona_horaria).fecha;

  if (/^(ayuda|comandos|\?)$/.test(t)) return AYUDA_DUENO;
  if (/^agenda\b/.test(t)) return textoAgenda(/\bmanana\b/.test(t) ? sumarDias(hoy, 1) : hoy, { cfg });
  if (/^cierre$/.test(t) && reenviarCierre) { reenviarCierre(); return null; }

  // Cortes sin cita: "corte 3001234567 Juan Pérez" (uno por línea)
  const lineas = String(texto).split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const registros = lineas.map((l) => l.match(/^(?:corte|cortes|vino|atendi|atendí|registrar)\s+(\+?[\d][\d\s-]{6,}\d)\s*(.*)$/i)).filter(Boolean);
  if (registros.length) {
    const hechos = [];
    for (const [, tel, resto] of registros) {
      const telefono = normalizarTelefono(tel);
      if (telefono.length < 10) { hechos.push(`⚠️ ${tel}: número inválido`); continue; }
      const servicio = interpretarServicio(resto, cfg.servicios);
      const nombre = resto.replace(/[^\p{L}\s'-]/gu, '').trim().split(/\s+/).filter(Boolean)
        .map((p) => p[0].toUpperCase() + p.slice(1).toLowerCase()).join(' ');
      let cliente = crearOObtenerCliente(telefono);
      if (nombre && !cliente.nombre && !servicio) cliente = actualizarCliente(cliente.id, { nombre });
      registrarCorteSinCita({ clienteId: cliente.id, servicio: servicio?.nombre }, cfg);
      const c = clientePorId(cliente.id);
      const dias = Number(c.intervalo_dias || c.intervalo_aprendido || cfg.intervalo_recordatorio_dias || 15);
      hechos.push(`✅ ${c.nombre || `+${c.telefono}`}: corte registrado. Próximo recordatorio: ${fechaLarga(sumarDias(hoy, dias))}`);
    }
    return hechos.join('\n');
  }

  // Respuesta al cierre del día
  const cierre = leerAjuste('cierre_pendiente');
  const vigente = cierre && Date.now() - cierre.enviado < 20 * 3600_000;
  if (vigente) {
    const todos = /^(todos( vinieron)?|ninguno( falto)?|nadie( falto)?|todos bien|0|no)$/.test(t);
    const numeros = todos ? [] : leerNumeros(t);
    if (numeros) {
      const fuera = numeros.filter((n) => n < 1 || n > cierre.ids.length);
      if (fuera.length) return `No encontré el número ${fuera.join(', ')} en la lista (va del 1 al ${cierre.ids.length}). Escríbelo de nuevo.`;
      const noVinieron = [];
      let atendidos = 0; let total = 0;
      cierre.ids.forEach((id, i) => {
        const cita = citaPorId(id);
        if (!cita || cita.estado === 'cancelada') return;
        if (numeros.includes(i + 1)) {
          cambiarEstadoCita(id, 'no_asistio');
          const c = clientePorId(cita.cliente_id);
          noVinieron.push(`${c.nombre || `+${c.telefono}`}${c.faltas > 1 ? ` (${c.faltas} faltas)` : ''}`);
        } else {
          cambiarEstadoCita(id, 'completada');
          atendidos++;
          total += Number(cita.precio || 0);
        }
      });
      const sinCita = agendaDelDia(cierre.fecha).filter((c) => c.origen === 'sin_cita');
      atendidos += sinCita.length;
      total += sinCita.reduce((s, c) => s + Number(c.precio || 0), 0);
      guardarAjuste('cierre_pendiente', null);
      registrarEvento('cierre_respondido', `${cierre.fecha}: ${atendidos} atendidos, ${noVinieron.length} no vinieron`);
      return `Listo 👍 Resumen del ${fechaLarga(cierre.fecha)}:\n✅ Atendidos: ${atendidos}\n❌ No vinieron: ${noVinieron.length ? noVinieron.join(', ') : 'nadie'}\n💰 Estimado: $${total.toLocaleString('es-CO')}${
        noVinieron.length && cfg.seguimiento_faltas !== false ? '\nMañana les escribo para reagendar.' : ''}`;
    }
  }
  return null;
}
