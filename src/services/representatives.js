'use strict';

const config = require('../config');
const { getAgingMovements, getCustomers } = require('../db/erp');
const { getSetting, getSettingNumber } = require('../db/sqlite');
const { computeCustomer, representativeLabel } = require('./aging');
const { todayInIstanbul, isValidDateOnly, dayDiff } = require('../utils/dates');

const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE = 20;
const cache = new Map();

const SALES_TYPE = 'B';
const RETURN_TYPE = 'C';
const COLLECTION_TYPES = new Set(['D', 'G', 'K']);
const UNASSIGNED_KEY = '__unassigned__';
const UNASSIGNED_LABEL = 'Atanmamış';

function centsToTl(cents) {
  return Math.round(Number(cents || 0)) / 100;
}

function round1(value) {
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : null;
}

function round2(value) {
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
}

function firstDayOfMonth(dateOnly) {
  return `${String(dateOnly || todayInIstanbul()).slice(0, 7)}-01`;
}

function badRequest(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function normalizeRange(startDate, endDate) {
  const today = todayInIstanbul();
  const end = isValidDateOnly(endDate) ? endDate : today;
  const start = isValidDateOnly(startDate) ? startDate : firstDayOfMonth(end);
  if (start > end) {
    throw badRequest('Başlangıç tarihi bitiş tarihinden sonra olamaz.');
  }
  return { startDate: start, endDate: end };
}

function repKeyFor(customer) {
  const code = String(customer.PLASIYER_KODU || '').trim();
  return code || UNASSIGNED_KEY;
}

function emptyRep(customer) {
  const code = String(customer.PLASIYER_KODU || '').trim() || null;
  const name = String(customer.PLASIYER_ADI || '').trim() || null;
  return {
    key: code || UNASSIGNED_KEY,
    temsilciKod: code,
    temsilciAdi: name,
    temsilci: (code || name) ? representativeLabel(customer) : UNASSIGNED_LABEL,
    dealerCount: 0,
    debtorCount: 0,
    overdueDealerCount: 0,
    totalDebtCents: 0,
    overdue30Cents: 0,
    balanceCents: 0,
    openingBalanceCents: 0,
    ciroCents: 0,
    tahsilatCents: 0,
    collectionDaysWeight: 0,
    collectionAmountWeight: 0,
  };
}

function publicDealer(dealer) {
  return {
    cariKod: dealer.cariKod,
    cariIsim: dealer.cariIsim,
    temsilci: dealer.temsilci,
    temsilciKod: dealer.temsilciKod,
    phone: dealer.phone,
    totalDebt: centsToTl(dealer.totalDebtCents),
    overdue30: centsToTl(dealer.overdue30Cents),
    balance: centsToTl(dealer.balanceCents),
    oldestDays: dealer.oldestDays,
    oldestDate: dealer.oldestDate,
  };
}

function publicRep(rep) {
  const avgBalanceCents = (rep.openingBalanceCents + rep.balanceCents) / 2;
  const collectionRate = rep.ciroCents > 0
    ? (rep.tahsilatCents / rep.ciroCents) * 100
    : null;
  const avgCollectionDays = rep.collectionAmountWeight > 0
    ? rep.collectionDaysWeight / rep.collectionAmountWeight
    : null;
  const moneyTurnover = avgBalanceCents > 0
    ? rep.ciroCents / avgBalanceCents
    : null;
  const balancePerCiro = rep.ciroCents > 0
    ? rep.balanceCents / rep.ciroCents
    : null;
  const avgDebtPerDealerCents = rep.dealerCount > 0
    ? rep.totalDebtCents / rep.dealerCount
    : null;
  const avgOverduePerDealerCents = rep.dealerCount > 0
    ? rep.overdue30Cents / rep.dealerCount
    : null;

  return {
    temsilciKod: rep.temsilciKod,
    temsilciAdi: rep.temsilciAdi,
    temsilci: rep.temsilci,
    dealerCount: rep.dealerCount,
    debtorCount: rep.debtorCount,
    overdueDealerCount: rep.overdueDealerCount,
    ciro: centsToTl(rep.ciroCents),
    tahsilat: centsToTl(rep.tahsilatCents),
    collectionRate: round1(collectionRate),
    totalDebt: centsToTl(rep.totalDebtCents),
    overdue30: centsToTl(rep.overdue30Cents),
    balance: centsToTl(rep.balanceCents),
    openingBalance: centsToTl(rep.openingBalanceCents),
    averageBalance: centsToTl(avgBalanceCents),
    avgCollectionDays: round1(avgCollectionDays),
    moneyTurnover: round2(moneyTurnover),
    balancePerCiro: round2(balancePerCiro),
    avgDebtPerDealer: centsToTl(avgDebtPerDealerCents),
    avgOverduePerDealer: centsToTl(avgOverduePerDealerCents),
  };
}

/**
 * Temsilci performansını, cari hareketlerinden ve yaşlandırma motorundan üretir.
 * Ciro: B faturalarının net borcu eksi C iade faturalarının net alacağı.
 * Tahsilat: D/G/K hareketlerinin net alacağı.
 * Ortalama tahsilat süresi: dönem içinde kapanan fatura/tahsilat eşleşmelerinde
 * tahsilatın efektif tarihi ile fatura tarihi arasındaki gün farkının tutarla
 * ağırlıklı ortalaması.
 * Cari bakiye dönüş hızı: dönem cirosu / dönem başı ve sonu bakiyesinin ortalaması.
 */
function computeRepresentativePerformance({
  customers = [],
  movements = [],
  startDate,
  endDate,
  database = '',
  branch = 0,
  customerType = 'A',
} = {}) {
  const range = normalizeRange(startDate, endDate);
  const start = range.startDate;
  const end = range.endDate;

  const movementsByCustomer = new Map();
  for (const movement of movements) {
    if (!movementsByCustomer.has(movement.CARI_KOD)) {
      movementsByCustomer.set(movement.CARI_KOD, []);
    }
    movementsByCustomer.get(movement.CARI_KOD).push(movement);
  }

  const reps = new Map();
  const dealerRows = [];

  for (const customer of customers) {
    const rows = movementsByCustomer.get(customer.CARI_KOD) || [];
    if (!rows.length) continue;

    const key = repKeyFor(customer);
    if (!reps.has(key)) reps.set(key, emptyRep(customer));
    const rep = reps.get(key);
    rep.dealerCount += 1;

    const ending = computeCustomer({
      customer,
      movements: rows,
      asOf: end,
      toleranceCents: 0,
      includePrepaid: false,
    });

    let openingBalanceCents = 0;
    for (const movement of rows) {
      if (movement.TARIH_GUN < start) {
        openingBalanceCents += Math.round(
          (Number(movement.BORC || 0) - Number(movement.ALACAK || 0)) * 100,
        );
      }
    }

    let salesCents = 0;
    let returnsCents = 0;
    let collectionCents = 0;
    for (const movement of rows) {
      if (movement.TARIH_GUN < start || movement.TARIH_GUN > end) continue;
      const netCents = Math.round(
        (Number(movement.BORC || 0) - Number(movement.ALACAK || 0)) * 100,
      );
      const type = movement.HAREKET_TURU || '';
      if (type === SALES_TYPE) salesCents += netCents;
      else if (type === RETURN_TYPE) returnsCents += -netCents;
      else if (COLLECTION_TYPES.has(type)) collectionCents += -netCents;
    }

    for (const match of ending.matches || []) {
      const creditDate = match.credit?.effectiveDate || match.credit?.date;
      if (!creditDate || creditDate < start || creditDate > end) continue;
      const invoiceDate = match.debit?.date;
      if (!invoiceDate) continue;
      const days = dayDiff(creditDate, invoiceDate);
      if (!Number.isFinite(days)) continue;
      const amount = Number(match.amountCents || 0);
      if (amount <= 0) continue;
      rep.collectionDaysWeight += days * amount;
      rep.collectionAmountWeight += amount;
    }

    rep.totalDebtCents += ending.totalDebtCents;
    rep.overdue30Cents += ending.overdue30Cents;
    rep.balanceCents += ending.balanceCents;
    rep.openingBalanceCents += openingBalanceCents;
    rep.ciroCents += salesCents - returnsCents;
    rep.tahsilatCents += collectionCents;
    if (ending.totalDebtCents > 0) rep.debtorCount += 1;
    if (ending.overdue30Cents > 0) rep.overdueDealerCount += 1;

    const dealer = {
      cariKod: customer.CARI_KOD,
      cariIsim: customer.CARI_ISIM || customer.CARI_KOD,
      temsilci: rep.temsilci,
      temsilciKod: rep.temsilciKod,
      phone: customer.CARI_TEL || customer.GSM1 || customer.GSM2 || null,
      totalDebtCents: ending.totalDebtCents,
      overdue30Cents: ending.overdue30Cents,
      balanceCents: ending.balanceCents,
      oldestDays: ending.oldestDays,
      oldestDate: ending.oldestDate,
    };
    dealerRows.push(dealer);
  }

  const representatives = [...reps.values()]
    .filter((rep) => rep.dealerCount > 0)
    .map(publicRep)
    .sort((a, b) => {
      if ((a.temsilciKod === null) !== (b.temsilciKod === null)) {
        return a.temsilciKod === null ? 1 : -1;
      }
      if (b.totalDebt !== a.totalDebt) return b.totalDebt - a.totalDebt;
      return a.temsilci.localeCompare(b.temsilci, 'tr');
    });

  const totalDebtCents = dealerRows.reduce((sum, dealer) => sum + dealer.totalDebtCents, 0);
  const overdue30Cents = dealerRows.reduce((sum, dealer) => sum + dealer.overdue30Cents, 0);
  const totalCiroCents = [...reps.values()].reduce((sum, rep) => sum + rep.ciroCents, 0);
  const totalTahsilatCents = [...reps.values()].reduce((sum, rep) => sum + rep.tahsilatCents, 0);
  const totalOpeningCents = [...reps.values()].reduce((sum, rep) => sum + rep.openingBalanceCents, 0);
  const totalEndingBalanceCents = [...reps.values()].reduce((sum, rep) => sum + rep.balanceCents, 0);
  const totalCollectionDaysWeight = [...reps.values()]
    .reduce((sum, rep) => sum + rep.collectionDaysWeight, 0);
  const totalCollectionAmountWeight = [...reps.values()]
    .reduce((sum, rep) => sum + rep.collectionAmountWeight, 0);
  const averageBalanceCents = (totalOpeningCents + totalEndingBalanceCents) / 2;
  const dealerCount = [...reps.values()].reduce((sum, rep) => sum + rep.dealerCount, 0);
  const debtorCount = [...reps.values()].reduce((sum, rep) => sum + rep.debtorCount, 0);
  const overdueDealerCount = [...reps.values()]
    .reduce((sum, rep) => sum + rep.overdueDealerCount, 0);

  const topDebt = [...dealerRows]
    .filter((dealer) => dealer.totalDebtCents > 0)
    .sort((a, b) => b.totalDebtCents - a.totalDebtCents)
    .slice(0, 10)
    .map(publicDealer);
  const topOverdue = [...dealerRows]
    .filter((dealer) => dealer.overdue30Cents > 0)
    .sort((a, b) => b.overdue30Cents - a.overdue30Cents)
    .slice(0, 10)
    .map(publicDealer);

  const summary = {
    representativeCount: representatives.filter((rep) => rep.temsilciKod).length,
    unassignedCount: representatives.filter((rep) => !rep.temsilciKod).length,
    dealerCount,
    debtorCount,
    overdueDealerCount,
    ciro: centsToTl(totalCiroCents),
    tahsilat: centsToTl(totalTahsilatCents),
    collectionRate: totalCiroCents > 0
      ? round1((totalTahsilatCents / totalCiroCents) * 100)
      : null,
    totalDebt: centsToTl(totalDebtCents),
    totalBalance: centsToTl(totalEndingBalanceCents),
    overdue30: centsToTl(overdue30Cents),
    averageBalance: centsToTl(averageBalanceCents),
    avgCollectionDays: totalCollectionAmountWeight > 0
      ? round1(totalCollectionDaysWeight / totalCollectionAmountWeight)
      : null,
    moneyTurnover: averageBalanceCents > 0
      ? round2(totalCiroCents / averageBalanceCents)
      : null,
    balancePerCiro: totalCiroCents > 0
      ? round2(totalEndingBalanceCents / totalCiroCents)
      : null,
    avgDebtPerDealer: dealerCount > 0 ? centsToTl(totalDebtCents / dealerCount) : 0,
    avgOverduePerDealer: dealerCount > 0 ? centsToTl(overdue30Cents / dealerCount) : 0,
  };

  return {
    startDate: start,
    endDate: end,
    asOf: end,
    database,
    branch: Number(branch),
    customerType,
    generatedAt: new Date().toISOString(),
    summary,
    representatives,
    topDebt,
    topOverdue,
  };
}

function buildCacheKey({ database, branch, customerType, startDate, endDate }) {
  return `${database}|${branch}|${customerType}|${startDate}|${endDate}`;
}

function invalidateRepresentativeCache() {
  cache.clear();
}

async function getRepresentativePerformance(options = {}) {
  const database = String(
    options.database ?? getSetting('erp.database', config.erp.database) ?? '',
  ).trim();
  const branch = Number(options.branch ?? getSettingNumber('app.branch', config.branch));
  const customerType = String(
    options.customerType ?? getSetting('aging.customer_type', 'A'),
  ).slice(0, 1);
  const range = normalizeRange(options.startDate, options.endDate);
  const force = Boolean(options.force);

  const cacheKey = buildCacheKey({
    database,
    branch,
    customerType,
    startDate: range.startDate,
    endDate: range.endDate,
  });
  const cached = cache.get(cacheKey);
  if (!force && cached && Date.now() - cached.createdAt < CACHE_TTL_MS) {
    return cached.data;
  }

  const [customers, movements] = await Promise.all([
    getCustomers({ branch, customerType, database }),
    getAgingMovements({ branch, asOf: range.endDate, customerType, database }),
  ]);

  const data = computeRepresentativePerformance({
    customers,
    movements,
    startDate: range.startDate,
    endDate: range.endDate,
    database,
    branch,
    customerType,
  });

  cache.set(cacheKey, { createdAt: Date.now(), data });
  if (cache.size > MAX_CACHE) {
    const oldestKey = [...cache.keys()][0];
    cache.delete(oldestKey);
  }
  return data;
}

module.exports = {
  getRepresentativePerformance,
  computeRepresentativePerformance,
  invalidateRepresentativeCache,
  centsToTl,
  firstDayOfMonth,
  UNASSIGNED_KEY,
};
