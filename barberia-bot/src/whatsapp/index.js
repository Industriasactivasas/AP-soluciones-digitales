// Conexión con WhatsApp.
//  - modo 'web': usa el WhatsApp del negocio vinculándolo con un código QR (como WhatsApp Web).
//  - modo 'simulador': no se conecta a WhatsApp; los mensajes se prueban desde el panel.
//
// Eventos que emite:
//  'mensaje'        { telefono, nombrePerfil, texto, waId, tipo }   -> escribió un cliente
//  'mensaje_propio' { telefono, texto, waId }                       -> el dueño escribió desde su celular
import { EventEmitter } from 'node:events';
import path from 'node:path';
import QRCode from 'qrcode';
import { entorno } from '../config.js';
import { registrarEvento } from '../db.js';

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

export class CanalWhatsApp extends EventEmitter {
  constructor(modo = entorno.modoWhatsapp) {
    super();
    this.modo = modo;
    this.estado = { modo, conectado: modo === 'simulador', qr: null, numero: null, detalle: '' };
    this.enviadosPorBot = new Set();
    this.textosEnCurso = new Map(); // chat -> textos que el bot está enviando
    this.colaEnvios = Promise.resolve();
    this.salientesSimulador = [];
  }

  async iniciar() {
    if (this.modo === 'simulador') {
      this.estado.detalle = 'Modo simulador: prueba el bot desde la pestaña "Simulador" del panel.';
      registrarEvento('whatsapp', this.estado.detalle);
      return;
    }
    await this.#iniciarWeb();
  }

  async #iniciarWeb() {
    const { default: wweb } = await import('whatsapp-web.js');
    const { Client, LocalAuth } = wweb;
    const puppeteer = { headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] };
    if (entorno.rutaChrome) puppeteer.executablePath = entorno.rutaChrome;

    this.cliente = new Client({
      authStrategy: new LocalAuth({ dataPath: path.join(entorno.carpetaDatos, 'sesion-whatsapp') }),
      puppeteer,
    });

    this.cliente.on('qr', async (qr) => {
      this.estado = { ...this.estado, conectado: false, qr: await QRCode.toDataURL(qr), detalle: 'Escanea el código QR desde WhatsApp > Dispositivos vinculados.' };
      registrarEvento('whatsapp', 'Esperando escaneo del código QR (ábrelo en el panel).');
    });
    this.cliente.on('authenticated', () => { this.estado.detalle = 'Autenticado, cargando chats...'; });
    this.cliente.on('auth_failure', (m) => {
      this.estado = { ...this.estado, conectado: false, detalle: `Falló la autenticación: ${m}` };
      registrarEvento('whatsapp_error', `auth_failure ${m}`);
    });
    this.cliente.on('ready', () => {
      const numero = this.cliente.info?.wid?.user || null;
      this.estado = { ...this.estado, conectado: true, qr: null, numero, detalle: 'Conectado' };
      registrarEvento('whatsapp', `Conectado como ${numero}`);
    });
    this.cliente.on('disconnected', async (motivo) => {
      this.estado = { ...this.estado, conectado: false, detalle: `Desconectado: ${motivo}. Reintentando...` };
      registrarEvento('whatsapp_error', `Desconectado: ${motivo}`);
      await espera(10_000);
      try { await this.cliente.initialize(); } catch (e) { registrarEvento('whatsapp_error', e.message); }
    });

    this.cliente.on('message', (msg) => this.#alRecibir(msg).catch((e) => registrarEvento('whatsapp_error', e.message)));
    this.cliente.on('message_create', (msg) => this.#alCrear(msg).catch((e) => registrarEvento('whatsapp_error', e.message)));

    await this.cliente.initialize();
  }

  static #esChatIgnorado(id) {
    return !id || id.endsWith('@g.us') || id === 'status@broadcast' || id.endsWith('@newsletter') || id.endsWith('@broadcast');
  }

  async #telefonoDeChat(msg, chatId) {
    try {
      const chat = await msg.getChat();
      const contacto = await chat.getContact();
      return { telefono: contacto.number || chatId.split('@')[0], nombrePerfil: contacto.pushname || contacto.name || null };
    } catch {
      return { telefono: chatId.split('@')[0], nombrePerfil: null };
    }
  }

  async #alRecibir(msg) {
    if (msg.fromMe || CanalWhatsApp.#esChatIgnorado(msg.from)) return;
    const { telefono, nombrePerfil } = await this.#telefonoDeChat(msg, msg.from);
    let texto = msg.body || '';
    let tipo = msg.type;
    if (tipo !== 'chat') {
      const descripcion = { ptt: 'nota de voz', audio: 'audio', image: 'imagen', video: 'video', sticker: 'sticker', document: 'documento', location: 'ubicación' }[tipo] || tipo;
      texto = `[El cliente envió un(a) ${descripcion}${texto ? ` con el texto: "${texto}"` : ''}. Todavía no puedes ver/escuchar archivos: pídele con amabilidad que lo escriba.]`;
    }
    if (!texto.trim()) return;
    this.emit('mensaje', { telefono, nombrePerfil, texto, waId: msg.id?._serialized, tipo });
  }

  async #alCrear(msg) {
    if (!msg.fromMe || CanalWhatsApp.#esChatIgnorado(msg.to)) return;
    const id = msg.id?._serialized;
    const enCurso = this.textosEnCurso.get(msg.to);
    if (this.enviadosPorBot.has(id) || enCurso?.has(msg.body)) return; // lo envió el bot
    if (msg.type !== 'chat' || !msg.body) return;
    const { telefono } = await this.#telefonoDeChat(msg, msg.to);
    if (telefono === this.estado.numero) { // el dueño se escribe a sí mismo: puede ser un comando
      this.emit('mensaje_dueno', { telefono, texto: msg.body });
      return;
    }
    this.emit('mensaje_propio', { telefono, texto: msg.body, waId: id });
  }

  /** Envía un mensaje. Devuelve el id del mensaje. Los envíos se hacen en fila, uno por uno. */
  enviar(telefono, texto, { pausa = false } = {}) {
    const tarea = this.colaEnvios.then(() => this.#enviarAhora(telefono, texto, pausa));
    this.colaEnvios = tarea.catch(() => {});
    return tarea;
  }

  async #enviarAhora(telefono, texto, pausa) {
    if (this.modo === 'simulador') {
      this.salientesSimulador.push({ telefono: String(telefono), texto, fecha: new Date().toISOString() });
      if (this.salientesSimulador.length > 200) this.salientesSimulador.shift();
      return `sim-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    }
    if (!this.estado.conectado) throw new Error('WhatsApp no está conectado');
    if (pausa) {
      const [min, max] = entorno.pausaEntreEnviosSeg;
      await espera((min + Math.random() * Math.max(0, max - min)) * 1000);
    }
    const numero = await this.cliente.getNumberId(String(telefono));
    if (!numero) throw new Error(`El número ${telefono} no tiene WhatsApp`);
    const chatId = numero._serialized;
    if (!this.textosEnCurso.has(chatId)) this.textosEnCurso.set(chatId, new Set());
    this.textosEnCurso.get(chatId).add(texto);
    try {
      try {
        const chat = await this.cliente.getChatById(chatId);
        await chat.sendStateTyping();
        await espera(Math.min(4000, 800 + texto.length * 25));
      } catch { /* el indicador "escribiendo" es opcional */ }
      const m = await this.cliente.sendMessage(chatId, texto);
      this.enviadosPorBot.add(m.id._serialized);
      return m.id._serialized;
    } finally {
      setTimeout(() => this.textosEnCurso.get(chatId)?.delete(texto), 15_000);
    }
  }

  async cerrar() {
    if (this.cliente) await this.cliente.destroy().catch(() => {});
  }
}
