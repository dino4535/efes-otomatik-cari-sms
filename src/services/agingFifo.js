'use strict';

const config = require('../config');
const {
  getAgingMovements,
  getCustomers,
  getInvoiceGroupLines,
  getStockMaster,
  getStockGroups,
} = require('../db/erp');
const { getSetting, getSettingNumber } = require('../db/sqlite');
const { computeCustomer, centsToTl } = require('./aging');
const {
  todayInIstanbul,
  isValidDateOnly,
  dayDiff,
} = require('../utils/dates');

const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 20;
const MAX_THRESHOLD = 3650;
const DEFAULT_THRESHOLD = 30;
const UNGROUPED = '(Grupsuz)';
const DINO_DATABASE = 'DINO2026';
const BERMER_DATABASE = 'BERMER2026';

const BASE_BUCKETS = [
  { min: 0, max: 14 },
  { min: 15, max: 21 },
  { min: 22, max: 30 },
  { min: 31, max: 45 },
  { min: 46, max: 60 },
  { min: 61, max: Infinity },
];

const baseCache = new Map();
const reportCache = new Map();

function normalizeThreshold(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_THRESHOLD;
  return Math.min(MAX_THRESHOLD, Math.max(1, Math.trunc(parsed)));
}

/**
 * Gecikme eşiğini güncel/gecikmiş sınırı kabul eder. Eşik mevcut bir kova
 * sınırına denk geliyorsa kovalar korunur; içine düşüyorsa o kova eşikte
 * bölünür, artan günler bir sonraki kovaya eklenir. Örnek:
 *   30+ -> 0-14, 15-21, 22-30, 31-45, 46-60, 61+
 *   20+ -> 0-14, 15-20, 21-30, 31-45, 46-60, 61+
 *   14+ -> 0-14, 15-21, 22-30, 31-45, 46-60, 61+
 */
function buildFifoBuckets(threshold) {
  const limit = normalizeThreshold(threshold);
  const buckets = BASE_BUCKETS.map((bucket) => ({ ...bucket }));
  const index = buckets.findIndex((bucket) => limit >= bucket.min && limit <= bucket.max);

  if (index >= 0 && limit < buckets[index].max) {
    const current = buckets[index];
    const tailMin = limit + 1;
    current.max = limit;

    if (index + 1 < buckets.length) {
      buckets[index + 1].min = tailMin;
    } else {
      buckets.push({ min: tailMin, max: Infinity });
    }
  }

  return buckets.map((bucket, position) => ({
    key: `b${position}`,
    min: bucket.min,
    max: bucket.max,
    label: bucket.max === Infinity ? `${bucket.min}+` : `${bucket.min}-${bucket.max}`,
    overdue: bucket.min > limit,
  }));
}

function bucketForDays(buckets, days) {
  const value = Number(days) || 0;
  for (const bucket of buckets) {
    if (value >= bucket.min && value <= bucket.max) return bucket;
  }
  return buckets[buckets.length - 1];
}

function invoiceKey(cariKod, belgeNo) {
  return `${String(cariKod || '').trim()}\u0000${String(belgeNo || '').trim()}`;
}

/**
 * Kuruş toplamını grup ağırlıklarına göre böler. Yuvarlama farkı en büyük
 * kesirli paydan başlanarak dağıtılır; böylece payların toplamı her zaman
 * fatura kalanına eşit olur.
 */
function splitRemaining(totalCents, groups = []) {
  const total = Math.max(0, Math.round(Number(totalCents) || 0));
  if (total <= 0) return [];

  const merged = new Map();
  for (const group of groups) {
    const code = String(group.groupCode || '').trim() || UNGROUPED;
    const weight = Math.max(0, Number(group.weight) || 0);
    merged.set(code, (merged.get(code) || 0) + weight);
  }

  if (!merged.size) return [{ groupCode: UNGROUPED, cents: total }];

  let entries = [...merged.entries()].map(([groupCode, weight]) => ({ groupCode, weight }));
  let weightTotal = entries.reduce((sum, entry) => sum + entry.weight, 0);
  if (weightTotal <= 0) {
    entries = entries.map((entry) => ({ ...entry, weight: 1 }));
    weightTotal = entries.length;
  }

  const raw = entries.map((entry) => (total * entry.weight) / weightTotal);
  const cents = raw.map((value) => Math.floor(value));
  let remainder = total - cents.reduce((sum, value) => sum + value, 0);
  const order = raw
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);

  for (let index = 0; remainder > 0; index += 1) {
    cents[order[index % order.length].index] += 1;
    remainder -= 1;
  }

  return entries
    .map((entry, index) => ({ groupCode: entry.groupCode, cents: cents[index] }))
    .filter((entry) => entry.cents > 0);
}

function byRowDateThenBelgeThenGroup(a, b) {
  return a.date.localeCompare(b.date)
    || String(a.belgeNo).localeCompare(String(b.belgeNo), 'tr')
    || a.groupCode.localeCompare(b.groupCode, 'tr');
}

function stockRowScore(row, branch, preferGlobal) {
  const sube = Number(row.sube);
  const hasGroup = Boolean(row.groupCode);
  if (preferGlobal) {
    if (hasGroup) return sube === -1 ? 40 : 30;
    return sube === -1 ? 10 : 0;
  }
  if (hasGroup) return sube === branch ? 40 : (sube === -1 ? 30 : 20);
  return sube === branch ? 10 : 0;
}

function pickBestStockRow(current, candidate, branch, preferGlobal) {
  if (!current) return candidate;
  const candidateScore = stockRowScore(candidate, branch, preferGlobal);
  const currentScore = stockRowScore(current, branch, preferGlobal);
  if (candidateScore > currentScore) return candidate;
  if (candidateScore === currentScore && candidate.sube < current.sube) return candidate;
  return current;
}

function buildStockGroupMap(rows, branch, { preferGlobal = false } = {}) {
  const map = new Map();
  for (const row of rows) {
    const stockCode = String(row.STOK_KODU || '').trim();
    if (!stockCode) continue;
    const candidate = {
      groupCode: String(row.GRUP_KODU || '').trim(),
      sube: Number(row.SUBE_KODU),
    };
    map.set(stockCode, pickBestStockRow(map.get(stockCode), candidate, branch, preferGlobal));
  }
  return new Map([...map.entries()].map(([code, value]) => [code, value.groupCode]));
}

function groupNameRowScore(row, branch, preferGlobal) {
  const sube = Number(row.sube);
  const hasName = Boolean(row.name);
  if (preferGlobal) {
    if (hasName) return sube === -1 ? 40 : 30;
    return sube === -1 ? 10 : 0;
  }
  if (hasName) return sube === branch ? 40 : (sube === -1 ? 30 : 20);
  return sube === branch ? 10 : 0;
}

function pickBestGroupNameRow(current, candidate, branch, preferGlobal) {
  if (!current) return candidate;
  const candidateScore = groupNameRowScore(candidate, branch, preferGlobal);
  const currentScore = groupNameRowScore(current, branch, preferGlobal);
  if (candidateScore > currentScore) return candidate;
  if (candidateScore === currentScore && candidate.sube < current.sube) return candidate;
  return current;
}

function buildGroupNameMap(rows, branch, { preferGlobal = false } = {}) {
  const map = new Map();
  for (const row of rows) {
    const code = String(row.GRUP_KOD || '').trim();
    if (!code) continue;
    const candidate = {
      name: String(row.GRUP_ISIM || '').trim(),
      sube: Number(row.SUBE_KODU),
    };
    map.set(code, pickBestGroupNameRow(map.get(code), candidate, branch, preferGlobal));
  }
  return new Map([...map.entries()].map(([code, value]) => [code, value.name]));
}

function mergeStockGroupMaps(primary, fallback) {
  const merged = new Map(primary);
  for (const [stockCode, groupCode] of fallback) {
    if (!merged.get(stockCode)) merged.set(stockCode, groupCode);
  }
  return merged;
}

function mergeGroupNameMaps(primary, fallback) {
  const merged = new Map(primary);
  for (const [code, name] of fallback) {
    if (!merged.get(code) && name) merged.set(code, name);
  }
  return merged;
}

function resolveGroupFallbackDatabase(database) {
  return String(database || '').trim().toUpperCase() === BERMER_DATABASE
    ? DINO_DATABASE
    : '';
}

function resolveStockGroupData({
  stockRows = [],
  groupRows = [],
  fallbackStockRows = [],
  fallbackGroupRows = [],
  branch = 0,
}) {
  const stockGroupMap = mergeStockGroupMaps(
    buildStockGroupMap(stockRows, branch),
    buildStockGroupMap(fallbackStockRows, branch, { preferGlobal: true }),
  );
  const groupNames = mergeGroupNameMaps(
    buildGroupNameMap(groupRows, branch),
    buildGroupNameMap(fallbackGroupRows, branch, { preferGlobal: true }),
  );
  return { stockGroupMap, groupNames };
}

function buildInvoiceGroupMap(lineRows, stockGroupMap) {
  const byInvoice = new Map();
  for (const row of lineRows) {
    const cariKod = String(row.CARI_KOD || '').trim();
    const belgeNo = String(row.BELGE_NO || '').trim();
    if (!cariKod || !belgeNo) continue;

    const stockCode = String(row.STOK_KODU || '').trim();
    const groupCode = stockGroupMap.get(stockCode) || '';
    const key = invoiceKey(cariKod, belgeNo);
    let groups = byInvoice.get(key);
    if (!groups) {
      groups = new Map();
      byInvoice.set(key, groups);
    }
    groups.set(groupCode, (groups.get(groupCode) || 0) + (Number(row.TUTAR) || 0));
  }

  const result = new Map();
  for (const [key, groups] of byInvoice) {
    result.set(key, [...groups.entries()].map(([groupCode, weight]) => ({
      groupCode: groupCode || UNGROUPED,
      weight,
    })));
  }
  return result;
}

/**
 * Tek cariyi direkt FIFO ile hesaplar; açık ve kısmi ödenmiş faturaları stok
 * grubu paylarına ayırır. Aynı gün birebir eşleştirme yapılmaz.
 */
function buildFifoCustomer({
  customer,
  movements,
  asOf,
  invoiceGroups = new Map(),
  groupNames = new Map(),
}) {
  const computed = computeCustomer({
    customer,
    movements,
    asOf,
    toleranceCents: 0,
    includePrepaid: false,
    matchSameDay: false,
  });

  const rows = [];
  for (const item of computed.openItems) {
    if (item.remainingCents <= 0 || item.date > asOf) continue;
    const days = Math.max(0, dayDiff(asOf, item.date));
    const status = item.paidCents > 0 ? 'partial' : 'open';
    const groups = invoiceGroups.get(invoiceKey(computed.cariKod, item.belgeNo)) || [];
    const shares = splitRemaining(item.remainingCents, groups);

    for (const share of shares) {
      rows.push({
        cariKod: computed.cariKod,
        cariIsim: computed.cariIsim,
        temsilciKod: computed.temsilciKod,
        temsilci: computed.temsilci,
        belgeNo: String(item.belgeNo || '').trim(),
        date: item.date,
        days,
        status,
        invoiceAmountCents: item.amountCents,
        paidCents: item.paidCents,
        remainingCents: share.cents,
        invoiceRemainingCents: item.remainingCents,
        groupCode: share.groupCode,
        groupName: groupNames.get(share.groupCode)
          || (share.groupCode === UNGROUPED ? 'Grupsuz' : share.groupCode),
        invoiceGroupCount: shares.length,
      });
    }
  }

  if (!rows.length) return null;
  rows.sort(byRowDateThenBelgeThenGroup);

  let oldest = rows[0];
  for (const row of rows) {
    if (row.days > oldest.days) oldest = row;
  }

  return {
    cariKod: computed.cariKod,
    cariIsim: computed.cariIsim,
    temsilciKod: computed.temsilciKod,
    temsilciAdi: computed.temsilciAdi,
    temsilci: computed.temsilci,
    phone: computed.phone,
    rawPhone: computed.rawPhone,
    email: computed.email,
    city: computed.city,
    district: computed.district,
    taxNumber: computed.taxNumber,
    balanceCents: computed.balanceCents,
    unmaturedCreditCents: computed.unmaturedCreditCents,
    totalDebtCents: rows.reduce((sum, row) => sum + row.remainingCents, 0),
    oldestDays: oldest.days,
    oldestDate: oldest.date,
    openCount: new Set(rows.map((row) => row.belgeNo)).size,
    rows,
  };
}

function emptyBuckets(bucketKeys) {
  return Object.fromEntries(bucketKeys.map((key) => [key, 0]));
}

function sortGroupSummaries(a, b) {
  if (b.totalDebtCents !== a.totalDebtCents) return b.totalDebtCents - a.totalDebtCents;
  return a.groupCode.localeCompare(b.groupCode, 'tr');
}

function matchesFifoFilters(row, bucket, filters, search) {
  if (filters.group && row.groupCode !== filters.group) return false;
  if (filters.status && row.status !== filters.status) return false;
  if (filters.bucket && bucket.key !== filters.bucket) return false;
  if (filters.overdueOnly && !bucket.overdue) return false;
  if (!search) return true;
  const haystack = [
    row.cariKod,
    row.cariIsim,
    row.temsilci,
    row.belgeNo,
    row.groupCode,
    row.groupName,
  ].join(' ').toLocaleLowerCase('tr');
  return haystack.includes(search);
}

/**
 * FIFO cari satırlarını eşiğe göre kovalara, grup özetlerine ve cari
 * özetlerine dönüştürür. Tüm tutarlar kuruştur.
 */
function aggregateFifo({
  customers = [],
  threshold,
  asOf,
  database = '',
  branch = 0,
  groupFallbackDatabase = '',
  customerType = 'A',
  movementCount = 0,
  filters = {},
}) {
  const buckets = buildFifoBuckets(threshold);
  const bucketKeys = buckets.map((bucket) => bucket.key);
  const search = String(filters.search || '').trim().toLocaleLowerCase('tr');
  const summary = {
    debtorCount: 0,
    overdueCustomerCount: 0,
    invoiceCount: 0,
    openInvoiceCount: 0,
    partialInvoiceCount: 0,
    groupCount: 0,
    totalDebtCents: 0,
    openTotalCents: 0,
    partialTotalCents: 0,
    overdueCents: 0,
    buckets: emptyBuckets(bucketKeys),
  };

  const groupMap = new Map();
  const allInvoiceKeys = new Set();
  const openInvoiceKeys = new Set();
  const partialInvoiceKeys = new Set();
  const overdueInvoiceKeys = new Set();
  const publicCustomers = [];

  for (const customer of customers) {
    const customerBuckets = emptyBuckets(bucketKeys);
    const customerGroupMap = new Map();
    const customerInvoiceKeys = new Set();
    let openTotalCents = 0;
    let partialTotalCents = 0;
    let overdueCents = 0;
    let oldestDays = 0;
    let oldestDate = null;
    const rows = [];

    for (const row of customer.rows || []) {
      const bucket = bucketForDays(buckets, row.days);
      if (!matchesFifoFilters(row, bucket, filters, search)) continue;
      const amount = row.remainingCents;
      const key = invoiceKey(row.cariKod, row.belgeNo);

      customerInvoiceKeys.add(key);
      allInvoiceKeys.add(key);
      if (row.status === 'partial') partialInvoiceKeys.add(key);
      else openInvoiceKeys.add(key);
      if (bucket.overdue) overdueInvoiceKeys.add(key);

      customerBuckets[bucket.key] += amount;
      summary.buckets[bucket.key] += amount;
      if (row.status === 'partial') partialTotalCents += amount;
      else openTotalCents += amount;
      if (bucket.overdue) overdueCents += amount;
      if (oldestDate === null || row.days > oldestDays) {
        oldestDays = row.days;
        oldestDate = row.date;
      }

      let group = customerGroupMap.get(row.groupCode);
      if (!group) {
        group = {
          groupCode: row.groupCode,
          groupName: row.groupName,
          totalDebtCents: 0,
          openTotalCents: 0,
          partialTotalCents: 0,
          overdueCents: 0,
          invoiceKeys: new Set(),
          buckets: emptyBuckets(bucketKeys),
        };
        customerGroupMap.set(row.groupCode, group);
      }
      group.totalDebtCents += amount;
      if (row.status === 'partial') group.partialTotalCents += amount;
      else group.openTotalCents += amount;
      if (bucket.overdue) group.overdueCents += amount;
      group.invoiceKeys.add(key);
      group.buckets[bucket.key] += amount;

      let globalGroup = groupMap.get(row.groupCode);
      if (!globalGroup) {
        globalGroup = {
          groupCode: row.groupCode,
          groupName: row.groupName,
          totalDebtCents: 0,
          openTotalCents: 0,
          partialTotalCents: 0,
          overdueCents: 0,
          invoiceKeys: new Set(),
          customerKeys: new Set(),
          buckets: emptyBuckets(bucketKeys),
        };
        groupMap.set(row.groupCode, globalGroup);
      }
      globalGroup.totalDebtCents += amount;
      if (row.status === 'partial') globalGroup.partialTotalCents += amount;
      else globalGroup.openTotalCents += amount;
      if (bucket.overdue) globalGroup.overdueCents += amount;
      globalGroup.invoiceKeys.add(key);
      globalGroup.customerKeys.add(row.cariKod);
      globalGroup.buckets[bucket.key] += amount;

      rows.push({
        ...row,
        bucket: bucket.key,
        bucketLabel: bucket.label,
        overdue: bucket.overdue,
      });
    }

    if (!rows.length) continue;

    const customerTotalCents = openTotalCents + partialTotalCents;
    const groups = [...customerGroupMap.values()]
      .map((group) => ({
        groupCode: group.groupCode,
        groupName: group.groupName,
        totalDebtCents: group.totalDebtCents,
        openTotalCents: group.openTotalCents,
        partialTotalCents: group.partialTotalCents,
        overdueCents: group.overdueCents,
        invoiceCount: group.invoiceKeys.size,
        customerCount: 1,
        buckets: group.buckets,
      }))
      .sort(sortGroupSummaries);

    publicCustomers.push({
      cariKod: customer.cariKod,
      cariIsim: customer.cariIsim,
      temsilciKod: customer.temsilciKod,
      temsilciAdi: customer.temsilciAdi,
      temsilci: customer.temsilci,
      phone: customer.phone,
      rawPhone: customer.rawPhone,
      email: customer.email,
      city: customer.city,
      district: customer.district,
      taxNumber: customer.taxNumber,
      totalDebtCents: customerTotalCents,
      openTotalCents,
      partialTotalCents,
      overdueCents,
      oldestDays,
      oldestDate,
      invoiceCount: customerInvoiceKeys.size,
      groupCount: groups.length,
      openCount: customer.openCount,
      buckets: customerBuckets,
      groups,
      invoices: rows,
    });

    summary.debtorCount += 1;
    summary.totalDebtCents += customerTotalCents;
    summary.openTotalCents += openTotalCents;
    summary.partialTotalCents += partialTotalCents;
    summary.overdueCents += overdueCents;
    if (overdueCents > 0) summary.overdueCustomerCount += 1;
  }

  summary.invoiceCount = allInvoiceKeys.size;
  summary.openInvoiceCount = openInvoiceKeys.size;
  summary.partialInvoiceCount = partialInvoiceKeys.size;
  summary.overdueInvoiceCount = overdueInvoiceKeys.size;
  summary.groupCount = groupMap.size;

  const groups = [...groupMap.values()]
    .map((group) => ({
      groupCode: group.groupCode,
      groupName: group.groupName,
      totalDebtCents: group.totalDebtCents,
      openTotalCents: group.openTotalCents,
      partialTotalCents: group.partialTotalCents,
      overdueCents: group.overdueCents,
      invoiceCount: group.invoiceKeys.size,
      customerCount: group.customerKeys.size,
      buckets: group.buckets,
    }))
    .sort(sortGroupSummaries);

  publicCustomers.sort((a, b) => {
    if (b.overdueCents !== a.overdueCents) return b.overdueCents - a.overdueCents;
    if (b.totalDebtCents !== a.totalDebtCents) return b.totalDebtCents - a.totalDebtCents;
    return a.cariIsim.localeCompare(b.cariIsim, 'tr');
  });

  return {
    asOf,
    generatedAt: new Date().toISOString(),
    database,
    branch,
    groupFallbackDatabase,
    customerType,
    threshold: normalizeThreshold(threshold),
    movementCount,
    customerCount: summary.debtorCount,
    filters,
    bucketsMeta: buckets,
    summary,
    groups,
    customers: publicCustomers,
  };
}

function publicBuckets(buckets) {
  return Object.fromEntries(
    Object.entries(buckets || {}).map(([key, value]) => [key, centsToTl(value)]),
  );
}

function publicGroup(group) {
  return {
    groupCode: group.groupCode,
    groupName: group.groupName,
    totalDebt: centsToTl(group.totalDebtCents),
    openTotal: centsToTl(group.openTotalCents),
    partialTotal: centsToTl(group.partialTotalCents),
    overdue: centsToTl(group.overdueCents),
    invoiceCount: group.invoiceCount,
    customerCount: group.customerCount,
    buckets: publicBuckets(group.buckets),
  };
}

function publicInvoice(row) {
  return {
    cariKod: row.cariKod,
    cariIsim: row.cariIsim,
    temsilci: row.temsilci,
    belgeNo: row.belgeNo,
    date: row.date,
    days: row.days,
    status: row.status,
    invoiceAmount: centsToTl(row.invoiceAmountCents),
    paid: centsToTl(row.paidCents),
    remaining: centsToTl(row.remainingCents),
    invoiceRemaining: centsToTl(row.invoiceRemainingCents),
    groupCode: row.groupCode,
    groupName: row.groupName,
    invoiceGroupCount: row.invoiceGroupCount,
    bucket: row.bucket,
    bucketLabel: row.bucketLabel,
    overdue: Boolean(row.overdue),
  };
}

function publicCustomer(customer) {
  return {
    cariKod: customer.cariKod,
    cariIsim: customer.cariIsim,
    temsilciKod: customer.temsilciKod,
    temsilciAdi: customer.temsilciAdi,
    temsilci: customer.temsilci,
    phone: customer.phone,
    rawPhone: customer.rawPhone,
    email: customer.email,
    city: customer.city,
    district: customer.district,
    taxNumber: customer.taxNumber,
    totalDebt: centsToTl(customer.totalDebtCents),
    openTotal: centsToTl(customer.openTotalCents),
    partialTotal: centsToTl(customer.partialTotalCents),
    overdue: centsToTl(customer.overdueCents),
    oldestDays: customer.oldestDays,
    oldestDate: customer.oldestDate,
    invoiceCount: customer.invoiceCount,
    groupCount: customer.groupCount,
    openCount: customer.openCount,
    buckets: publicBuckets(customer.buckets),
    groups: customer.groups.map(publicGroup),
    invoices: customer.invoices.map(publicInvoice),
  };
}

function toPublicFifoReport(data) {
  const summary = data.summary;
  return {
    asOf: data.asOf,
    generatedAt: data.generatedAt,
    database: data.database,
    branch: data.branch,
    groupFallbackDatabase: data.groupFallbackDatabase || '',
    customerType: data.customerType,
    threshold: data.threshold,
    movementCount: data.movementCount,
    customerCount: data.customerCount,
    filters: data.filters || {},
    bucketsMeta: data.bucketsMeta,
    summary: {
      debtorCount: summary.debtorCount,
      overdueCustomerCount: summary.overdueCustomerCount,
      invoiceCount: summary.invoiceCount,
      openInvoiceCount: summary.openInvoiceCount,
      partialInvoiceCount: summary.partialInvoiceCount,
      overdueInvoiceCount: summary.overdueInvoiceCount,
      groupCount: summary.groupCount,
      totalDebt: centsToTl(summary.totalDebtCents),
      openTotal: centsToTl(summary.openTotalCents),
      partialTotal: centsToTl(summary.partialTotalCents),
      overdue: centsToTl(summary.overdueCents),
      overdueRatio: summary.totalDebtCents > 0
        ? (summary.overdueCents / summary.totalDebtCents) * 100
        : 0,
      buckets: publicBuckets(summary.buckets),
    },
    groups: data.groups.map(publicGroup),
    customers: data.customers.map(publicCustomer),
  };
}

function baseCacheKey({ database, branch, customerType, asOf }) {
  return `${database}|${branch}|${customerType}|${asOf}`;
}

function trimCache(cache) {
  while (cache.size > MAX_CACHE_ENTRIES) {
    cache.delete(cache.keys().next().value);
  }
}

async function getBaseAgingFifo(options = {}) {
  const database = String(
    options.database ?? getSetting('erp.database', config.erp.database) ?? '',
  ).trim();
  const branch = Number(options.branch ?? getSettingNumber('app.branch', config.branch));
  const customerType = String(
    options.customerType ?? getSetting('aging.customer_type', 'A'),
  ).slice(0, 1);
  const asOfRaw = options.asOf || todayInIstanbul();
  const asOf = isValidDateOnly(asOfRaw) ? asOfRaw : todayInIstanbul();
  const force = Boolean(options.force);
  const key = baseCacheKey({ database, branch, customerType, asOf });
  const cached = baseCache.get(key);
  if (!force && cached && Date.now() - cached.createdAt < CACHE_TTL_MS) {
    return cached.data;
  }

  const groupFallbackDatabase = resolveGroupFallbackDatabase(database);
  const [movements, customers, lineRows, stockRows, groupRows, fallbackStockRows, fallbackGroupRows] = await Promise.all([
    getAgingMovements({ branch, asOf, customerType, database }),
    getCustomers({ branch, customerType, database }),
    getInvoiceGroupLines({ branch, asOf, database }),
    getStockMaster({ branch, database }),
    getStockGroups({ branch, database }),
    groupFallbackDatabase
      ? getStockMaster({ database: groupFallbackDatabase, allBranches: true })
      : Promise.resolve([]),
    groupFallbackDatabase
      ? getStockGroups({ database: groupFallbackDatabase, allBranches: true })
      : Promise.resolve([]),
  ]);

  const { stockGroupMap, groupNames } = resolveStockGroupData({
    stockRows,
    groupRows,
    fallbackStockRows,
    fallbackGroupRows,
    branch,
  });
  const invoiceGroups = buildInvoiceGroupMap(lineRows, stockGroupMap);

  const movementsByCustomer = new Map();
  for (const movement of movements) {
    if (!movementsByCustomer.has(movement.CARI_KOD)) {
      movementsByCustomer.set(movement.CARI_KOD, []);
    }
    movementsByCustomer.get(movement.CARI_KOD).push(movement);
  }

  const computedCustomers = [];
  for (const customer of customers) {
    const rows = movementsByCustomer.get(customer.CARI_KOD);
    if (!rows || !rows.length) continue;
    const computed = buildFifoCustomer({
      customer,
      movements: rows,
      asOf,
      invoiceGroups,
      groupNames,
    });
    if (computed) computedCustomers.push(computed);
  }

  const data = {
    asOf,
    database,
    branch,
    customerType,
    groupFallbackDatabase,
    movementCount: movements.length,
    customers: computedCustomers,
  };

  baseCache.set(key, { createdAt: Date.now(), data });
  trimCache(baseCache);
  return data;
}

async function getAgingFifo(options = {}) {
  const database = String(
    options.database ?? getSetting('erp.database', config.erp.database) ?? '',
  ).trim();
  const branch = Number(options.branch ?? getSettingNumber('app.branch', config.branch));
  const customerType = String(
    options.customerType ?? getSetting('aging.customer_type', 'A'),
  ).slice(0, 1);
  const asOfRaw = options.asOf || todayInIstanbul();
  const asOf = isValidDateOnly(asOfRaw) ? asOfRaw : todayInIstanbul();
  const threshold = normalizeThreshold(
    options.threshold ?? getSettingNumber('aging.overdue_days', DEFAULT_THRESHOLD),
  );
  const filters = {
    group: String(options.group || '').trim(),
    status: ['open', 'partial'].includes(options.status) ? options.status : '',
    search: String(options.search || '').trim(),
    bucket: String(options.bucket || '').trim(),
    overdueOnly: Boolean(options.overdueOnly),
  };
  const force = Boolean(options.force);
  const baseKey = baseCacheKey({ database, branch, customerType, asOf });
  const reportKey = [
    baseKey,
    threshold,
    filters.group,
    filters.status,
    filters.search,
    filters.bucket,
    filters.overdueOnly ? 1 : 0,
  ].join('|');
  const cached = reportCache.get(reportKey);
  if (!force && cached && Date.now() - cached.createdAt < CACHE_TTL_MS) {
    return cached.data;
  }

  const base = await getBaseAgingFifo({
    database,
    branch,
    customerType,
    asOf,
    force,
  });
  const report = toPublicFifoReport(aggregateFifo({
    customers: base.customers,
    threshold,
    asOf: base.asOf,
    database: base.database,
    branch: base.branch,
    groupFallbackDatabase: base.groupFallbackDatabase,
    customerType: base.customerType,
    movementCount: base.movementCount,
    filters,
  }));

  reportCache.set(reportKey, { createdAt: Date.now(), data: report });
  trimCache(reportCache);
  return report;
}

function invalidateAgingFifoCache() {
  baseCache.clear();
  reportCache.clear();
}

module.exports = {
  getAgingFifo,
  invalidateAgingFifoCache,
  buildFifoBuckets,
  bucketForDays,
  splitRemaining,
  buildFifoCustomer,
  aggregateFifo,
  toPublicFifoReport,
  normalizeThreshold,
  resolveGroupFallbackDatabase,
  resolveStockGroupData,
  buildStockGroupMap,
  buildInvoiceGroupMap,
  UNGROUPED,
};
