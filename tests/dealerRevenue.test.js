'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');

const {
  computeDealerRevenue,
  buildInvoiceKinds,
} = require('../src/services/dealerRevenue');
const { buildDealerRevenueWorkbook } = require('../src/services/dealerRevenueExcel');

function customer(code, name, repCode = null, repName = null) {
  return {
    CARI_KOD: code,
    CARI_ISIM: name,
    CARI_TEL: '05320000000',
    PLASIYER_KODU: repCode,
    PLASIYER_ADI: repName,
  };
}

function movement({ id, cari, date, type = 'B', borc = 0, alacak = 0, belge = '', vade }) {
  return {
    CARI_KOD: cari,
    TARIH_GUN: date,
    TARIH_STR: `${date} 00:00:00`,
    VADE_GUN: vade || date,
    BELGE_NO: belge || `${cari}-${id}`,
    ACIKLAMA: '',
    HAREKET_TURU: type,
    BORC: borc,
    ALACAK: alacak,
    INC_KEY_NUMBER: id,
  };
}

function invoiceKey(cari, belge) {
  return `${cari}\u0000${belge}`;
}

function sampleRaw(asOf = '2026-12-31') {
  const customers = [
    customer('C1', 'Cari 1', 'R1', 'Temsilci 1'),
    customer('C2', 'Cari 2', 'R2', 'Temsilci 2'),
    customer('C3', 'Hareketsiz Cari'),
  ];
  const movements = [
    movement({ id: 1, cari: 'C1', date: '2026-01-02', type: 'A', borc: 1000 }),
    movement({ id: 2, cari: 'C1', date: '2026-02-10', borc: 5000, belge: 'N1' }),
    movement({ id: 3, cari: 'C1', date: '2026-03-05', borc: 1000, belge: 'D1' }),
    movement({ id: 4, cari: 'C1', date: '2026-04-06', borc: 2000, belge: 'Y1' }),
    movement({ id: 5, cari: 'C1', date: '2026-05-07', borc: 500, belge: 'K1' }),
    movement({ id: 6, cari: 'C1', date: '2026-06-08', type: 'C', alacak: 300, belge: 'I1' }),
    movement({ id: 7, cari: 'C1', date: '2026-07-09', type: 'D', alacak: 4000 }),
    movement({ id: 8, cari: 'C1', date: '2026-08-10', type: 'G', alacak: 1000, vade: '2026-08-10' }),
    movement({ id: 9, cari: 'C2', date: '2026-09-11', borc: 1000, belge: 'N2' }),
  ];
  const movementsByCustomer = new Map();
  for (const item of movements) {
    if (!movementsByCustomer.has(item.CARI_KOD)) movementsByCustomer.set(item.CARI_KOD, []);
    movementsByCustomer.get(item.CARI_KOD).push(item);
  }
  const invoiceKinds = new Map([
    [invoiceKey('C1', 'D1'), 'BI'],
    [invoiceKey('C1', 'Y1'), 'YI'],
    [invoiceKey('C1', 'K1'), 'BK'],
  ]);
  return {
    year: 2026,
    startDate: '2026-01-01',
    endDate: '2026-12-31',
    asOf,
    database: 'TEST',
    branch: 3,
    customerType: 'A',
    customers,
    movementsByCustomer,
    invoiceKinds,
  };
}

const DEFAULT_FLAGS = {
  includeDevir: false,
  includeDiscount: false,
  includeInvestment: false,
  includeContribution: false,
  includeReturn: false,
};
const ALL_FLAGS = {
  includeDevir: true,
  includeDiscount: true,
  includeInvestment: true,
  includeContribution: true,
  includeReturn: true,
};

test('bayi ciro analizi devir, iskonto, yatırım, işletme katkı payı ve iadeyi varsayılan olarak hariç tutar', () => {
  const data = computeDealerRevenue(sampleRaw(), DEFAULT_FLAGS);
  const c1 = data.dealers.find((dealer) => dealer.cariKod === 'C1');
  const c2 = data.dealers.find((dealer) => dealer.cariKod === 'C2');

  assert.equal(data.summary.dealerCount, 2);
  assert.equal(data.summary.ciro, 6000);
  assert.equal(data.summary.tahsilat, 5000);
  assert.equal(data.summary.collectionRate, 83.3);

  assert.equal(c1.ciro, 5000);
  assert.equal(c1.tahsilat, 5000);
  assert.equal(c1.collectionRate, 100);
  assert.equal(c1.totalDebt, 4200);
  assert.equal(c1.overdue30, 4200);
  assert.deepEqual(c1.months, [0, 5000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

  assert.equal(c2.ciro, 1000);
  assert.equal(c2.tahsilat, 0);
  assert.equal(c2.collectionRate, 0);
});

test('işletme katkı payı yalnızca kendi işareti açıldığında ciroya eklenir', () => {
  const data = computeDealerRevenue(sampleRaw(), {
    ...DEFAULT_FLAGS,
    includeContribution: true,
  });
  const c1 = data.dealers.find((dealer) => dealer.cariKod === 'C1');

  assert.equal(data.summary.ciro, 6500);
  assert.equal(data.summary.collectionRate, 76.9);
  assert.equal(c1.ciro, 5500);
  assert.deepEqual(c1.months, [0, 5000, 0, 0, 500, 0, 0, 0, 0, 0, 0, 0]);
});

test('bayi ciro analizi seçenekler açıldığında devir, iskonto, yatırım ve iadeyi dahil eder', () => {
  const data = computeDealerRevenue(sampleRaw(), ALL_FLAGS);
  const c1 = data.dealers.find((dealer) => dealer.cariKod === 'C1');

  assert.equal(data.summary.ciro, 10200);
  assert.equal(data.summary.tahsilat, 5000);
  assert.equal(data.summary.collectionRate, 49);
  assert.equal(c1.ciro, 9200);
  assert.deepEqual(c1.months, [1000, 5000, 1000, 2000, 500, -300, 0, 0, 0, 0, 0, 0]);
});

test('bayi ciro analizi gelecek ayları pasif işaretler', () => {
  const data = computeDealerRevenue(sampleRaw('2026-11-29'), DEFAULT_FLAGS);
  assert.equal(data.months[10].active, true);
  assert.equal(data.months[11].active, false);
});

test('fatura kalemlerinden iskonto, yatırım ve işletme katkı türleri ayrılır', () => {
  const rows = [
    { CARI_KOD: 'C1', BELGE_NO: 'A', LINE_COUNT: 2, STOK_ADI: 'İSKONTO' },
    { CARI_KOD: 'C1', BELGE_NO: 'A', LINE_COUNT: 2, STOK_ADI: 'iskonto' },
    { CARI_KOD: 'C1', BELGE_NO: 'B', LINE_COUNT: 1, STOK_ADI: 'YATIRIM KATKI PAYI' },
    { CARI_KOD: 'C1', BELGE_NO: 'C', LINE_COUNT: 1, STOK_ADI: 'İŞLETME KATKI PAYI' },
    { CARI_KOD: 'C1', BELGE_NO: 'D', LINE_COUNT: 2, STOK_ADI: 'İSKONTO' },
    { CARI_KOD: 'C1', BELGE_NO: 'D', LINE_COUNT: 2, STOK_ADI: 'EFES MALT' },
  ];
  const kinds = buildInvoiceKinds(rows);
  assert.equal(kinds.get(invoiceKey('C1', 'A')), 'BI');
  assert.equal(kinds.get(invoiceKey('C1', 'B')), 'YI');
  assert.equal(kinds.get(invoiceKey('C1', 'C')), 'BK');
  assert.equal(kinds.has(invoiceKey('C1', 'D')), false);
});

test('bayi ciro analizi Excel çıktısı aylık ve tahsilat sütunlarını içerir', async () => {
  const data = computeDealerRevenue(sampleRaw(), DEFAULT_FLAGS);
  const workbook = buildDealerRevenueWorkbook(data);
  const sheet = workbook.getWorksheet('Bayi Ciro Analizi');

  assert.ok(sheet);
  assert.equal(sheet.getCell('A1').value, 'Bayi Ciro Analizi - 2026');
  assert.equal(sheet.getCell('A6').value, 'Cari Kod');
  assert.equal(sheet.getCell('D6').value, 'Ocak');
  assert.equal(sheet.getCell('P6').value, 'Yıllık Ciro');
  assert.equal(sheet.getCell('U6').value, 'Ort. Tahsilat (Gün)');
  assert.equal(sheet.getCell('A7').value, 'C1');
  assert.equal(sheet.getCell('E7').value, 5000);
  assert.equal(sheet.getCell('P7').value, 5000);
  assert.equal(sheet.getCell('Q7').value, 5000);
  assert.equal(sheet.getCell('R7').value, 100);
  assert.equal(sheet.getCell('A9').value, 'TOPLAM');
  assert.equal(sheet.getCell('P9').value, 6000);

  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  const readWorkbook = new ExcelJS.Workbook();
  await readWorkbook.xlsx.load(buffer);
  assert.ok(readWorkbook.getWorksheet('Bayi Ciro Analizi'));
});
