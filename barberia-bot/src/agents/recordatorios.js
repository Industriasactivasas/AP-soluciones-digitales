// AGENTE DE RECORDATORIOS
// Cada día busca a los clientes que ya cumplieron su ciclo (15 días por defecto desde su
// último corte) y les escribe un mensaje personalizado según lo que se sabe de ellos.
import { claude, parametrosBase, textoDe, describirError } from './claude.js';
import { bd, negocio } from '../db.js';
import { ahora, diasEntre } from '../tiempo.js';

/** Clientes a los que les toca recordatorio hoy. */
export function clientesParaRecordar(cfg = negocio(), hoy = ahora(cfg.zona_horaria).fecha) {
  const candidatos = bd().prepare(`
    SELECT c.* FROM clientes c
    WHERE c.recordatorios_activos = 1 AND c.ultimo_corte IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM citas ci WHERE ci.cliente_id = c.id AND ci.estado = 'reservada' AND ci.fecha >= ?)
      -- no juntar con otro mensaje automático reciente (aviso de cita, seguimiento de falta)
      AND NOT EXISTS (SELECT 1 FROM mensajes m WHERE m.cliente_id = c.id AND m.rol = 'recordatorio' AND m.fecha > ?
        AND (c.ultimo_recordatorio IS NULL OR substr(c.ultimo_recordatorio, 1, 10) <= c.ultimo_corte))
  `).all(hoy, new Date(Date.now() - 3 * 86400_000).toISOString());

  const max = Number(cfg.max_recordatorios_por_ciclo || 1);
  const insistir = Number(cfg.dias_entre_insistencias || 7);
  return candidatos.filter((c) => {
    // Prioridad: lo que puso el dueño a mano > el ritmo aprendido del cliente > lo general.
    const intervalo = Number(c.intervalo_dias || c.intervalo_aprendido || cfg.intervalo_recordatorio_dias || 15);
    const dias = diasEntre(c.ultimo_corte, hoy);
    if (dias < intervalo) return false;
    // ¿Ya se le escribió en este ciclo?
    const yaEnCiclo = c.ultimo_recordatorio && c.ultimo_recordatorio.slice(0, 10) > c.ultimo_corte;
    const enviados = yaEnCiclo ? Number(c.recordatorios_ciclo || 0) : 0;
    if (enviados >= max) return false;
    if (yaEnCiclo && diasEntre(c.ultimo_recordatorio.slice(0, 10), hoy) < insistir) return false;
    return true;
  }).map((c) => ({ ...c, dias_desde_corte: diasEntre(c.ultimo_corte, hoy) }));
}

export function mensajePlantilla(c, cfg = negocio()) {
  const nombre = c.nombre ? ` ${c.nombre.split(' ')[0]}` : '';
  const barbero = c.barbero_preferido ? ` ${c.barbero_preferido} te puede atender.` : '';
  return `¡Hola${nombre}! 💈 Ya van ${c.dias_desde_corte} días desde tu último corte en ${cfg.nombre}. ¿Te agendamos esta semana?${barbero} Respóndenos con el día y la hora que te sirven.`;
}

/** Redacta el recordatorio con IA usando la memoria del cliente. Si falla, usa la plantilla. */
export async function redactarRecordatorio(c, { cfg = negocio(), cliente: clienteApi = claude(), insistencia = false } = {}) {
  if (!clienteApi) return mensajePlantilla(c, cfg);
  try {
    const r = await clienteApi.beta.messages.create(parametrosBase({
      max_tokens: 2000,
      system: `Escribes recordatorios de WhatsApp para la barbería "${cfg.nombre}". Tono: ${cfg.tono}. Devuelve SOLO el texto del mensaje, sin comillas ni explicaciones.`,
      messages: [{
        role: 'user',
        content: `Escribe un recordatorio corto (máx. 3 líneas) invitando al cliente a reservar su próximo corte.
${insistencia ? 'Es un segundo recordatorio: no lo repitas igual, sé breve y nada insistente.\n' : ''}- Nombre: ${c.nombre || c.nombre_perfil || '(desconocido, no uses nombre)'}
- Días desde su último corte: ${c.dias_desde_corte}
- Barbero preferido: ${c.barbero_preferido || '(ninguno)'}
- Lo que sabemos de él: ${c.memoria || '(nada aún)'}
- Preferencias: ${c.preferencias || '(ninguna)'}
Termina invitándolo a responder con el día y la hora que le sirven. No inventes promociones ni precios.`,
      }],
    }));
    const texto = textoDe(r);
    if (r.stop_reason === 'refusal' || !texto || texto.length > 600) return mensajePlantilla(c, cfg);
    return texto;
  } catch (e) {
    console.warn('Recordatorio con plantilla:', describirError(e));
    return mensajePlantilla(c, cfg);
  }
}
