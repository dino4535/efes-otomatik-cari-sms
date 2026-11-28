'use strict';

const config = require('../config');
const { getAgingMovements, getCustomers, getInvoiceLineKinds } = require('../db/erp');
const { getSetting, getSettingNumber } = require('../db/sqlite');
const { computeCustomer, representativeLabel } = require('./aging');
const { todayInIstanbul, dayDiff } = require('../utils/dates');

const RAW_CACHE_TTL_MS = 60 * 1000;
const MAX_RAW_CACHE = 10;
const rawCache = new Map();

const MONTHS = [
  { key: '01', label: 'Ocak' },
  { key: '02', label: 'Şubat' },
  { key: '03', label: 'Mart' },
  { key: '04', label: 'Nisan' },
  { key: '05', label: 'Mayıs' },
  { key: '06', label: 'Haziran' },
  { key: '07', label: 'Temmuz' },
  { key: '08', label: 'Ağustos' },
  { key: '09', label: 'Eylül' },
  { key: '10', label: 'Ekim' },
  { key: '11', label: 'Kasım' },
  { key: '12', label: 'Aralık' },
];

const COLLECTION_TYPES = new Set(['D', 'G', 'K']);
const INVOICE_KIND_DISCOUNT = 'BI';
const INVOICE_KIND_INVESTMENT = 'YI';
const INVOICE_KIND_CONTRIBUTION = 'BK';

function centsToTl(cents) {
  return Math.round(Number(cents || 0)) / 100;
}

function round1(value) {
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : null;
}

function toBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on', 'dahil'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off', 'hariç', 'haric'].includes(normalized)) return false;
  return fallback;
}

function normalizeYear(value) {
  const currentYear = Number(todayInIstanbul().slice(0, 4));
  const year = Number(value);
  return Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : currentYear;
}

function normalizeFlags(source = {}) {
  return {
    includeDevir: toBoolean(source.includeDevir ?? source.devir),
    includeDiscount: toBoolean(source.includeDiscount ?? source.iskonto),
    includeInvestment: toBoolean(source.includeInvestment ?? source.yatirim),
    includeContribution: toBoolean(source.includeContribution ?? source.katki ?? source.isletmeKatki),
    includeReturn: toBoolean(source.includeReturn ?? source.iade),
  };
}

function normalizeInvoiceLineName(value) {
  return String(value || '')
    .toLocaleUpperCase('tr-TR')
    .replace(/İ/g, 'I')
    .replace(/Ş/g, 'S')
    .replace(/Ğ/g, 'G')
    .replace(/Ü/g, 'U')
    .replace(/Ö/g, 'O')
    .replace(/Ç/g, 'C')
    .replace(/\s+/g, ' ')
    .trim();
}

function invoiceKey(cariKod, belgeNo) {
  return `${String(cariKod || '').trim()}\u0000${String(belgeNo || '').trim()}`;
}

/**
 * Bir faturanın tüm kalemleri aynı özel türdeyse türünü döndürür.
 * Yatırım kalemi, "KATKI PAYI" da içerdiği için önce kontrol edilir.
 */
function buildInvoiceKinds(rows = []) {
  const grouped = new Map();
  for (const row of rows) {
    const key = invoiceKey(row.CARI_KOD, row.BELGE_NO);
    const lineCount = Number(row.LINE_COUNT || 0);
    const entry = grouped.get(key) || {
      lineCount: 0,
      discount: 0,
      contribution: 0,
      investment: 0,
    };
    entry.lineCount = Math.max(entry.lineCount, lineCount);

    const name = normalizeInvoiceLineName(row.STOK_ADI);
    if (name.includes('YATIRIM')) entry.investment += 1;
    else if (name.includes('ISKONTO')) entry.discount += 1;
    else if (name.includes('ISLETME KATKI') || name.includes('KATKI PAYI')) {
      entry.contribution += 1;
    }
    grouped.set(key, entry);
  }

  const kinds = new Map();
  for (const [key, entry] of grouped) {
    if (entry.lineCount <= 0) continue;
    if (entry.investment === entry.lineCount) kinds.set(key, INVOICE_KIND_INVESTMENT);
    else if (entry.discount === entry.lineCount) kinds.set(key, INVOICE_KIND_DISCOUNT);
    else if (entry.contribution === entry.lineCount) kinds.set(key, INVOICE_KIND_CONTRIBUTION);
  }
  return kinds;
}

function buildRawCacheKey({ database, branch, customerType, year, asOf }) {
  return `${database}|${branch}|${customerType}|${year}|${asOf}`;
}

const rawPromises = new Map();

async function loadRaw({ database, branch, customerType, year }) {
  const startDate = `${year}-01-01`;
  const endDate = `${year}-12-31`;
  const today = todayInIstanbul();
  const asOf = today < endDate ? today : endDate;
  const cacheKey = buildRawCacheKey({ database, branch, customerType, year, asOf });
  const cached = rawCache.get(cacheKey);
  if (cached && Date.now() - cached.createdAt < RAW_CACHE_TTL_MS) {
    return cached.data;
  }
  const pending = rawPromises.get(cacheKey);
  if (pending) return pending;

  const promise = (async () => {
    const [customers, movements, invoiceLines] = await Promise.all([
      getCustomers({ branch, customerType, database }),
      getAgingMovements({ branch, asOf, customerType, database }),
      getInvoiceLineKinds({ branch, database, startDate, endDate: asOf }),
    ]);

    const movementsByCustomer = new Map();
    for (const movement of movements) {
      if (!movementsByCustomer.has(movement.CARI_KOD)) {
        movementsByCustomer.set(movement.CARI_KOD, []);
      }
      movementsByCustomer.get(movement.CARI_KOD).push(movement);
    }

    const data = {
      database,
      branch,
      customerType,
      year,
      startDate,
      endDate,
      asOf,
      customers,
      movementsByCustomer,
      invoiceKinds: buildInvoiceKinds(invoiceLines),
    };

    rawCache.set(cacheKey, { createdAt: Date.now(), data });
    if (rawCache.size > MAX_RAW_CACHE) {
      const oldestKey = [...rawCache.keys()][0];
      rawCache.delete(oldestKey);
    }
    return data;
  })();

  rawPromises.set(cacheKey, promise);
  try {
    return await promise;
  } finally {
    rawPromises.delete(cacheKey);
  }
}

/**
 * Aylık ciro ve tahsilat performansını hesaplar.
 * Varsayılan ciro yalnızca normal ticari mal satış faturalarını içerir.
 * Devir, iskonto, yatırım, işletme katkı payı ve iade faturaları ilgili
 * seçenek açılmadıkça ciroya dahil edilmez. Tahsilatlar cirodan düşülmez;
 * ayrı tahsilat performansı olarak hesaplanır.
 */
function computeDealerRevenue(raw, flags = {}) {
  const year = raw.year;
  const yearPrefix = `${year}-`;
  const dealers = [];
  let totalCollectionDaysWeight = 0;
  let totalCollectionAmountWeight = 0;

  for (const customer of raw.customers) {
    const rows = raw.movementsByCustomer.get(customer.CARI_KOD);
    if (!rows || !rows.length) continue;

    const ciroMonths = Array(12).fill(0);
    const tahsilatMonths = Array(12).fill(0);

    for (const movement of rows) {
      if (!movement.TARIH_GUN || !movement.TARIH_GUN.startsWith(yearPrefix)) continue;
      const month = Number(movement.TARIH_GUN.slice(5, 7)) - 1;
      if (!Number.isInteger(month) || month < 0 || month > 11) continue;

      const netCents = Math.round(
        (Number(movement.BORC || 0) - Number(movement.ALACAK || 0)) * 100,
      );
      const type = movement.HAREKET_TURU || '';

      if (type === 'A') {
        if (flags.includeDevir) ciroMonths[month] += netCents;
      } else if (type === 'B') {
        const kind = raw.invoiceKinds.get(invoiceKey(customer.CARI_KOD, movement.BELGE_NO));
        if (kind === INVOICE_KIND_DISCOUNT && !flags.includeDiscount) continue;
        if (kind === INVOICE_KIND_INVESTMENT && !flags.includeInvestment) continue;
        if (kind === INVOICE_KIND_CONTRIBUTION && !flags.includeContribution) continue;
        ciroMonths[month] += netCents;
      } else if (type === 'C') {
        if (flags.includeReturn) ciroMonths[month] += netCents;
      } else if (COLLECTION_TYPES.has(type)) {
        tahsilatMonths[month] += -netCents;
      }
    }

    const ending = computeCustomer({
      customer,
      movements: rows,
      asOf: raw.asOf,
      toleranceCents: 0,
      includePrepaid: false,
    });

    const ciroCents = ciroMonths.reduce((sum, value) => sum + value, 0);
    const tahsilatCents = tahsilatMonths.reduce((sum, value) => sum + value, 0);
    const hasYearActivity = ciroCents !== 0 || tahsilatCents !== 0;
    if (!hasYearActivity && ending.totalDebtCents === 0 && ending.balanceCents === 0) {
      continue;
    }

    let collectionDaysWeight = 0;
    let collectionAmountWeight = 0;
    for (const match of ending.matches || []) {
      const creditDate = match.credit?.effectiveDate || match.credit?.date;
      if (!creditDate || !creditDate.startsWith(yearPrefix)) continue;
      const invoiceDate = match.debit?.date;
      if (!invoiceDate) continue;
      const days = dayDiff(creditDate, invoiceDate);
      if (!Number.isFinite(days)) continue;
      const amount = Number(match.amountCents || 0);
      if (amount <= 0) continue;
      collectionDaysWeight += days * amount;
      collectionAmountWeight += amount;
    }
    totalCollectionDaysWeight += collectionDaysWeight;
    totalCollectionAmountWeight += collectionAmountWeight;

    dealers.push({
      cariKod: customer.CARI_KOD,
      cariIsim: customer.CARI_ISIM || customer.CARI_KOD,
      temsilciKod: customer.PLASIYER_KODU || null,
      temsilciAdi: customer.PLASIYER_ADI || null,
      temsilci: representativeLabel(customer),
      months: ciroMonths.map(centsToTl),
      ciro: centsToTl(ciroCents),
      tahsilat: centsToTl(tahsilatCents),
      collectionRate: ciroCents > 0 ? round1((tahsilatCents / ciroCents) * 100) : null,
      totalDebt: centsToTl(ending.totalDebtCents),
      overdue30: centsToTl(ending.overdue30Cents),
      balance: centsToTl(ending.balanceCents),
      avgCollectionDays: collectionAmountWeight > 0
        ? round1(collectionDaysWeight / collectionAmountWeight)
        : null,
      oldestDays: ending.oldestDays,
      oldestDate: ending.oldestDate,
    });
  }

  dealers.sort((a, b) => {
    if (b.ciro !== a.ciro) return b.ciro - a.ciro;
    if (b.totalDebt !== a.totalDebt) return b.totalDebt - a.totalDebt;
    return a.cariIsim.localeCompare(b.cariIsim, 'tr');
  });

  const totalCiro = dealers.reduce((sum, dealer) => sum + dealer.ciro, 0);
  const totalTahsilat = dealers.reduce((sum, dealer) => sum + dealer.tahsilat, 0);
  const totalDebt = dealers.reduce((sum, dealer) => sum + dealer.totalDebt, 0);
  const totalOverdue = dealers.reduce((sum, dealer) => sum + dealer.overdue30, 0);

  const months = MONTHS.map((month, index) => {
    const monthKey = `${year}-${month.key}`;
    return {
      index,
      key: monthKey,
      label: month.label,
      active: `${monthKey}-01` <= raw.asOf,
    };
  });

  return {
    year,
    startDate: raw.startDate,
    endDate: raw.endDate,
    asOf: raw.asOf,
    database: raw.database,
    branch: raw.branch,
    customerType: raw.customerType,
    flags,
    generatedAt: new Date().toISOString(),
    months,
    summary: {
      dealerCount: dealers.length,
      ciro: Math.round(totalCiro * 100) / 100,
      tahsilat: Math.round(totalTahsilat * 100) / 100,
      collectionRate: totalCiro > 0 ? round1((totalTahsilat / totalCiro) * 100) : null,
      totalDebt: Math.round(totalDebt * 100) / 100,
      overdue30: Math.round(totalOverdue * 100) / 100,
      avgCollectionDays: totalCollectionAmountWeight > 0
        ? round1(totalCollectionDaysWeight / totalCollectionAmountWeight)
        : null,
    },
    dealers,
  };
}

async function getDealerRevenue(options = {}) {
  const database = String(
    options.database ?? getSetting('erp.database', config.erp.database) ?? '',
  ).trim();
  const branch = Number(options.branch ?? getSettingNumber('app.branch', config.branch));
  const customerType = String(
    options.customerType ?? getSetting('aging.customer_type', 'A'),
  ).slice(0, 1);
  const year = normalizeYear(options.year);
  const flags = normalizeFlags(options);
  const raw = await loadRaw({ database, branch, customerType, year });
  return computeDealerRevenue(raw, flags);
}

function invalidateDealerRevenueCache() {
  rawCache.clear();
}

module.exports = {
  getDealerRevenue,
  computeDealerRevenue,
  invalidateDealerRevenueCache,
  buildInvoiceKinds,
  normalizeFlags,
  normalizeInvoiceLineName,
  centsToTl,
  MONTHS,
};
