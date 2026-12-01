// Ciclo completo de asistencia: confirmación, cierre del día con el dueño, faltas,
// cortes sin cita y ritmo aprendido de cada cliente. Usa el WhatsApp simulado.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.ESPERA_AGRUPAR_SEG = '0';
const esperar = (ms = 60) => new Promise((r) => setTimeout(r, ms));

let db; let agenda; let tiempo; let canal; let tareas; let guiado; let recordatorios;
const DUENO = '3009998877';
let hoy;

function citaDirecta(clienteId, fecha, hora, extra = {}) {
  const r = db.bd().prepare(`INSERT INTO citas (cliente_id, fecha, hora, duracion_min, servicio, barbero, precio, estado, creado)
    VALUES (?, ?, ?, 40, 'Corte de cabello', 'Andrés', 25000, ?, datetime('now', '-1 day'))`)
    .run(clienteId, fecha, hora, extra.estado || 'reservada');
  return Number(r.lastInsertRowid);
}
const salientesA = (tel) => canal.salientesSimulador.filter((m) => m.telefono === db.normalizarTelefono(tel)).map((m) => m.texto);
const ultimoA = (tel) => salientesA(tel).at(-1);
async function escribe(tel, texto) {
  canal.emit('mensaje', { telefono: db.normalizarTelefono(tel), nombrePerfil: null, texto, waId: null, tipo: 'chat' });
  await esperar();
}

before(async () => {
  db = await import('../src/db.js');
  agenda = await import('../src/agenda.js');
  tiempo = await import('../src/tiempo.js');
  guiado = await import('../src/agents/guiado.js');
  recordatorios = await import('../src/agents/recordatorios.js');
  const { CanalWhatsApp } = await import('../src/whatsapp/index.js');
  const { crearConversacion } = await import('../src/conversacion.js');
  const { crearTareas } = await import('../src/tareas.js');
  db.abrirBD(':memory:');
  db.guardarNegocio({
    nombre: 'Barbería Prueba', telefono_dueno: DUENO,
    barberos: [{ nombre: 'Andrés', activo: true, dias_libres: [] }],
  });
  hoy = tiempo.ahora('America/Bogota').fecha;
  canal = new CanalWhatsApp('simulador');
  const conv = crearConversacion(canal);
  tareas = crearTareas(canal);
  conv.tareas = tareas;
});

test('aprende el ritmo de cada cliente y le recuerda a tiempo', () => {
  const c = db.crearOObtenerCliente('3001000001', { nombre: 'Rápido' });
  for (const d of [-36, -24, -12]) citaDirecta(c.id, tiempo.sumarDias(hoy, d), '10:00');
  agenda.completarCitasPasadas();
  const fresco = db.clientePorId(c.id);
  assert.equal(fresco.intervalo_aprendido, 12);
  assert.equal(fresco.ultimo_corte, tiempo.sumarDias(hoy, -12));
  assert.ok(recordatorios.clientesParaRecordar(db.negocio(), hoy).some((x) => x.id === c.id), 'a los 12 días ya le toca');
});

test('el cliente confirma o cancela respondiendo al aviso del día anterior', async () => {
  const manana = tiempo.sumarDias(hoy, 1);
  const a = db.crearOObtenerCliente('3001000002', { nombre: 'Ana' });
  const b = db.crearOObtenerCliente('3001000003', { nombre: 'Beto' });
  const idA = citaDirecta(a.id, manana, '10:00');
  const idB = citaDirecta(b.id, manana, '11:00');
  const r = await tareas.enviarAvisosPrevios();
  assert.equal(r.enviados, 2);
  assert.match(ultimoA('3001000002'), /1\. Sí, ahí estaré/);

  await escribe('3001000002', '1');
  assert.equal(agenda.citaPorId(idA).confirmacion, 'confirmada');
  assert.match(ultimoA('3001000002'), /Perfecto/);

  await escribe('3001000003', 'no puedo ir, se me complicó');
  assert.equal(agenda.citaPorId(idB).estado, 'cancelada');
  assert.match(ultimoA(DUENO), /Beto canceló/);
});

test('cierre del día: el dueño marca quién no vino', async () => {
  const c1 = db.crearOObtenerCliente('3001000004', { nombre: 'Carlos' });
  const c2 = db.crearOObtenerCliente('3001000005', { nombre: 'Diego' });
  const id1 = citaDirecta(c1.id, hoy, '09:00');
  const id2 = citaDirecta(c2.id, hoy, '09:40');
  await tareas.enviarCierreDia(hoy);
  const cierre = ultimoA(DUENO);
  assert.match(cierre, /Cierre del día/);
  assert.match(cierre, /1\. 9:00 a\. m\. Carlos/);
  assert.match(cierre, /2\. 9:40 a\. m\. Diego/);

  await escribe(DUENO, '2');
  assert.equal(agenda.citaPorId(id1).estado, 'completada');
  assert.equal(agenda.citaPorId(id2).estado, 'no_asistio');
  assert.equal(db.clientePorId(c2.id).faltas, 1);
  assert.equal(db.clientePorId(c1.id).ultimo_corte, hoy);
  assert.notEqual(db.clientePorId(c2.id).ultimo_corte, hoy, 'quien no vino no cuenta como corte');
  assert.match(ultimoA(DUENO), /No vinieron: Diego/);
});

test('el dueño registra cortes sin cita por WhatsApp', async () => {
  await escribe(DUENO, 'corte 3001000006 pedro perez\ncorte 300 100 0007');
  const respuesta = ultimoA(DUENO);
  assert.match(respuesta, /Pedro Perez: corte registrado/);
  assert.match(respuesta, /\+573001000007: corte registrado/);
  const p = db.clientePorTelefono('3001000006');
  assert.equal(p.ultimo_corte, hoy);
  assert.equal(agenda.historialCitas(p.id)[0].origen, 'sin_cita');
});

test('al día siguiente le escribe a quien no vino para reagendar', async () => {
  const c = db.crearOObtenerCliente('3001000008', { nombre: 'Esteban' });
  citaDirecta(c.id, tiempo.sumarDias(hoy, -1), '15:00', { estado: 'no_asistio' });
  const r = await tareas.enviarSeguimientoFaltas();
  assert.equal(r.enviados, 1);
  assert.match(ultimoA('3001000008'), /no pudiste venir.*Te agendo otro día/s);
  assert.equal((await tareas.enviarSeguimientoFaltas()).enviados, 0, 'no se repite');
});

test('si alguien marcado como atendido no vino, se corrige su último corte', () => {
  const c = db.crearOObtenerCliente('3001000009', { nombre: 'Felipe' });
  const vieja = citaDirecta(c.id, tiempo.sumarDias(hoy, -20), '10:00');
  const nueva = citaDirecta(c.id, tiempo.sumarDias(hoy, -1), '10:00');
  agenda.completarCitasPasadas();
  assert.equal(db.clientePorId(c.id).ultimo_corte, tiempo.sumarDias(hoy, -1));
  agenda.cambiarEstadoCita(nueva, 'no_asistio');
  assert.equal(db.clientePorId(c.id).ultimo_corte, tiempo.sumarDias(hoy, -20));
  assert.equal(db.clientePorId(c.id).faltas, 1);
  agenda.cambiarEstadoCita(nueva, 'completada');
  assert.equal(db.clientePorId(c.id).faltas, 0, 'corregir la falta la descuenta');
  void vieja;
});

test('con 3 faltas el barbero debe aprobar la cita', () => {
  const c = db.crearOObtenerCliente('3001000010', { nombre: 'Gabriel' });
  db.actualizarCliente(c.id, { faltas: 3 });
  const hablar = (t) => guiado.responderGuiado(c.id, t);
  hablar('hola');
  hablar('1');
  hablar('1');
  hablar('1');
  hablar('1');
  const r = hablar('si');
  assert.ok(r.pasarAHumano && /3 faltas/.test(r.pasarAHumano), JSON.stringify(r));
  assert.equal(agenda.citasFuturasDeCliente(c.id).length, 0);
});
