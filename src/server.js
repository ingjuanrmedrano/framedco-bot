const express = require('express');
const axios = require('axios');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(express.json());

const TWILIO_TOKEN = process.env.TWILIO_TOKEN || '561885affb6071d9856b8b1c19757bc6';
const TWILIO_PHONE = process.env.TWILIO_PHONE || 'whatsapp:+12766638389';
const VERIFY_TOKEN = process.env.VERIFY_TOKEN || 'framedco_secret_2026';

const DATA_DIR = path.join(__dirname, '../data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

global.sesiones = {};

const getDataFile = (fecha) => path.join(DATA_DIR, `control_${fecha}.json`);
const loadDayData = (fecha) => {
  const file = getDataFile(fecha);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf-8')) : { fecha, proyecto: '', ubicacion: '', trabajadores: [] };
};
const saveDayData = (fecha, data) => fs.writeFileSync(getDataFile(fecha), JSON.stringify(data, null, 2));

const calcularSubtotal = (t) => {
  let s = t.montoDiario || 0;
  if (t.comio) s -= 250;
  if (t.prestamo) s -= t.prestamo;
  return Math.max(0, s);
};

const enviarMensaje = async (telefono, texto) => {
  try {
    const url = `https://graph.instagram.com/v18.0/102393135790104/messages`;
    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: telefono,
      type: 'text',
      text: { body: texto }
    };
    await axios.post(url, payload, {
      headers: { Authorization: `Bearer ${TWILIO_TOKEN}` }
    });
    console.log(`✅ Mensaje enviado a ${telefono}`);
  } catch (error) {
    console.error('Error enviando:', error.message);
  }
};

app.post('/webhook', async (req, res) => {
  try {
    const body = req.body;
    if (body.object !== 'whatsapp_business_account') return res.sendStatus(200);

    const entrada = body.entry?.[0];
    const cambios = entrada?.changes?.[0];
    const valor = cambios?.value;
    const mensajes = valor?.messages;

    if (!mensajes || !mensajes[0]) return res.sendStatus(200);

    const mensaje = mensajes[0];
    const telefonoOrigen = mensaje.from;
    const texto = (mensaje.text?.body || '').toLowerCase().trim();

    console.log(`💬 ${telefonoOrigen}: ${texto}`);

    const hoy = new Date().toISOString().split('T')[0];
    let datos = loadDayData(hoy);

    if (texto === 'hola') {
      await enviarMensaje(telefonoOrigen, `🏗️ ¡Hola! Bienvenido a FRAMEDCO.\n\nEscribe:\n• trabajador: [nombre]\n• ocupacion: [ocupacion]\n• monto: [cantidad]\n• comio: si/no\n• listar\n• reporte`);
    }
    else if (texto.startsWith('trabajador:')) {
      const nombre = texto.replace('trabajador:', '').trim();
      global.sesiones[telefonoOrigen] = { nombre };
      await enviarMensaje(telefonoOrigen, `✅ Nombre: ${nombre}\n\nEscribe: ocupacion: [ocupacion]`);
    }
    else if (texto.startsWith('ocupacion:')) {
      if (!global.sesiones[telefonoOrigen]) return res.sendStatus(200);
      const ocupacion = texto.replace('ocupacion:', '').trim();
      global.sesiones[telefonoOrigen].ocupacion = ocupacion;
      await enviarMensaje(telefonoOrigen, `✅ Ocupación: ${ocupacion}\n\nEscribe: monto: [cantidad]`);
    }
    else if (texto.startsWith('monto:')) {
      if (!global.sesiones[telefonoOrigen]) return res.sendStatus(200);
      const monto = parseFloat(texto.replace('monto:', '').trim());
      global.sesiones[telefonoOrigen].montoDiario = monto;
      await enviarMensaje(telefonoOrigen, `✅ Monto: RD$${monto.toFixed(2)}\n\nEscribe: comio: si o comio: no`);
    }
    else if (texto.startsWith('comio:')) {
      if (!global.sesiones[telefonoOrigen]) return res.sendStatus(200);
      const comio = texto.includes('si');
      const sesion = global.sesiones[telefonoOrigen];
      const trabajador = {
        id: Date.now(),
        nombre: sesion.nombre,
        ocupacion: sesion.ocupacion || 'Sin especificar',
        montoDiario: sesion.montoDiario || 0,
        comio,
        prestamo: 0,
        horaRegistro: new Date().toLocaleTimeString('es-DO')
      };
      datos.trabajadores.push(trabajador);
      saveDayData(hoy, datos);
      const subtotal = calcularSubtotal(trabajador);
      await enviarMensaje(telefonoOrigen, `✅ ${trabajador.nombre} REGISTRADO!\n\n💰 Monto: RD$${trabajador.montoDiario.toFixed(2)}\n🍽️ Comida: ${comio ? 'Sí (-RD$250)' : 'No'}\n📊 Subtotal: RD$${subtotal.toFixed(2)}`);
      delete global.sesiones[telefonoOrigen];
    }
    else if (texto === 'listar') {
      if (datos.trabajadores.length === 0) {
        await enviarMensaje(telefonoOrigen, '📭 No hay trabajadores registrados.');
      } else {
        let msg = `📋 TRABAJADORES:\n\n`;
        datos.trabajadores.forEach((t, i) => {
          msg += `${i+1}. ${t.nombre} - RD$${calcularSubtotal(t).toFixed(2)}\n`;
        });
        await enviarMensaje(telefonoOrigen, msg);
      }
    }
    else if (texto === 'reporte') {
      const total = datos.trabajadores.reduce((s, t) => s + calcularSubtotal(t), 0);
      await enviarMensaje(telefonoOrigen, `📊 REPORTE ${hoy}\n\nTrabajadores: ${datos.trabajadores.length}\n💰 TOTAL: RD$${total.toFixed(2)}`);
    }

    res.sendStatus(200);
  } catch (error) {
    console.error('Error:', error);
    res.sendStatus(200);
  }
});

app.get('/webhook', (req, res) => {
  const modo = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const desafio = req.query['hub.challenge'];

  if (modo === 'subscribe' && token === VERIFY_TOKEN) {
    console.log('✅ Webhook verificado');
    res.status(200).send(desafio);
  } else {
    res.sendStatus(403);
  }
});

app.get('/health', (req, res) => {
  res.json({ status: '✅ Bot FRAMEDCO activo' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log('\n🏗️  FRAMEDCO - BOT CONTROL DIARIO');
  console.log(`✅ Puerto ${PORT}\n`);
});

module.exports = app;¿
