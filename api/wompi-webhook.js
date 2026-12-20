/* Webhook de eventos de Wompi (transaction.updated).
   URL a registrar en Wompi → Desarrolladores → URL de eventos:
     https://www.cronosfera.co/api/wompi-webhook
   Si WOMPI_EVENTS_SECRET está configurado, se verifica la firma del evento.
   Aun sin firma es seguro: el estado se vuelve a consultar en la API de
   Wompi y el monto debe coincidir con el pedido. */
var crypto = require('crypto');
var lib = require('./_orders');

function pick(obj, path) {
  return path.split('.').reduce(function (o, k) { return o == null ? undefined : o[k]; }, obj);
}

function validChecksum(event, secret) {
  var sig = event && event.signature;
  if (!sig || !Array.isArray(sig.properties) || !sig.checksum) return false;
  var concat = sig.properties.map(function (p) { return String(pick(event.data, p)); }).join('')
    + String(event.timestamp) + secret;
  var hash = crypto.createHash('sha256').update(concat).digest('hex');
  return hash.toLowerCase() === String(sig.checksum).toLowerCase();
}

module.exports = function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ ok: false });
  var event = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});

  var secret = process.env.WOMPI_EVENTS_SECRET;
  if (secret && !validChecksum(event, secret)) {
    console.error('[wompi-webhook] firma inválida');
    return res.status(401).json({ ok: false, error: 'firma inválida' });
  }
  if (event.event !== 'transaction.updated') return res.status(200).json({ ok: true, ignored: event.event });

  var txId = pick(event, 'data.transaction.id');
  if (!txId) return res.status(400).json({ ok: false, error: 'evento sin transacción' });

  return lib.syncWompiTransaction(txId)
    .then(function (r) { res.status(200).json({ ok: true, result: r }); })
    .catch(function (err) {
      // 404/409 = no es un pedido de esta tienda o no cuadra: responder 200
      // para que Wompi no reintente indefinidamente; queda en el log.
      if (err.status === 404 || err.status === 409) {
        console.error('[wompi-webhook]', err.message);
        return res.status(200).json({ ok: false, error: err.message });
      }
      lib.sendError(res, err);
    });
};
