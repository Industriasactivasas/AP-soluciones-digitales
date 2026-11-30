# 💈 Asistente de WhatsApp para barberías

Sistema que se instala en un computador de la barbería, se conecta a su WhatsApp y:

1. **Responde solo a los clientes** (agenda, cambia y cancela citas, da precios, horario y dirección).
2. **Recuerda todo lo hablado con cada cliente**: guarda cada mensaje y mantiene una ficha de memoria (gustos, barbero favorito, estilo de corte, pendientes).
3. **Envía recordatorios cada 15 días** (configurable) a quienes no han vuelto a cortarse, personalizados según su memoria.
4. **Arma la lista diaria de cortes reservados** y la manda por WhatsApp al dueño (y a cada barbero su parte) todas las mañanas. También se ve, imprime y descarga en Excel desde el panel.

## Agentes

| Agente | Qué hace | Archivo |
|---|---|---|
| Recepcionista | Conversa con el cliente. Usa herramientas para ver disponibilidad, crear, reprogramar y cancelar citas, guardar datos del cliente, dejar de enviar recordatorios o pasar el chat a una persona. | `src/agents/recepcionista.js` |
| Memoria | Después de cada conversación resume lo hablado y actualiza la ficha del cliente, para no olvidar nada aunque pasen meses. | `src/agents/memoria.js` |
| Recordatorios | Detecta quién cumplió su ciclo de 15 días sin cita y redacta un mensaje personalizado. | `src/agents/recordatorios.js` |
| Agenda diaria | Arma la lista de cortes del día por barbero, con las notas de cada cliente. | `src/agents/agenda-diaria.js` |

Los agentes usan la API de Claude (Anthropic). La agenda nunca la "inventa" la IA: las horas libres y las reservas se validan en la base de datos (horario, descansos, días libres de cada barbero, citas cruzadas).

## Funciones extra incluidas

- Si el dueño responde un chat a mano desde el celular, el asistente se hace a un lado con ese cliente por unas horas.
- Junta varios mensajes seguidos del cliente y responde una sola vez.
- Recordatorio de la cita el día anterior.
- Las citas pasadas se marcan como atendidas solas (el dueño puede marcar "No vino" o "Cancelar").
- El dueño puede escribirle `agenda` o `agenda mañana` al WhatsApp del negocio para recibir la lista.
- Si el computador estuvo apagado a la hora programada, la tarea se hace al encenderlo (sin escribir de noche).
- Los recordatorios masivos salen espaciados para cuidar el número de bloqueos.
- Sin clave de IA el sistema sigue funcionando (panel, agenda, recordatorios con plantilla); el bot solo saluda y avisa al dueño.

## Instalación (una sola vez)

1. Instala **Node.js 22 o superior** desde https://nodejs.org (versión LTS).
2. Copia la carpeta `barberia-bot` al computador de la barbería.
3. Copia `.env.example` como `.env` y pon tu clave en `ANTHROPIC_API_KEY` (se crea en https://console.anthropic.com).
4. Abre el sistema:
   - **Windows:** doble clic en `iniciar-windows.bat`.
   - **Mac/Linux:** `./iniciar-mac-linux.sh`
   - O desde una terminal: `npm install` y luego `npm start`.
5. Se abre el panel en http://localhost:3000:
   - Llena **Configuración** (horario, barberos, servicios y precios). Ver `FORMULARIO_DATOS.md`.
   - En **WhatsApp**, escanea el código QR desde el celular de la barbería (*Ajustes › Dispositivos vinculados*).
   - En **Clientes**, importa la lista de clientes (Excel guardado como CSV).

La sesión de WhatsApp queda guardada: no hay que escanear el QR cada vez.

## Probar sin WhatsApp

```bash
npm run simulador
```
Abre la pestaña **Simulador** del panel y escribe como si fueras un cliente.

## Que arranque solo al prender el computador

- **Windows:** `Win + R` → `shell:startup` → pega ahí un acceso directo a `iniciar-windows.bat`.
- **Mac:** Ajustes del Sistema › General › Ítems de inicio → agrega `iniciar-mac-linux.sh`.

El computador debe quedar encendido, con internet y sin suspenderse durante el horario de atención.

## Datos y respaldo

Todo se guarda en la carpeta `data/`:
- `barberia.db`: clientes, memoria, conversaciones completas y citas.
- `sesion-whatsapp/`: la vinculación con WhatsApp.

Para respaldar, copia `data/barberia.db` (por ejemplo a Google Drive) una vez por semana.

## Pruebas

```bash
npm test
```

## Importante sobre WhatsApp

La conexión usa WhatsApp Web (vinculando el número con QR), que es la forma más rápida y económica de arrancar. No es la API oficial de Meta: si se envían muchos mensajes masivos a personas que no tienen guardado el número, WhatsApp puede restringirlo. Por eso los recordatorios salen espaciados y solo a clientes reales. Para volúmenes grandes conviene pasar a la **API oficial de WhatsApp Business (Meta Cloud API)**.
