'use strict';
const fs = require('fs'); const os = require('os'); const path = require('path');
const { Company } = require('../src/company');
const S = require('../src/engine/service');
const M = require('../src/engine/masters');
const INV = require('../src/engine/invariants');
const D = require('../src/defaults');
const U = require('../src/util');
function mkUser(name, role, extra) { return Object.assign({ id: 'u_' + name, name, role, perms: new Set(D.ROLES[role].perms), approval_limit: null, warehouses: '*' }, extra || {}); }
function newCompany(tag) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lekha-')); const file = path.join(dir, (tag || 'co') + '.db');
  const co = new Company(file, 'c_test'); const owner = mkUser('Owner', 'owner'); co.seed({ name: 'Test Traders' }, owner); return { co, owner, dir };
}
function post(co, user, doc) { const d = S.save(co, user, doc); return S.submit(co, user, d.id); }
function allPass(co, fast) { const r = INV.checks(co, { fast }); const bad = r.filter(x => !x.pass); return { ok: !bad.length, bad, r }; }
const acc = (co, code) => co.db.prepare('SELECT id FROM accounts WHERE code=?').get(code).id;
module.exports = { newCompany, mkUser, post, allPass, acc, S, M, INV, U, D };
