// Prueba los agentes de punta a punta con respuestas simuladas de la API
// (no gasta dinero ni necesita clave): verifica que las herramientas reserven de verdad.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import Anthropic from '@anthropic-ai/sdk';
import { abrirBD, guardarNegocio, crearOObtenerCliente, guardarMensaje, clientePorId } from '../src/db.js';
import { responder, historialComoMensajes } from '../src/agents/recepcionista.js';
import { actualizarMemoria } from '../src/agents/memoria.js';
import { citasFuturasDeCliente } from '../src/agenda.js';
import { ahora, sumarDias, diaSemana } from '../src/tiempo.js';

function clienteFalso(guion) {
  const peticiones = [];
  const fetch = async (url, init) => {
    const cuerpo = JSON.parse(init.body);
    peticiones.push({ url: String(url), cuerpo, headers: init.headers });
    const contenido = guion[peticiones.length - 1](cuerpo);
    const respuesta = {
      id: `msg_${peticiones.length}`, type: 'message', role: 'assistant', model: cuerpo.model,
      content: contenido, stop_reason: contenido.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn',
      stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 },
    };
    return new Response(JSON.stringify(respuesta), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { cliente: new Anthropic({ apiKey: 'prueba', fetch, maxRetries: 0 }), peticiones };
}

let fecha;
before(() => {
  abrirBD(':memory:');
  guardarNegocio({ nombre: 'Barbería Prueba', barberos: [{ nombre: 'Juan', activo: true, dias_libres: [] }] });
  fecha = sumarDias(ahora('America/Bogota').fecha, 2);
  while (diaSemana(fecha) === 0) fecha = sumarDias(fecha, 1);
});

test('historial se convierte en turnos alternados', () => {
  const t = historialComoMensajes([
    { rol: 'recordatorio', texto: 'Hola, ya van 15 días' },
    { rol: 'cliente', texto: 'Hola' }, { rol: 'cliente', texto: 'quiero cita' },
  ]);
  assert.deepEqual(t.map((x) => x.role), ['user', 'assistant', 'user']);
  assert.equal(t[2].content, 'Hola\nquiero cita');
});

test('el recepcionista consulta disponibilidad, reserva y responde', async () => {
  const c = crearOObtenerCliente('3005556677', { nombre_perfil: 'Pipe' });
  guardarMensaje(c.id, 'cliente', `Hola, me llamo Felipe, quiero un corte el ${fecha} a las 10am`);

  const { cliente, peticiones } = clienteFalso([
    () => [{ type: 'tool_use', id: 'tu_1', name: 'ver_disponibilidad', input: { fecha, servicio: 'Corte de cabello' } }],
    () => [
      { type: 'tool_use', id: 'tu_2', name: 'actualizar_cliente', input: { nombre: 'Felipe' } },
      { type: 'tool_use', id: 'tu_3', name: 'crear_cita', input: { fecha, hora: '10:00', servicio: 'Corte de cabello' } },
    ],
    (cuerpo) => {
      const resultados = cuerpo.messages.at(-1).content;
      const cita = JSON.parse(resultados.find((r) => r.tool_use_id === 'tu_3').content[0]?.text ?? resultados.find((r) => r.tool_use_id === 'tu_3').content);
      assert.equal(cita.ok, true, JSON.stringify(cita));
      return [{ type: 'text', text: `¡Listo Felipe! Te esperamos a las ${cita.cita.hora} con ${cita.cita.barbero}.` }];
    },
  ]);

  const r = await responder(c.id, { cliente });
  assert.match(r.texto, /Listo Felipe/);
  assert.equal(r.huboReserva, true);
  assert.equal(r.avisosDueno.length, 1);
  assert.equal(citasFuturasDeCliente(c.id).length, 1);
  assert.equal(clientePorId(c.id).nombre, 'Felipe');

  const primera = peticiones[0].cuerpo;
  assert.equal(primera.fallbacks, 'default');
  assert.equal(primera.output_config.effort, 'low');
  assert.match(primera.system[0].text, /Barbería Prueba/);
  assert.match(primera.messages.at(-1).content, /Ficha del cliente/);
  assert.ok(primera.tools.some((t) => t.name === 'crear_cita'));
});

test('el agente de memoria guarda el resumen del cliente', async () => {
  const c = crearOObtenerCliente('3007778899');
  guardarMensaje(c.id, 'cliente', 'Soy Camilo, me gusta el degradado alto y prefiero los sábados');
  const ficha = {
    nombre: 'Camilo', resumen: 'Cliente nuevo, le gusta el degradado alto.',
    preferencias: { estilo_corte: 'degradado alto', barbero_preferido: null, dias_u_horas_preferidas: 'sábados', otros: [] },
    pendientes: null,
  };
  const { cliente } = clienteFalso([() => [{ type: 'text', text: JSON.stringify(ficha) }]]);
  await actualizarMemoria(c.id, { cliente });
  const guardado = clientePorId(c.id);
  assert.equal(guardado.nombre, 'Camilo');
  assert.match(guardado.memoria, /degradado alto/);
  assert.equal(JSON.parse(guardado.preferencias).dias_u_horas_preferidas, 'sábados');
});
