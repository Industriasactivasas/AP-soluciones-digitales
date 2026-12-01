// Base de datos local (SQLite incluido en Node.js). Todo queda guardado en data/barberia.db:
// clientes, memoria de cada cliente, todas las conversaciones y todas las citas.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { entorno, NEGOCIO_POR_DEFECTO } from './config.js';

let db;

export function abrirBD(ruta = path.join(entorno.carpetaDatos, 'barberia.db')) {
  if (ruta !== ':memory:') fs.mkdirSync(path.dirname(ruta), { recursive: true });
  db = new DatabaseSync(ruta);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS ajustes (
      clave TEXT PRIMARY KEY,
      valor TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS clientes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      telefono TEXT NOT NULL UNIQUE,
      nombre TEXT,
      nombre_perfil TEXT,
      barbero_preferido TEXT,
      ultimo_corte TEXT,
      intervalo_dias INTEGER,
      recordatorios_activos INTEGER NOT NULL DEFAULT 1,
      ultimo_recordatorio TEXT,
      recordatorios_ciclo INTEGER NOT NULL DEFAULT 0,
      memoria TEXT,
      preferencias TEXT,
      notas TEXT,
      bot_pausado_hasta TEXT,
      memoria_actualizada TEXT,
      creado TEXT NOT NULL DEFAULT (datetime('now')),
      actualizado TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS citas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id INTEGER NOT NULL REFERENCES clientes(id),
      fecha TEXT NOT NULL,
      hora TEXT NOT NULL,
      duracion_min INTEGER NOT NULL,
      servicio TEXT NOT NULL,
      barbero TEXT NOT NULL,
      precio INTEGER,
      estado TEXT NOT NULL DEFAULT 'reservada',
      origen TEXT NOT NULL DEFAULT 'whatsapp',
      notas TEXT,
      aviso_previo_enviado INTEGER NOT NULL DEFAULT 0,
      creado TEXT NOT NULL DEFAULT (datetime('now')),
      actualizado TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_citas_fecha ON citas(fecha, estado);
    CREATE INDEX IF NOT EXISTS idx_citas_cliente ON citas(cliente_id);

    CREATE TABLE IF NOT EXISTS mensajes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id INTEGER NOT NULL REFERENCES clientes(id),
      rol TEXT NOT NULL,           -- cliente | bot | barbero | recordatorio
      texto TEXT NOT NULL,
      wa_id TEXT,
      fecha TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE INDEX IF NOT EXISTS idx_mensajes_cliente ON mensajes(cliente_id, id);

    CREATE TABLE IF NOT EXISTS eventos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tipo TEXT NOT NULL,
      detalle TEXT,
      fecha TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
  `);
  // Migraciones de versiones anteriores
  const agregar = (tabla, columna, tipo) => {
    const existentes = db.prepare(`PRAGMA table_info(${tabla})`).all().map((c) => c.name);
    if (!existentes.includes(columna)) db.exec(`ALTER TABLE ${tabla} ADD COLUMN ${columna} ${tipo}`);
  };
  agregar('clientes', 'estado_chat', 'TEXT');
  agregar('clientes', 'faltas', 'INTEGER NOT NULL DEFAULT 0');
  agregar('clientes', 'intervalo_aprendido', 'INTEGER');
  agregar('citas', 'confirmacion', 'TEXT');               // null | pendiente | confirmada
  agregar('citas', 'aviso_2h_enviado', 'INTEGER NOT NULL DEFAULT 0');
  agregar('citas', 'seguimiento_enviado', 'INTEGER NOT NULL DEFAULT 0');
  return db;
}

export function bd() {
  if (!db) abrirBD();
  return db;
}

export function transaccion(fn) {
  bd().exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    bd().exec('COMMIT');
    return r;
  } catch (e) {
    bd().exec('ROLLBACK');
    throw e;
  }
}

// ---------- Ajustes / configuración del negocio ----------

export function leerAjuste(clave, porDefecto = null) {
  const fila = bd().prepare('SELECT valor FROM ajustes WHERE clave = ?').get(clave);
  return fila ? JSON.parse(fila.valor) : porDefecto;
}

export function guardarAjuste(clave, valor) {
  bd().prepare(`INSERT INTO ajustes (clave, valor) VALUES (?, ?)
    ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor`).run(clave, JSON.stringify(valor));
}

export function negocio() {
  return { ...NEGOCIO_POR_DEFECTO, ...leerAjuste('negocio', {}) };
}

export function guardarNegocio(datos) {
  guardarAjuste('negocio', { ...negocio(), ...datos });
  return negocio();
}

// ---------- Teléfonos ----------

/** Deja solo dígitos y agrega el código de país si el número es local. */
export function normalizarTelefono(telefono, codigoPais = negocio().codigo_pais) {
  let t = String(telefono || '').replace(/\D/g, '');
  if (!t) return '';
  if (t.startsWith('00')) t = t.slice(2);
  if (codigoPais && t.length <= 10 && !t.startsWith(codigoPais)) t = codigoPais + t.replace(/^0+/, '');
  return t;
}

// ---------- Clientes ----------

const CAMPOS_CLIENTE = ['nombre', 'nombre_perfil', 'barbero_preferido', 'ultimo_corte', 'intervalo_dias',
  'recordatorios_activos', 'ultimo_recordatorio', 'recordatorios_ciclo', 'memoria', 'preferencias',
  'notas', 'bot_pausado_hasta', 'memoria_actualizada', 'estado_chat', 'faltas', 'intervalo_aprendido'];

export function clientePorTelefono(telefono) {
  return bd().prepare('SELECT * FROM clientes WHERE telefono = ?').get(normalizarTelefono(telefono));
}

export function clientePorId(id) {
  return bd().prepare('SELECT * FROM clientes WHERE id = ?').get(id);
}

export function crearOObtenerCliente(telefono, datos = {}) {
  const tel = normalizarTelefono(telefono);
  if (!tel) throw new Error('Teléfono inválido');
  let c = clientePorTelefono(tel);
  if (!c) {
    bd().prepare('INSERT INTO clientes (telefono) VALUES (?)').run(tel);
    c = clientePorTelefono(tel);
  }
  const cambios = Object.fromEntries(Object.entries(datos).filter(([, v]) => v !== undefined));
  if (Object.keys(cambios).length) c = actualizarCliente(c.id, cambios);
  return c;
}

export function actualizarCliente(id, cambios) {
  const campos = Object.keys(cambios).filter((k) => CAMPOS_CLIENTE.includes(k));
  if (campos.length) {
    const sets = campos.map((k) => `${k} = ?`).join(', ');
    const valores = campos.map((k) => {
      const v = cambios[k];
      if (v !== null && typeof v === 'object') return JSON.stringify(v);
      if (typeof v === 'boolean') return v ? 1 : 0;
      return v === '' ? null : v;
    });
    bd().prepare(`UPDATE clientes SET ${sets}, actualizado = datetime('now') WHERE id = ?`).run(...valores, id);
  }
  return clientePorId(id);
}

export function listarClientes(busqueda = '') {
  const q = `%${busqueda.trim()}%`;
  return bd().prepare(`
    SELECT c.*,
      (SELECT MAX(fecha) FROM mensajes m WHERE m.cliente_id = c.id) AS ultimo_mensaje,
      (SELECT fecha || ' ' || hora FROM citas ci WHERE ci.cliente_id = c.id AND ci.estado = 'reservada'
         ORDER BY fecha, hora LIMIT 1) AS proxima_cita
    FROM clientes c
    WHERE c.telefono LIKE ? OR IFNULL(c.nombre,'') LIKE ? OR IFNULL(c.nombre_perfil,'') LIKE ?
    ORDER BY COALESCE((SELECT MAX(fecha) FROM mensajes m WHERE m.cliente_id = c.id), c.actualizado) DESC
  `).all(q, q, q);
}

// ---------- Mensajes ----------

export function guardarMensaje(clienteId, rol, texto, waId = null) {
  const r = bd().prepare('INSERT INTO mensajes (cliente_id, rol, texto, wa_id) VALUES (?, ?, ?, ?)')
    .run(clienteId, rol, String(texto), waId);
  return Number(r.lastInsertRowid);
}

export function mensajesDeCliente(clienteId, limite = 200) {
  return bd().prepare(`SELECT * FROM (SELECT * FROM mensajes WHERE cliente_id = ? ORDER BY id DESC LIMIT ?)
    ORDER BY id ASC`).all(clienteId, limite);
}

export function mensajesDesde(clienteId, idDesde) {
  return bd().prepare('SELECT * FROM mensajes WHERE cliente_id = ? AND id > ? ORDER BY id').all(clienteId, idDesde);
}

// ---------- Eventos (bitácora) ----------

export function registrarEvento(tipo, detalle = '') {
  const texto = typeof detalle === 'string' ? detalle : JSON.stringify(detalle);
  bd().prepare('INSERT INTO eventos (tipo, detalle) VALUES (?, ?)').run(tipo, texto);
  console.log(`[${tipo}] ${texto}`);
}

export function ultimosEventos(limite = 50) {
  return bd().prepare('SELECT * FROM eventos ORDER BY id DESC LIMIT ?').all(limite);
}
