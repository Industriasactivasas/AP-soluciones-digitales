// AGENTE DE MEMORIA
// Después de cada conversación lee lo hablado y actualiza la ficha del cliente:
// un resumen acumulado + preferencias. Así el asistente nunca "olvida" a nadie,
// aunque la conversación tenga meses. (Además, cada mensaje queda guardado completo
// en la base de datos y se puede ver en el panel.)
import { z } from 'zod';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { claude, parametrosBase } from './claude.js';
import { clientePorId, actualizarCliente, bd, registrarEvento } from '../db.js';
import { historialCitas } from '../agenda.js';

const Ficha = z.object({
  nombre: z.string().nullable().describe('Nombre real del cliente si lo dijo; null si no se sabe'),
  resumen: z.string().describe('Resumen acumulado de quién es el cliente y lo conversado, máx. 700 caracteres'),
  preferencias: z.object({
    estilo_corte: z.string().nullable(),
    barbero_preferido: z.string().nullable(),
    dias_u_horas_preferidas: z.string().nullable(),
    otros: z.array(z.string()).describe('Otros datos útiles: gustos, alergias, cumpleaños, etc.'),
  }),
  pendientes: z.string().nullable().describe('Algo que quedó pendiente con el cliente, o null'),
});

export async function actualizarMemoria(clienteId, { cliente: clienteApi = claude() } = {}) {
  const c = clientePorId(clienteId);
  if (!c || !clienteApi) return null;

  // Solo los mensajes nuevos desde la última actualización (más algo de contexto).
  const desde = c.memoria_actualizada || '1970-01-01';
  const nuevos = bd().prepare(`SELECT rol, texto, fecha FROM mensajes WHERE cliente_id = ? AND fecha > ?
    ORDER BY id DESC LIMIT 80`).all(clienteId, desde).reverse();
  if (!nuevos.length) return null;

  const conversacion = nuevos.map((m) => `[${m.fecha.slice(0, 16).replace('T', ' ')}] ${m.rol}: ${m.texto}`).join('\n');
  const citas = historialCitas(clienteId, 8).map((x) => `${x.fecha} ${x.hora} ${x.servicio} con ${x.barbero} (${x.estado})`).join('; ');

  const respuesta = await clienteApi.beta.messages.parse(parametrosBase({
    system: 'Mantienes la ficha de memoria de los clientes de una barbería. Integra lo nuevo con lo que ya se sabía, sin perder datos anteriores que sigan siendo válidos. Escribe en español, conciso y concreto.',
    messages: [{
      role: 'user',
      content: `Ficha actual:
- Nombre: ${c.nombre || '(desconocido)'}
- Resumen: ${c.memoria || '(vacío)'}
- Preferencias: ${c.preferencias || '(vacío)'}
- Notas del barbero: ${c.notas || '(ninguna)'}
- Citas: ${citas || '(ninguna)'}

Mensajes nuevos (cliente = el cliente, bot = asistente, barbero = el barbero en persona, recordatorio = mensaje automático):
${conversacion}

Devuelve la ficha actualizada.`,
    }],
    output_config: { format: betaZodOutputFormat(Ficha) },
  }));

  const ficha = respuesta.parsed_output;
  if (!ficha) return null;
  const cambios = {
    memoria: [ficha.resumen, ficha.pendientes ? `Pendiente: ${ficha.pendientes}` : ''].filter(Boolean).join(' '),
    preferencias: ficha.preferencias,
    memoria_actualizada: nuevos[nuevos.length - 1].fecha,
  };
  if (ficha.nombre && !c.nombre) cambios.nombre = ficha.nombre;
  if (ficha.preferencias.barbero_preferido && !c.barbero_preferido) cambios.barbero_preferido = ficha.preferencias.barbero_preferido;
  actualizarCliente(clienteId, cambios);
  registrarEvento('memoria_actualizada', `cliente ${clienteId}`);
  return ficha;
}
