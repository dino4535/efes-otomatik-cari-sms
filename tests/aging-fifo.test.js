'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildFifoBuckets,
  splitRemaining,
  buildFifoCustomer,
  aggregateFifo,
  toPublicFifoReport,
  normalizeThreshold,
  resolveGroupFallbackDatabase,
  previousYearDatabase,
  resolveStockGroupData,
  resolveCarryOverGroups,
  UNGROUPED,
} = require('../src/services/agingFifo');

const AS_OF = '2026-11-11';

function movement({ id, date, type = 'B', borc = 0, alacak = 0, belge = '' }) {
  return {
    CARI_KOD: 'C1',
    TARIH_GUN: date,
    TARIH_STR: `${date} 00:00:00`,
    VADE_GUN: date,
    BELGE_NO: belge,
    ACIKLAMA: '',
    HAREKET_TURU: type,
    BORC: borc,
    ALACAK: alacak,
    INC_KEY_NUMBER: id,
  };
}

function customer() {
  return {
    CARI_KOD: 'C1',
    CARI_ISIM: 'Test Cari',
    PLASIYER_KODU: 'REP1',
    PLASIYER_ADI: 'Temsilci 1',
  };
}

function invoiceKey(cariKod, belgeNo) {
  return `${cariKod}\u0000${belgeNo}`;
}

test('gecikme eşiği kova sınırlarını dinamik belirler', () => {
  const labels = (threshold) => buildFifoBuckets(threshold).map((bucket) => bucket.label);

  assert.deepEqual(labels(30), ['0-14', '15-21', '22-30', '31-45', '46-60', '61+']);
  assert.deepEqual(labels(14), ['0-14', '15-21', '22-30', '31-45', '46-60', '61+']);
  assert.deepEqual(labels(20), ['0-14', '15-20', '21-30', '31-45', '46-60', '61+']);
  assert.deepEqual(labels(50), ['0-14', '15-21', '22-30', '31-45', '46-50', '51+']);
  assert.deepEqual(labels(7), ['0-7', '8-21', '22-30', '31-45', '46-60', '61+']);
});

test('eşik üstü kovalar yalnızca eşikten büyük günleri kapsar', () => {
  const buckets = buildFifoBuckets(30);
  assert.equal(buckets.find((bucket) => bucket.label === '22-30').overdue, false);
  assert.equal(buckets.find((bucket) => bucket.label === '31-45').overdue, true);

  const threshold20 = buildFifoBuckets(20);
  assert.equal(threshold20.find((bucket) => bucket.label === '15-20').overdue, false);
  assert.equal(threshold20.find((bucket) => bucket.label === '21-30').overdue, true);
});

test('eşik değeri 1 ile 3650 aralığına sıkıştırılır', () => {
  assert.equal(normalizeThreshold(0), 1);
  assert.equal(normalizeThreshold(-4), 1);
  assert.equal(normalizeThreshold('21.9'), 21);
  assert.equal(normalizeThreshold(99999), 3650);
  assert.equal(normalizeThreshold('abc'), 30);
});

test('kalan tutar grup ağırlıklarına göre kuruş hassasiyetinde bölünür', () => {
  const shares = splitRemaining(100000, [
    { groupCode: 'G1', weight: 1000 },
    { groupCode: 'G2', weight: 500 },
  ]);

  assert.deepEqual(shares, [
    { groupCode: 'G1', cents: 66667 },
    { groupCode: 'G2', cents: 33333 },
  ]);
  assert.equal(shares.reduce((sum, share) => sum + share.cents, 0), 100000);
});

test('grup ağırlığı yoksa veya negatifse eşit paylaşım yapılır', () => {
  assert.deepEqual(splitRemaining(100, []), [{ groupCode: UNGROUPED, cents: 100 }]);

  const shares = splitRemaining(100, [
    { groupCode: 'G1', weight: -10 },
    { groupCode: 'G2', weight: 0 },
    { groupCode: 'G3', weight: 0 },
  ]);

  assert.deepEqual(shares, [
    { groupCode: 'G1', cents: 34 },
    { groupCode: 'G2', cents: 33 },
    { groupCode: 'G3', cents: 33 },
  ]);
  assert.equal(shares.reduce((sum, share) => sum + share.cents, 0), 100);
});

test('tek grup negatifken diğer grup tüm kalanı alır', () => {
  const shares = splitRemaining(10000, [
    { groupCode: 'G1', weight: 1000 },
    { groupCode: 'G2', weight: -500 },
  ]);

  assert.deepEqual(shares, [{ groupCode: 'G1', cents: 10000 }]);
});

test('grup fallback veritabanı yalnızca BERMER için DINO döner', () => {
  assert.equal(resolveGroupFallbackDatabase('BERMER2026'), 'DINO2026');
  assert.equal(resolveGroupFallbackDatabase('bermer2026'), 'DINO2026');
  assert.equal(resolveGroupFallbackDatabase('DINO2026'), '');
  assert.equal(resolveGroupFallbackDatabase('TEST2026'), '');
  assert.equal(resolveGroupFallbackDatabase(''), '');
});

test('BERMER grup boşsa DINO grubu, doluysa BERMER grubu kullanılır', () => {
  const { stockGroupMap, groupNames } = resolveStockGroupData({
    branch: 0,
    stockRows: [
      { STOK_KODU: 'A', GRUP_KODU: '01', SUBE_KODU: 0 },
      { STOK_KODU: 'B', GRUP_KODU: '', SUBE_KODU: 0 },
      { STOK_KODU: 'C', GRUP_KODU: '', SUBE_KODU: 0 },
      { STOK_KODU: 'E', GRUP_KODU: '', SUBE_KODU: 0 },
      { STOK_KODU: 'E', GRUP_KODU: '03', SUBE_KODU: -1 },
      { STOK_KODU: 'G', GRUP_KODU: '2', SUBE_KODU: 0 },
      { STOK_KODU: 'H', GRUP_KODU: '07', SUBE_KODU: 0 },
      { STOK_KODU: '152768', GRUP_KODU: '', SUBE_KODU: 0 },
      { STOK_KODU: '152775', GRUP_KODU: '', SUBE_KODU: 0 },
    ],
    groupRows: [
      { GRUP_KOD: '01', GRUP_ISIM: 'DEPOZITO', SUBE_KODU: 0 },
      { GRUP_KOD: '02', GRUP_ISIM: '', SUBE_KODU: 0 },
      { GRUP_KOD: '2', GRUP_ISIM: '2', SUBE_KODU: 0 },
      { GRUP_KOD: '07', GRUP_ISIM: 'RAKI', SUBE_KODU: 0 },
    ],
    fallbackStockRows: [
      { STOK_KODU: 'A', GRUP_KODU: '04', SUBE_KODU: -1 },
      { STOK_KODU: 'B', GRUP_KODU: '02', SUBE_KODU: -1 },
      { STOK_KODU: 'C', GRUP_KODU: '', SUBE_KODU: -1 },
      { STOK_KODU: 'D', GRUP_KODU: '05', SUBE_KODU: 6 },
      { STOK_KODU: 'F', GRUP_KODU: '02', SUBE_KODU: -1 },
      { STOK_KODU: 'F', GRUP_KODU: '99', SUBE_KODU: 6 },
    ],
    fallbackGroupRows: [
      { GRUP_KOD: '01', GRUP_ISIM: 'BOZUK IADE', SUBE_KODU: -1 },
      { GRUP_KOD: '02', GRUP_ISIM: 'EFES-BIRA', SUBE_KODU: -1 },
      { GRUP_KOD: '05', GRUP_ISIM: 'DISTILE', SUBE_KODU: 6 },
    ],
  });

  assert.equal(stockGroupMap.get('A'), '02');
  assert.equal(stockGroupMap.get('B'), '02');
  assert.equal(stockGroupMap.get('C'), '02');
  assert.equal(stockGroupMap.get('D'), '05');
  assert.equal(stockGroupMap.get('E'), '03');
  assert.equal(stockGroupMap.get('F'), '02');
  assert.equal(stockGroupMap.get('G'), '02');
  assert.equal(stockGroupMap.get('H'), '07');
  assert.equal(stockGroupMap.get('152768'), '02');
  assert.equal(stockGroupMap.get('152775'), '02');
  assert.equal(groupNames.get('01'), undefined);
  assert.equal(groupNames.get('EFES'), undefined);
  assert.equal(groupNames.get('02'), 'EFES-BIRA');
  assert.equal(groupNames.get('05'), 'DISTILE');
  assert.equal(groupNames.get('07'), 'RAKI');
  assert.equal(groupNames.get('ALKOL'), undefined);
});

test('önceki yıl veritabanı adı yıl ekinden türetilir', () => {
  assert.equal(previousYearDatabase('BERMER2026'), 'BERMER2025');
  assert.equal(previousYearDatabase('DINO2026'), 'DINO2025');
  assert.equal(previousYearDatabase('BERMER2025'), 'BERMER2024');
  assert.equal(previousYearDatabase('TESTDB'), '');
  assert.equal(resolveGroupFallbackDatabase('BERMER2025'), 'DINO2025');
});

test('devir grupları önce fatura, sonra cari stok karışımı, yoksa varsayılan ile çözülür', () => {
  const exactKey = invoiceKey('C1', 'F1');
  const customerKey = invoiceKey('C2', '');
  const fallbackKey = invoiceKey('C3', '');
  const current = new Map([[invoiceKey('C4', 'F4'), [{ groupCode: '05', weight: 1 }]]]);

  const resolved = resolveCarryOverGroups({
    carryOverKeys: new Set([exactKey, customerKey, fallbackKey, invoiceKey('C4', 'F4')]),
    currentInvoiceGroups: current,
    priorInvoiceGroups: new Map([
      [exactKey, [{ groupCode: '05', weight: 100 }, { groupCode: '02', weight: 50 }]],
    ]),
    priorCustomerGroups: new Map([
      ['C2', [{ groupCode: '07', weight: 30 }]],
    ]),
  });

  assert.deepEqual(resolved.invoiceGroups.get(exactKey), [
    { groupCode: '05', weight: 100 },
    { groupCode: '02', weight: 50 },
  ]);
  assert.deepEqual(resolved.invoiceGroups.get(customerKey), [{ groupCode: '07', weight: 30 }]);
  assert.deepEqual(resolved.invoiceGroups.get(fallbackKey), [{ groupCode: '02', weight: 1 }]);
  assert.deepEqual(resolved.invoiceGroups.get(invoiceKey('C4', 'F4')), [{ groupCode: '05', weight: 1 }]);
  assert.deepEqual(resolved.stats, { exact: 1, customer: 1, fallback: 1 });
});

test('direkt FIFO aynı gün birebir eşleştirme yapmadan eski faturayı kapatır', () => {
  const result = buildFifoCustomer({
    customer: customer(),
    movements: [
      movement({ id: 1, date: '2026-10-01', borc: 1000, belge: 'F1' }),
      movement({ id: 2, date: '2026-11-10', borc: 500, belge: 'F2' }),
      movement({ id: 3, date: '2026-11-10', alacak: 500, type: 'D', belge: 'T1' }),
    ],
    asOf: AS_OF,
    invoiceGroups: new Map([
      [invoiceKey('C1', 'F1'), [
        { groupCode: 'G1', weight: 1000 },
        { groupCode: 'G2', weight: 500 },
      ]],
      [invoiceKey('C1', 'F2'), [{ groupCode: 'G2', weight: 500 }]],
    ]),
    groupNames: new Map([['G1', 'Grup 1'], ['G2', 'Grup 2']]),
  });

  assert.ok(result);
  assert.equal(result.totalDebtCents, 100000);
  assert.equal(result.oldestDays, 41);
  assert.equal(result.openCount, 2);

  const f1 = result.rows.filter((row) => row.belgeNo === 'F1');
  assert.deepEqual(f1.map((row) => [row.groupCode, row.remainingCents]), [
    ['G1', 33333],
    ['G2', 16667],
  ]);
  assert.equal(f1[0].status, 'partial');
  assert.equal(f1[0].paidCents, 50000);
  assert.equal(f1[0].groupName, 'Grup 1');

  const f2 = result.rows.filter((row) => row.belgeNo === 'F2');
  assert.deepEqual(f2.map((row) => [row.groupCode, row.remainingCents]), [
    ['G2', 50000],
  ]);
  assert.equal(f2[0].status, 'open');
});

test('stok grubu olmayan fatura grupsuz kovasına düşer', () => {
  const result = buildFifoCustomer({
    customer: customer(),
    movements: [
      movement({ id: 1, date: '2026-11-01', borc: 250, belge: 'F1' }),
    ],
    asOf: AS_OF,
  });

  assert.ok(result);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].groupCode, UNGROUPED);
  assert.equal(result.rows[0].groupName, 'Grupsuz');
  assert.equal(result.rows[0].remainingCents, 25000);
});

test('varsayılan grup verilirse stok satırı olmayan fatura o gruba düşer', () => {
  const result = buildFifoCustomer({
    customer: customer(),
    movements: [
      movement({ id: 1, date: '2026-11-01', borc: 250, belge: 'F1' }),
    ],
    asOf: AS_OF,
    groupNames: new Map([['02', 'BİRA GRUBU']]),
    defaultGroupCode: '02',
  });

  assert.ok(result);
  assert.equal(result.rows[0].groupCode, '02');
  assert.equal(result.rows[0].groupName, 'BİRA GRUBU');
});

test('gelecek tarihli fatura rapora dahil edilmez', () => {
  const result = buildFifoCustomer({
    customer: customer(),
    movements: [
      movement({ id: 1, date: '2026-11-01', borc: 100, belge: 'F1' }),
      movement({ id: 2, date: '2026-12-01', borc: 100, belge: 'F2' }),
    ],
    asOf: AS_OF,
  });

  assert.ok(result);
  assert.deepEqual(result.rows.map((row) => row.belgeNo), ['F1']);
  assert.equal(result.totalDebtCents, 10000);
});

function aggregateFixture() {
  const base = {
    cariKod: 'C1',
    cariIsim: 'Test Cari',
    temsilciKod: 'REP1',
    temsilciAdi: 'Temsilci 1',
    temsilci: 'REP1 (Temsilci 1)',
    tahsildarKod: 'THS01',
    phone: null,
    rawPhone: null,
    email: null,
    city: null,
    district: null,
    taxNumber: null,
    openCount: 2,
  };

  return {
    ...base,
    rows: [
      {
        ...base,
        belgeNo: 'F1',
        date: '2026-10-01',
        days: 41,
        status: 'partial',
        invoiceAmountCents: 100000,
        paidCents: 50000,
        remainingCents: 30000,
        invoiceRemainingCents: 50000,
        groupCode: 'G1',
        groupName: 'Grup 1',
        invoiceGroupCount: 2,
      },
      {
        ...base,
        belgeNo: 'F1',
        date: '2026-10-01',
        days: 41,
        status: 'partial',
        invoiceAmountCents: 100000,
        paidCents: 50000,
        remainingCents: 20000,
        invoiceRemainingCents: 50000,
        groupCode: 'G2',
        groupName: 'Grup 2',
        invoiceGroupCount: 2,
      },
      {
        ...base,
        belgeNo: 'F2',
        date: '2026-11-10',
        days: 1,
        status: 'open',
        invoiceAmountCents: 50000,
        paidCents: 0,
        remainingCents: 50000,
        invoiceRemainingCents: 50000,
        groupCode: 'G2',
        groupName: 'Grup 2',
        invoiceGroupCount: 1,
      },
    ],
  };
}

test('FIFO özeti açık/kısmi faturaları, kovaları ve grupları hesaplar', () => {
  const report = toPublicFifoReport(aggregateFifo({
    customers: [aggregateFixture()],
    threshold: 30,
    asOf: AS_OF,
    database: 'TESTDB',
    branch: 3,
    movementCount: 3,
  }));

  assert.equal(report.threshold, 30);
  assert.equal(report.bucketsMeta.length, 6);
  assert.equal(report.summary.totalDebt, 1000);
  assert.equal(report.summary.openTotal, 500);
  assert.equal(report.summary.partialTotal, 500);
  assert.equal(report.summary.overdue, 500);
  assert.equal(report.summary.overdueCustomerCount, 1);
  assert.equal(report.summary.invoiceCount, 2);
  assert.equal(report.summary.openInvoiceCount, 1);
  assert.equal(report.summary.partialInvoiceCount, 1);
  assert.equal(report.summary.groupCount, 2);
  assert.equal(report.summary.buckets.b0, 500);
  assert.equal(report.summary.buckets.b3, 500);

  const g1 = report.groups.find((group) => group.groupCode === 'G1');
  const g2 = report.groups.find((group) => group.groupCode === 'G2');
  assert.equal(g1.totalDebt, 300);
  assert.equal(g1.overdue, 300);
  assert.equal(g1.partialTotal, 300);
  assert.equal(g2.totalDebt, 700);
  assert.equal(g2.openTotal, 500);
  assert.equal(g2.partialTotal, 200);

  assert.equal(report.summary.tahsildarCount, 1);
  assert.equal(report.tahsildarGroups.length, 1);
  assert.equal(report.tahsildarGroups[0].tahsildarKod, 'THS01');
  assert.equal(report.tahsildarGroups[0].totalDebt, 1000);
  assert.equal(report.tahsildarGroups[0].overdue, 500);
  assert.equal(report.tahsildarGroups[0].invoiceCount, 2);
  assert.equal(report.tahsildarGroups[0].customerCount, 1);

  const customer = report.customers[0];
  assert.equal(customer.totalDebt, 1000);
  assert.equal(customer.invoiceCount, 2);
  assert.equal(customer.groupCount, 2);
  assert.equal(customer.invoices.length, 3);
  assert.equal(customer.invoices[0].status, 'partial');
});

test('FIFO özeti filtreleri özet ve grup toplamlarına uygular', () => {
  const report = toPublicFifoReport(aggregateFifo({
    customers: [aggregateFixture()],
    threshold: 30,
    asOf: AS_OF,
    filters: { group: 'G1' },
  }));

  assert.equal(report.summary.totalDebt, 300);
  assert.equal(report.summary.partialTotal, 300);
  assert.equal(report.summary.openTotal, 0);
  assert.equal(report.summary.invoiceCount, 1);
  assert.equal(report.summary.groupCount, 1);
  assert.equal(report.customers.length, 1);
  assert.equal(report.customers[0].invoices.length, 1);
  assert.deepEqual(report.groups.map((group) => group.groupCode), ['G1']);
  assert.equal(report.tahsildarGroups.length, 1);
  assert.equal(report.tahsildarGroups[0].totalDebt, 300);
});

test('FIFO özeti birden fazla stok grubunu birlikte filtreler', () => {
  const all = toPublicFifoReport(aggregateFifo({
    customers: [aggregateFixture()],
    threshold: 30,
    asOf: AS_OF,
    filters: { groups: ['G1', 'G2'] },
  }));

  assert.equal(all.summary.totalDebt, 1000);
  assert.equal(all.summary.groupCount, 2);

  const single = toPublicFifoReport(aggregateFifo({
    customers: [aggregateFixture()],
    threshold: 30,
    asOf: AS_OF,
    filters: { groups: ['G2'] },
  }));

  assert.equal(single.summary.totalDebt, 700);
  assert.deepEqual(single.groups.map((group) => group.groupCode), ['G2']);
});
