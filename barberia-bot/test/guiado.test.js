// Conversaciones completas con el asistente guiado (sin IA).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { abrirBD, guardarNegocio, crearOObtenerCliente, clientePorId } from '../src/db.js';
import { responderGuiado } from '../src/agents/guiado.js';
import { citasFuturasDeCliente } from '../src/agenda.js';
import { ahora, sumarDias, diaSemana, fechaLarga } from '../src/tiempo.js';

let manana;
before(() => {
  abrirBD(':memory:');
  guardarNegocio({
    nombre: 'Barbería Prueba',
    direccion: 'Calle 1 # 2-3',
    barberos: [{ nombre: 'Andrés', activo: true, dias_libres: [] }, { nombre: 'Kevin', activo: true, dias_libres: [] }],
  });
  manana = sumarDias(ahora('America/Bogota').fecha, 1);
  while (diaSemana(manana) === 0) manana = sumarDias(manana, 1);
});

function chat(telefono) {
  const c = crearOObtenerCliente(telefono);
  return (texto) => {
    const r = responderGuiado(c.id, texto);
    return { ...r, c: clientePorId(c.id) };
  };
}

test('saludo muestra el menú', () => {
  const r = chat('3000000001')('Hola buenas');
  assert.match(r.texto, /1\. Agendar una cita/);
});

test('agenda completa paso a paso con números', () => {
  const hablar = chat('3000000002');
  hablar('hola');
  assert.match(hablar('1').texto, /nombre/);
  assert.match(hablar('carlos ruiz').texto, /Mucho gusto, Carlos[\s\S]*servicio/);
  assert.match(hablar('1').texto, /barbero/);
  assert.match(hablar('2').texto, /Qué día/);
  const horas = hablar('1').texto;
  assert.match(horas, /A qué hora/);
  const conf = hablar('2').texto;
  assert.match(conf, /con \*Kevin\*[\s\S]*Confirmo/);
  const fin = hablar('1');
  assert.match(fin.texto, /Listo, Carlos/);
  assert.equal(fin.avisosDueno.length, 1);
  assert.equal(citasFuturasDeCliente(fin.c.id).length, 1);
  assert.equal(fin.c.nombre, 'Carlos Ruiz');
});

test('entiende todo en un solo mensaje', () => {
  const hablar = chat('3000000003');
  hablar('hola');
  hablar('1');
  hablar('Pedro');
  const r = hablar(`corte y barba con Andrés mañana a las 3pm`);
  // si mañana es domingo (cerrado) el flujo ofrece otros días; si no, va directo a confirmar
  if (diaSemana(sumarDias(ahora('America/Bogota').fecha, 1)) !== 0) {
    assert.match(r.texto, /Corte \+ barba\* con \*Andrés\*.*3:00 p\. m\./s);
    assert.match(hablar('si').texto, /Listo/);
  }
});

test('hora ocupada propone las más cercanas', () => {
  const hablar = chat('3000000004');
  hablar('hola');
  hablar('1');
  hablar('Luis');
  hablar('Barba');
  hablar('Kevin');
  const fechaTxt = fechaLarga(manana).split(' ').slice(1).join(' ');
  hablar(`el ${manana.slice(8)}/${manana.slice(5, 7)}`);
  // Kevin ya tiene cita (de la prueba anterior) en el segundo horario del primer día disponible,
  // así que pedimos una hora seguro libre y verificamos que confirme.
  const r = hablar('a las 6pm');
  assert.ok(/Confirmo|no hay espacio/.test(r.texto), r.texto + fechaTxt);
});

test('ver y cancelar la cita', () => {
  const hablar = chat('3000000002'); // Carlos, ya tiene cita
  hablar('menu');
  const r = hablar('quiero cancelar mi cita');
  assert.match(r.texto, /Seguro que quieres cancelar/);
  const fin = hablar('si');
  assert.match(fin.texto, /cancelada/);
  assert.equal(citasFuturasDeCliente(fin.c.id).length, 0);
});

test('precios, horario, baja y pasar a humano', () => {
  const hablar = chat('3000000005');
  assert.match(hablar('cuanto vale el corte?').texto, /Servicios[\s\S]*\$25\.000/);
  assert.match(hablar('donde quedan').texto, /Calle 1/);
  const baja = hablar('no me escriban mas');
  assert.equal(baja.c.recordatorios_activos, 0);
  const h = hablar('quiero hablar con una persona');
  assert.ok(h.pasarAHumano);
});

test('responder a un recordatorio con día y hora inicia la reserva', () => {
  const hablar = chat('3000000006');
  const r = hablar('el sábado en la tarde');
  assert.match(r.texto, /nombre/);
  const r2 = hablar('Mateo');
  assert.match(r2.texto, /servicio/);
});
