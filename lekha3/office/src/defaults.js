'use strict';
/* IAS 1 statement lines: [type, line, section] */
const CLASSES = {
  'nca-ppe': ['asset', 'Property, plant and equipment', 'Non-current assets'],
  'nca-intangible': ['asset', 'Intangible assets', 'Non-current assets'],
  'nca-invest': ['asset', 'Investments and loans given', 'Non-current assets'],
  'nca-other': ['asset', 'Other non-current assets', 'Non-current assets'],
  'ca-inventory': ['asset', 'Inventories', 'Current assets'],
  'ca-receivable': ['asset', 'Trade and other receivables', 'Current assets'],
  'ca-tax': ['asset', 'Current tax assets', 'Current assets'],
  'ca-other': ['asset', 'Other current assets', 'Current assets'],
  'ca-cash': ['asset', 'Cash and cash equivalents', 'Current assets'],
  'eq-capital': ['equity', 'Share capital', 'Equity'],
  'eq-reserve': ['equity', 'Other reserves', 'Equity'],
  'eq-retained': ['equity', 'Retained earnings', 'Equity'],
  'ncl-borrowings': ['liability', 'Long-term borrowings', 'Non-current liabilities'],
  'ncl-other': ['liability', 'Other non-current liabilities', 'Non-current liabilities'],
  'cl-payable': ['liability', 'Trade and other payables', 'Current liabilities'],
  'cl-borrowings': ['liability', 'Short-term borrowings', 'Current liabilities'],
  'cl-tax': ['liability', 'Current tax liabilities', 'Current liabilities'],
  'cl-other': ['liability', 'Other current liabilities', 'Current liabilities'],
  'inc-revenue': ['income', 'Revenue', 'Income'],
  'inc-other': ['income', 'Other income', 'Income'],
  'exp-cos': ['expense', 'Cost of sales', 'Expenses'],
  'exp-selling': ['expense', 'Distribution costs', 'Expenses'],
  'exp-admin': ['expense', 'Administrative expenses', 'Expenses'],
  'exp-employee': ['expense', 'Administrative expenses', 'Expenses'],
  'exp-depr': ['expense', 'Administrative expenses', 'Expenses'],
  'exp-finance': ['expense', 'Finance costs', 'Expenses'],
  'exp-tax': ['expense', 'Income tax expense', 'Expenses']
};
/* nature of expense for IAS 1.104 note (expenses by nature) */
const NATURE = { 'exp-cos': 'Cost of materials and goods', 'exp-employee': 'Employee benefits expense', 'exp-depr': 'Depreciation and amortisation', 'exp-finance': 'Finance costs', 'exp-tax': 'Income tax', 'exp-selling': 'Other expenses', 'exp-admin': 'Other expenses' };
const TYPE_OF = c => (CLASSES[c] || ['asset'])[0];
const isPL = c => ['income', 'expense'].includes(TYPE_OF(c));
const DEBIT_NATURE = c => ['asset', 'expense'].includes(TYPE_OF(c));

/* code, name, class, system role, control */
const COA = [
  ['1000', 'Cash in Hand', 'ca-cash', 'CASH', '', 1], ['1010', 'Bank – Current Account', 'ca-cash', 'BANK', '', 1],
  ['1200', 'Trade Receivables (Debtors)', 'ca-receivable', 'AR', 'AR'], ['1250', 'Advances, Deposits & Prepayments', 'ca-other'], ['1270', 'Staff Advances', 'ca-other', 'STAFFADV'],
  ['1310', 'Input VAT (VAT Receivable)', 'ca-tax', 'VATIN', 'TAX'], ['1320', 'TDS Receivable / Advance Income Tax', 'ca-tax', 'TDSREC', 'TAX'],
  ['1400', 'Inventory (Stock in Trade)', 'ca-inventory', 'INV', 'INV'],
  ['1500', 'Land', 'nca-ppe', '', 'FA'], ['1510', 'Buildings', 'nca-ppe', '', 'FA'], ['1520', 'Plant & Machinery', 'nca-ppe', '', 'FA'], ['1530', 'Furniture & Fixtures', 'nca-ppe', '', 'FA'], ['1540', 'Vehicles', 'nca-ppe', '', 'FA'], ['1550', 'Computers & Office Equipment', 'nca-ppe', '', 'FA'],
  ['1590', 'Accumulated Depreciation', 'nca-ppe', 'ACCDEP', 'FADEP'], ['1600', 'Intangible Assets (Software)', 'nca-intangible', '', 'FA'],
  ['1700', 'Loans & Advances Given (long-term)', 'nca-invest', 'LOANGIVEN'], ['1710', 'Fixed Deposits & Investments', 'nca-invest'],
  ['2000', 'Long-term Bank Loan', 'ncl-borrowings', 'LOAN'], ['2050', 'Vehicle / Hire Purchase Loan', 'ncl-borrowings'],
  ['2100', 'Trade Payables (Creditors)', 'cl-payable', 'AP', 'AP'], ['2150', 'Accrued Expenses', 'cl-payable'], ['2160', 'Salary Payable', 'cl-payable', 'SALPAY'], ['2165', 'SSF Payable', 'cl-payable', 'SSFPAY'], ['2166', 'CIT Payable', 'cl-payable', 'CITPAY'],
  ['2210', 'Output VAT (VAT Payable)', 'cl-tax', 'VATOUT', 'TAX'], ['2220', 'TDS Payable', 'cl-tax', 'TDSPAY', 'TAX'], ['2230', 'Income Tax Payable', 'cl-tax', 'ITPAY'],
  ['2300', 'Bank Overdraft / Short-term Loan', 'cl-borrowings'], ['2400', 'Advance from Customers', 'cl-other'],
  ['3000', 'Share Capital', 'eq-capital', 'CAPITAL'], ['3050', 'Owner Drawings', 'eq-capital'], ['3100', 'Retained Earnings', 'eq-retained', 'RE'], ['3200', 'Other Reserves', 'eq-reserve'],
  ['4000', 'Sales Revenue – Goods', 'inc-revenue', 'SALES'], ['4100', 'Service Revenue', 'inc-revenue', 'SVCREV'], ['4500', 'Other Income', 'inc-other'], ['4600', 'Interest Income', 'inc-other', 'INTINC'],
  ['4900', 'Gain/(Loss) on Disposal of Assets', 'inc-other', 'GAIN'], ['4950', 'Discount Received', 'inc-other', 'DISCREC'],
  ['5000', 'Cost of Goods Sold', 'exp-cos', 'COGS'], ['5100', 'Purchases & Direct Expenses', 'exp-cos', 'PURCH'], ['5150', 'Purchase Price Variance', 'exp-cos', 'PPV'],
  ['5200', 'Stock Shortage & Write-down to NRV', 'exp-cos', 'SHORT'], ['5250', 'Damaged / Expired Goods Written Off', 'exp-cos', 'DAMAGE'], ['5300', 'Production Overheads Absorbed', 'exp-cos', 'PRODOH'],
  ['6000', 'Salaries & Wages', 'exp-employee', 'SALEXP'], ['6050', 'Employer SSF Contribution', 'exp-employee', 'SSFEXP'],
  ['6100', 'Rent Expense', 'exp-admin'], ['6150', 'Electricity & Water', 'exp-admin'], ['6200', 'Telephone & Internet', 'exp-admin'], ['6250', 'Printing & Stationery', 'exp-admin'], ['6300', 'Repairs & Maintenance', 'exp-admin'], ['6350', 'Travel & Conveyance', 'exp-admin'],
  ['6400', 'Depreciation & Amortisation', 'exp-depr', 'DEPEXP'], ['6450', 'Audit & Professional Fees', 'exp-admin'], ['6500', 'Advertisement & Promotion', 'exp-selling'], ['6520', 'Carriage Outward / Delivery', 'exp-selling'], ['6550', 'Insurance', 'exp-admin'],
  ['6600', 'Bank Charges', 'exp-finance'], ['6700', 'Interest Expense', 'exp-finance', 'INTEXP'], ['6800', 'Discount Allowed', 'exp-selling', 'DISCALL'], ['6850', 'Bad Debts & Expected Credit Loss', 'exp-admin', 'BADDEBT'],
  ['6900', 'Miscellaneous Expenses', 'exp-admin'], ['6950', 'Rounding Off', 'exp-admin', 'ROUND'], ['7000', 'Income Tax Expense', 'exp-tax', 'ITEXP']
];
const TAX_CODES = [['VAT13', 'VAT 13%', 'standard', 13], ['ZERO', 'Zero-rated (export) 0%', 'zero', 0], ['EXEMPT', 'VAT exempt', 'exempt', 0], ['NOVAT', 'Non-VAT / out of scope', 'none', 0], ['RCM13', 'Reverse charge (imported services) 13%', 'reverse', 13]];
const TDS_CODES = [
  ['SVC-VAT', 'Service fee to VAT-registered / VAT-exempt entity', '88(1)', 'Adjustable', 1.5, 0],
  ['SVC-PAN', 'Service / consultancy fee (PAN, non-VAT)', '88(1)', 'Adjustable', 15, 0],
  ['RENT', 'Rent (house, office, land)', '88(1)', 'Final for individuals', 10, 0],
  ['VEH-VAT', 'Vehicle rent to VAT-registered provider', '88(1)', 'Adjustable', 1.5, 0],
  ['TRANS', 'Transportation service / rent', '88(1)', 'Adjustable', 2.5, 0],
  ['TRANS-VAT', 'Transportation service – VAT registered', '88(1)', 'Adjustable', 1.5, 0],
  ['CONTRACT', 'Contract / agreement payment', '89', 'Adjustable', 1.5, 5000000],
  ['INTEREST', 'Interest (non-bank / natural person)', '88(1)', 'Final for individuals', 15, 0],
  ['DIVIDEND', 'Dividend distribution', '54', 'Final', 5, 0],
  ['COMMISSION', 'Commission', '88(1)', 'Adjustable', 15, 0],
  ['ROYALTY', 'Royalty', '88(1)', 'Adjustable', 15, 0],
  ['MEETING', 'Meeting allowance / part-time teaching', '88(1)', 'Final', 15, 0],
  ['NONRES', 'Payment to non-resident', '89', 'Final', 5, 0],
  ['SALARY', 'Salary (slab rate)', '87', 'Adjustable', 0, 0]
];
const DOC_TYPES = {
  INV: { name: 'Sales Invoice', pre: 'INV-', party: 'customer', freeze: 1 },
  CN: { name: 'Sales Return', pre: 'SR-', party: 'customer', freeze: 1 },
  BILL: { name: 'Purchase Bill', pre: 'PB-', party: 'supplier' },
  DN: { name: 'Purchase Return', pre: 'PR-', party: 'supplier' },
  RCPT: { name: 'Receipt', pre: 'RV-', party: 'customer' },
  PAY: { name: 'Payment', pre: 'PV-', party: 'supplier' },
  MIN: { name: 'Money In', pre: 'MI-' },
  MOUT: { name: 'Money Out', pre: 'MO-' },
  TRF: { name: 'Contra / Transfer', pre: 'CT-' },
  JNL: { name: 'Journal', pre: 'JV-' },
  OPEN: { name: 'Opening Balances', pre: 'OB-' },
  ADJ: { name: 'Stock Journal', pre: 'SJ-' },
  STR: { name: 'Stock Transfer', pre: 'ST-' },
  NRV: { name: 'NRV Write-down', pre: 'NW-' },
  DEP: { name: 'Depreciation Run', pre: 'DR-' },
  DISP: { name: 'Asset Disposal', pre: 'AD-' },
  VATPAY: { name: 'VAT Settlement', pre: 'VS-' }
};
const ADJ_REASONS = { opening: 'Opening stock', count: 'Physical count difference', damage: 'Damaged / expired goods', sample: 'Free samples / own use', other: 'Other' };

/* permissions */
const PERMS = {
  'company.settings': 'Change company settings', 'users.manage': 'Manage users and roles', 'periods.manage': 'Close and lock periods',
  'masters.parties': 'Customers and suppliers', 'masters.items': 'Items and warehouses', 'masters.accounts': 'Chart of accounts and tax codes', 'masters.assets': 'Fixed asset register',
  'doc.view': 'View transactions', 'doc.approve': 'Approve transactions', 'doc.post': 'Post without approval (when allowed)', 'doc.reverse': 'Reverse posted transactions', 'doc.void': 'Void posted transactions',
  'reports.financial': 'Financial statements and ledgers', 'reports.management': 'Management reports', 'reports.tax': 'Tax reports', 'reports.stock': 'Stock reports', 'reports.parties': 'Customer and supplier reports',
  'audit.view': 'Audit trail and integrity checks', 'backup': 'Backup and restore'
};
Object.keys(DOC_TYPES).forEach(t => PERMS['doc.create.' + t] = 'Create ' + DOC_TYPES[t].name);
const ALLDOC = Object.keys(DOC_TYPES).map(t => 'doc.create.' + t);
const RP = ['reports.financial', 'reports.management', 'reports.tax', 'reports.stock', 'reports.parties'];
const ROLES = {
  owner: { name: 'Owner', desc: 'Full access. Use for the business owner only.', perms: Object.keys(PERMS) },
  admin: { name: 'Administrator', desc: 'Company configuration and user management.', perms: ['company.settings', 'users.manage', 'backup', 'doc.view', 'audit.view', 'masters.accounts', ...RP] },
  accountant: { name: 'Accountant', desc: 'Transactions, journals and accounting reports.', perms: ['doc.view', 'doc.post', 'doc.reverse', ...ALLDOC, 'masters.parties', 'masters.items', 'masters.accounts', 'masters.assets', ...RP] },
  ar_clerk: { name: 'Accounts receivable clerk', desc: 'Sales invoices, sales returns and receipts.', perms: ['doc.view', 'doc.create.INV', 'doc.create.CN', 'doc.create.RCPT', 'masters.parties', 'reports.parties'] },
  ap_clerk: { name: 'Accounts payable clerk', desc: 'Purchase bills, returns, expenses and payments.', perms: ['doc.view', 'doc.create.BILL', 'doc.create.DN', 'doc.create.PAY', 'doc.create.MOUT', 'masters.parties', 'reports.parties'] },
  inventory: { name: 'Inventory officer', desc: 'Stock receipts, issues, transfers and adjustments.', perms: ['doc.view', 'doc.create.ADJ', 'doc.create.STR', 'doc.create.NRV', 'masters.items', 'reports.stock'] },
  finance_manager: { name: 'Finance manager', desc: 'Approvals, posting, reversals, period close and financial review.', perms: ['doc.view', 'doc.approve', 'doc.post', 'doc.reverse', 'doc.void', 'periods.manage', 'audit.view', ...RP, 'doc.create.JNL', 'doc.create.DEP', 'doc.create.DISP', 'doc.create.VATPAY', 'doc.create.OPEN'] },
  auditor: { name: 'Auditor', desc: 'Read-only access to everything, including the audit trail.', perms: ['doc.view', 'audit.view', ...RP] },
  director: { name: 'Director', desc: 'Management and financial reports.', perms: ['doc.view', 'reports.financial', 'reports.management', 'reports.parties'] }
};
module.exports = { CLASSES, NATURE, TYPE_OF, isPL, DEBIT_NATURE, COA, TAX_CODES, TDS_CODES, DOC_TYPES, ADJ_REASONS, PERMS, ROLES };
