// Interpreta lo que escribe el cliente SIN usar inteligencia artificial:
// fechas ("mañana", "el sábado", "15/12"), horas ("3pm", "a las 4 y media"),
// servicios, barberos e intenciones (agendar, cancelar, precios...).
import { DIAS, sumarDias, diaSemana, esFechaValida, aHora } from './tiempo.js';

export const normalizar = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[¿?¡!.,;]+/g, ' ').replace(/\s+/g, ' ').trim();

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const NUMEROS = { una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12 };

/** "en la mañana" / "por la mañana" es un momento del día, no el día de mañana. */
function quitarMananaDePeriodo(t) {
  return t.replace(/\b(en|por|de|a|esta|para) la manana\b/g, ' __am__ ').replace(/\bmananita\b/g, ' __am__ ');
}

export function interpretarFecha(texto, hoy) {
  const t = quitarMananaDePeriodo(normalizar(texto));
  if (/\bpasado manana\b/.test(t)) return sumarDias(hoy, 2);
  if (/\bmanana\b/.test(t)) return sumarDias(hoy, 1);
  if (/\bhoy\b|\bahorita\b|\bya mismo\b/.test(t)) return hoy;

  // 15/12, 15-12, 15/12/2026
  let m = t.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/);
  if (m) {
    let anio = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : Number(hoy.slice(0, 4));
    let f = `${anio}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
    if (!m[3] && esFechaValida(f) && f < hoy) { anio += 1; f = `${anio}-${f.slice(5)}`; }
    if (esFechaValida(f)) return f;
  }
  // 15 de diciembre
  m = t.match(new RegExp(`\\b(\\d{1,2}) de (${MESES.join('|')})\\b`));
  if (m) {
    let anio = Number(hoy.slice(0, 4));
    let f = `${anio}-${String(MESES.indexOf(m[2]) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    if (esFechaValida(f) && f < hoy) { anio += 1; f = `${anio}-${f.slice(5)}`; }
    if (esFechaValida(f)) return f;
  }
  // el sábado / el proximo martes
  const dia = DIAS.findIndex((d) => new RegExp(`\\b${d}\\b`).test(t));
  if (dia >= 0) {
    let dif = (dia - diaSemana(hoy) + 7) % 7;
    if (/\b(proximo|siguiente|otro)\b/.test(t) && dif === 0) dif = 7;
    return sumarDias(hoy, dif);
  }
  // "el 15" (día del mes)
  m = t.match(/\bel (?:dia )?(\d{1,2})\b(?! de la| y| (?:am|pm|a m|p m|h))/);
  if (m && !/\ba las?\b/.test(t.slice(Math.max(0, m.index - 6), m.index + 1))) {
    const d = Number(m[1]);
    let f = `${hoy.slice(0, 8)}${String(d).padStart(2, '0')}`;
    if (esFechaValida(f) && f < hoy) {
      const [a, mes] = hoy.split('-').map(Number);
      f = mes === 12 ? `${a + 1}-01-${String(d).padStart(2, '0')}` : `${a}-${String(mes + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    if (esFechaValida(f)) return f;
  }
  return null;
}

export function interpretarPeriodo(texto) {
  const t = quitarMananaDePeriodo(normalizar(texto));
  if (/__am__/.test(t) || /\btemprano\b/.test(t)) return 'manana';
  if (/\bnoche\b|\bultima hora\b/.test(t)) return 'noche';
  if (/\btarde\b|\bdespues de almuerzo\b/.test(t)) return 'tarde';
  return null;
}

/**
 * Hora en formato HH:MM. Las horas sin am/pm entre 1 y 7 se toman como de la tarde
 * (nadie pide corte a las 3 de la madrugada).
 */
export function interpretarHora(texto) {
  let t = quitarMananaDePeriodo(normalizar(texto));
  t = t.replace(/\b(una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)\b/g, (n) => NUMEROS[n]);
  t = t.replace(/\b(a|p)\s?\.?\s?m\b/g, '$1m');
  if (/\bmedio ?dia\b/.test(t)) return '12:00';

  let m = t.match(/\b(\d{1,2})(?::|\.|h)(\d{2})\s*(am|pm)?\b/);
  let h; let min = 0; let sufijo = null;
  if (m) { h = Number(m[1]); min = Number(m[2]); sufijo = m[3]; }
  if (!m) {
    m = t.match(/\b(\d{1,2})\s*(am|pm)\b/) || t.match(/\ba las? (\d{1,2})\b/) || t.match(/\b(\d{1,2}) (?:de la (?:tarde|noche)|__am__)/)
      || t.match(/\b(\d{1,2}) y (?:media|cuarto)\b/);
    if (!m) return null;
    h = Number(m[1]);
    sufijo = m[2] && /^(am|pm)$/.test(m[2]) ? m[2] : null;
  }
  const resto = t.slice(m.index);
  if (/^\d{1,2}(?::\d{2})?\s*y media/.test(resto) || /\by media\b/.test(resto.slice(0, 20))) min = 30;
  if (/\by cuarto\b/.test(resto.slice(0, 20))) min = 15;
  if (h > 23 || min > 59) return null;
  const periodo = interpretarPeriodo(texto);
  if (sufijo === 'pm' || (!sufijo && (periodo === 'tarde' || periodo === 'noche'))) { if (h < 12) h += 12; } else if (sufijo === 'am' || periodo === 'manana') {
    if (h === 12) h = 0;
  } else if (h >= 1 && h <= 7) h += 12;
  return aHora(h * 60 + min);
}

/** Si el mensaje es solo un número de opción ("2", "opción 2", "la 2"), lo devuelve. */
export function interpretarOpcion(texto) {
  const t = normalizar(texto).replace(/\b(opcion|la|el|numero|#)\b/g, '').trim();
  const m = t.match(/^(\d{1,2})$/);
  return m ? Number(m[1]) : null;
}

const palabrasClave = (nombre) => normalizar(nombre).split(/[^a-z0-9]+/).filter((p) => p.length >= 4);

/** Busca un servicio mencionado en el texto (la coincidencia más completa). */
export function interpretarServicio(texto, servicios) {
  const t = normalizar(texto);
  let mejor = null; let puntaje = 0;
  for (const s of servicios) {
    const palabras = palabrasClave(s.nombre);
    if (!palabras.length) continue;
    const coinciden = palabras.filter((p) => new RegExp(`\\b${p}`).test(t)).length;
    const p = coinciden / palabras.length + coinciden * 0.01 + (t.includes(normalizar(s.nombre)) ? 0.005 : 0);
    if (coinciden && p > puntaje) { mejor = s; puntaje = p; }
  }
  return mejor;
}

export function interpretarBarbero(texto, barberos) {
  const t = normalizar(texto);
  if (/\b(cualquiera|cualquier|el que (este|haya)|no importa|da igual|indiferente|el disponible)\b/.test(t)) return null;
  return barberos.find((b) => palabrasClave(b.nombre).concat(normalizar(b.nombre)).some((p) => p.length >= 3 && new RegExp(`\\b${p}\\b`).test(t)));
}

export function esSi(texto) {
  return /^(si|sii+|sip|claro|dale|listo|ok|okay|okey|de una|confirmo|confirmar|correcto|perfecto|va|vale|1|bueno|hagale|hagamosle)\b/.test(normalizar(texto));
}
export function esNo(texto) {
  return /^(no|nop|nel|mejor no|2|cambiar|otro|otra)\b/.test(normalizar(texto));
}

/** Intención general del mensaje cuando no hay una conversación en curso. */
export function interpretarIntencion(texto) {
  const t = normalizar(texto);
  if (/\b(no (me )?(escriban|manden|envien) mas|no quiero (mas )?(mensajes|recordatorios)|dejen de escribir|stop|darme de baja)\b/.test(t)) return 'baja';
  if (/\b(hablar con|una persona|un humano|asesor|el dueno|alguien real|queja|reclamo)\b/.test(t)) return 'humano';
  if (/\b(cancelar|cancela|cancelo|anular|no (puedo|voy a poder) (ir|asistir|llegar))\b/.test(t)) return 'cancelar';
  if (/\b(cambiar|mover|reprogramar|correr|aplazar|pasar) (la |mi )?(cita|turno|hora)\b|\b(reprogramar|cambio de hora)\b/.test(t)) return 'reprogramar';
  if (/\b(mi cita|mis citas|mi turno|a que hora (es|tengo)|tengo cita)\b/.test(t)) return 'citas';
  if (/\b(precio|precios|cuanto (vale|cuesta|cobran|es)|valor|tarifa|servicios)\b/.test(t)) return 'precios';
  if (/\b(donde|direccion|ubicacion|ubicados|como llego|queda)\b/.test(t)) return 'direccion';
  if (/\b(horario|a que hora (abren|cierran)|abren|cierran|atienden)\b/.test(t)) return 'horario';
  if (/\b(agendar|agenda|cita|turno|reservar|reserva|cupo|espacio|separar|corte|cortar|motilar|motilada|peluquear|barba|disponible|disponibilidad)\b/.test(t)) return 'agendar';
  if (/^(gracias|muchas gracias|mil gracias|listo gracias|ok gracias|vale gracias|perfecto|super|chevere|bueno|ok|listo|dale)\b/.test(t)) return 'gracias';
  if (/\b(menu|inicio|opciones|ayuda)\b/.test(t)) return 'menu';
  return null;
}
