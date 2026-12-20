/* Marca que el cliente eligió cerrar la compra por WhatsApp. Solo actúa
   sobre pedidos recién creados (pendientes y sin método), así que no
   permite alterar pedidos ya pagados o gestionados. */
var lib = require('./_orders');

module.exports = function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ ok: false });
  var body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  var id = String(body.orderId || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ ok: false, error: 'orderId inválido' });

  return lib.getOrderBy('id', id).then(function (order) {
    if (!order) throw lib.httpError(404, 'Pedido no encontrado');
    if (order.status !== 'pendiente' || order.payment_method) return { skipped: true };
    return lib.patchOrder(id, { payment_method: 'whatsapp', status: 'contactado' }).then(function () { return { updated: true }; });
  })
    .then(function (r) { res.status(200).json(Object.assign({ ok: true }, r)); })
    .catch(function (err) { lib.sendError(res, err); });
};
