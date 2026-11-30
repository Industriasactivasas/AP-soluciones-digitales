// Tareas automáticas diarias. Revisa cada 30 segundos qué toca hacer según la hora de la
// barbería. Si el computador estuvo apagado a la hora programada, la tarea se hace apenas
// se encienda (dentro de una ventana razonable para no escribir de noche).
import {
  negocio, leerAjuste, guardarAjuste, actualizarCliente, guardarMensaje, registrarEvento, bd, normalizarTelefono,
} from './db.js';
import { completarCitasPasadas } from './agenda.js';
import { clientesParaRecordar, redactarRecordatorio } from './agents/recordatorios.js';
import { textoAgenda } from './agents/agenda-diaria.js';
import { ahora, aMinutos, fechaLarga, horaBonita, sumarDias } from './tiempo.js';

const HORA_LIMITE_ENVIOS = '20:30'; // no escribir a clientes después de esta hora

export function crearTareas(canal, conversacion) {
  let ocupado = false;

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
        const waId = await canal.enviar(c.telefono, texto, { pausa: enviados > 0 });
        guardarMensaje(c.id, 'recordatorio', texto, waId);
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

  async function enviarAvisosPrevios() {
    const cfg = negocio();
    const manana = sumarDias(ahora(cfg.zona_horaria).fecha, 1);
    const citas = bd().prepare(`SELECT ci.*, cl.telefono, cl.nombre FROM citas ci JOIN clientes cl ON cl.id = ci.cliente_id
      WHERE ci.fecha = ? AND ci.estado = 'reservada' AND ci.aviso_previo_enviado = 0 ORDER BY ci.hora`).all(manana);
    let enviados = 0;
    for (const c of citas) {
      const nombre = c.nombre ? ` ${c.nombre.split(' ')[0]}` : '';
      const texto = `¡Hola${nombre}! Te recordamos tu cita en ${cfg.nombre} mañana ${fechaLarga(c.fecha)} a las ${horaBonita(c.hora)} con ${c.barbero} (${c.servicio}). Si no puedes venir, respóndenos para cambiarla. 💈`;
      try {
        const waId = await canal.enviar(c.telefono, texto, { pausa: enviados > 0 });
        guardarMensaje(c.cliente_id, 'recordatorio', texto, waId);
        bd().prepare('UPDATE citas SET aviso_previo_enviado = 1 WHERE id = ?').run(c.id);
        enviados++;
      } catch (e) {
        registrarEvento('aviso_previo_error', `${c.telefono}: ${e.message}`);
      }
    }
    if (citas.length) registrarEvento('avisos_previos', `${enviados} de ${citas.length} enviados`);
    return { citas: citas.length, enviados };
  }

  const TAREAS = [
    { clave: 'agenda_diaria', hora: (cfg) => cfg.hora_agenda_diaria, hasta: '23:00', fn: () => enviarAgendaDiaria() },
    { clave: 'recordatorios', hora: (cfg) => cfg.hora_recordatorios, hasta: HORA_LIMITE_ENVIOS, fn: () => enviarRecordatorios() },
    {
      clave: 'avisos_previos', hora: (cfg) => cfg.hora_recordatorio_dia_antes, hasta: HORA_LIMITE_ENVIOS,
      activa: (cfg) => cfg.recordatorio_dia_antes, fn: () => enviarAvisosPrevios(),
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
      const hechas = leerAjuste('ultimas_ejecuciones', {});
      for (const t of TAREAS) {
        if (t.activa && !t.activa(cfg)) continue;
        const hora = t.hora(cfg);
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
    revisar,
  };
}
