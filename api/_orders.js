/* ============================================================
   Cronosfera · Lógica de servidor compartida para pedidos
   ------------------------------------------------------------
   El navegador del cliente NO puede modificar pedidos (RLS solo deja
   al admin), así que el estado del pago lo actualiza el servidor con la
   service_role key. La fuente de verdad es siempre la API de Wompi:
   nunca se confía en lo que diga el navegador ni el cuerpo del webhook.

   Variables de entorno (Vercel → Settings → Environment Variables):
     SUPABASE_SERVICE_ROLE_KEY  obligatoria
     WOMPI_EVENTS_SECRET        opcional (verifica la firma del webhook)
     WOMPI_API_BASE             opcional (por defecto producción)
   ============================================================ */

var SUPABASE_URL = 'https://bikmwxucsbbjouoqwknc.supabase.co';
var WOMPI_API_BASE = process.env.WOMPI_API_BASE || 'https://production.wompi.co/v1';

function serviceKey() {
  var k = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!k) throw httpError(500, 'Falta SUPABASE_SERVICE_ROLE_KEY en Vercel');
  return k;
}

function httpError(status, message) {
  var e = new Error(message);
  e.status = status;
  return e;
}

function sbFetch(path, opts) {
  var key = serviceKey();
  opts = opts || {};
  return fetch(SUPABASE_URL + '/rest/v1/' + path, {
    method: opts.method || 'GET',
    headers: Object.assign({
      apikey: key,
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json'
    }, opts.headers || {}),
    body: opts.body ? JSON.stringify(opts.body) : undefined
  }).then(function (r) {
    return r.text().then(function (t) {
      if (!r.ok) throw httpError(502, 'Supabase ' + r.status + ': ' + t.slice(0, 200));
      return t ? JSON.parse(t) : null;
    });
  });
}

function getOrderBy(field, value) {
  return sbFetch('orders?select=id,reference,total,status,payment_method,wompi_transaction_id&' + field + '=eq.' + encodeURIComponent(value) + '&limit=1')
    .then(function (rows) { return rows && rows[0] ? rows[0] : null; });
}

function patchOrder(id, row) {
  row.updated_at = new Date().toISOString();
  return sbFetch('orders?id=eq.' + encodeURIComponent(id), {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: row
  });
}

function fetchWompiTransaction(id) {
  return fetch(WOMPI_API_BASE + '/transactions/' + encodeURIComponent(id))
    .then(function (r) {
      if (r.status === 404) throw httpError(404, 'Transacción no encontrada en Wompi');
      if (!r.ok) throw httpError(502, 'Wompi respondió ' + r.status);
      return r.json();
    })
    .then(function (json) {
      if (!json || !json.data || !json.data.id) throw httpError(502, 'Respuesta de Wompi inesperada');
      return json.data;
    });
}

// Aplica al pedido el estado REAL de una transacción de Wompi.
// Devuelve { status, reference, order } para que el checkout lo muestre.
function syncWompiTransaction(transactionId) {
  return fetchWompiTransaction(transactionId).then(function (tx) {
    return getOrderBy('reference', tx.reference).then(function (order) {
      if (!order) throw httpError(404, 'No hay pedido con la referencia ' + tx.reference);

      var expectedCents = Math.round(Number(order.total) * 100);
      if (tx.currency !== 'COP' || Number(tx.amount_in_cents) !== expectedCents) {
        throw httpError(409, 'El monto de Wompi (' + tx.amount_in_cents + ') no coincide con el pedido (' + expectedCents + ')');
      }

      // Un pedido ya pagado (por otro intento aprobado o confirmado a mano
      // por Cristian) solo lo cambia una aprobación o la anulación de su
      // propia transacción; un intento fallido o pendiente no lo toca.
      var isPaid = order.status === 'pagado';
      var voidsOwnTx = tx.status === 'VOIDED' && order.wompi_transaction_id === tx.id;
      if (isPaid && tx.status !== 'APPROVED' && !voidsOwnTx) {
        return { status: tx.status, reference: tx.reference, orderId: order.id, skipped: true };
      }

      var row = {
        payment_method: 'wompi:' + String(tx.payment_method_type || 'OTRO').toUpperCase(),
        wompi_transaction_id: tx.id
      };
      if (tx.status === 'APPROVED') row.status = 'pagado';
      else if (['DECLINED', 'ERROR', 'VOIDED'].indexOf(tx.status) >= 0) row.status = 'rechazado';
      // PENDING: solo se guarda el método y la transacción.

      return patchOrder(order.id, row).then(function () {
        return { status: tx.status, reference: tx.reference, orderId: order.id };
      });
    });
  });
}

function sendError(res, err) {
  var status = err.status || 500;
  console.error('[cronos-api]', status, err.message);
  res.status(status).json({ ok: false, error: err.message });
}

module.exports = {
  getOrderBy: getOrderBy,
  patchOrder: patchOrder,
  syncWompiTransaction: syncWompiTransaction,
  sendError: sendError,
  httpError: httpError
};
