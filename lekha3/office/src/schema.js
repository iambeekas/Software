'use strict';
/*
 * Database schema. All money is stored as INTEGER paisa (1 rupee = 100).
 * Ledger tables are append-only: SQLite triggers refuse UPDATE and DELETE, so posted
 * accounting records cannot be altered through the application or by mistake.
 * Corrections are made by posting reversing entries.
 */
const COMPANY = `
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS fiscal_years (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, start TEXT NOT NULL, end TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')), closing_jid INTEGER);
CREATE TABLE IF NOT EXISTS periods (
  id INTEGER PRIMARY KEY, fy_id INTEGER NOT NULL REFERENCES fiscal_years(id), name TEXT NOT NULL,
  start TEXT NOT NULL, end TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','locked')));
CREATE INDEX IF NOT EXISTS ix_periods_dates ON periods(start, end);
CREATE TABLE IF NOT EXISTS period_closures (
  id INTEGER PRIMARY KEY, period_id INTEGER NOT NULL, action TEXT NOT NULL, snapshot TEXT, journals INTEGER, at TEXT NOT NULL, by_user TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  cls TEXT NOT NULL, sys TEXT UNIQUE, grp TEXT NOT NULL DEFAULT '', bank INTEGER NOT NULL DEFAULT 0, bank_no TEXT NOT NULL DEFAULT '',
  control TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS parties (
  id INTEGER PRIMARY KEY, code TEXT, name TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK (kind IN ('customer','supplier','both')),
  pan TEXT NOT NULL DEFAULT '', vat_reg INTEGER NOT NULL DEFAULT 1, address TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
  terms INTEGER NOT NULL DEFAULT 30, credit_limit INTEGER NOT NULL DEFAULT 0, tds_code TEXT NOT NULL DEFAULT '', related INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS warehouses (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY, code TEXT UNIQUE, name TEXT NOT NULL, type TEXT NOT NULL CHECK (type IN ('stock','service')), grp TEXT NOT NULL DEFAULT 'General',
  unit TEXT NOT NULL DEFAULT 'pcs', alt_unit TEXT NOT NULL DEFAULT '', conv REAL NOT NULL DEFAULT 0,
  sales_price INTEGER NOT NULL DEFAULT 0, purchase_price INTEGER NOT NULL DEFAULT 0,
  sales_acc INTEGER REFERENCES accounts(id), purchase_acc INTEGER REFERENCES accounts(id),
  tax_code TEXT NOT NULL DEFAULT '', barcode TEXT UNIQUE, reorder REAL NOT NULL DEFAULT 0, hs TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tax_codes (code TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('standard','zero','exempt','none','reverse')), active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS tax_rates (id INTEGER PRIMARY KEY, code TEXT NOT NULL REFERENCES tax_codes(code), rate REAL NOT NULL, eff_from TEXT NOT NULL, UNIQUE(code, eff_from));
CREATE TABLE IF NOT EXISTS tds_codes (code TEXT PRIMARY KEY, name TEXT NOT NULL, section TEXT NOT NULL DEFAULT '', nature TEXT NOT NULL DEFAULT 'Adjustable',
  threshold INTEGER NOT NULL DEFAULT 0, annual_threshold INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS tds_rates (id INTEGER PRIMARY KEY, code TEXT NOT NULL REFERENCES tds_codes(code), rate REAL NOT NULL, eff_from TEXT NOT NULL, UNIQUE(code, eff_from));
CREATE TABLE IF NOT EXISTS fixed_assets (
  id INTEGER PRIMARY KEY, tag TEXT UNIQUE, name TEXT NOT NULL, cost_acc INTEGER NOT NULL REFERENCES accounts(id),
  in_use TEXT NOT NULL, method TEXT NOT NULL CHECK (method IN ('SLM','WDV')), life REAL NOT NULL DEFAULT 0, rate REAL NOT NULL DEFAULT 0, residual INTEGER NOT NULL DEFAULT 0,
  location TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disposed')), disposed_on TEXT, created_at TEXT NOT NULL);

/* source documents: mutable while draft, frozen once posted */
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY, type TEXT NOT NULL, number TEXT, date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft','submitted','approved','posted','reversed','voided')),
  party_id INTEGER REFERENCES parties(id), ref TEXT NOT NULL DEFAULT '', narration TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL, total INTEGER NOT NULL DEFAULT 0, journal_id INTEGER, reversal_jid INTEGER, link_doc INTEGER REFERENCES documents(id),
  created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_by TEXT, updated_at TEXT,
  submitted_by TEXT, submitted_at TEXT, approved_by TEXT, approved_at TEXT, posted_by TEXT, posted_at TEXT,
  closed_reason TEXT, version INTEGER NOT NULL DEFAULT 1, UNIQUE(type, number));
CREATE INDEX IF NOT EXISTS ix_docs_type_date ON documents(type, date);
CREATE INDEX IF NOT EXISTS ix_docs_status ON documents(status);
CREATE TABLE IF NOT EXISTS approvals (
  id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL REFERENCES documents(id), action TEXT NOT NULL, user_id TEXT NOT NULL, user_name TEXT NOT NULL,
  comment TEXT NOT NULL DEFAULT '', amount INTEGER, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS numbering (type TEXT PRIMARY KEY, prefix TEXT NOT NULL, next INTEGER NOT NULL DEFAULT 1, pad INTEGER NOT NULL DEFAULT 4, freeze INTEGER NOT NULL DEFAULT 0);

/* ---------- the permanent ledger (append-only) ---------- */
CREATE TABLE IF NOT EXISTS journals (
  id INTEGER PRIMARY KEY, seq INTEGER NOT NULL UNIQUE, jno TEXT NOT NULL UNIQUE, date TEXT NOT NULL, period_id INTEGER NOT NULL REFERENCES periods(id),
  kind TEXT NOT NULL CHECK (kind IN ('normal','reversal','opening','closing')), doc_id INTEGER REFERENCES documents(id), doc_type TEXT, doc_no TEXT,
  narration TEXT NOT NULL DEFAULT '', reverses INTEGER REFERENCES journals(id), posted_by TEXT NOT NULL, posted_at TEXT NOT NULL, approved_by TEXT);
CREATE INDEX IF NOT EXISTS ix_j_date ON journals(date);
CREATE TABLE IF NOT EXISTS journal_lines (
  id INTEGER PRIMARY KEY, jid INTEGER NOT NULL REFERENCES journals(id), line INTEGER NOT NULL,
  account_id INTEGER NOT NULL REFERENCES accounts(id), dr INTEGER NOT NULL DEFAULT 0 CHECK (dr >= 0), cr INTEGER NOT NULL DEFAULT 0 CHECK (cr >= 0),
  party_id INTEGER REFERENCES parties(id), item_id INTEGER REFERENCES items(id), wh_id INTEGER REFERENCES warehouses(id), asset_id INTEGER REFERENCES fixed_assets(id),
  tax_code TEXT, tds_code TEXT, tds_base INTEGER, emp TEXT, memo TEXT NOT NULL DEFAULT '', CHECK (NOT (dr > 0 AND cr > 0)));
CREATE INDEX IF NOT EXISTS ix_jl_acc ON journal_lines(account_id);
CREATE INDEX IF NOT EXISTS ix_jl_jid ON journal_lines(jid);
CREATE INDEX IF NOT EXISTS ix_jl_party ON journal_lines(party_id);
CREATE TABLE IF NOT EXISTS journal_seals (jid INTEGER PRIMARY KEY REFERENCES journals(id), hash TEXT NOT NULL, prev_hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS journal_links (id INTEGER PRIMARY KEY, jid INTEGER NOT NULL REFERENCES journals(id), reversed_by INTEGER NOT NULL REFERENCES journals(id), at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS stock_ledger (
  id INTEGER PRIMARY KEY, jid INTEGER NOT NULL REFERENCES journals(id), doc_id INTEGER, date TEXT NOT NULL,
  item_id INTEGER NOT NULL REFERENCES items(id), wh_id INTEGER NOT NULL REFERENCES warehouses(id),
  qty REAL NOT NULL, value INTEGER NOT NULL, unit_cost REAL NOT NULL, src_line INTEGER, ref_move INTEGER REFERENCES stock_ledger(id), kind TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_sl_item ON stock_ledger(item_id, wh_id);
CREATE INDEX IF NOT EXISTS ix_sl_doc ON stock_ledger(doc_id);

CREATE TABLE IF NOT EXISTS open_items (
  id INTEGER PRIMARY KEY, jid INTEGER NOT NULL REFERENCES journals(id), doc_id INTEGER, party_id INTEGER NOT NULL REFERENCES parties(id),
  ctrl TEXT NOT NULL CHECK (ctrl IN ('AR','AP')), date TEXT NOT NULL, due TEXT NOT NULL, amount INTEGER NOT NULL, ref TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS ix_oi_party ON open_items(party_id, ctrl);
CREATE TABLE IF NOT EXISTS allocations (
  id INTEGER PRIMARY KEY, jid INTEGER NOT NULL REFERENCES journals(id), credit_item INTEGER NOT NULL REFERENCES open_items(id), debit_item INTEGER NOT NULL REFERENCES open_items(id),
  amount INTEGER NOT NULL, date TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS asset_ledger (
  id INTEGER PRIMARY KEY, jid INTEGER NOT NULL REFERENCES journals(id), asset_id INTEGER NOT NULL REFERENCES fixed_assets(id), date TEXT NOT NULL,
  kind TEXT NOT NULL, cost INTEGER NOT NULL DEFAULT 0, accdep INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS ix_al_asset ON asset_ledger(asset_id);

/* ---------- audit trail (append-only, hash-chained) ---------- */
CREATE TABLE IF NOT EXISTS audit_log (
  seq INTEGER PRIMARY KEY, at TEXT NOT NULL, user_id TEXT NOT NULL, user_name TEXT NOT NULL, action TEXT NOT NULL,
  entity TEXT NOT NULL, entity_id TEXT, doc_no TEXT, before TEXT, after TEXT, reason TEXT, approval TEXT, source TEXT, prev_hash TEXT NOT NULL, hash TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_audit_entity ON audit_log(entity, entity_id);
`;
const IMMUTABLE = ['journals', 'journal_lines', 'journal_seals', 'journal_links', 'stock_ledger', 'open_items', 'allocations', 'asset_ledger', 'audit_log', 'period_closures', 'approvals'];
const TRIGGERS = IMMUTABLE.map(t => `
CREATE TRIGGER IF NOT EXISTS no_upd_${t} BEFORE UPDATE ON ${t} BEGIN SELECT RAISE(ABORT, 'Ledger records cannot be changed. Post a reversal instead.'); END;
CREATE TRIGGER IF NOT EXISTS no_del_${t} BEFORE DELETE ON ${t} BEGIN SELECT RAISE(ABORT, 'Ledger records cannot be deleted. Post a reversal instead.'); END;`).join('\n') + `
CREATE TRIGGER IF NOT EXISTS j_period_open BEFORE INSERT ON journals
  WHEN (SELECT status FROM periods WHERE id = NEW.period_id) != 'open' OR NEW.date NOT BETWEEN (SELECT start FROM periods WHERE id = NEW.period_id) AND (SELECT end FROM periods WHERE id = NEW.period_id)
  BEGIN SELECT RAISE(ABORT, 'The accounting period for this date is closed.'); END;
CREATE TRIGGER IF NOT EXISTS jl_unsealed BEFORE INSERT ON journal_lines
  WHEN EXISTS (SELECT 1 FROM journal_seals WHERE jid = NEW.jid)
  BEGIN SELECT RAISE(ABORT, 'This journal is sealed. Lines cannot be added.'); END;
CREATE TRIGGER IF NOT EXISTS doc_frozen BEFORE UPDATE ON documents
  WHEN OLD.status IN ('posted','reversed','voided') AND (NEW.data IS NOT OLD.data OR NEW.date IS NOT OLD.date OR NEW.party_id IS NOT OLD.party_id OR NEW.number IS NOT OLD.number OR NEW.type IS NOT OLD.type OR NEW.total IS NOT OLD.total OR NEW.journal_id IS NOT OLD.journal_id)
  BEGIN SELECT RAISE(ABORT, 'A posted document cannot be edited. Reverse it and enter a corrected one.'); END;
CREATE TRIGGER IF NOT EXISTS doc_status_flow BEFORE UPDATE OF status ON documents
  WHEN OLD.status IN ('reversed','voided') OR (OLD.status = 'posted' AND NEW.status NOT IN ('posted','reversed','voided'))
  BEGIN SELECT RAISE(ABORT, 'Invalid document status change.'); END;
CREATE TRIGGER IF NOT EXISTS doc_no_delete_posted BEFORE DELETE ON documents
  WHEN OLD.status NOT IN ('draft','submitted')
  BEGIN SELECT RAISE(ABORT, 'Posted documents cannot be deleted.'); END;
CREATE TRIGGER IF NOT EXISTS period_no_reopen_locked BEFORE UPDATE OF status ON periods
  WHEN OLD.status = 'locked' AND NEW.status != 'locked'
  BEGIN SELECT RAISE(ABORT, 'A locked period cannot be reopened.'); END;
`;
const SYSTEM = `
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS companies (id TEXT PRIMARY KEY, name TEXT NOT NULL, file TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, email TEXT NOT NULL DEFAULT '', pass_hash TEXT NOT NULL,
  role TEXT NOT NULL, approval_limit INTEGER, companies TEXT NOT NULL DEFAULT '*', warehouses TEXT NOT NULL DEFAULT '*',
  totp_secret TEXT, totp_on INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, must_change INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, created_by TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL, expires_at INTEGER NOT NULL, ip TEXT, agent TEXT, pending_2fa INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS login_history (id INTEGER PRIMARY KEY, at TEXT NOT NULL, username TEXT NOT NULL, user_id TEXT, ok INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT '', ip TEXT, agent TEXT);
CREATE TABLE IF NOT EXISTS sys_audit (
  seq INTEGER PRIMARY KEY, at TEXT NOT NULL, user_id TEXT NOT NULL, user_name TEXT NOT NULL, action TEXT NOT NULL, entity TEXT NOT NULL, entity_id TEXT,
  before TEXT, after TEXT, reason TEXT, source TEXT, prev_hash TEXT NOT NULL, hash TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS no_upd_sys_audit BEFORE UPDATE ON sys_audit BEGIN SELECT RAISE(ABORT, 'Audit records cannot be changed.'); END;
CREATE TRIGGER IF NOT EXISTS no_del_sys_audit BEFORE DELETE ON sys_audit BEGIN SELECT RAISE(ABORT, 'Audit records cannot be deleted.'); END;
CREATE TRIGGER IF NOT EXISTS no_upd_login_history BEFORE UPDATE ON login_history BEGIN SELECT RAISE(ABORT, 'Login history cannot be changed.'); END;
CREATE TRIGGER IF NOT EXISTS no_del_login_history BEFORE DELETE ON login_history BEGIN SELECT RAISE(ABORT, 'Login history cannot be deleted.'); END;
`;
module.exports = { COMPANY, TRIGGERS, SYSTEM, IMMUTABLE };
