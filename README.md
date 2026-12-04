# A&C Aura Cleaning — web, reservas y panel

Web bilingüe (ES/EN) con reservas en línea, base de datos Postgres en Supabase y panel de administración.
Es la segunda versión del diseño: mismos datos, reservas y panel que «Proyecto 1», y la misma base de datos si comparten `DATABASE_URL`.

## Arrancar

Necesita Node.js 22.13 o superior y un proyecto de Supabase. Las tablas se crean solas al arrancar, en el esquema privado `aura_2`.

```powershell
npm install
copy .env.example .env   # y rellena DATABASE_URL, SESSION_SECRET, ADMIN_USER y ADMIN_PASSWORD (10+ caracteres)
npm start                # http://localhost:3001  ·  panel: http://localhost:3001/admin/
npm test                 # 16 pruebas: reservas, cupos, panel, seguridad, recordatorios
```

Encargados de reservas (el dueño ya se crea desde `.env`):

```powershell
npm run add-admin -- encargado1 "una-contraseña-larga"
```

## Cómo funciona

- **Equipo inicial:** al arrancar por primera vez se crean 8 empleados («Empleado 1…8», cámbialo con `STAFF_COUNT` en `.env`); en el panel, pestaña Equipo, se les cambia el nombre con un clic.
- **Reservas:** lunes a sábado, cada hora de 07:00 AM a 07:00 PM (13 horarios), desde hoy hasta 60 días. El mismo día solo se ofrecen las horas que aún no empiezan, y cada reserva `en_proceso` de hoy deja a su empleado fuera de las horas que quedan hasta que se marque `completado` o `cancelado`. Cada empleado **activo** es un cupo por horario; cuando se llenan, la hora sale deshabilitada. El servidor lo vuelve a comprobar en una transacción, así que dos clientes no pueden tomar el último cupo.
- **Confirmación automática:** si hay cupo, queda `confirmado` y se envía un correo al cliente y otro al dueño (`ADMIN_EMAIL`). WhatsApp es solo manual, desde el panel.
- **Panel (`/admin/`):** filtrar por día/estado, asignar empleado (no deja asignar al mismo empleado dos veces a la misma hora), cambiar estado, botón de WhatsApp con el mensaje listo, alta, baja, cambio de nombre y eliminación de empleados, historial de mensajes.
- **Completado:** libera el cupo y envía el enlace de reseña de Google.
- **Recordatorio:** cada hora se envían los de las citas de mañana (una sola vez).
- **Reseñas en la web:** con `GOOGLE_PLACES_KEY` y `GOOGLE_PLACE_ID`, se muestran las reseñas de más de 3,5 estrellas; sin ellas la sección no aparece.
- **Cambios y cancelaciones:** por WhatsApp, como pidió el cliente; el encargado cambia el estado en el panel.

## Activar notificaciones (en `.env`)

| Canal | Variables | Sin configurar |
|---|---|---|
| Correo | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, `ADMIN_EMAIL` | se registra como `skipped` |
| WhatsApp | ninguna: es manual, el panel abre `wa.me` con el mensaje listo | — |
| Reseña Google | `GOOGLE_REVIEW_URL` (Perfil de Empresa → "Pedir reseñas") | el correo de reseña no se envía (queda `skipped`) |

## Seguridad

Contraseñas con `scrypt`; sesión firmada en cookie `HttpOnly` + `SameSite=Strict` (+ `Secure` en producción) de 8 h; cambios del panel solo en JSON (anti-CSRF); límite de intentos (login 10/15 min, reservas 10/h por IP); validación de todo en el servidor; consultas parametrizadas; CSP sin scripts en línea, `X-Frame-Options`, HSTS en producción; el panel pinta los datos con `textContent` (sin XSS); la base de datos y `.env` no se sirven. Cada reserva guarda su propio contacto, así que una reserva posterior con el mismo correo no redirige mensajes de otra.

## Publicar con dominio y hosting

El hosting tiene que ejecutar **Node.js 22.13 o superior** (un VPS, Render, Railway, Hostinger VPS, DigitalOcean…). Un hosting compartido solo de PHP no sirve para las reservas ni el panel.

1. Sube el proyecto (o conecta el repositorio de GitHub) y ejecuta `npm install --omit=dev`.
2. Crea el `.env` en el servidor a partir de `.env.example`: `NODE_ENV=production`, un `SESSION_SECRET` nuevo y largo, `DATABASE_URL`, `ADMIN_USER` y `ADMIN_PASSWORD` propios, y las credenciales de correo, WhatsApp y Google.
3. Arranca con `npm start` (o `pm2 start server.js --name aura` para que se reinicie solo). Escucha en `PORT` (3001 en este proyecto).
4. Pon HTTPS delante (Nginx, Caddy o el panel del hosting) apuntando al puerto, y `TRUST_PROXY=1`.
5. Los datos están en Supabase (`DATABASE_URL`): el disco del servidor no guarda nada. Revisa qué copias de seguridad incluye tu plan.
6. Cuando tengas el dominio, cambia en `public/index.html` la etiqueta `og:image` a la dirección completa (`https://tudominio.com/share.jpg`) para que la vista previa salga al compartir el enlace.

Sin servidor (GitHub Pages) la web se ve completa y las reservas se envían por WhatsApp; el panel no funciona.

## Pendiente del cliente

- Fotos reales (las actuales son ilustrativas de Wikimedia Commons, con créditos en `credits.html`).
- Credenciales SMTP, WhatsApp Cloud API y Google; dominio y hosting.
- Precios y descuentos de los paquetes (hoy se cotizan por WhatsApp).
