const { Client, LocalAuth } = require('whatsapp-web.js');
const express = require('express');
const QRCode = require('qrcode');
const crypto = require('crypto');

const app = express();

let qrImage = null;
let isReady = false;

// Comprueba la contraseña antes de mostrar la página o el QR.
function protectQrPage(req, res, next) {
    const expectedPassword = process.env.QR_PASSWORD;

    if (!expectedPassword) {
        return res.status(503).send('Falta configurar QR_PASSWORD en Railway.');
    }

    const header = req.headers.authorization || '';
    const parts = header.split(' ');

    if (parts.length !== 2 || parts[0] !== 'Basic') {
        res.setHeader('WWW-Authenticate', 'Basic realm="Acceso privado al QR"');
        return res.status(401).send('Se necesita autenticación.');
    }

    let decoded;
    try {
        decoded = Buffer.from(parts[1], 'base64').toString('utf8');
    } catch {
        return res.status(401).send('Autenticación incorrecta.');
    }

    const separator = decoded.indexOf(':');
    const suppliedPassword = separator >= 0 ? decoded.slice(separator + 1) : '';

    const supplied = Buffer.from(suppliedPassword);
    const expected = Buffer.from(expectedPassword);

    const valid =
        supplied.length === expected.length &&
        crypto.timingSafeEqual(supplied, expected);

    if (!valid) {
        res.setHeader('WWW-Authenticate', 'Basic realm="Acceso privado al QR"');
        return res.status(401).send('Contraseña incorrecta.');
    }

    next();
}

app.get('/', protectQrPage, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.type('html').send(`<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Vincular WhatsApp — Antistickers</title>
  <style>
    body { font-family: Arial, sans-serif; max-width: 520px; margin: 40px auto;
      padding: 0 18px; text-align: center; background: #f5f5f5; color: #222; }
    main { background: white; border-radius: 14px; padding: 24px; }
    img { width: 100%; max-width: 340px; image-rendering: pixelated; }
    #status { white-space: pre-wrap; }
  </style>
</head>
<body>
  <main>
    <h2>Vincular WhatsApp</h2>
    <p>Esta página es privada. No compartas el QR con nadie.</p>
    <p id="status">Esperando el QR…</p>
    <img id="qr" alt="Código QR de vinculación" hidden>
    <p>En WhatsApp: Ajustes → Dispositivos vinculados → Vincular un dispositivo.</p>
  </main>
  <script>
    async function refresh() {
      try {
        const response = await fetch('/qr', { cache: 'no-store' });
        if (!response.ok) throw new Error('No se pudo consultar el estado.');
        const data = await response.json();
        const status = document.getElementById('status');
        const img = document.getElementById('qr');

        if (data.ready) {
          status.textContent = 'WhatsApp ya está conectado.';
          img.hidden = true;
        } else if (data.qr) {
          status.textContent = 'Escanea este QR desde tu propio móvil. No hagas una captura ni lo compartas.';
          img.src = data.qr;
          img.hidden = false;
        } else {
          status.textContent = 'Esperando el QR de WhatsApp…';
          img.hidden = true;
        }
      } catch (error) {
        document.getElementById('status').textContent = error.message;
      }
    }
    refresh();
    setInterval(refresh, 3000);
  </script>
</body>
</html>`);
});

app.get('/qr', protectQrPage, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.json({ qr: qrImage, ready: isReady });
});

const port = process.env.PORT || 3000;
app.listen(port, '0.0.0.0', () => {
    console.log(`Servidor de estado iniciado en el puerto ${port}.`);
});

const client = new Client({
    authStrategy: new LocalAuth({
        dataPath: '/app/.wwebjs_auth'
    }),
    puppeteer: {
        executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/chromium',
        headless: true,
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage'
        ]
    }
});

client.on('qr', async (qr) => {
    isReady = false;
    try {
        qrImage = await QRCode.toDataURL(qr, { width: 360, margin: 2 });
        console.log('QR generado. Abre el dominio privado de Railway para verlo.');
        // Nunca imprimir el contenido del QR en los Logs.
    } catch (error) {
        qrImage = null;
        console.error('No se pudo generar la imagen QR:', error.message);
    }
});

client.on('authenticated', () => {
    qrImage = null;
    console.log('WhatsApp autenticado.');
});

client.on('ready', () => {
    isReady = true;
    qrImage = null;
    console.log('ANTISTICKERS está conectado.');
});

client.on('message', async (message) => {
    try {
        if (message.type !== 'sticker' || !message.from.endsWith('@g.us')) {
            return;
        }

        const chat = await message.getChat();
        if (!chat.isGroup) return;

        await message.delete(true);
        console.log('Se ha solicitado eliminar un sticker de un grupo.');
    } catch (error) {
        console.error('Error al moderar un sticker:', error.message);
    }
});

client.on('auth_failure', (message) => {
    isReady = false;
    qrImage = null;
    console.error('Error de autenticación de WhatsApp:', message);
});

client.on('disconnected', (reason) => {
    isReady = false;
    qrImage = null;
    console.log('WhatsApp desconectado:', reason);
});

client.initialize().catch((error) => {
    console.error('No se pudo iniciar WhatsApp:', error.message);
});
