/* Lo llama el checkout cuando Wompi redirige al cliente de vuelta
   (?id=<transacción>). Sincroniza el pedido al instante, sin esperar el
   webhook, y devuelve el estado para mostrarlo. */
var lib = require('./_orders');

module.exports = function handler(req, res) {
  var id = String((req.query && req.query.id) || '').trim();
  if (!/^[\w-]{4,80}$/.test(id)) return res.status(400).json({ ok: false, error: 'id inválido' });
  return lib.syncWompiTransaction(id)
    .then(function (r) { res.status(200).json(Object.assign({ ok: true }, r)); })
    .catch(function (err) { lib.sendError(res, err); });
};
