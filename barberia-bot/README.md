# 💈 Asistente de WhatsApp para barberías

Sistema que se instala en un computador de la barbería, se conecta a su WhatsApp y:

1. **Responde solo a los clientes** (agenda, cambia y cancela citas, da precios, horario y dirección).
2. **Recuerda todo lo hablado con cada cliente**: guarda cada mensaje y mantiene una ficha de memoria (gustos, barbero favorito, estilo de corte, pendientes).
3. **Envía recordatorios cada 15 días** (configurable) a quienes no han vuelto a cortarse, personalizados según su memoria.
4. **Arma la lista diaria de cortes reservados** y la manda por WhatsApp al dueño (y a cada barbero su parte) todas las mañanas. También se ve, imprime y descarga en Excel desde el panel.

## Funciona solo, sin depender de nadie

- Corre en el computador de la barbería. No necesita a quien lo instaló ni ninguna conversación abierta.
- **No necesita IA ni pagos mensuales.** Por defecto atiende en **modo guiado**: menús numerados que entienden fechas y horas escritas normal ("mañana a las 3pm", "el sábado en la tarde", "15/12 a las 4 y media"). Agenda, cambia y cancela citas, da precios, horario y dirección, y pasa el chat a un barbero cuando se lo piden.
- La IA es **opcional**: si se agrega una clave, las respuestas son más naturales y se resume la memoria de cada cliente. Si la IA falla (sin saldo, sin internet), el sistema vuelve solo al modo guiado.
- Lo único que necesita: el computador encendido con internet y el WhatsApp de la barbería vinculado.

## Agentes

| Agente | Qué hace | Archivo |
|---|---|---|
| Asistente guiado (sin IA) | Conversación por menús: agenda, cambia y cancela citas, precios, horario, baja de recordatorios y paso a un barbero. | `src/agents/guiado.js` + `src/interprete.js` |
| Recepcionista con IA (opcional) | Conversa con el cliente. Usa herramientas para ver disponibilidad, crear, reprogramar y cancelar citas, guardar datos del cliente, dejar de enviar recordatorios o pasar el chat a una persona. | `src/agents/recepcionista.js` |
| Memoria con IA (opcional) | Después de cada conversación resume lo hablado y actualiza la ficha del cliente, para no olvidar nada aunque pasen meses. | `src/agents/memoria.js` |
| Recordatorios | Detecta quién cumplió su ciclo de 15 días sin cita y redacta un mensaje personalizado. | `src/agents/recordatorios.js` |
| Agenda diaria | Arma la lista de cortes del día por barbero, con las notas de cada cliente. | `src/agents/agenda-diaria.js` |

Los agentes con IA usan la API de Claude (Anthropic) solo si se configura una clave. En todos los modos, cada mensaje queda guardado y la agenda nunca la "inventa" la IA: las horas libres y las reservas se validan en la base de datos (horario, descansos, días libres de cada barbero, citas cruzadas).

## Funciones extra incluidas

- Si el dueño responde un chat a mano desde el celular, el asistente se hace a un lado con ese cliente por unas horas.
- Junta varios mensajes seguidos del cliente y responde una sola vez.
- Recordatorio de la cita el día anterior.
- Las citas pasadas se marcan como atendidas solas (el dueño puede marcar "No vino" o "Cancelar").
- El dueño puede escribirle `agenda` o `agenda mañana` al WhatsApp del negocio para recibir la lista.
- Si el computador estuvo apagado a la hora programada, la tarea se hace al encenderlo (sin escribir de noche).
- Los recordatorios masivos salen espaciados para cuidar el número de bloqueos.

## Instalación (una sola vez)

1. Instala **Node.js 22 o superior** desde https://nodejs.org (versión LTS).
2. Copia la carpeta `barberia-bot` al computador de la barbería.
3. (Opcional) Copia `.env.example` como `.env`. Solo si quieres IA, pon una clave en `ANTHROPIC_API_KEY`. Sin clave funciona en modo guiado.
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
