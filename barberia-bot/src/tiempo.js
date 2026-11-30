// Utilidades de fecha/hora en la zona horaria de la barbería.
// Las citas se guardan como texto local: fecha "YYYY-MM-DD" y hora "HH:MM".

export const DIAS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
const DIAS_BONITOS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
  'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** Fecha y hora actuales en la zona horaria indicada. */
export function ahora(zona = 'America/Bogota', base = new Date()) {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(base).map((p) => [p.type, p.value]),
  );
  const fecha = `${partes.year}-${partes.month}-${partes.day}`;
  const hora = `${partes.hour}:${partes.minute}`;
  return { fecha, hora, diaSemana: diaSemana(fecha), minutos: aMinutos(hora) };
}

export function aMinutos(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + (m || 0);
}

export function aHora(minutos) {
  const h = Math.floor(minutos / 60);
  const m = minutos % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function aUTC(fecha) {
  const [a, m, d] = fecha.split('-').map(Number);
  return Date.UTC(a, m - 1, d);
}

export function diaSemana(fecha) {
  return new Date(aUTC(fecha)).getUTCDay();
}

export function sumarDias(fecha, dias) {
  const d = new Date(aUTC(fecha) + dias * 86400000);
  return d.toISOString().slice(0, 10);
}

export function diasEntre(desde, hasta) {
  return Math.round((aUTC(hasta) - aUTC(desde)) / 86400000);
}

export function esFechaValida(fecha) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha))) return false;
  const d = new Date(aUTC(fecha));
  return d.toISOString().slice(0, 10) === fecha;
}

export function esHoraValida(hora) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(hora));
}

/** "martes 2 de diciembre" */
export function fechaLarga(fecha) {
  const [, m, d] = fecha.split('-').map(Number);
  return `${DIAS_BONITOS[diaSemana(fecha)]} ${d} de ${MESES[m - 1]}`;
}

/** "3:30 p. m." */
export function horaBonita(hora) {
  const min = aMinutos(hora);
  let h = Math.floor(min / 60);
  const m = String(min % 60).padStart(2, '0');
  const sufijo = h >= 12 ? 'p. m.' : 'a. m.';
  h = h % 12 || 12;
  return `${h}:${m} ${sufijo}`;
}

export function nombreDia(indice) {
  return DIAS[indice];
}
