import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
export const RAIZ = path.resolve(aqui, '..');

function bool(valor, porDefecto) {
  if (valor === undefined || valor === '') return porDefecto;
  return ['1', 'true', 'si', 'sí', 'yes'].includes(String(valor).toLowerCase());
}

// Ajustes técnicos (archivo .env). Los datos del negocio se editan en el panel web.
export const entorno = {
  // 'web' (WhatsApp real) | 'simulador'. "npm run simulador" fuerza el simulador.
  modoWhatsapp: process.argv.includes('--simulador') ? 'simulador' : (process.env.WHATSAPP_MODO || 'web'),
  carpetaDatos: path.resolve(RAIZ, process.env.CARPETA_DATOS || 'data'),
  puerto: Number(process.env.PUERTO || 3000),
  host: process.env.HOST || '127.0.0.1',
  clavepanel: process.env.PANEL_CLAVE || '',
  // 'auto' = usa IA si hay clave, si no el asistente guiado | 'guiado' = nunca usa IA | 'ia'
  asistente: (process.env.ASISTENTE || 'auto').toLowerCase(),
  modelo: process.env.CLAUDE_MODELO || 'claude-opus-5-5',
  esfuerzo: process.env.CLAUDE_ESFUERZO || 'low',
  respaldoModelos: bool(process.env.CLAUDE_RESPALDO, true),
  hayIA: Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN),
  rutaChrome: process.env.CHROME_RUTA || '',
  esperaAgruparSeg: Number(process.env.ESPERA_AGRUPAR_SEG || 6),
  pausaEntreEnviosSeg: [Number(process.env.PAUSA_MIN_SEG || 20), Number(process.env.PAUSA_MAX_SEG || 50)],
};

// Configuración inicial del negocio. Se guarda en la base de datos y se cambia desde
// la pestaña "Configuración" del panel.
export const NEGOCIO_POR_DEFECTO = {
  nombre: 'Mi Barbería',
  direccion: '',
  como_llegar: '',
  telefono_dueno: '',
  codigo_pais: '57',
  zona_horaria: 'America/Bogota',
  horario: {
    lunes: { abre: '09:00', cierra: '21:00', descanso_inicio: '13:00', descanso_fin: '14:00' },
    martes: { abre: '09:00', cierra: '21:00', descanso_inicio: '13:00', descanso_fin: '14:00' },
    miercoles: { abre: '09:00', cierra: '21:00', descanso_inicio: '13:00', descanso_fin: '14:00' },
    jueves: { abre: '09:00', cierra: '21:00', descanso_inicio: '13:00', descanso_fin: '14:00' },
    viernes: { abre: '09:00', cierra: '21:00', descanso_inicio: '13:00', descanso_fin: '14:00' },
    sabado: { abre: '09:00', cierra: '19:00', descanso_inicio: '', descanso_fin: '' },
    domingo: { abre: '09:00', cierra: '19:00', descanso_inicio: '', descanso_fin: '' },
  },
  barberos: [
    { nombre: 'Barbero 1', telefono: '', dias_libres: [], activo: true },
  ],
  servicios: [
    { nombre: 'Corte de cabello', duracion_min: 40, precio: 25000 },
    { nombre: 'Corte + barba', duracion_min: 60, precio: 35000 },
    { nombre: 'Barba', duracion_min: 30, precio: 15000 },
  ],
  intervalo_slots_min: 20,
  anticipacion_min_minutos: 60,
  dias_max_reserva: 30,
  intervalo_recordatorio_dias: 15,
  max_recordatorios_por_ciclo: 2,
  dias_entre_insistencias: 7,
  hora_recordatorios: '10:00',
  hora_agenda_diaria: '07:00',
  recordatorio_dia_antes: true,
  hora_recordatorio_dia_antes: '18:00',
  pausa_bot_horas: 6,
  // Confirmación de asistencia
  pedir_confirmacion: true,
  aviso_2h_antes: true,
  // Cierre del día: a la hora de cierre le pregunta al dueño quién no vino
  cierre_dia: true,
  minutos_despues_cierre: 0,
  // Clientes que faltan
  seguimiento_faltas: true,
  faltas_confirmacion_obligatoria: 2,
  faltas_requiere_aprobacion: 3,
  // Aprender cada cuánto se corta cada cliente (necesita al menos 3 cortes registrados)
  aprender_ritmo: true,
  tono: 'Cercano y amable, tutea al cliente, frases cortas como en WhatsApp, máximo 1 o 2 emojis.',
  politica_cancelacion: 'Si no puedes asistir, avísanos con al menos 2 horas de anticipación.',
  info_adicional: 'Medios de pago: efectivo y transferencia.',
};
