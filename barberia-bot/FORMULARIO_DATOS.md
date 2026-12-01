# Formulario de datos para activar el asistente de WhatsApp

Entrégale esta lista al dueño de la barbería. Con estas respuestas se llena la pestaña **Configuración** del panel y se importa la lista de clientes. Lo que tenga `*` es obligatorio.

## 1. Datos del negocio
| Dato | Respuesta |
|---|---|
| Nombre de la barbería * | |
| Dirección * | |
| Referencias para llegar (local, frente a…) | |
| WhatsApp del negocio que va a usar el asistente * | |
| WhatsApp personal del dueño (recibe la agenda diaria y los avisos) * | |
| Ciudad / país (para la zona horaria) * | |

## 2. Horario de atención *
| Día | Abre | Cierra | Descanso (almuerzo) desde–hasta | ¿Cerrado? |
|---|---|---|---|---|
| Lunes | | | | |
| Martes | | | | |
| Miércoles | | | | |
| Jueves | | | | |
| Viernes | | | | |
| Sábado | | | | |
| Domingo | | | | |
| Festivos | | | | |

## 3. Barberos *
| Nombre | WhatsApp (para recibir su agenda, opcional) | Día(s) de descanso |
|---|---|---|
| | | |
| | | |
| | | |

## 4. Servicios y precios *
| Servicio | Duración aprox. (minutos) | Precio |
|---|---|---|
| Corte de cabello | | |
| Corte + barba | | |
| Barba | | |
| Cejas | | |
| Corte niño | | |
| Otro: | | |

## 5. Reglas de reservas
| Pregunta | Respuesta |
|---|---|
| ¿Cada cuánto se le recuerda al cliente que vuelva? (por defecto 15 días) | |
| ¿A qué hora se envían los recordatorios? (por defecto 10:00 a. m.) | |
| ¿A qué hora quieres recibir la lista de cortes del día? (por defecto 7:00 a. m.) | |
| ¿Recordar la cita al cliente el día anterior? ¿A qué hora? | |
| ¿Con cuánta anticipación mínima se puede reservar? (ej. 1 hora) | |
| ¿Hasta cuántos días adelante se puede reservar? (ej. 30) | |
| Cada cuánto empiezan los turnos (ej. cada 20 o 30 minutos) | |
| Política de cancelación (ej. avisar 2 horas antes) | |
| ¿Se atiende sin cita (por orden de llegada)? | |
| ¿Quién responde el cierre del día (quién no vino)? (por defecto el dueño) | |
| ¿Cuántas faltas para avisar? ¿Cuántas para que el barbero apruebe sus citas? (por defecto 2 y 3) | |

## 6. Cómo debe hablar el asistente
| Pregunta | Respuesta |
|---|---|
| ¿Tutea o trata de "usted"? | |
| ¿Usa emojis? ¿Muchos o pocos? | |
| Frases o saludos típicos de la barbería | |
| Medios de pago (efectivo, Nequi, Daviplata, tarjeta…) | |
| ¿Hay parqueadero? ¿Wifi? ¿Bebidas? | |
| Promociones vigentes (y hasta cuándo) | |
| Cosas que el asistente NUNCA debe decir o prometer | |

## 7. Lista de clientes actuales (para empezar con recordatorios desde el día 1)
Pásala en Excel con estas columnas (hay una plantilla en el panel: Clientes › Importar › *Descargar plantilla*):

| telefono * | nombre | ultimo_corte (dd/mm/aaaa) | barbero_preferido | notas |
|---|---|---|---|---|
| 3001234567 | Juan Pérez | 15/11/2026 | Andrés | Degradado bajo con raya |

> Sin la fecha del último corte no se puede calcular el recordatorio de los 15 días. Si no la tienen, el sistema la va llenando sola a medida que los clientes reservan.

## 8. Autorización
- [ ] El dueño autoriza vincular el WhatsApp del negocio a este computador (como WhatsApp Web).
- [ ] Los clientes de la lista han dado su número a la barbería y aceptan recibir mensajes (si alguno pide no recibir más, el asistente lo respeta automáticamente).
