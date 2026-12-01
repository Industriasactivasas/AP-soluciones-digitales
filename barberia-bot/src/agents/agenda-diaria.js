// AGENTE DE AGENDA DIARIA
// Arma la lista de cortes reservados del día (por hora y por barbero) con las notas de
// memoria de cada cliente, y la envía por WhatsApp al dueño y a cada barbero.
import { agendaDelDia } from '../agenda.js';
import { negocio } from '../db.js';
import { fechaLarga, horaBonita } from '../tiempo.js';

const ESTADOS = { reservada: '', completada: ' ✔️ atendido', no_asistio: ' 🚫 no vino', cancelada: ' ❌' };

function notaCorta(cita) {
  const notas = [];
  try {
    const p = cita.preferencias ? JSON.parse(cita.preferencias) : null;
    if (p?.estilo_corte) notas.push(p.estilo_corte);
  } catch { /* preferencias mal formadas */ }
  if (cita.notas) notas.push(cita.notas);
  if (cita.notas_cliente) notas.push(cita.notas_cliente);
  return notas.join(' · ');
}

export function textoAgenda(fecha, { barbero = null, cfg = negocio() } = {}) {
  let citas = agendaDelDia(fecha);
  if (barbero) citas = citas.filter((c) => c.barbero === barbero);
  const titulo = `💈 *${cfg.nombre}* — agenda del ${fechaLarga(fecha)}${barbero ? ` (${barbero})` : ''}`;
  if (!citas.length) return `${titulo}\n\nNo hay cortes reservados para este día.`;

  const total = citas.reduce((s, c) => s + (c.estado !== 'no_asistio' ? Number(c.precio || 0) : 0), 0);
  const porBarbero = {};
  for (const c of citas) (porBarbero[c.barbero] ||= []).push(c);

  const bloques = Object.entries(porBarbero).map(([b, lista]) => {
    const lineas = lista.map((c) => {
      const nombre = c.nombre || c.nombre_perfil || c.telefono;
      const nota = notaCorta(c);
      const conf = c.estado === 'reservada' ? (c.confirmacion === 'confirmada' ? ' ✅ confirmó' : c.confirmacion === 'pendiente' ? ' ⏳ sin confirmar' : '') : '';
      const faltas = Number(c.faltas || 0) ? ` ⚠️ ${c.faltas} falta(s)` : '';
      return `• ${horaBonita(c.hora)} — ${nombre} — ${c.servicio}${ESTADOS[c.estado] || ''}${conf}${faltas}${c.origen === 'sin_cita' ? ' (sin cita)' : ''}${nota ? `\n   📝 ${nota}` : ''}`;
    });
    return `*${b}* (${lista.length})\n${lineas.join('\n')}`;
  });

  return `${titulo}\n\n${bloques.join('\n\n')}\n\nTotal: ${citas.length} cortes · estimado $${total.toLocaleString('es-CO')}`;
}
