// ASISTENTE GUIADO (sin inteligencia artificial, sin costo)
// Conversa con el cliente con menús numerados y entiende fechas y horas escritas de forma
// normal ("mañana a las 3pm", "el sábado en la tarde"). Agenda, cambia y cancela citas,
// da precios, horario y dirección, y pasa el chat al barbero cuando hace falta.
import { negocio, clientePorId, actualizarCliente, registrarEvento } from '../db.js';
import {
  disponibilidad, crearCita, citasFuturasDeCliente, cambiarEstadoCita, reprogramarCita,
  barberosActivos, motivoNoDisponible, buscarServicio, requiereAprobacion,
} from '../agenda.js';
import {
  interpretarFecha, interpretarHora, interpretarPeriodo, interpretarOpcion, interpretarServicio,
  interpretarBarbero, interpretarIntencion, esSi, esNo, normalizar,
} from '../interprete.js';
import { ahora, fechaLarga, horaBonita, sumarDias, aMinutos, DIAS } from '../tiempo.js';

const precio = (n) => (n || n === 0 ? `$${Number(n).toLocaleString('es-CO')}` : '');
const primerNombre = (c) => (c.nombre || '').split(' ')[0];
const lista = (opciones) => opciones.map((o, i) => `${i + 1}. ${o}`).join('\n');
const VIGENCIA_MIN = 120;
export const avisoFaltas = (cliente, cfg) => (Number(cliente.faltas || 0) >= Number(cfg.faltas_confirmacion_obligatoria || 99)
  ? ` ⚠️ Ojo: ha faltado ${cliente.faltas} veces` : ''); // una conversación a medias se olvida después de 2 horas

function menu(cfg, cliente, saludo = true) {
  const hola = saludo ? `¡Hola${primerNombre(cliente) ? ` ${primerNombre(cliente)}` : ''}! 👋 Bienvenido a *${cfg.nombre}*.\n` : '';
  return `${hola}¿En qué te ayudo? Responde con el número:
1. Agendar una cita
2. Ver, cambiar o cancelar mi cita
3. Precios y servicios
4. Horario y dirección
5. Hablar con un barbero`;
}

function textoPrecios(cfg) {
  return `💈 *Servicios*\n${cfg.servicios.map((s) => `• ${s.nombre}: ${precio(s.precio) || 'consultar'} (${s.duracion_min} min)`).join('\n')}\n\n¿Quieres agendar? Responde *1*.`;
}

function textoHorario(cfg) {
  const h = DIAS.slice(1).concat(DIAS[0]).map((d) => {
    const x = cfg.horario?.[d];
    const nombre = { miercoles: 'Miércoles', sabado: 'Sábado' }[d] || d[0].toUpperCase() + d.slice(1);
    return `• ${nombre}: ${x?.abre ? `${horaBonita(x.abre)} a ${horaBonita(x.cierra)}` : 'cerrado'}`;
  }).join('\n');
  const dir = cfg.direccion ? `\n\n📍 ${cfg.direccion}${cfg.como_llegar ? ` (${cfg.como_llegar})` : ''}` : '';
  const info = cfg.info_adicional ? `\n${cfg.info_adicional}` : '';
  return `🕒 *Horario*\n${h}${dir}${info}\n\n¿Quieres agendar? Responde *1*.`;
}

/** Próximos días con espacio, para ofrecerlos como opciones. */
function diasDisponibles(datos, cfg, cantidad = 6) {
  const hoy = ahora(cfg.zona_horaria).fecha;
  const salida = [];
  for (let i = 0; i < Number(cfg.dias_max_reserva || 30) && salida.length < cantidad; i++) {
    const fecha = sumarDias(hoy, i);
    if (disponibilidad({ fecha, servicio: datos.servicio, barbero: datos.barbero || undefined }, cfg).length) salida.push(fecha);
  }
  return salida;
}

function nombreDia(fecha, cfg) {
  const hoy = ahora(cfg.zona_horaria).fecha;
  if (fecha === hoy) return `Hoy (${fechaLarga(fecha)})`;
  if (fecha === sumarDias(hoy, 1)) return `Mañana (${fechaLarga(fecha)})`;
  return fechaLarga(fecha)[0].toUpperCase() + fechaLarga(fecha).slice(1);
}

/** Horas libres del día, filtradas por momento del día, máximo 8 y repartidas. */
function horasLibres(datos, cfg) {
  let libres = disponibilidad({ fecha: datos.fecha, servicio: datos.servicio, barbero: datos.barbero || undefined }, cfg).map((x) => x.hora);
  if (datos.periodo === 'manana') libres = libres.filter((h) => h < '12:00');
  if (datos.periodo === 'tarde') libres = libres.filter((h) => h >= '12:00' && h < '18:00');
  if (datos.periodo === 'noche') libres = libres.filter((h) => h >= '17:00');
  if (libres.length <= 8) return libres;
  const paso = libres.length / 8;
  return Array.from({ length: 8 }, (_, i) => libres[Math.floor(i * paso)]);
}

/** Las horas libres más cercanas a la hora pedida. */
function horasCercanas(hora, datos, cfg) {
  const libres = disponibilidad({ fecha: datos.fecha, servicio: datos.servicio, barbero: datos.barbero || undefined }, cfg).map((x) => x.hora);
  return libres.sort((a, b) => Math.abs(aMinutos(a) - aMinutos(hora)) - Math.abs(aMinutos(b) - aMinutos(hora))).slice(0, 4).sort();
}

/** Toma del texto todo lo que se pueda (servicio, barbero, fecha, hora) para no preguntarlo. */
function extraerDatos(texto, datos, cfg) {
  const hoy = ahora(cfg.zona_horaria).fecha;
  if (!datos.servicio) {
    const s = interpretarServicio(texto, cfg.servicios);
    if (s) datos.servicio = s.nombre;
  }
  if (datos.barbero === undefined) {
    const b = interpretarBarbero(texto, barberosActivos(cfg));
    if (b) datos.barbero = b.nombre;
  }
  const f = interpretarFecha(texto, hoy);
  if (f) { datos.fecha = f; delete datos.hora; }
  const h = interpretarHora(texto);
  if (h) datos.horaPedida = h;
  const p = interpretarPeriodo(texto);
  if (p) datos.periodo = p;
}

/** Decide qué preguntar ahora en el proceso de agendar/cambiar una cita. */
function siguientePaso(estado, cliente, cfg, prefijo = '') {
  const d = estado.datos;
  const barberos = barberosActivos(cfg);
  const con = (texto, paso, opciones = null) => {
    estado.paso = paso;
    estado.opciones = opciones;
    return prefijo + texto;
  };

  if (!cliente.nombre && !d.reprogramarId) return con('¿Me regalas tu nombre para la reserva?', 'nombre');
  if (!d.servicio) {
    if (cfg.servicios.length === 1) d.servicio = cfg.servicios[0].nombre;
    else return con(`¿Qué servicio quieres?\n${lista(cfg.servicios.map((s) => `${s.nombre} ${precio(s.precio)}`))}`, 'servicio', cfg.servicios.map((s) => s.nombre));
  }
  if (d.barbero === undefined) {
    if (barberos.length <= 1) d.barbero = null;
    else {
      const opciones = [...barberos.map((b) => b.nombre), 'Cualquiera / el que esté libre'];
      const pref = cliente.barbero_preferido && barberos.some((b) => b.nombre === cliente.barbero_preferido) ? `\n(La última vez te atendió ${cliente.barbero_preferido})` : '';
      return con(`¿Con qué barbero?${pref}\n${lista(opciones)}`, 'barbero', opciones);
    }
  }
  if (d.fecha) {
    const libresDia = disponibilidad({ fecha: d.fecha, servicio: d.servicio, barbero: d.barbero || undefined }, cfg);
    if (!libresDia.length) {
      prefijo += `El ${fechaLarga(d.fecha)} no tenemos espacio${d.barbero ? ` con ${d.barbero}` : ''} 😕\n`;
      delete d.fecha; delete d.horaPedida;
    }
  }
  if (!d.fecha) {
    const dias = diasDisponibles(d, cfg);
    if (!dias.length) return con(`Por ahora no hay espacio disponible${d.barbero ? ` con ${d.barbero}` : ''}. Escribe *5* y un barbero te ayuda.`, 'menu');
    return con(`¿Qué día te sirve?\n${lista(dias.map((f) => nombreDia(f, cfg)))}\n(o escribe el día, ej: "sábado" o "15/12")`, 'fecha', dias);
  }
  if (!d.hora && d.horaPedida) {
    const pedida = d.horaPedida;
    const dur = Number(buscarServicio(d.servicio, cfg)?.duracion_min || 30);
    const candidatos = d.barbero ? [d.barbero] : barberos.map((b) => b.nombre);
    if (candidatos.some((b) => !motivoNoDisponible({ fecha: d.fecha, hora: d.horaPedida, duracion: dur, barbero: b, excluirId: d.reprogramarId || null }, cfg))) {
      d.hora = d.horaPedida;
    } else {
      const cerca = horasCercanas(d.horaPedida, d, cfg);
      delete d.horaPedida;
      if (cerca.length) {
        return con(`A las ${horaBonita(pedida)} no hay espacio el ${fechaLarga(d.fecha)}. Te puedo ofrecer:\n${lista(cerca.map(horaBonita))}`, 'hora', cerca);
      }
    }
    delete d.horaPedida;
  }
  if (!d.hora) {
    const horas = horasLibres(d, cfg);
    if (!horas.length) {
      delete d.periodo;
      return siguientePaso(estado, cliente, cfg, `${prefijo}No quedan horas en ese momento del día.\n`);
    }
    return con(`¿A qué hora el ${fechaLarga(d.fecha)}?\n${lista(horas.map(horaBonita))}\n(o escribe la hora, ej: "4pm")`, 'hora', horas);
  }
  const s = buscarServicio(d.servicio, cfg);
  const accion = d.reprogramarId ? 'Muevo tu cita a' : 'Te agendo';
  return con(`${accion}: *${s?.nombre || d.servicio}*${d.barbero ? ` con *${d.barbero}*` : ''} el *${fechaLarga(d.fecha)}* a las *${horaBonita(d.hora)}*${s?.precio ? ` (${precio(s.precio)})` : ''}.\n¿Confirmo?\n1. Sí\n2. No, cambiar algo`, 'confirmar');
}

function textoCita(c) {
  return `${c.servicio} — ${fechaLarga(c.fecha)} a las ${horaBonita(c.hora)} con ${c.barbero}`;
}

/**
 * Responde un mensaje (o varios seguidos) del cliente.
 * Devuelve { texto, avisosDueno, pasarAHumano, huboReserva } igual que el agente con IA.
 */
export function responderGuiado(clienteId, textoCliente, { cfg = negocio() } = {}) {
  const r = { texto: null, avisosDueno: [], pasarAHumano: null, huboReserva: false };
  let cliente = clientePorId(clienteId);
  let estado = null;
  try { estado = cliente.estado_chat ? JSON.parse(cliente.estado_chat) : null; } catch { estado = null; }
  if (estado && Date.now() - estado.actualizado > VIGENCIA_MIN * 60_000) estado = null;
  estado ||= { paso: 'inicio', datos: {}, fallos: 0 };

  const texto = String(textoCliente || '').trim();
  const t = normalizar(texto);
  const opcion = interpretarOpcion(texto);
  const intencion = interpretarIntencion(texto);
  const nombreCliente = cliente.nombre || cliente.telefono;

  const guardar = () => {
    estado.actualizado = Date.now();
    actualizarCliente(clienteId, { estado_chat: estado.paso === 'inicio' ? null : estado });
  };
  const responder = (txt) => { r.texto = txt; guardar(); return r; };
  const reiniciar = () => { estado = { paso: 'menu', datos: {}, fallos: 0 }; };
  const noEntendi = (repetir) => {
    estado.fallos = (estado.fallos || 0) + 1;
    if (estado.fallos >= 3) {
      estado.fallos = 0;
      return responder(`Perdona, no te estoy entendiendo 🙈. Escribe *5* para que un barbero te atienda, o *menú* para ver las opciones.`);
    }
    return responder(`No te entendí 🙈\n${repetir}`);
  };

  // --- Comandos que funcionan en cualquier momento ---
  if (/^(menu|inicio|volver|salir|atras)$/.test(t) || (/^cancelar$/.test(t) && !['menu', 'inicio', 'citas_accion', 'confirmar_cancelar'].includes(estado.paso))) {
    reiniciar();
    return responder(menu(cfg, cliente, false));
  }
  if (intencion === 'baja') {
    actualizarCliente(clienteId, { recordatorios_activos: 0 });
    registrarEvento('recordatorios_pausados', `cliente ${clienteId} (asistente guiado)`);
    reiniciar();
    return responder('Listo, no te enviaremos más recordatorios. Cuando quieras volver, escríbenos por aquí. 💈');
  }
  if (intencion === 'humano' || (opcion === 5 && ['menu', 'inicio'].includes(estado.paso))) {
    r.pasarAHumano = `pidió hablar con una persona: "${texto.slice(0, 120)}"`;
    reiniciar();
    estado.paso = 'inicio';
    return responder('Claro, ya le aviso a un barbero para que te escriba por aquí. 🙌');
  }

  // --- Pasos de una conversación en curso ---
  const d = estado.datos;
  switch (estado.paso) {
    case 'nombre': {
      const limpio = texto.replace(/^(me llamo|soy|mi nombre es|es)\s+/i, '').replace(/[^\p{L}\s'-]/gu, '').trim();
      if (limpio.length < 2 || limpio.length > 40 || limpio.split(/\s+/).length > 4) return noEntendi('¿Cuál es tu nombre?');
      const nombre = limpio.split(/\s+/).map((p) => p[0].toUpperCase() + p.slice(1).toLowerCase()).join(' ');
      cliente = actualizarCliente(clienteId, { nombre });
      return responder(siguientePaso(estado, cliente, cfg, `Mucho gusto, ${nombre.split(' ')[0]}. `));
    }
    case 'servicio': {
      const elegido = opcion && estado.opciones?.[opcion - 1] ? estado.opciones[opcion - 1] : interpretarServicio(texto, cfg.servicios)?.nombre;
      extraerDatos(texto, d, cfg);
      if (!elegido) return noEntendi(`Responde con el número del servicio:\n${lista(estado.opciones)}`);
      d.servicio = elegido;
      return responder(siguientePaso(estado, cliente, cfg));
    }
    case 'barbero': {
      let elegido;
      if (opcion && estado.opciones?.[opcion - 1]) elegido = opcion === estado.opciones.length ? null : estado.opciones[opcion - 1];
      else {
        const b = interpretarBarbero(texto, barberosActivos(cfg));
        elegido = b === null ? null : b?.nombre;
      }
      if (elegido === undefined) return noEntendi(`Responde con el número:\n${lista(estado.opciones)}`);
      d.barbero = elegido;
      extraerDatos(texto, d, cfg);
      return responder(siguientePaso(estado, cliente, cfg));
    }
    case 'fecha': {
      if (opcion && estado.opciones?.[opcion - 1] && !interpretarFecha(texto, ahora(cfg.zona_horaria).fecha)) d.fecha = estado.opciones[opcion - 1];
      extraerDatos(texto, d, cfg);
      if (!d.fecha) return noEntendi(`Elige un número o escribe el día:\n${lista(estado.opciones.map((f) => nombreDia(f, cfg)))}`);
      if (d.fecha < ahora(cfg.zona_horaria).fecha) { delete d.fecha; return noEntendi('Esa fecha ya pasó. ¿Qué día te sirve?'); }
      return responder(siguientePaso(estado, cliente, cfg));
    }
    case 'hora': {
      const fechaAntes = d.fecha;
      if (opcion && estado.opciones?.[opcion - 1]) d.hora = estado.opciones[opcion - 1];
      else {
        extraerDatos(texto, d, cfg);
        if (d.fecha !== fechaAntes) return responder(siguientePaso(estado, cliente, cfg));
        if (!d.horaPedida && !interpretarPeriodo(texto)) return noEntendi(`Elige un número o escribe la hora (ej: "4pm"):\n${lista(estado.opciones.map(horaBonita))}`);
      }
      return responder(siguientePaso(estado, cliente, cfg));
    }
    case 'confirmar': {
      if (esSi(texto)) {
        try {
          if (d.reprogramarId) {
            const n = reprogramarCita(d.reprogramarId, { fecha: d.fecha, hora: d.hora, barbero: d.barbero || undefined }, cfg);
            r.huboReserva = true;
            r.avisosDueno.push(`🔁 Reprogramada: ${nombreCliente} — ahora ${fechaLarga(n.fecha)} ${horaBonita(n.hora)} con ${n.barbero}`);
            reiniciar(); estado.paso = 'inicio';
            return responder(`✅ ¡Listo! Tu cita quedó para el *${fechaLarga(n.fecha)}* a las *${horaBonita(n.hora)}* con ${n.barbero}.`);
          }
          if (requiereAprobacion(cliente, cfg)) {
            r.pasarAHumano = `quiere cita: ${d.servicio}${d.barbero ? ` con ${d.barbero}` : ''} el ${fechaLarga(d.fecha)} a las ${horaBonita(d.hora)}. Tiene ${cliente.faltas} faltas, por eso no se agendó sola: créala desde el panel si la apruebas`;
            reiniciar(); estado.paso = 'inicio';
            return responder('Listo, ya le pasé tu solicitud a un barbero para que te confirme el espacio en un momento. 🙌');
          }
          const c = crearCita({ clienteId, fecha: d.fecha, hora: d.hora, servicio: d.servicio, barbero: d.barbero || undefined }, cfg);
          r.huboReserva = true;
          r.avisosDueno.push(`📅 Nueva cita: ${nombreCliente} — ${fechaLarga(c.fecha)} ${horaBonita(c.hora)}, ${c.servicio} con ${c.barbero}${avisoFaltas(cliente, cfg)}`);
          reiniciar(); estado.paso = 'inicio';
          const dir = cfg.direccion ? `\n📍 ${cfg.direccion}` : '';
          const politica = cfg.politica_cancelacion ? `\n${cfg.politica_cancelacion}` : '';
          return responder(`✅ ¡Listo${primerNombre(cliente) ? `, ${primerNombre(cliente)}` : ''}! Te esperamos el *${fechaLarga(c.fecha)}* a las *${horaBonita(c.hora)}* con *${c.barbero}*.${dir}${politica}`);
        } catch (e) {
          delete d.hora;
          return responder(siguientePaso(estado, cliente, cfg, `Uy, ese espacio ya no está disponible (${e.message}).\n`));
        }
      }
      if (esNo(texto)) {
        const opciones = ['Cambiar el día', 'Cambiar la hora', 'Cambiar el servicio', 'Cambiar el barbero', 'Ya no quiero la cita'];
        estado.paso = 'cambiar';
        estado.opciones = opciones;
        return responder(`¿Qué quieres cambiar?\n${lista(opciones)}`);
      }
      extraerDatos(texto, d, cfg);
      if (interpretarFecha(texto, ahora(cfg.zona_horaria).fecha) || interpretarHora(texto)) { delete d.hora; return responder(siguientePaso(estado, cliente, cfg)); }
      return noEntendi('Responde *1* para confirmar o *2* para cambiar algo.');
    }
    case 'cambiar': {
      const n = opcion || 0;
      if (n === 1) { delete d.fecha; delete d.hora; } else if (n === 2) { delete d.hora; } else if (n === 3) { delete d.servicio; delete d.hora; } else if (n === 4) { d.barbero = undefined; delete d.hora; } else if (n === 5) { reiniciar(); return responder(`Listo, no agendé nada. ${menu(cfg, cliente, false)}`); } else {
        extraerDatos(texto, d, cfg);
        if (!interpretarFecha(texto, ahora(cfg.zona_horaria).fecha) && !interpretarHora(texto)) return noEntendi(`Responde con un número:\n${lista(estado.opciones)}`);
        delete d.hora;
      }
      return responder(siguientePaso(estado, cliente, cfg));
    }
    case 'citas_elegir': {
      const id = opcion && estado.opciones?.[opcion - 1];
      if (!id) return noEntendi(`Responde con el número de la cita:\n${lista(citasFuturasDeCliente(clienteId, cfg).map(textoCita))}`);
      estado.datos.citaId = id;
      return accionesCita(estado.accion);
    }
    case 'citas_accion': {
      const accion = opcion === 1 || intencion === 'reprogramar' ? 'reprogramar' : opcion === 2 || /cancel/.test(t) ? 'cancelar' : opcion === 3 ? 'menu' : null;
      if (!accion) return noEntendi('Responde:\n1. Cambiar fecha u hora\n2. Cancelarla\n3. Volver al menú');
      if (accion === 'menu') { reiniciar(); return responder(menu(cfg, cliente, false)); }
      return accionesCita(accion);
    }
    case 'confirmar_cancelar': {
      if (esSi(texto)) {
        const c = citasFuturasDeCliente(clienteId, cfg).find((x) => x.id === d.citaId);
        reiniciar(); estado.paso = 'inicio';
        if (!c) return responder('Esa cita ya no está activa.');
        cambiarEstadoCita(c.id, 'cancelada');
        r.huboReserva = true;
        r.avisosDueno.push(`❌ Cancelada: ${nombreCliente} — ${fechaLarga(c.fecha)} ${horaBonita(c.hora)} con ${c.barbero}`);
        return responder('Listo, tu cita quedó cancelada. Cuando quieras agendar otra, escríbenos. 💈');
      }
      if (esNo(texto)) { reiniciar(); return responder(`Perfecto, tu cita sigue en pie. 👍\n\n${menu(cfg, cliente, false)}`); }
      return noEntendi('¿Seguro que quieres cancelarla?\n1. Sí, cancelar\n2. No');
    }
    default: break;
  }

  // --- Sin conversación en curso: menú principal ---
  function accionesCita(accion) {
    const c = citasFuturasDeCliente(clienteId, cfg).find((x) => x.id === estado.datos.citaId);
    if (!c) { reiniciar(); return responder('Esa cita ya no está activa.'); }
    if (accion === 'cancelar') {
      estado.paso = 'confirmar_cancelar';
      return responder(`¿Seguro que quieres cancelar tu cita de ${textoCita(c)}?\n1. Sí, cancelar\n2. No`);
    }
    if (accion === 'reprogramar') {
      estado.datos = { reprogramarId: c.id, servicio: c.servicio, barbero: c.barbero };
      extraerDatos(texto, estado.datos, cfg);
      return responder(siguientePaso(estado, cliente, cfg));
    }
    estado.paso = 'citas_accion';
    return responder(`Tu cita: *${textoCita(c)}*.\n¿Qué quieres hacer?\n1. Cambiar fecha u hora\n2. Cancelarla\n3. Volver al menú`);
  }

  const enMenu = estado.paso === 'menu';
  const accion = (enMenu && opcion) ? ({ 1: 'agendar', 2: 'citas', 3: 'precios', 4: 'horario' }[opcion] || null) : intencion;
  // Si escribió día u hora sin más ("el sábado a las 3"), se entiende que quiere agendar.
  const quiereAgendar = accion === 'agendar' || (!accion && (interpretarFecha(texto, ahora(cfg.zona_horaria).fecha) || interpretarHora(texto)));

  if (accion === 'citas' || accion === 'cancelar' || accion === 'reprogramar') {
    const citas = citasFuturasDeCliente(clienteId, cfg);
    if (!citas.length) {
      reiniciar();
      return responder(`No tienes citas próximas. ¿Quieres agendar una? Responde *1*.\n\n${menu(cfg, cliente, false)}`);
    }
    estado = { paso: 'citas_accion', datos: {}, fallos: 0, accion: accion === 'citas' ? null : accion };
    if (citas.length > 1) {
      estado.paso = 'citas_elegir';
      estado.opciones = citas.map((c) => c.id);
      return responder(`Tienes estas citas:\n${lista(citas.map(textoCita))}\n¿Cuál? Responde con el número.`);
    }
    estado.datos.citaId = citas[0].id;
    return accionesCita(estado.accion);
  }
  if (accion === 'precios') { reiniciar(); return responder(textoPrecios(cfg)); }
  if (accion === 'horario' || accion === 'direccion') { reiniciar(); return responder(textoHorario(cfg)); }
  if (quiereAgendar) {
    const pendientes = citasFuturasDeCliente(clienteId, cfg);
    estado = { paso: 'agendar', datos: {}, fallos: 0 };
    extraerDatos(texto, estado.datos, cfg);
    const aviso = pendientes.length ? `(Ya tienes una cita el ${fechaLarga(pendientes[0].fecha)} a las ${horaBonita(pendientes[0].hora)}; esta sería otra.)\n` : '';
    return responder(siguientePaso(estado, cliente, cfg, aviso));
  }
  if (accion === 'gracias') { reiniciar(); estado.paso = 'inicio'; return responder('¡Con gusto! 💈'); }
  if (enMenu && opcion) return noEntendi(menu(cfg, cliente, false));
  reiniciar();
  return responder(menu(cfg, cliente, true));
}
