// Tareas automáticas. Revisa cada 30 segundos qué toca hacer según la hora de la barbería.
// Si el computador estuvo apagado a la hora programada, la tarea se hace apenas se encienda
// (dentro de una ventana razonable para no escribir de noche).
import {
  negocio, leerAjuste, guardarAjuste, actualizarCliente, guardarMensaje, registrarEvento, bd, normalizarTelefono,
} from './db.js';
import { completarCitasPasadas, agendaDelDia, citasFuturasDeCliente } from './agenda.js';
import { clientesParaRecordar, redactarRecordatorio } from './agents/recordatorios.js';
import { textoAgenda } from './agents/agenda-diaria.js';
import { ahora, aMinutos, aHora, fechaLarga, horaBonita, sumarDias, DIAS } from './tiempo.js';

export const HORA_LIMITE_ENVIOS = '20:30'; // no escribir recordatorios masivos después de esta hora
const primerNombre = (n) => (n ? ` ${n.split(' ')[0]}` : '');
const horasDesde = (creadoUTC) => (Date.now() - new Date(`${String(creadoUTC).replace(' ', 'T')}Z`).getTime()) / 3600_000;

/** Mensaje de cierre del día para el dueño, con la lista numerada de citas. */
export function textoCierre(fecha, cfg = negocio()) {
  const citas = agendaDelDia(fecha).filter((c) => c.origen !== 'sin_cita');
  const titulo = `🌙 *Cierre del día — ${fechaLarga(fecha)}*`;
  const comoRegistrar = '¿Atendiste a alguien *sin cita*? Escribe: *corte 3001234567 Nombre* (uno por línea).';
  if (!citas.length) return { texto: `${titulo}\nHoy no hubo citas agendadas.\n\n${comoRegistrar}`, ids: [] };
  const lineas = citas.map((c, i) => {
    const marca = c.estado === 'no_asistio' ? ' ❌' : c.confirmacion === 'confirmada' ? ' ✅' : '';
    return `${i + 1}. ${horaBonita(c.hora)} ${c.nombre || c.nombre_perfil || `+${c.telefono}`} — ${c.servicio} (${c.barbero})${marca}`;
  });
  return {
    texto: `${titulo}\n${lineas.join('\n')}\n\n¿Alguien *no vino*? Responde con los números (ej: *2* o *1,3*).\nSi todos vinieron, responde *todos*.\n\n${comoRegistrar}\n(Si no respondes, mañana se dan todos por atendidos.)`,
    ids: citas.map((c) => c.id),
  };
}

export function crearTareas(canal) {
  let ocupado = false;

  async function enviarYGuardar(clienteId, telefono, texto, opciones) {
    const waId = await canal.enviar(telefono, texto, opciones);
    guardarMensaje(clienteId, 'recordatorio', texto, waId);
  }

  async function enviarRecordatorios({ limite = 200 } = {}) {
    const cfg = negocio();
    const hoy = ahora(cfg.zona_horaria);
    const lista = clientesParaRecordar(cfg, hoy.fecha).slice(0, limite);
    let enviados = 0;
    for (const c of lista) {
      if (ahora(cfg.zona_horaria).hora > HORA_LIMITE_ENVIOS) break;
      const insistencia = c.ultimo_recordatorio && c.ultimo_recordatorio.slice(0, 10) > c.ultimo_corte;
      const texto = await redactarRecordatorio(c, { cfg, insistencia });
      try {
        await enviarYGuardar(c.id, c.telefono, texto, { pausa: enviados > 0 });
        const momento = ahora(cfg.zona_horaria);
        actualizarCliente(c.id, {
          ultimo_recordatorio: `${momento.fecha} ${momento.hora}`,
          recordatorios_ciclo: insistencia ? Number(c.recordatorios_ciclo || 0) + 1 : 1,
        });
        enviados++;
      } catch (e) {
        registrarEvento('recordatorio_error', `${c.telefono}: ${e.message}`);
      }
    }
    registrarEvento('recordatorios', `${enviados} de ${lista.length} enviados`);
    return { candidatos: lista.length, enviados };
  }

  async function enviarAgendaDiaria(fecha = ahora(negocio().zona_horaria).fecha) {
    const cfg = negocio();
    const destinos = [];
    if (cfg.telefono_dueno) destinos.push({ tel: cfg.telefono_dueno, texto: textoAgenda(fecha, { cfg }) });
    for (const b of cfg.barberos || []) {
      if (b.activo !== false && b.telefono && normalizarTelefono(b.telefono) !== normalizarTelefono(cfg.telefono_dueno)) {
        destinos.push({ tel: b.telefono, texto: textoAgenda(fecha, { barbero: b.nombre, cfg }) });
      }
    }
    for (const d of destinos) {
      try { await canal.enviar(normalizarTelefono(d.tel), d.texto); } catch (e) { registrarEvento('agenda_error', e.message); }
    }
    registrarEvento('agenda_diaria', `Agenda del ${fecha} enviada a ${destinos.length} número(s)`);
    return { destinos: destinos.length };
  }

  /** Día anterior: recuerda la cita y pide confirmar. */
  async function enviarAvisosPrevios() {
    const cfg = negocio();
    const manana = sumarDias(ahora(cfg.zona_horaria).fecha, 1);
    const citas = bd().prepare(`SELECT ci.*, cl.telefono, cl.nombre FROM citas ci JOIN clientes cl ON cl.id = ci.cliente_id
      WHERE ci.fecha = ? AND ci.estado = 'reservada' AND ci.aviso_previo_enviado = 0 ORDER BY ci.hora`).all(manana);
    let enviados = 0;
    for (const c of citas) {
      const pedir = cfg.pedir_confirmacion !== false && c.confirmacion !== 'confirmada';
      const texto = `¡Hola${primerNombre(c.nombre)}! Te recordamos tu cita en ${cfg.nombre} *mañana ${fechaLarga(c.fecha)}* a las *${horaBonita(c.hora)}* con ${c.barbero} (${c.servicio}).${
        pedir ? '\n¿Nos confirmas?\n1. Sí, ahí estaré\n2. No puedo ir' : ' Si no puedes venir, respóndenos para cambiarla.'} 💈`;
      try {
        await enviarYGuardar(c.cliente_id, c.telefono, texto, { pausa: enviados > 0 });
        bd().prepare(`UPDATE citas SET aviso_previo_enviado = 1${pedir ? ", confirmacion = 'pendiente'" : ''} WHERE id = ?`).run(c.id);
        enviados++;
      } catch (e) {
        registrarEvento('aviso_previo_error', `${c.telefono}: ${e.message}`);
      }
    }
    if (citas.length) registrarEvento('avisos_previos', `${enviados} de ${citas.length} enviados`);
    return { citas: citas.length, enviados };
  }

  /** 2 horas antes: si la cita no está confirmada, vuelve a preguntar. */
  async function enviarAvisos2h() {
    const cfg = negocio();
    if (cfg.aviso_2h_antes === false) return 0;
    const ya = ahora(cfg.zona_horaria);
    const citas = bd().prepare(`SELECT ci.*, cl.telefono, cl.nombre FROM citas ci JOIN clientes cl ON cl.id = ci.cliente_id
      WHERE ci.fecha = ? AND ci.estado = 'reservada' AND ci.aviso_2h_enviado = 0 AND IFNULL(ci.confirmacion, '') != 'confirmada'`).all(ya.fecha)
      .filter((c) => {
        const faltan = aMinutos(c.hora) - ya.minutos;
        return faltan > 30 && faltan <= 150 && horasDesde(c.creado) >= 3;
      });
    for (const c of citas) {
      const texto = `¡Hola${primerNombre(c.nombre)}! Te esperamos *hoy a las ${horaBonita(c.hora)}* con ${c.barbero}. ¿Sigues en pie?\n1. Sí, voy\n2. No puedo ir`;
      try {
        await enviarYGuardar(c.cliente_id, c.telefono, texto);
        bd().prepare("UPDATE citas SET aviso_2h_enviado = 1, confirmacion = 'pendiente' WHERE id = ?").run(c.id);
      } catch (e) {
        registrarEvento('aviso_2h_error', `${c.telefono}: ${e.message}`);
      }
    }
    return citas.length;
  }

  /** A la hora de cierre: le pregunta al dueño quién no vino y quién llegó sin cita. */
  async function enviarCierreDia(fecha = ahora(negocio().zona_horaria).fecha) {
    const cfg = negocio();
    if (!cfg.telefono_dueno) return { enviado: false, motivo: 'Falta el WhatsApp del dueño en Configuración' };
    const { texto, ids } = textoCierre(fecha, cfg);
    await canal.enviar(normalizarTelefono(cfg.telefono_dueno), texto);
    guardarAjuste('cierre_pendiente', { fecha, ids, enviado: Date.now() });
    registrarEvento('cierre_dia', `Cierre del ${fecha} enviado (${ids.length} citas)`);
    return { enviado: true, citas: ids.length };
  }

  /** Al día siguiente: escribe a quien no vino para reagendar. */
  async function enviarSeguimientoFaltas() {
    const cfg = negocio();
    if (cfg.seguimiento_faltas === false) return { enviados: 0 };
    const hoy = ahora(cfg.zona_horaria).fecha;
    const citas = bd().prepare(`SELECT ci.*, cl.telefono, cl.nombre, cl.faltas, cl.recordatorios_activos FROM citas ci
      JOIN clientes cl ON cl.id = ci.cliente_id
      WHERE ci.estado = 'no_asistio' AND ci.seguimiento_enviado = 0 AND ci.fecha >= ? AND ci.fecha < ?`).all(sumarDias(hoy, -3), hoy);
    let enviados = 0;
    for (const c of citas) {
      bd().prepare('UPDATE citas SET seguimiento_enviado = 1 WHERE id = ?').run(c.id);
      if (!c.recordatorios_activos || citasFuturasDeCliente(c.cliente_id, cfg).length) continue;
      const aviso = Number(c.faltas || 0) >= Number(cfg.faltas_confirmacion_obligatoria || 99)
        ? '\nTe pedimos que, si no puedes venir, nos avises antes para darle el espacio a otra persona 🙏' : '';
      const texto = `¡Hola${primerNombre(c.nombre)}! Te esperábamos el ${fechaLarga(c.fecha)} a las ${horaBonita(c.hora)} y no pudiste venir. ¿Te agendo otro día? Respóndeme con el día y la hora que te sirven. 💈${aviso}`;
      try {
        await enviarYGuardar(c.cliente_id, c.telefono, texto, { pausa: enviados > 0 });
        enviados++;
      } catch (e) {
        registrarEvento('seguimiento_error', `${c.telefono}: ${e.message}`);
      }
    }
    if (citas.length) registrarEvento('seguimiento_faltas', `${enviados} mensajes a clientes que no vinieron`);
    return { enviados };
  }

  const horaCierre = (cfg, fecha) => {
    const h = cfg.horario?.[DIAS[new Date(`${fecha}T12:00:00Z`).getUTCDay()]];
    if (!h?.cierra) return null;
    return aHora(Math.min(23 * 60 + 50, aMinutos(h.cierra) + Number(cfg.minutos_despues_cierre || 0)));
  };

  const TAREAS = [
    { clave: 'agenda_diaria', hora: (cfg) => cfg.hora_agenda_diaria, hasta: '23:00', fn: () => enviarAgendaDiaria() },
    { clave: 'seguimiento_faltas', hora: (cfg) => cfg.hora_recordatorios, hasta: HORA_LIMITE_ENVIOS, fn: () => enviarSeguimientoFaltas() },
    { clave: 'recordatorios', hora: (cfg) => cfg.hora_recordatorios, hasta: HORA_LIMITE_ENVIOS, fn: () => enviarRecordatorios() },
    {
      clave: 'avisos_previos', hora: (cfg) => cfg.hora_recordatorio_dia_antes, hasta: HORA_LIMITE_ENVIOS,
      activa: (cfg) => cfg.recordatorio_dia_antes, fn: () => enviarAvisosPrevios(),
    },
    {
      clave: 'cierre_dia', hora: (cfg, fecha) => horaCierre(cfg, fecha), hasta: '23:59',
      activa: (cfg) => cfg.cierre_dia !== false && cfg.telefono_dueno, fn: () => enviarCierreDia(),
    },
  ];

  async function revisar() {
    if (ocupado) return;
    ocupado = true;
    try {
      const cfg = negocio();
      const ahoraLocal = ahora(cfg.zona_horaria);
      const ultimaRevisionCitas = leerAjuste('ultima_revision_citas', 0);
      if (Date.now() - ultimaRevisionCitas > 5 * 60_000) {
        completarCitasPasadas(cfg);
        guardarAjuste('ultima_revision_citas', Date.now());
      }
      if (!canal.estado.conectado) return;
      await enviarAvisos2h();
      const hechas = leerAjuste('ultimas_ejecuciones', {});
      for (const t of TAREAS) {
        if (t.activa && !t.activa(cfg)) continue;
        const hora = t.hora(cfg, ahoraLocal.fecha);
        if (!hora || hechas[t.clave] === ahoraLocal.fecha) continue;
        if (ahoraLocal.minutos < aMinutos(hora) || ahoraLocal.hora > t.hasta) continue;
        hechas[t.clave] = ahoraLocal.fecha;
        guardarAjuste('ultimas_ejecuciones', hechas);
        await t.fn();
      }
    } catch (e) {
      registrarEvento('tareas_error', e.message);
    } finally {
      ocupado = false;
    }
  }

  return {
    iniciar() {
      revisar();
      this.intervalo = setInterval(revisar, 30_000);
    },
    detener() { clearInterval(this.intervalo); },
    enviarRecordatorios,
    enviarAgendaDiaria,
    enviarAvisosPrevios,
    enviarAvisos2h,
    enviarCierreDia,
    enviarSeguimientoFaltas,
    revisar,
  };
}
