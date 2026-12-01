/* Panel de la barbería (sin frameworks). */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DIAS = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];
const DIAS_TXT = { lunes: 'Lunes', martes: 'Martes', miercoles: 'Miércoles', jueves: 'Jueves', viernes: 'Viernes', sabado: 'Sábado', domingo: 'Domingo' };
const ESTADOS = { reservada: 'Reservada', completada: 'Completada', cancelada: 'Cancelada', no_asistio: 'No asistió' };
const ROLES = { cliente: 'Cliente', bot: 'Asistente', barbero: 'Barbero', recordatorio: 'Recordatorio automático' };
const pesos = (n) => (n || n === 0 ? `$${Number(n).toLocaleString('es-CO')}` : '');

let estado = null;
let config = null;
let clienteSel = null;

async function api(ruta, opciones = {}) {
  const r = await fetch(`/api${ruta}`, {
    headers: opciones.body && typeof opciones.body === 'string' && !opciones.csv ? { 'Content-Type': 'application/json' } : opciones.csv ? { 'Content-Type': 'text/csv' } : {},
    ...opciones,
  });
  const datos = r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text();
  if (!r.ok) throw new Error(datos?.error || `Error ${r.status}`);
  return datos;
}
const enviarJSON = (ruta, metodo, cuerpo) => api(ruta, { method: metodo, body: JSON.stringify(cuerpo) });

function aviso(texto) {
  const t = $('#toast');
  t.textContent = texto;
  t.hidden = false;
  clearTimeout(aviso.t);
  aviso.t = setTimeout(() => { t.hidden = true; }, 3500);
}

function horaBonita(h) {
  const [hh, mm] = h.split(':').map(Number);
  return `${hh % 12 || 12}:${String(mm).padStart(2, '0')} ${hh >= 12 ? 'p. m.' : 'a. m.'}`;
}
function fechaHora(iso) {
  return new Date(iso).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' });
}
function sumarDias(fecha, n) {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ---------- Pestañas ----------
function abrir(p) {
  $$('.pestanas button').forEach((b) => b.classList.toggle('activa', b.dataset.p === p));
  $$('.panel').forEach((s) => s.classList.toggle('activo', s.id === `p-${p}`));
  location.hash = p;
  ({ agenda: cargarAgenda, clientes: cargarClientes, recordatorios: cargarRecordatorios, config: pintarConfig, whatsapp: pintarWhatsapp, simulador: cargarSimulador }[p] || (() => {}))();
}
$('#pestanas').addEventListener('click', (e) => { if (e.target.dataset.p) abrir(e.target.dataset.p); });
document.addEventListener('click', (e) => { if (e.target.dataset.ir) { e.preventDefault(); abrir(e.target.dataset.ir); } });

// ---------- Estado general ----------
async function cargarEstado() {
  estado = await api('/estado');
  $('#nombreNegocio').textContent = estado.negocio;
  const w = estado.whatsapp;
  const partes = [w.modo === 'simulador' ? 'Simulador' : w.conectado ? `WhatsApp conectado${w.numero ? ` (+${w.numero})` : ''}` : 'WhatsApp desconectado'];
  partes.push(estado.ia ? 'Asistente con IA' : 'Asistente guiado (sin IA)');
  $('#estadoMini').textContent = partes.join(' · ');
  $('#tabSimulador').hidden = w.modo !== 'simulador';
  $('#avisoConfig').hidden = estado.configurado;
  if ($('#p-whatsapp').classList.contains('activo')) pintarWhatsapp();
}

// ---------- Agenda ----------
async function cargarAgenda() {
  const fecha = $('#fechaAgenda').value || estado.hoy.fecha;
  $('#fechaAgenda').value = fecha;
  $('#csvAgenda').href = `/api/agenda.csv?fecha=${fecha}`;
  const { citas } = await api(`/agenda?fecha=${fecha}`);
  const activas = citas.filter((c) => c.estado !== 'cancelada');
  const total = activas.filter((c) => c.estado !== 'no_asistio').reduce((s, c) => s + (c.precio || 0), 0);
  const fechaTxt = new Date(`${fecha}T12:00:00Z`).toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  $('#resumenAgenda').innerHTML = `
    <div class="cifra"><b>${activas.length}</b><span>cortes · ${esc(fechaTxt)}</span></div>
    <div class="cifra"><b>${activas.filter((c) => c.estado === 'reservada').length}</b><span>pendientes</span></div>
    <div class="cifra"><b>${pesos(total)}</b><span>estimado del día</span></div>`;

  if (!citas.length) {
    $('#listaAgenda').innerHTML = '<div class="tarjeta vacio">No hay cortes reservados para este día.</div>';
    return;
  }
  const grupos = {};
  citas.forEach((c) => (grupos[c.barbero] ||= []).push(c));
  $('#listaAgenda').innerHTML = Object.entries(grupos).map(([barbero, lista]) => `
    <div class="tarjeta grupo-barbero">
      <h2><span>${esc(barbero)}</span><small class="ayuda">${lista.length} cita(s)</small></h2>
      ${lista.map((c) => {
        let prefs = null;
        try { prefs = c.preferencias ? JSON.parse(c.preferencias) : null; } catch { /* nada */ }
        const nota = [prefs?.estilo_corte, c.notas, c.notas_cliente].filter(Boolean).join(' · ');
        let etiqueta = c.estado === 'reservada'
          ? (c.confirmacion === 'confirmada' ? '<span class="etiqueta ok">✅ Confirmó</span>' : c.confirmacion === 'pendiente' ? '<span class="etiqueta alerta">⏳ Sin confirmar</span>' : '')
          : `<span class="etiqueta ${c.estado === 'completada' ? 'ok' : 'alerta'}">${ESTADOS[c.estado]}</span>`;
        if (Number(c.faltas)) etiqueta += `<span class="etiqueta alerta">⚠️ ${c.faltas} falta(s)</span>`;
        if (c.origen === 'sin_cita') etiqueta += '<span class="etiqueta">Sin cita</span>';
        return `<div class="cita ${c.estado}">
          <div class="hora">${horaBonita(c.hora)}</div>
          <div class="quien"><b>${esc(c.nombre || c.nombre_perfil || 'Sin nombre')}</b>${etiqueta}
            <small>${esc(c.servicio)} · ${pesos(c.precio)} · +${esc(c.telefono)}${c.origen === 'whatsapp' ? ' · 🤖 por WhatsApp' : ''}</small>
            ${nota ? `<small>📝 ${esc(nota)}</small>` : ''}</div>
          <div class="botones">
            ${c.estado !== 'completada' ? `<button class="mini sec" data-estado="completada" data-id="${c.id}">✔ Atendido</button>` : ''}
            ${c.estado === 'reservada' ? `<button class="mini sec" data-estado="no_asistio" data-id="${c.id}">No vino</button>
            <button class="mini sec" data-estado="cancelada" data-id="${c.id}">Cancelar</button>` : ''}
            <button class="mini sec" data-cliente="${c.cliente_id}">Ficha</button>
          </div></div>`;
      }).join('')}
    </div>`).join('');
}
$('#listaAgenda').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.cliente) { abrir('clientes'); verCliente(Number(b.dataset.cliente)); return; }
  if (b.dataset.estado === 'cancelada' && !confirm('¿Cancelar esta cita? (No se le avisa al cliente automáticamente)')) return;
  await enviarJSON(`/citas/${b.dataset.id}/estado`, 'PUT', { estado: b.dataset.estado });
  cargarAgenda();
});
$('#fechaAgenda').addEventListener('change', cargarAgenda);
$('#diaAnterior').onclick = () => { $('#fechaAgenda').value = sumarDias($('#fechaAgenda').value, -1); cargarAgenda(); };
$('#diaSiguiente').onclick = () => { $('#fechaAgenda').value = sumarDias($('#fechaAgenda').value, 1); cargarAgenda(); };
$('#hoyBtn').onclick = () => { $('#fechaAgenda').value = estado.hoy.fecha; cargarAgenda(); };
$('#imprimirAgenda').onclick = () => window.print();
$('#enviarAgenda').onclick = async () => {
  try {
    const r = await enviarJSON('/agenda/enviar', 'POST', { fecha: $('#fechaAgenda').value });
    aviso(r.destinos ? `Agenda enviada a ${r.destinos} número(s)` : 'Configura el WhatsApp del dueño en Configuración');
  } catch (err) { aviso(err.message); }
};

$('#enviarCierre').onclick = async () => {
  try {
    const r = await enviarJSON('/cierre/enviar', 'POST', {});
    aviso(r.enviado ? 'Cierre enviado al WhatsApp del dueño' : r.motivo);
  } catch (err) { aviso(err.message); }
};

// Nueva cita manual
function llenarSelects() {
  $('#citaServicio').innerHTML = config.servicios.map((s) => `<option>${esc(s.nombre)}</option>`).join('');
  const opcionesBarbero = `<option value="">Cualquiera</option>${config.barberos.filter((b) => b.activo !== false).map((b) => `<option>${esc(b.nombre)}</option>`).join('')}`;
  $('#citaBarbero').innerHTML = opcionesBarbero;
  $$('.selBarberos').forEach((s) => { s.innerHTML = opcionesBarbero.replace('Cualquiera', '(ninguno)'); });
}
async function cargarHoras() {
  const f = $('#formCita');
  if (!f.fecha.value) return;
  const libres = await api(`/disponibilidad?fecha=${f.fecha.value}&servicio=${encodeURIComponent(f.servicio.value)}&barbero=${encodeURIComponent(f.barbero.value)}`);
  $('#citaHora').innerHTML = libres.length
    ? libres.map((x) => `<option value="${x.hora}">${horaBonita(x.hora)} (${esc(x.barberos.join(', '))})</option>`).join('')
    : '<option value="">Sin horas libres</option>';
}
['citaFecha', 'citaServicio', 'citaBarbero'].forEach((id) => $(`#${id}`).addEventListener('change', cargarHoras));
$('#nuevaCitaBox').addEventListener('toggle', () => { if (!$('#citaFecha').value) { $('#citaFecha').value = $('#fechaAgenda').value; cargarHoras(); } });
$('#formCita').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const datos = Object.fromEntries(new FormData(e.target));
    await enviarJSON('/citas', 'POST', datos);
    aviso('Cita guardada');
    e.target.reset();
    $('#citaFecha').value = datos.fecha;
    $('#fechaAgenda').value = datos.fecha;
    cargarHoras();
    cargarAgenda();
  } catch (err) { aviso(err.message); }
});

// ---------- Clientes ----------
async function cargarClientes() {
  const lista = await api(`/clientes?q=${encodeURIComponent($('#buscarCliente').value)}`);
  $('#listaClientes').innerHTML = lista.length ? lista.map((c) => `
    <button class="item-cliente ${clienteSel === c.id ? 'sel' : ''}" data-id="${c.id}">
      <span><b>${esc(c.nombre || c.nombre_perfil || 'Sin nombre')}</b><br><small>+${esc(c.telefono)}</small></span>
      <small>${c.proxima_cita ? `📅 ${esc(c.proxima_cita)}` : c.ultimo_corte ? `Último corte ${esc(c.ultimo_corte)}` : ''}${c.bot_pausado_hasta && new Date(c.bot_pausado_hasta) > new Date() ? '<br>⏸ bot en pausa' : ''}</small>
    </button>`).join('') : '<p class="ayuda">Aún no hay clientes. Se crean solos cuando escriben por WhatsApp, o agrégalos abajo.</p>';
}
$('#buscarCliente').addEventListener('input', () => { clearTimeout(cargarClientes.t); cargarClientes.t = setTimeout(cargarClientes, 250); });
$('#listaClientes').addEventListener('click', (e) => { const b = e.target.closest('[data-id]'); if (b) verCliente(Number(b.dataset.id)); });

async function verCliente(id) {
  clienteSel = id;
  $$('.item-cliente').forEach((b) => b.classList.toggle('sel', Number(b.dataset.id) === id));
  const c = await api(`/clientes/${id}`);
  let prefs = null;
  try { prefs = c.preferencias ? JSON.parse(c.preferencias) : null; } catch { /* nada */ }
  const pausado = c.bot_pausado_hasta && new Date(c.bot_pausado_hasta) > new Date();
  const caja = $('#detalleCliente');
  caja.classList.remove('vacio');
  caja.innerHTML = `
    <h2>${esc(c.nombre || c.nombre_perfil || 'Sin nombre')} <small class="ayuda">+${esc(c.telefono)}</small></h2>
    <form id="formFicha" class="rejilla">
      <label>Nombre<input name="nombre" value="${esc(c.nombre)}"></label>
      <label>Último corte<input type="date" name="ultimo_corte" value="${esc(c.ultimo_corte)}"></label>
      <label>Barbero preferido<input name="barbero_preferido" value="${esc(c.barbero_preferido)}"></label>
      <label>Recordar cada (días)<input type="number" name="intervalo_dias" value="${esc(c.intervalo_dias)}" placeholder="${config.intervalo_recordatorio_dias}"></label>
      <label>Veces que no vino<input type="number" name="faltas" min="0" value="${esc(c.faltas || 0)}"></label>
      <label class="check"><input type="checkbox" name="recordatorios_activos" ${c.recordatorios_activos ? 'checked' : ''}> Recibe recordatorios</label>
      <p class="ancho ayuda" style="margin:0">${c.intervalo_aprendido ? `🔁 Ritmo aprendido: se corta cada <b>${c.intervalo_aprendido} días</b>.` : '🔁 Ritmo: aún no hay suficientes cortes (se aprende con 3 o más).'} ${c.intervalo_dias ? `Se usa el valor puesto a mano: ${c.intervalo_dias} días.` : ''}</p>
      <label class="ancho">Notas del barbero<textarea name="notas" rows="2">${esc(c.notas)}</textarea></label>
      <div class="ancho acciones" style="margin:0">
        <button type="submit">Guardar ficha</button>
        <button type="button" class="sec" id="pausarBot">${pausado ? '▶ Reactivar asistente' : '⏸ Pausar asistente con este cliente'}</button>
      </div>
    </form>
    <h2 style="margin-top:1rem">🧠 Memoria del asistente</h2>
    <div class="memoria">${esc(c.memoria || 'Todavía no hay resumen. Se crea solo después de conversar.')}${prefs ? `\n\nPreferencias: ${esc(Object.entries(prefs).filter(([, v]) => v && (!Array.isArray(v) || v.length)).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${Array.isArray(v) ? v.join(', ') : v}`).join(' · '))}` : ''}</div>
    <h2 style="margin-top:1rem">📅 Citas</h2>
    ${c.citas.length ? c.citas.map((x) => `<div class="ayuda">${esc(x.fecha)} ${horaBonita(x.hora)} · ${esc(x.servicio)} con ${esc(x.barbero)} · <b>${ESTADOS[x.estado]}</b></div>`).join('') : '<p class="ayuda">Sin citas.</p>'}
    <h2 style="margin-top:1rem">💬 Conversación completa (${c.mensajes.length})</h2>
    <div class="chat" id="chatCliente">${pintarMensajes(c.mensajes)}</div>
    <form id="formResponder" class="envio"><input name="texto" placeholder="Responder como barbero (pausa el asistente)…" autocomplete="off"><button>Enviar</button></form>`;
  const chat = $('#chatCliente');
  chat.scrollTop = chat.scrollHeight;

  $('#formFicha').addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    d.recordatorios_activos = e.target.recordatorios_activos.checked ? 1 : 0;
    d.intervalo_dias = d.intervalo_dias ? Number(d.intervalo_dias) : null;
    d.faltas = Number(d.faltas || 0);
    await enviarJSON(`/clientes/${id}`, 'PUT', d);
    aviso('Ficha guardada');
    cargarClientes();
  });
  $('#pausarBot').onclick = async () => {
    await enviarJSON(`/clientes/${id}/bot`, 'POST', { pausar: !pausado });
    aviso(pausado ? 'Asistente reactivado' : 'Asistente en pausa con este cliente');
    verCliente(id);
    cargarClientes();
  };
  $('#formResponder').addEventListener('submit', async (e) => {
    e.preventDefault();
    const texto = e.target.texto.value.trim();
    if (!texto) return;
    try {
      await enviarJSON(`/clientes/${id}/mensaje`, 'POST', { texto });
      await enviarJSON(`/clientes/${id}/bot`, 'POST', { pausar: true, horas: config.pausa_bot_horas || 6 });
      verCliente(id);
    } catch (err) { aviso(err.message); }
  });
}

function pintarMensajes(mensajes) {
  return mensajes.map((m) => `<div class="burbuja ${m.rol}">${esc(m.texto)}<small>${ROLES[m.rol] || m.rol} · ${fechaHora(m.fecha)}</small></div>`).join('')
    || '<p class="ayuda">Sin mensajes.</p>';
}

$('#formCliente').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const c = await enviarJSON('/clientes', 'POST', Object.fromEntries(new FormData(e.target)));
    aviso('Cliente guardado');
    e.target.reset();
    await cargarClientes();
    verCliente(c.id);
  } catch (err) { aviso(err.message); }
});
$('#archivoCSV').addEventListener('change', async (e) => {
  const archivo = e.target.files[0];
  if (!archivo) return;
  const texto = await archivo.text();
  try {
    const r = await api('/clientes/importar', { method: 'POST', body: texto, csv: true });
    $('#resultadoImport').innerHTML = `✅ ${r.creados} nuevos, ${r.actualizados} actualizados.${r.errores.length ? `<br>⚠️ ${r.errores.map(esc).join('<br>')}` : ''}`;
    cargarClientes();
  } catch (err) { aviso(err.message); }
  e.target.value = '';
});

// ---------- Recordatorios ----------
async function cargarRecordatorios() {
  $('#explicaRecordatorios').textContent = `Cada día a las ${config.hora_recordatorios} el asistente escribe a quienes cumplen ${config.intervalo_recordatorio_dias} días desde su último corte y no tienen cita. Si no responde, insiste máximo ${config.max_recordatorios_por_ciclo} vez/veces en total, con ${config.dias_entre_insistencias} días de diferencia.`;
  const [pend, sin] = await Promise.all([api('/recordatorios/pendientes'), api('/recordatorios/sin-fecha')]);
  $('#listaPendientes').innerHTML = pend.length
    ? pend.map((c) => `<div class="ayuda">• <b>${esc(c.nombre || 'Sin nombre')}</b> +${esc(c.telefono)} — ${c.dias_desde_corte} días desde su último corte</div>`).join('')
    : '<p class="ayuda">Nadie por ahora. 👌</p>';
  $('#enviarRecordatorios').disabled = !pend.length;
  $('#listaSinFecha').innerHTML = sin.length
    ? sin.map((c) => `<div class="ayuda">• ${esc(c.nombre || c.nombre_perfil || 'Sin nombre')} +${esc(c.telefono)}</div>`).join('')
    : '<p class="ayuda">Todos tienen fecha. 👌</p>';
}
$('#enviarRecordatorios').onclick = async () => {
  if (!confirm('¿Enviar los recordatorios ahora?')) return;
  $('#enviarRecordatorios').disabled = true;
  aviso('Enviando… (se espacian los mensajes para cuidar el número)');
  try {
    const r = await enviarJSON('/recordatorios/enviar', 'POST', {});
    aviso(`${r.enviados} recordatorio(s) enviados`);
  } catch (err) { aviso(err.message); }
  cargarRecordatorios();
};

// ---------- Configuración (formulario de datos) ----------
function pintarConfig() {
  const f = $('#formConfig');
  for (const el of f.elements) {
    if (!el.name || !(el.name in config)) continue;
    if (el.type === 'checkbox') el.checked = Boolean(config[el.name]);
    else el.value = config[el.name] ?? '';
  }
  $('#tablaHorario').innerHTML = `<div class="fila-dia encabezado"><span>Día</span><span>Abre</span><span>Cierra</span><span>Descanso desde</span><span>Descanso hasta</span></div>`
    + DIAS.map((d) => {
      const h = config.horario?.[d];
      return `<div class="fila-dia" data-dia="${d}">
        <label class="check"><input type="checkbox" class="abierto" ${h ? 'checked' : ''}> ${DIAS_TXT[d]}</label>
        <input type="time" class="abre" value="${h?.abre || '09:00'}" aria-label="Abre">
        <input type="time" class="cierra" value="${h?.cierra || '19:00'}" aria-label="Cierra">
        <input type="time" class="di" value="${h?.descanso_inicio || ''}" aria-label="Descanso desde">
        <input type="time" class="df" value="${h?.descanso_fin || ''}" aria-label="Descanso hasta">
      </div>`;
    }).join('');
  $('#listaBarberos').innerHTML = '';
  config.barberos.forEach(agregarFilaBarbero);
  $('#listaServicios').innerHTML = '';
  config.servicios.forEach(agregarFilaServicio);
}
function agregarFilaBarbero(b = {}) {
  const div = document.createElement('div');
  div.className = 'fila-item barbero';
  div.innerHTML = `<label>Nombre<input class="nombre" value="${esc(b.nombre)}"></label>
    <label>WhatsApp (recibe su agenda)<input class="tel" value="${esc(b.telefono)}" placeholder="Opcional"></label>
    <label>Días libres<input class="libres" value="${esc((b.dias_libres || []).join(', '))}" placeholder="ej: lunes"></label>
    <label class="check"><input type="checkbox" class="activo" ${b.activo !== false ? 'checked' : ''}> Activo</label>
    <button type="button" class="mini sec quitar" aria-label="Quitar">✕</button>`;
  $('#listaBarberos').append(div);
}
function agregarFilaServicio(s = {}) {
  const div = document.createElement('div');
  div.className = 'fila-item servicio';
  div.innerHTML = `<label>Servicio<input class="nombre" value="${esc(s.nombre)}"></label>
    <label>Duración (min)<input type="number" class="dur" value="${esc(s.duracion_min || 30)}" min="5"></label>
    <label>Precio<input type="number" class="precio" value="${esc(s.precio ?? '')}" min="0" step="500"></label>
    <span></span>
    <button type="button" class="mini sec quitar" aria-label="Quitar">✕</button>`;
  $('#listaServicios').append(div);
}
$('#agregarBarbero').onclick = () => agregarFilaBarbero();
$('#agregarServicio').onclick = () => agregarFilaServicio();
$('#formConfig').addEventListener('click', (e) => { if (e.target.classList.contains('quitar')) e.target.closest('.fila-item').remove(); });
$('#formConfig').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const datos = {};
  for (const el of f.elements) {
    if (!el.name) continue;
    datos[el.name] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value.trim();
  }
  const sinTildes = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  datos.horario = Object.fromEntries($$('.fila-dia[data-dia]').map((fila) => [fila.dataset.dia, $('.abierto', fila).checked ? {
    abre: $('.abre', fila).value, cierra: $('.cierra', fila).value, descanso_inicio: $('.di', fila).value, descanso_fin: $('.df', fila).value,
  } : null]));
  datos.barberos = $$('.fila-item.barbero').map((fila) => ({
    nombre: $('.nombre', fila).value.trim(),
    telefono: $('.tel', fila).value.trim(),
    dias_libres: $('.libres', fila).value.split(',').map(sinTildes).filter(Boolean),
    activo: $('.activo', fila).checked,
  })).filter((b) => b.nombre);
  datos.servicios = $$('.fila-item.servicio').map((fila) => ({
    nombre: $('.nombre', fila).value.trim(),
    duracion_min: Number($('.dur', fila).value) || 30,
    precio: $('.precio', fila).value === '' ? null : Number($('.precio', fila).value),
  })).filter((s) => s.nombre);
  try {
    config = await enviarJSON('/config', 'PUT', datos);
    llenarSelects();
    aviso('Configuración guardada ✅');
    $('#estadoGuardado').textContent = 'Guardado';
    cargarEstado();
  } catch (err) { aviso(err.message); }
});

// ---------- WhatsApp ----------
function pintarWhatsapp() {
  if (!estado) return;
  const w = estado.whatsapp;
  let html;
  if (w.modo === 'simulador') {
    html = `<p class="estado-ok">Modo simulador</p><p class="ayuda">${esc(w.detalle)} Para conectar el WhatsApp real, cambia <code>WHATSAPP_MODO=web</code> en el archivo <code>.env</code> y reinicia.</p>`;
  } else if (w.conectado) {
    html = `<p class="estado-ok">✅ Conectado${w.numero ? ` como +${esc(w.numero)}` : ''}</p><p class="ayuda">El asistente está respondiendo. Deja este computador encendido y con internet.</p>`;
  } else if (w.qr) {
    html = `<p class="estado-mal">Vincula el WhatsApp de la barbería</p>
      <ol class="ayuda"><li>Abre WhatsApp en el celular de la barbería.</li><li>Ve a <b>Ajustes › Dispositivos vinculados › Vincular un dispositivo</b>.</li><li>Escanea este código:</li></ol>
      <img class="qr" src="${w.qr}" alt="Código QR de WhatsApp">`;
  } else {
    html = `<p class="estado-mal">Conectando…</p><p class="ayuda">${esc(w.detalle || 'Iniciando WhatsApp, espera unos segundos.')}</p>`;
  }
  html += `<p class="ayuda">Asistente: ${estado.ia ? `con IA (${esc(estado.modelo)}). Si la IA falla, sigue atendiendo en modo guiado.` : '<b>modo guiado</b> (menús, sin IA y sin costo). Agenda, cambia y cancela citas, y entiende fechas y horas escritas normal. Para respuestas más naturales puedes agregar una clave de IA en el archivo .env (opcional).'}</p>`;
  $('#cajaWhatsapp').innerHTML = html;
  $('#eventos').innerHTML = estado.eventos.map((e) => `<div><time>${fechaHora(e.fecha)}</time><b>${esc(e.tipo)}</b> ${esc(e.detalle)}</div>`).join('');
}

// ---------- Simulador ----------
async function cargarSimulador() {
  const tel = $('#simTelefono').value;
  const [msgs, salientes] = await Promise.all([api(`/simulador/chat?telefono=${encodeURIComponent(tel)}`), api('/simulador/salientes')]);
  const chat = $('#simChat');
  const abajo = chat.scrollTop + chat.clientHeight >= chat.scrollHeight - 30;
  chat.innerHTML = pintarMensajes(msgs);
  if (abajo) chat.scrollTop = chat.scrollHeight;
  $('#simSalientes').innerHTML = salientes.slice().reverse().map((s) => `<div><time>${fechaHora(s.fecha)}</time>→ +${esc(s.telefono)}\n${esc(s.texto)}</div>`).join('') || '<p class="ayuda">Nada aún.</p>';
}
$('#simForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const texto = $('#simTexto').value.trim();
  if (!texto) return;
  $('#simTexto').value = '';
  try {
    await enviarJSON('/simulador/mensaje', 'POST', { telefono: $('#simTelefono').value, nombre: $('#simNombre').value, texto });
    await cargarSimulador();
    $('#simChat').scrollTop = $('#simChat').scrollHeight;
  } catch (err) { aviso(err.message); }
});
$('#simTelefono').addEventListener('change', cargarSimulador);

// ---------- Inicio ----------
(async () => {
  [estado, config] = await Promise.all([api('/estado'), api('/config')]);
  await cargarEstado();
  llenarSelects();
  $('#fechaAgenda').value = estado.hoy.fecha;
  const inicial = location.hash.slice(1);
  abrir(['agenda', 'clientes', 'recordatorios', 'config', 'whatsapp', 'simulador'].includes(inicial) ? inicial : (estado.configurado ? 'agenda' : 'config'));
  setInterval(cargarEstado, 5000);
  setInterval(() => {
    if ($('#p-simulador').classList.contains('activo')) cargarSimulador();
    if ($('#p-agenda').classList.contains('activo') && !$('#nuevaCitaBox').open) cargarAgenda();
  }, 3000);
})();
