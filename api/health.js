/* Gezondheidscheck: schrijft één getal op een plek die voor spelers dicht staat (index/).
   200 = de server mag schrijven. Met databaseregels op slot lukt dat alleen met de service-account-sleutel. */
const db = require('../lib/db');

module.exports = async function handler(req, res) {
  try {
    await db.put(`${db.indexPath()}/health`, Date.now());
    return res.status(200).json({ ok: true, inlog: db.AUTH });
  } catch (e) {
    console.error('health mislukt:', e.message);
    return res.status(500).json({ ok: false, inlog: db.AUTH });
  }
};
