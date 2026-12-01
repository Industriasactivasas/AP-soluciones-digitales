// Agenda: horarios, disponibilidad por barbero, reservas y lista diaria de cortes.
import { bd, negocio, transaccion, actualizarCliente, clientePorId, registrarEvento } from './db.js';
import {
  ahora, aMinutos, aHora, DIAS, diaSemana, diasEntre, esFechaValida, esHoraValida, sumarDias,
} from './tiempo.js';

const sinTildes = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export function buscarServicio(nombre, cfg = negocio()) {
  const n = sinTildes(nombre);
  if (!n) return cfg.servicios[0] || null;
  return cfg.servicios.find((s) => sinTildes(s.nombre) === n)
    || cfg.servicios.find((s) => sinTildes(s.nombre).includes(n) || n.includes(sinTildes(s.nombre)))
    || null;
}

export function barberosActivos(cfg = negocio()) {
  return (cfg.barberos || []).filter((b) => b.activo !== false && b.nombre);
}

export function buscarBarbero(nombre, cfg = negocio()) {
  const n = sinTildes(nombre);
  if (!n || ['cualquiera', 'el que este', 'cualquier', 'indiferente', 'no importa'].includes(n)) return null;
  return barberosActivos(cfg).find((b) => sinTildes(b.nombre) === n)
    || barberosActivos(cfg).find((b) => sinTildes(b.nombre).includes(n) || n.includes(sinTildes(b.nombre)))
    || undefined; // undefined = pidió uno que no existe
}

function horarioDelDia(fecha, cfg) {
  const h = cfg.horario?.[DIAS[diaSemana(fecha)]];
  if (!h || !h.abre || !h.cierra) return null;
  return h;
}

function citasDelBarbero(fecha, barbero, excluirId = null) {
  return bd().prepare(`SELECT id, hora, duracion_min FROM citas
    WHERE fecha = ? AND barbero = ? AND estado = 'reservada' AND id IS NOT ?`).all(fecha, barbero, excluirId);
}

/**
 * Revisa si un barbero puede atender en fecha/hora un servicio de cierta duración.
 * Devuelve null si se puede, o un texto con el motivo si no.
 */
export function motivoNoDisponible({ fecha, hora, duracion, barbero, excluirId = null }, cfg = negocio()) {
  if (!esFechaValida(fecha)) return 'Fecha inválida (usa AAAA-MM-DD).';
  if (!esHoraValida(hora)) return 'Hora inválida (usa HH:MM en formato 24 horas).';
  const h = horarioDelDia(fecha, cfg);
  if (!h) return 'La barbería no abre ese día.';
  const b = barberosActivos(cfg).find((x) => x.nombre === barbero);
  if (!b) return 'Ese barbero no existe o no está activo.';
  if ((b.dias_libres || []).map(sinTildes).includes(DIAS[diaSemana(fecha)])) return `${barbero} no trabaja ese día.`;

  const ini = aMinutos(hora);
  const fin = ini + duracion;
  if (ini < aMinutos(h.abre) || fin > aMinutos(h.cierra)) return `Fuera del horario (${h.abre} a ${h.cierra}).`;
  if (h.descanso_inicio && h.descanso_fin) {
    const di = aMinutos(h.descanso_inicio);
    const df = aMinutos(h.descanso_fin);
    if (ini < df && fin > di) return `Choca con el descanso (${h.descanso_inicio} a ${h.descanso_fin}).`;
  }
  const hoy = ahora(cfg.zona_horaria);
  if (fecha < hoy.fecha) return 'Esa fecha ya pasó.';
  if (fecha === hoy.fecha && ini < hoy.minutos + Number(cfg.anticipacion_min_minutos || 0)) {
    return 'Esa hora ya pasó o está muy próxima.';
  }
  if (diasEntre(hoy.fecha, fecha) > Number(cfg.dias_max_reserva || 30)) {
    return `Solo se reserva con máximo ${cfg.dias_max_reserva} días de anticipación.`;
  }
  const choque = citasDelBarbero(fecha, barbero, excluirId)
    .find((c) => ini < aMinutos(c.hora) + c.duracion_min && fin > aMinutos(c.hora));
  if (choque) return `${barbero} ya tiene una cita a esa hora.`;
  return null;
}

/** Horas libres de un día. Devuelve [{hora, barberos:[...]}]. */
export function disponibilidad({ fecha, servicio, barbero }, cfg = negocio()) {
  const s = buscarServicio(servicio, cfg) || cfg.servicios[0];
  const duracion = Number(s?.duracion_min || 30);
  const h = horarioDelDia(fecha, cfg);
  if (!h) return [];
  const paso = Number(cfg.intervalo_slots_min || 20);
  const candidatos = barbero ? [barbero] : barberosActivos(cfg).map((b) => b.nombre);
  const resultado = [];
  for (let m = aMinutos(h.abre); m + duracion <= aMinutos(h.cierra); m += paso) {
    const hora = aHora(m);
    const libres = candidatos.filter((b) => !motivoNoDisponible({ fecha, hora, duracion, barbero: b }, cfg));
    if (libres.length) resultado.push({ hora, barberos: libres });
  }
  return resultado;
}

/** Busca los próximos días con espacio (para cuando el día pedido está lleno). */
export function proximosDiasConEspacio({ desde, servicio, barbero, dias = 7 }, cfg = negocio()) {
  const salida = [];
  for (let i = 0; i < dias && salida.length < 3; i++) {
    const fecha = sumarDias(desde, i);
    const libres = disponibilidad({ fecha, servicio, barbero }, cfg);
    if (libres.length) salida.push({ fecha, primeras_horas: libres.slice(0, 6).map((x) => x.hora) });
  }
  return salida;
}

export function crearCita({ clienteId, fecha, hora, servicio, barbero, origen = 'whatsapp', notas = null }, cfg = negocio()) {
  const s = buscarServicio(servicio, cfg);
  if (!s) throw new Error(`No existe el servicio "${servicio}". Servicios: ${cfg.servicios.map((x) => x.nombre).join(', ')}`);
  const duracion = Number(s.duracion_min || 30);

  return transaccion(() => {
    let elegido;
    if (barbero) {
      const b = buscarBarbero(barbero, cfg);
      if (b === undefined) throw new Error(`No hay un barbero llamado "${barbero}". Barberos: ${barberosActivos(cfg).map((x) => x.nombre).join(', ')}`);
      if (b) elegido = b.nombre;
    }
    if (elegido) {
      const motivo = motivoNoDisponible({ fecha, hora, duracion, barbero: elegido }, cfg);
      if (motivo) throw new Error(motivo);
    } else {
      // Sin preferencia: el barbero con menos citas ese día que esté libre.
      const libres = barberosActivos(cfg)
        .filter((b) => !motivoNoDisponible({ fecha, hora, duracion, barbero: b.nombre }, cfg))
        .map((b) => ({ nombre: b.nombre, carga: citasDelBarbero(fecha, b.nombre).length }))
        .sort((a, b) => a.carga - b.carga);
      if (!libres.length) {
        const motivo = barberosActivos(cfg).length
          ? motivoNoDisponible({ fecha, hora, duracion, barbero: barberosActivos(cfg)[0].nombre }, cfg)
          : 'No hay barberos configurados.';
        throw new Error(motivo || 'No hay barberos libres a esa hora.');
      }
      elegido = libres[0].nombre;
    }
    const r = bd().prepare(`INSERT INTO citas (cliente_id, fecha, hora, duracion_min, servicio, barbero, precio, origen, notas)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(clienteId, fecha, hora, duracion, s.nombre, elegido, s.precio ?? null, origen, notas);
    const cita = citaPorId(Number(r.lastInsertRowid));
    registrarEvento('cita_creada', `#${cita.id} cliente ${clienteId} ${fecha} ${hora} ${s.nombre} con ${elegido}`);
    return cita;
  });
}

export function citaPorId(id) {
  return bd().prepare('SELECT * FROM citas WHERE id = ?').get(id);
}

export function citasFuturasDeCliente(clienteId, cfg = negocio()) {
  const hoy = ahora(cfg.zona_horaria);
  return bd().prepare(`SELECT * FROM citas WHERE cliente_id = ? AND estado = 'reservada'
    AND (fecha > ? OR (fecha = ? AND hora >= ?)) ORDER BY fecha, hora`).all(clienteId, hoy.fecha, hoy.fecha, hoy.hora);
}

export function historialCitas(clienteId, limite = 10) {
  return bd().prepare('SELECT * FROM citas WHERE cliente_id = ? ORDER BY fecha DESC, hora DESC LIMIT ?').all(clienteId, limite);
}

export function cambiarEstadoCita(id, estado) {
  const validos = ['reservada', 'completada', 'cancelada', 'no_asistio'];
  if (!validos.includes(estado)) throw new Error('Estado inválido');
  const cita = citaPorId(id);
  if (!cita) throw new Error('La cita no existe');
  if (cita.estado === estado) return cita;
  bd().prepare("UPDATE citas SET estado = ?, actualizado = datetime('now') WHERE id = ?").run(estado, id);
  const cliente = clientePorId(cita.cliente_id);
  // Conteo de faltas
  if (estado === 'no_asistio') actualizarCliente(cliente.id, { faltas: Number(cliente.faltas || 0) + 1 });
  if (cita.estado === 'no_asistio') actualizarCliente(cliente.id, { faltas: Math.max(0, Number(cliente.faltas || 0) - 1) });
  // Fecha del último corte
  if (estado === 'completada') registrarCorte(cita.cliente_id, cita.fecha);
  else if (cita.estado === 'completada') recalcularUltimoCorte(cita.cliente_id, cita.fecha);
  registrarEvento('cita_estado', `#${id} -> ${estado}`);
  return citaPorId(id);
}

/** Si una cita que se había dado por atendida resulta que no fue, se corrige la fecha del último corte. */
function recalcularUltimoCorte(clienteId, fechaQuitada) {
  const c = clientePorId(clienteId);
  if (c?.ultimo_corte !== fechaQuitada) return;
  const otra = bd().prepare(`SELECT MAX(fecha) AS f FROM citas WHERE cliente_id = ? AND estado = 'completada'`).get(clienteId)?.f;
  if (otra) actualizarCliente(clienteId, { ultimo_corte: otra });
  aprenderRitmo(clienteId);
}

/**
 * Aprende cada cuánto se corta el cliente: la mediana de los días entre sus últimos cortes
 * (mínimo 3 cortes registrados). Queda entre 7 y 60 días.
 */
export function aprenderRitmo(clienteId, cfg = negocio()) {
  if (cfg.aprender_ritmo === false) return null;
  const fechas = bd().prepare(`SELECT DISTINCT fecha FROM citas WHERE cliente_id = ? AND estado = 'completada'
    ORDER BY fecha DESC LIMIT 7`).all(clienteId).map((x) => x.fecha).reverse();
  if (fechas.length < 3) { actualizarCliente(clienteId, { intervalo_aprendido: null }); return null; }
  const saltos = fechas.slice(1).map((f, i) => diasEntre(fechas[i], f)).filter((d) => d >= 3).sort((x, y) => x - y);
  if (saltos.length < 2) return null;
  const mitad = Math.floor(saltos.length / 2);
  const mediana = saltos.length % 2 ? saltos[mitad] : Math.round((saltos[mitad - 1] + saltos[mitad]) / 2);
  const ritmo = Math.min(60, Math.max(7, mediana));
  actualizarCliente(clienteId, { intervalo_aprendido: ritmo });
  return ritmo;
}

/** Registra un corte de alguien que llegó sin cita (queda en el historial y reinicia su recordatorio). */
export function registrarCorteSinCita({ clienteId, servicio, barbero }, cfg = negocio()) {
  const hoy = ahora(cfg.zona_horaria);
  const s = buscarServicio(servicio, cfg) || cfg.servicios[0];
  const b = (barbero && buscarBarbero(barbero, cfg)) || (barberosActivos(cfg).length === 1 ? barberosActivos(cfg)[0] : null);
  const r = bd().prepare(`INSERT INTO citas (cliente_id, fecha, hora, duracion_min, servicio, barbero, precio, estado, origen, confirmacion)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'completada', 'sin_cita', 'confirmada')`)
    .run(clienteId, hoy.fecha, hoy.hora, Number(s?.duracion_min || 30), s?.nombre || 'Corte', b?.nombre || 'Sin asignar', s?.precio ?? null);
  registrarCorte(clienteId, hoy.fecha);
  registrarEvento('corte_sin_cita', `cliente ${clienteId}`);
  return citaPorId(Number(r.lastInsertRowid));
}

/** ¿El cliente ha faltado tanto que el barbero debe aprobar sus nuevas citas? */
export function requiereAprobacion(cliente, cfg = negocio()) {
  const limite = Number(cfg.faltas_requiere_aprobacion || 0);
  return limite > 0 && Number(cliente?.faltas || 0) >= limite;
}

export function reprogramarCita(id, { fecha, hora, barbero }, cfg = negocio()) {
  const cita = citaPorId(id);
  if (!cita || cita.estado !== 'reservada') throw new Error('Esa cita no está activa.');
  return transaccion(() => {
    let nuevoBarbero = cita.barbero;
    if (barbero) {
      const b = buscarBarbero(barbero, cfg);
      if (b === undefined) throw new Error(`No hay un barbero llamado "${barbero}".`);
      if (b) nuevoBarbero = b.nombre;
    }
    const motivo = motivoNoDisponible({ fecha, hora, duracion: cita.duracion_min, barbero: nuevoBarbero, excluirId: id }, cfg);
    if (motivo) throw new Error(motivo);
    bd().prepare(`UPDATE citas SET fecha = ?, hora = ?, barbero = ?, aviso_previo_enviado = 0,
      actualizado = datetime('now') WHERE id = ?`).run(fecha, hora, nuevoBarbero, id);
    registrarEvento('cita_reprogramada', `#${id} -> ${fecha} ${hora} con ${nuevoBarbero}`);
    return citaPorId(id);
  });
}

/** Al completar un corte se reinicia el ciclo de recordatorios del cliente. */
export function registrarCorte(clienteId, fecha) {
  const c = clientePorId(clienteId);
  if (!c) return;
  if (!c.ultimo_corte || fecha >= c.ultimo_corte) {
    actualizarCliente(clienteId, { ultimo_corte: fecha, recordatorios_ciclo: 0 });
  }
  aprenderRitmo(clienteId);
}

/**
 * Las citas de días anteriores que nadie marcó se dan por atendidas.
 * (Las de hoy esperan al cierre del día, donde el dueño dice quién no vino.)
 */
export function completarCitasPasadas(cfg = negocio()) {
  const hoy = ahora(cfg.zona_horaria);
  const pendientes = bd().prepare(`SELECT * FROM citas WHERE estado = 'reservada' AND fecha < ?`).all(hoy.fecha);
  for (const c of pendientes) cambiarEstadoCita(c.id, 'completada');
  return pendientes.length;
}

/** Lista de cortes de un día, con datos y memoria de cada cliente. */
export function agendaDelDia(fecha) {
  return bd().prepare(`SELECT ci.*, cl.nombre, cl.nombre_perfil, cl.telefono, cl.memoria, cl.preferencias, cl.notas AS notas_cliente, cl.faltas
    FROM citas ci JOIN clientes cl ON cl.id = ci.cliente_id
    WHERE ci.fecha = ? AND ci.estado != 'cancelada'
    ORDER BY ci.hora, ci.barbero`).all(fecha);
}
