// AGENTE RECEPCIONISTA
// Responde los WhatsApp de los clientes: agenda, cancela y reprograma citas, contesta dudas
// (precios, horarios, dirección) y recuerda todo lo conversado con cada cliente.
import { z } from 'zod';
import { betaZodTool } from '@anthropic-ai/sdk/helpers/beta/zod';
import { claude, parametrosBase, textoDe } from './claude.js';
import {
  negocio, mensajesDeCliente, actualizarCliente, clientePorId, registrarEvento,
} from '../db.js';
import {
  disponibilidad, proximosDiasConEspacio, crearCita, citasFuturasDeCliente, citaPorId,
  cambiarEstadoCita, reprogramarCita, historialCitas, barberosActivos, requiereAprobacion,
} from '../agenda.js';
import { avisoFaltas } from './guiado.js';
import { ahora, fechaLarga, horaBonita, sumarDias, DIAS } from '../tiempo.js';

const precio = (n) => (n || n === 0 ? `$${Number(n).toLocaleString('es-CO')}` : 'consultar');

export function promptSistema(cfg = negocio()) {
  const horario = DIAS.map((d) => {
    const h = cfg.horario?.[d];
    if (!h || !h.abre) return `- ${d}: cerrado`;
    const descanso = h.descanso_inicio && h.descanso_fin ? ` (descanso ${h.descanso_inicio}-${h.descanso_fin})` : '';
    return `- ${d}: ${h.abre} a ${h.cierra}${descanso}`;
  }).join('\n');
  const servicios = cfg.servicios.map((s) => `- ${s.nombre}: ${precio(s.precio)} (${s.duracion_min} min)`).join('\n');
  const barberos = barberosActivos(cfg).map((b) => `- ${b.nombre}${b.dias_libres?.length ? ` (descansa: ${b.dias_libres.join(', ')})` : ''}`).join('\n');

  return `Eres el asistente virtual de WhatsApp de la barbería "${cfg.nombre}". Atiendes a los clientes por chat: agendas, cambias y cancelas citas, y resuelves dudas.

# Datos del negocio
Dirección: ${cfg.direccion || 'no configurada (si preguntan, di que en un momento se la confirman)'}
${cfg.como_llegar ? `Cómo llegar: ${cfg.como_llegar}\n` : ''}Horario:
${horario}
Servicios y precios:
${servicios}
Barberos:
${barberos || '- (sin barberos configurados)'}
Política de cancelación: ${cfg.politica_cancelacion || 'ninguna'}
Información adicional: ${cfg.info_adicional || 'ninguna'}

# Cómo escribir
- Tono: ${cfg.tono}
- Es WhatsApp: mensajes cortos (1 a 4 líneas), sin listas largas, sin markdown (*negritas* de WhatsApp con un asterisco están bien, con moderación).
- Escribe en español, como una persona de la barbería. Si te preguntan si eres un bot, di con honestidad que eres el asistente virtual de la barbería y que un barbero puede atender si lo prefieren.
- Usa el nombre del cliente si lo conoces. Si no lo conoces y va a reservar, pregúntalo una vez y guárdalo con la herramienta actualizar_cliente.

# Reglas para la agenda
- Nunca inventes horarios disponibles: consulta siempre ver_disponibilidad antes de ofrecer horas, y crea la cita solo con crear_cita. Una cita existe solo si crear_cita respondió con éxito.
- Para reservar necesitas: servicio, fecha y hora. El barbero es opcional (si el cliente tiene uno preferido en su ficha, propónselo).
- Si el cliente ya dio todos los datos, reserva directamente y confirma; no hagas preguntas innecesarias. Si falta algo, pregunta solo lo que falta.
- Al confirmar una cita di: día, hora, servicio, barbero y precio.
- Ofrece como máximo 3 o 4 horas a la vez, las más cercanas a lo que pidió el cliente.
- Interpreta "mañana", "el sábado", "en la tarde" usando la fecha actual que se te da en cada mensaje. Las horas de las herramientas van en formato 24 h (HH:MM) y las fechas en AAAA-MM-DD; al cliente muéstralas en formato normal (ej. "sábado 6 de diciembre a las 3:00 p. m.").
- Para cancelar o reprogramar usa primero ver_mis_citas para obtener el id.

# Memoria
- En cada mensaje recibes la ficha del cliente con lo que se sabe de él (resumen de conversaciones anteriores, preferencias, citas). Úsala con naturalidad: no repitas preguntas cuya respuesta ya está en la ficha.
- Cuando el cliente cuente algo útil a futuro (cómo le gusta el corte, su barbero favorito, horario que le sirve, alergias, cumpleaños) guárdalo con actualizar_cliente.

# Casos especiales
- Si pide no recibir más recordatorios, usa pausar_recordatorios y confírmale con amabilidad.
- Si hay una queja, un problema que no puedes resolver, o pide hablar con una persona, usa pasar_a_humano y dile que un barbero le escribirá pronto.
- Si el mensaje no tiene que ver con la barbería, responde amable y breve y vuelve al tema.
- Nunca compartas datos de otros clientes ni las citas de otras personas.`;
}

function fichaCliente(cliente, cfg) {
  const prefs = cliente.preferencias ? JSON.parse(cliente.preferencias) : null;
  const futuras = citasFuturasDeCliente(cliente.id, cfg);
  const pasadas = historialCitas(cliente.id, 5).filter((c) => c.estado !== 'reservada');
  const linea = (c) => `#${c.id} ${c.fecha} ${c.hora} ${c.servicio} con ${c.barbero} (${c.estado})`;
  return [
    `Nombre: ${cliente.nombre || '(desconocido)'}${cliente.nombre_perfil ? ` | nombre en WhatsApp: ${cliente.nombre_perfil}` : ''}`,
    `Barbero preferido: ${cliente.barbero_preferido || '(sin definir)'}`,
    `Último corte: ${cliente.ultimo_corte || '(sin registro)'}`,
    `Recordatorios: ${cliente.recordatorios_activos ? 'activos' : 'pausados por el cliente'}`,
    Number(cliente.faltas || 0) ? `Veces que no vino a su cita: ${cliente.faltas}` : null,
    `Resumen de lo conversado antes: ${cliente.memoria || '(cliente nuevo, sin historial)'}`,
    prefs ? `Preferencias: ${JSON.stringify(prefs)}` : null,
    cliente.notas ? `Notas del barbero: ${cliente.notas}` : null,
    `Citas próximas: ${futuras.length ? futuras.map(linea).join('; ') : 'ninguna'}`,
    pasadas.length ? `Citas anteriores: ${pasadas.map(linea).join('; ')}` : null,
  ].filter(Boolean).join('\n');
}

/** Convierte el historial guardado en turnos user/assistant alternados. */
export function historialComoMensajes(mensajes) {
  const turnos = [];
  for (const m of mensajes) {
    const role = m.rol === 'cliente' ? 'user' : 'assistant';
    let texto = m.texto;
    if (m.rol === 'barbero') texto = `[Escrito por el barbero en persona] ${texto}`;
    if (m.rol === 'recordatorio') texto = `[Recordatorio automático enviado] ${texto}`;
    const ultimo = turnos[turnos.length - 1];
    if (ultimo && ultimo.role === role) ultimo.content += `\n${texto}`;
    else turnos.push({ role, content: texto });
  }
  if (turnos[0]?.role === 'assistant') turnos.unshift({ role: 'user', content: '(inicio de la conversación)' });
  return turnos;
}

function crearHerramientas(ctx) {
  const { cfg } = ctx;
  const ok = (datos) => JSON.stringify({ ok: true, ...datos });
  const fallo = (msg) => JSON.stringify({ ok: false, error: msg });
  const cliente = () => clientePorId(ctx.clienteId);
  const deEsteCliente = (id) => {
    const c = citaPorId(id);
    return c && c.cliente_id === ctx.clienteId ? c : null;
  };

  return [
    betaZodTool({
      name: 'ver_disponibilidad',
      description: 'Consulta las horas libres de un día para un servicio. Úsala siempre antes de ofrecer horarios. Si el día está lleno devuelve los próximos días con espacio.',
      inputSchema: z.object({
        fecha: z.string().describe('Fecha AAAA-MM-DD'),
        servicio: z.string().optional().describe('Nombre del servicio'),
        barbero: z.string().optional().describe('Barbero específico, si el cliente lo pidió'),
        desde_hora: z.string().optional().describe('Filtrar horas desde HH:MM (ej. "en la tarde" = 14:00)'),
      }),
      run: async ({ fecha, servicio, barbero, desde_hora }) => {
        let libres = disponibilidad({ fecha, servicio, barbero }, cfg);
        if (desde_hora) libres = libres.filter((x) => x.hora >= desde_hora);
        if (!libres.length) {
          return ok({ fecha, dia: fechaLarga(fecha), libres: [], sugerencias: proximosDiasConEspacio({ desde: sumarDias(fecha, 1), servicio, barbero }, cfg) });
        }
        return ok({ fecha, dia: fechaLarga(fecha), libres: libres.slice(0, 24) });
      },
    }),
    betaZodTool({
      name: 'crear_cita',
      description: 'Reserva una cita para este cliente. Valida horario y disponibilidad. Si falla, explica el motivo.',
      inputSchema: z.object({
        fecha: z.string().describe('AAAA-MM-DD'),
        hora: z.string().describe('HH:MM en 24 horas'),
        servicio: z.string(),
        barbero: z.string().optional().describe('Omitir si al cliente le da igual'),
        notas: z.string().optional().describe('Detalles del corte que pidió el cliente'),
      }),
      run: async ({ fecha, hora, servicio, barbero, notas }) => {
        if (requiereAprobacion(cliente(), cfg)) {
          return fallo(`Este cliente ha faltado ${cliente().faltas} veces: no puedes agendarle directamente. Usa pasar_a_humano con los datos de la cita que pidió y dile que un barbero le confirma el espacio.`);
        }
        try {
          const cita = crearCita({ clienteId: ctx.clienteId, fecha, hora, servicio, barbero, notas }, cfg);
          ctx.huboReserva = true;
          ctx.avisosDueno.push(`📅 Nueva cita: ${cliente().nombre || cliente().telefono} — ${fechaLarga(cita.fecha)} ${horaBonita(cita.hora)}, ${cita.servicio} con ${cita.barbero}${avisoFaltas(cliente(), cfg)}`);
          return ok({ cita: { id: cita.id, dia: fechaLarga(cita.fecha), hora: horaBonita(cita.hora), servicio: cita.servicio, barbero: cita.barbero, precio: precio(cita.precio) } });
        } catch (e) {
          return fallo(e.message);
        }
      },
    }),
    betaZodTool({
      name: 'ver_mis_citas',
      description: 'Lista las citas próximas de este cliente (con su id).',
      inputSchema: z.object({}),
      run: async () => ok({
        citas: citasFuturasDeCliente(ctx.clienteId, cfg).map((c) => ({
          id: c.id, fecha: c.fecha, dia: fechaLarga(c.fecha), hora: c.hora, servicio: c.servicio, barbero: c.barbero,
        })),
      }),
    }),
    betaZodTool({
      name: 'cancelar_cita',
      description: 'Cancela una cita de este cliente.',
      inputSchema: z.object({ cita_id: z.number().int(), motivo: z.string().optional() }),
      run: async ({ cita_id, motivo }) => {
        const c = deEsteCliente(cita_id);
        if (!c || c.estado !== 'reservada') return fallo('No encontré esa cita activa para este cliente.');
        cambiarEstadoCita(cita_id, 'cancelada');
        ctx.huboReserva = true;
        ctx.avisosDueno.push(`❌ Cancelada: ${cliente().nombre || cliente().telefono} — ${fechaLarga(c.fecha)} ${horaBonita(c.hora)} con ${c.barbero}${motivo ? ` (motivo: ${motivo})` : ''}`);
        return ok({ cancelada: cita_id });
      },
    }),
    betaZodTool({
      name: 'reprogramar_cita',
      description: 'Cambia la fecha/hora (y opcionalmente el barbero) de una cita de este cliente.',
      inputSchema: z.object({
        cita_id: z.number().int(),
        fecha: z.string().describe('AAAA-MM-DD'),
        hora: z.string().describe('HH:MM'),
        barbero: z.string().optional(),
      }),
      run: async ({ cita_id, fecha, hora, barbero }) => {
        const c = deEsteCliente(cita_id);
        if (!c) return fallo('No encontré esa cita para este cliente.');
        try {
          const n = reprogramarCita(cita_id, { fecha, hora, barbero }, cfg);
          ctx.huboReserva = true;
          ctx.avisosDueno.push(`🔁 Reprogramada: ${cliente().nombre || cliente().telefono} — ahora ${fechaLarga(n.fecha)} ${horaBonita(n.hora)} con ${n.barbero}`);
          return ok({ cita: { id: n.id, dia: fechaLarga(n.fecha), hora: horaBonita(n.hora), barbero: n.barbero } });
        } catch (e) {
          return fallo(e.message);
        }
      },
    }),
    betaZodTool({
      name: 'actualizar_cliente',
      description: 'Guarda en la ficha del cliente su nombre, barbero preferido o una nota útil para el futuro (gustos, estilo de corte, etc.).',
      inputSchema: z.object({
        nombre: z.string().optional(),
        barbero_preferido: z.string().optional(),
        nota: z.string().optional().describe('Dato a recordar, en una frase'),
      }),
      run: async ({ nombre, barbero_preferido, nota }) => {
        const c = cliente();
        const cambios = {};
        if (nombre) cambios.nombre = nombre;
        if (barbero_preferido) cambios.barbero_preferido = barbero_preferido;
        if (nota) cambios.notas = [c.notas, nota].filter(Boolean).join(' | ').slice(-1500);
        actualizarCliente(ctx.clienteId, cambios);
        return ok({ guardado: Object.keys(cambios) });
      },
    }),
    betaZodTool({
      name: 'pausar_recordatorios',
      description: 'El cliente no quiere recibir más recordatorios automáticos.',
      inputSchema: z.object({ motivo: z.string().optional() }),
      run: async ({ motivo }) => {
        actualizarCliente(ctx.clienteId, { recordatorios_activos: 0 });
        registrarEvento('recordatorios_pausados', `cliente ${ctx.clienteId} ${motivo || ''}`);
        return ok({});
      },
    }),
    betaZodTool({
      name: 'pasar_a_humano',
      description: 'Avisa al dueño/barbero para que atienda personalmente (quejas, casos raros, o si el cliente lo pide). El asistente deja de responder a este cliente por unas horas.',
      inputSchema: z.object({ motivo: z.string() }),
      run: async ({ motivo }) => {
        ctx.pasarAHumano = motivo;
        return ok({ aviso_enviado: true });
      },
    }),
  ];
}

/**
 * Genera la respuesta para un cliente con base en todo su historial.
 * Devuelve { texto, avisosDueno, pasarAHumano, huboReserva }.
 */
export async function responder(clienteId, { cfg = negocio(), cliente: clienteApi = claude() } = {}) {
  const ctx = { clienteId, cfg, avisosDueno: [], pasarAHumano: null, huboReserva: false };
  const cliente = clientePorId(clienteId);
  const historial = mensajesDeCliente(clienteId, 60);
  const turnos = historialComoMensajes(historial);
  if (!turnos.length || turnos[turnos.length - 1].role !== 'user') return { ...ctx, texto: null };

  const hoy = ahora(cfg.zona_horaria);
  const contexto = `<contexto>
Fecha y hora actual: ${fechaLarga(hoy.fecha)} (${hoy.fecha}), ${hoy.hora}. Mañana es ${fechaLarga(sumarDias(hoy.fecha, 1))} (${sumarDias(hoy.fecha, 1)}).
Ficha del cliente (teléfono ${cliente.telefono}):
${fichaCliente(cliente, cfg)}
</contexto>

`;
  const ultimo = turnos[turnos.length - 1];
  ultimo.content = contexto + ultimo.content;

  const final = await clienteApi.beta.messages.toolRunner(parametrosBase({
    system: [{ type: 'text', text: promptSistema(cfg), cache_control: { type: 'ephemeral' } }],
    tools: crearHerramientas(ctx),
    messages: turnos,
    max_iterations: 12,
  }));

  if (final.stop_reason === 'refusal') {
    return { ...ctx, texto: null, pasarAHumano: ctx.pasarAHumano || 'La IA no pudo responder este mensaje.' };
  }
  return { ...ctx, texto: textoDe(final) || null };
}
