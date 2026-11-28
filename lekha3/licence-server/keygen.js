// Creates a new signing key pair. Run once on YOUR licence server, then copy keys/public.pem
// into the office program (office/src/licence-key.js) before giving it to customers.
const c = require('crypto'), fs = require('fs'), path = require('path');
const dir = path.join(__dirname, 'keys'); fs.mkdirSync(dir, { recursive: true });
if (fs.existsSync(path.join(dir, 'private.pem')) && !process.argv.includes('--force')) { console.log('Keys already exist. Use --force to replace them (existing installations will need a new office build).'); process.exit(0); }
const { publicKey, privateKey } = c.generateKeyPairSync('ed25519');
fs.writeFileSync(path.join(dir, 'private.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
const pub = publicKey.export({ type: 'spki', format: 'pem' }); fs.writeFileSync(path.join(dir, 'public.pem'), pub);
fs.writeFileSync(path.join(dir, 'licence-key.js'), "'use strict';\nmodule.exports = " + JSON.stringify(pub) + ";\n");
console.log('Done. Copy keys/licence-key.js to office/src/licence-key.js. Keep keys/private.pem secret and backed up.');
