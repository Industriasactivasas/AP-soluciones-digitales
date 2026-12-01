// Panel web local: agenda del día, clientes y conversaciones, recordatorios, configuración
// del negocio (formulario de datos), conexión de WhatsApp y simulador de chat.
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { entorno } from '../config.js';
import {
  negocio, guardarNegocio, listarClientes, clientePorId, crearOObtenerCliente, actualizarCliente,
  mensajesDeCliente, ultimosEventos, normalizarTelefono, clientePorTelefono, bd, leerAjuste,
} from '../db.js';
import {
  agendaDelDia, crearCita, cambiarEstadoCita, reprogramarCita, disponibilidad, historialCitas, registrarCorte,
} from '../agenda.js';
import { clientesParaRecordar } from '../agents/recordatorios.js';
import { textoAgenda } from '../agents/agenda-diaria.js';
import { ahora, esFechaValida } from '../tiempo.js';

const aqui = path.dirname(fileURLToPath(import.meta.url));

function leerCSV(texto) {
  const filas = [];
  const lineas = String(texto).replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!lineas.length) return filas;
  const sep = (lineas[0].match(/;/g) || []).length > (lineas[0].match(/,/g) || []).length ? ';' : ',';
  const partir = (linea) => {
    const out = []; let actual = ''; let comillas = false;
    for (let i = 0; i < linea.length; i++) {
      const ch = linea[i];
      if (ch === '"') { if (comillas && linea[i + 1] === '"') { actual += '"'; i++; } else comillas = !comillas; } else if (ch === sep && !comillas) { out.push(actual); actual = ''; } else actual += ch;
    }
    out.push(actual);
    return out.map((x) => x.trim());
  };
  const encabezados = partir(lineas[0]).map((h) => h.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, '_'));
  for (const l of lineas.slice(1)) {
    const v = partir(l);
    filas.push(Object.fromEntries(encabezados.map((h, i) => [h, v[i] ?? ''])));
  }
  return filas;
}

/** Acepta 2025-11-14, 14/11/2025 o 14-11-2025. */
function fechaFlexible(texto) {
  const t = String(texto || '').trim();
  if (!t) return null;
  if (esFechaValida(t)) return t;
  const m = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) {
    const f = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    if (esFechaValida(f)) return f;
  }
  return null;
}

const csvCelda = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

export function crearServidor({ canal, conversacion, tareas }) {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(express.text({ limit: '5mb', type: ['text/csv', 'text/plain'] }));

  if (entorno.clavepanel) {
    app.use((req, res, next) => {
      const [, b64] = (req.headers.authorization || '').split(' ');
      const [, clave] = Buffer.from(b64 || '', 'base64').toString().split(':');
      if (clave === entorno.clavepanel) return next();
      res.set('WWW-Authenticate', 'Basic realm="Panel barberia"').status(401).send('Clave requerida');
    });
  }

  app.use(express.static(path.join(aqui, 'public')));
  const api = express.Router();
  app.use('/api', api);

  // ----- Estado -----
  api.get('/estado', (req, res) => {
    const cfg = negocio();
    res.json({
      whatsapp: canal.estado,
      ia: entorno.hayIA && entorno.asistente !== 'guiado',
      modelo: entorno.modelo,
      negocio: cfg.nombre,
      hoy: ahora(cfg.zona_horaria),
      configurado: Boolean(leerAjuste('negocio')),
      ultimas_ejecuciones: leerAjuste('ultimas_ejecuciones', {}),
      eventos: ultimosEventos(30),
    });
  });

  // ----- Configuración del negocio -----
  api.get('/config', (req, res) => res.json(negocio()));
  api.put('/config', (req, res) => {
    const d = req.body || {};
    if (!d.nombre) return res.status(400).json({ error: 'El nombre de la barbería es obligatorio' });
    if (!Array.isArray(d.servicios) || !d.servicios.length) return res.status(400).json({ error: 'Agrega al menos un servicio' });
    if (!Array.isArray(d.barberos) || !d.barberos.some((b) => b.nombre)) return res.status(400).json({ error: 'Agrega al menos un barbero' });
    res.json(guardarNegocio(d));
  });

  // ----- Agenda -----
  api.get('/agenda', (req, res) => {
    const fecha = req.query.fecha || ahora(negocio().zona_horaria).fecha;
    res.json({ fecha, citas: agendaDelDia(fecha), texto: textoAgenda(fecha) });
  });
  api.get('/agenda.csv', (req, res) => {
    const fecha = req.query.fecha || ahora(negocio().zona_horaria).fecha;
    const filas = agendaDelDia(fecha).map((c) => [c.hora, c.barbero, c.nombre || c.nombre_perfil || '', c.telefono, c.servicio, c.precio, c.estado, c.notas || ''].map(csvCelda).join(','));
    res.set('Content-Type', 'text/csv; charset=utf-8').set('Content-Disposition', `attachment; filename="agenda-${fecha}.csv"`)
      .send(`﻿hora,barbero,cliente,telefono,servicio,precio,estado,notas\n${filas.join('\n')}`);
  });
  api.post('/agenda/enviar', async (req, res) => {
    try { res.json(await tareas.enviarAgendaDiaria(req.body?.fecha)); } catch (e) { res.status(500).json({ error: e.message }); }
  });
  api.post('/cierre/enviar', async (req, res) => {
    try { res.json(await tareas.enviarCierreDia()); } catch (e) { res.status(500).json({ error: e.message }); }
  });
  api.get('/disponibilidad', (req, res) => {
    const { fecha, servicio, barbero } = req.query;
    res.json(disponibilidad({ fecha, servicio, barbero: barbero || undefined }));
  });

  // ----- Citas -----
  api.post('/citas', (req, res) => {
    try {
      const { telefono, nombre, fecha, hora, servicio, barbero, notas } = req.body;
      const cliente = crearOObtenerCliente(telefono, { nombre: nombre || undefined });
      res.json(crearCita({ clienteId: cliente.id, fecha, hora, servicio, barbero: barbero || undefined, notas, origen: 'manual' }));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  api.put('/citas/:id/estado', (req, res) => {
    try { res.json(cambiarEstadoCita(Number(req.params.id), req.body.estado)); } catch (e) { res.status(400).json({ error: e.message }); }
  });
  api.put('/citas/:id', (req, res) => {
    try { res.json(reprogramarCita(Number(req.params.id), req.body)); } catch (e) { res.status(400).json({ error: e.message }); }
  });

  // ----- Clientes -----
  api.get('/clientes', (req, res) => res.json(listarClientes(req.query.q || '')));
  api.get('/clientes/:id', (req, res) => {
    const c = clientePorId(Number(req.params.id));
    if (!c) return res.status(404).json({ error: 'No existe' });
    res.json({ ...c, mensajes: mensajesDeCliente(c.id, 500), citas: historialCitas(c.id, 50) });
  });
  api.post('/clientes', (req, res) => {
    try {
      const { telefono, nombre, ultimo_corte, barbero_preferido, notas, intervalo_dias } = req.body;
      const tel = normalizarTelefono(telefono);
      if (!tel || tel.length < 8) return res.status(400).json({ error: 'Teléfono inválido' });
      const c = crearOObtenerCliente(tel, {
        nombre: nombre || undefined, barbero_preferido: barbero_preferido || undefined, notas: notas || undefined,
        intervalo_dias: intervalo_dias ? Number(intervalo_dias) : undefined,
      });
      const f = fechaFlexible(ultimo_corte);
      if (f) registrarCorte(c.id, f);
      res.json(clientePorId(c.id));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  api.put('/clientes/:id', (req, res) => {
    const permitidos = ['nombre', 'barbero_preferido', 'notas', 'intervalo_dias', 'recordatorios_activos', 'memoria', 'faltas'];
    const cambios = Object.fromEntries(Object.entries(req.body || {}).filter(([k]) => permitidos.includes(k)));
    const id = Number(req.params.id);
    if (req.body?.ultimo_corte !== undefined) {
      const f = fechaFlexible(req.body.ultimo_corte);
      cambios.ultimo_corte = f;
      cambios.recordatorios_ciclo = 0;
    }
    res.json(actualizarCliente(id, cambios));
  });
  api.post('/clientes/:id/bot', (req, res) => {
    const pausar = Boolean(req.body?.pausar);
    const horas = Number(req.body?.horas || 24 * 365);
    res.json(actualizarCliente(Number(req.params.id), { bot_pausado_hasta: pausar ? new Date(Date.now() + horas * 3600_000).toISOString() : null }));
  });
  api.post('/clientes/:id/mensaje', async (req, res) => {
    const c = clientePorId(Number(req.params.id));
    if (!c || !req.body?.texto) return res.status(400).json({ error: 'Datos incompletos' });
    try {
      await conversacion.enviarYGuardar(c.id, c.telefono, req.body.texto, 'barbero');
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });
  api.post('/clientes/importar', (req, res) => {
    const filas = leerCSV(typeof req.body === 'string' ? req.body : req.body?.csv || '');
    let creados = 0; let actualizados = 0; const errores = [];
    for (const [i, f] of filas.entries()) {
      try {
        const tel = normalizarTelefono(f.telefono || f.celular || f.whatsapp || f.numero);
        if (!tel || tel.length < 8) throw new Error('teléfono inválido');
        const existia = Boolean(clientePorTelefono(tel));
        const c = crearOObtenerCliente(tel, {
          nombre: f.nombre || undefined,
          barbero_preferido: f.barbero_preferido || f.barbero || undefined,
          notas: f.notas || undefined,
          intervalo_dias: Number(f.intervalo_dias) || undefined,
        });
        const fc = fechaFlexible(f.ultimo_corte || f.fecha_ultimo_corte);
        if (fc) registrarCorte(c.id, fc);
        existia ? actualizados++ : creados++;
      } catch (e) {
        errores.push(`Fila ${i + 2}: ${e.message}`);
      }
    }
    res.json({ creados, actualizados, errores });
  });

  // ----- Recordatorios -----
  api.get('/recordatorios/pendientes', (req, res) => {
    res.json(clientesParaRecordar().map((c) => ({ id: c.id, nombre: c.nombre || c.nombre_perfil, telefono: c.telefono, ultimo_corte: c.ultimo_corte, dias_desde_corte: c.dias_desde_corte })));
  });
  api.post('/recordatorios/enviar', async (req, res) => {
    if (!canal.estado.conectado) return res.status(400).json({ error: 'WhatsApp no está conectado' });
    try { res.json(await tareas.enviarRecordatorios()); } catch (e) { res.status(500).json({ error: e.message }); }
  });
  api.get('/recordatorios/sin-fecha', (req, res) => {
    res.json(bd().prepare('SELECT id, nombre, nombre_perfil, telefono FROM clientes WHERE ultimo_corte IS NULL ORDER BY id DESC').all());
  });

  // ----- Simulador (probar el bot sin WhatsApp real) -----
  api.post('/simulador/mensaje', (req, res) => {
    if (canal.modo !== 'simulador') return res.status(400).json({ error: 'El simulador solo funciona con WHATSAPP_MODO=simulador' });
    const { telefono, nombre, texto } = req.body || {};
    const tel = normalizarTelefono(telefono);
    if (!tel || !texto) return res.status(400).json({ error: 'Faltan datos' });
    canal.emit('mensaje', { telefono: tel, nombrePerfil: nombre || null, texto, waId: null, tipo: 'chat' });
    res.json({ ok: true });
  });
  api.post('/simulador/barbero', (req, res) => {
    if (canal.modo !== 'simulador') return res.status(400).json({ error: 'Solo en modo simulador' });
    const tel = normalizarTelefono(req.body?.telefono);
    canal.emit('mensaje_propio', { telefono: tel, texto: req.body?.texto, waId: null });
    res.json({ ok: true });
  });
  api.get('/simulador/chat', (req, res) => {
    const c = clientePorTelefono(req.query.telefono || '');
    res.json(c ? mensajesDeCliente(c.id, 200) : []);
  });
  api.get('/simulador/salientes', (req, res) => res.json(canal.salientesSimulador || []));

  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).json({ error: err.message });
  });

  return app;
}

