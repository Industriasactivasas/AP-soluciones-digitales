import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { abrirBD, guardarNegocio, crearOObtenerCliente, actualizarCliente, normalizarTelefono } from '../src/db.js';
import { disponibilidad, crearCita, motivoNoDisponible, cambiarEstadoCita, reprogramarCita } from '../src/agenda.js';
import { clientesParaRecordar } from '../src/agents/recordatorios.js';
import { textoAgenda } from '../src/agents/agenda-diaria.js';
import { ahora, sumarDias, diaSemana } from '../src/tiempo.js';

let cfg;
let fecha; // un martes futuro

before(() => {
  abrirBD(':memory:');
  cfg = guardarNegocio({
    nombre: 'Barbería Prueba',
    barberos: [{ nombre: 'Juan', activo: true, dias_libres: [] }, { nombre: 'Pedro', activo: true, dias_libres: ['martes'] }],
  });
  fecha = sumarDias(ahora(cfg.zona_horaria).fecha, 2);
  while (diaSemana(fecha) !== 2) fecha = sumarDias(fecha, 1);
});

test('normaliza teléfonos colombianos', () => {
  assert.equal(normalizarTelefono('300 123 4567'), '573001234567');
  assert.equal(normalizarTelefono('+57 300-123-4567'), '573001234567');
});

test('disponibilidad respeta horario, descanso y días libres', () => {
  const libres = disponibilidad({ fecha, servicio: 'Corte de cabello' }, cfg);
  assert.equal(libres[0].hora, '09:00');
  assert.ok(libres.every((x) => !x.barberos.includes('Pedro')), 'Pedro descansa los martes');
  assert.ok(!libres.some((x) => x.hora === '13:00'), 'no se ofrece en el descanso');
  assert.ok(libres.every((x) => x.hora <= '20:20'), 'el corte de 40 min debe terminar antes del cierre');
});

test('no permite reservas cruzadas y asigna barbero libre', () => {
  const c1 = crearOObtenerCliente('3001111111', { nombre: 'Ana' });
  const c2 = crearOObtenerCliente('3002222222', { nombre: 'Luis' });
  const cita = crearCita({ clienteId: c1.id, fecha, hora: '10:00', servicio: 'corte' }, cfg);
  assert.equal(cita.barbero, 'Juan');
  assert.throws(() => crearCita({ clienteId: c2.id, fecha, hora: '10:20', servicio: 'Corte de cabello' }, cfg), /ya tiene una cita|no trabaja/);
  assert.match(motivoNoDisponible({ fecha, hora: '13:10', duracion: 30, barbero: 'Juan' }, cfg), /descanso/);
  const movida = reprogramarCita(cita.id, { fecha, hora: '11:00' }, cfg);
  assert.equal(movida.hora, '11:00');
  assert.match(textoAgenda(fecha, { cfg }), /Ana — Corte de cabello/);
});

test('recordatorio a los 15 días sin cita futura, y se reinicia al cortarse', () => {
  const hoy = ahora(cfg.zona_horaria).fecha;
  const c = crearOObtenerCliente('3003333333', { nombre: 'Mario' });
  actualizarCliente(c.id, { ultimo_corte: sumarDias(hoy, -16) });
  const otro = crearOObtenerCliente('3004444444');
  actualizarCliente(otro.id, { ultimo_corte: sumarDias(hoy, -5) });

  let lista = clientesParaRecordar(cfg, hoy).map((x) => x.id);
  assert.ok(lista.includes(c.id));
  assert.ok(!lista.includes(otro.id));

  // Ya se le escribió hoy: no se repite hasta pasados los días de insistencia
  actualizarCliente(c.id, { ultimo_recordatorio: `${hoy} 10:00`, recordatorios_ciclo: 1 });
  assert.ok(!clientesParaRecordar(cfg, hoy).some((x) => x.id === c.id));
  assert.ok(clientesParaRecordar(cfg, sumarDias(hoy, 7)).some((x) => x.id === c.id), 'segundo intento a los 7 días');
  actualizarCliente(c.id, { recordatorios_ciclo: 2 });
  assert.ok(!clientesParaRecordar(cfg, sumarDias(hoy, 14)).some((x) => x.id === c.id), 'máximo 2 por ciclo');

  // Con cita reservada no se le recuerda
  const cita = crearCita({ clienteId: otro.id, fecha, hora: '15:00', servicio: 'Barba' }, cfg);
  actualizarCliente(otro.id, { ultimo_corte: sumarDias(hoy, -30) });
  assert.ok(!clientesParaRecordar(cfg, hoy).some((x) => x.id === otro.id));
  cambiarEstadoCita(cita.id, 'completada');
});
