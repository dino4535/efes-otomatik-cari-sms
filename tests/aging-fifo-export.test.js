'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');

const { buildAgingFifoWorkbook } = require('../src/services/agingFifoExcel');

const BUCKETS = {
  b0: 0,
  b1: 0,
  b2: 0,
  b3: 500,
  b4: 0,
  b5: 0,
};

function sampleData() {
  return {
    asOf: '2026-11-12',
    database: 'TESTDB',
    branch: 3,
    threshold: 30,
    bucketsMeta: [
      { key: 'b0', min: 0, max: 14, label: '0-14', overdue: false },
      { key: 'b1', min: 15, max: 21, label: '15-21', overdue: false },
      { key: 'b2', min: 22, max: 30, label: '22-30', overdue: false },
      { key: 'b3', min: 31, max: 45, label: '31-45', overdue: true },
      { key: 'b4', min: 46, max: 60, label: '46-60', overdue: true },
      { key: 'b5', min: 61, max: Infinity, label: '61+', overdue: true },
    ],
    summary: {
      debtorCount: 1,
      overdueCustomerCount: 1,
      invoiceCount: 1,
      openInvoiceCount: 0,
      partialInvoiceCount: 1,
      overdueInvoiceCount: 1,
      groupCount: 1,
      totalDebt: 500,
      openTotal: 0,
      partialTotal: 500,
      overdue: 500,
      overdueRatio: 100,
      buckets: { ...BUCKETS },
    },
    groups: [
      {
        groupCode: 'G1',
        groupName: 'Grup 1',
        totalDebt: 500,
        openTotal: 0,
        partialTotal: 500,
        overdue: 500,
        invoiceCount: 1,
        customerCount: 1,
        buckets: { ...BUCKETS },
      },
    ],
    tahsildarGroups: [
      {
        tahsildarKod: 'THS01',
        totalDebt: 500,
        openTotal: 0,
        partialTotal: 500,
        overdue: 500,
        invoiceCount: 1,
        customerCount: 1,
        buckets: { ...BUCKETS },
      },
    ],
    customers: [
      {
        cariKod: 'C1',
        cariIsim: 'Test Cari',
        temsilci: 'REP1',
        phone: '',
        rawPhone: '',
        totalDebt: 500,
        openTotal: 0,
        partialTotal: 500,
        overdue: 500,
        oldestDays: 41,
        oldestDate: '2026-10-01',
        invoiceCount: 1,
        groupCount: 1,
        openCount: 1,
        buckets: { ...BUCKETS },
        groups: [
          {
            groupCode: 'G1',
            groupName: 'Grup 1',
            totalDebt: 500,
            openTotal: 0,
            partialTotal: 500,
            overdue: 500,
            invoiceCount: 1,
            customerCount: 1,
            buckets: { ...BUCKETS },
          },
        ],
        invoices: [
          {
            cariKod: 'C1',
            cariIsim: 'Test Cari',
            temsilci: 'REP1',
            belgeNo: 'F1',
            date: '2026-10-01',
            days: 41,
            status: 'partial',
            invoiceAmount: 1000,
            paid: 500,
            remaining: 500,
            invoiceRemaining: 500,
            groupCode: 'G1',
            groupName: 'Grup 1',
            invoiceGroupCount: 1,
            bucket: 'b3',
            bucketLabel: '31-45',
            overdue: true,
          },
        ],
      },
    ],
  };
}

test('FIFO Excel çıktısı grup, cari ve fatura sayfalarını oluşturur', async () => {
  const workbook = buildAgingFifoWorkbook(sampleData());

  const groupSheet = workbook.getWorksheet('Grup Özeti');
  assert.ok(groupSheet);
  assert.equal(groupSheet.getCell('A1').value, 'Stok Gruplu Yaşlandırma · Stok Grubu Özeti');
  assert.match(groupSheet.getCell('A2').value, /Veritabanı: TESTDB/);
  assert.match(groupSheet.getCell('A3').value, /30\+ Gecikmiş: 500,00 TL/);
  assert.equal(groupSheet.getCell('A5').value, 'Grup Kodu');
  assert.equal(groupSheet.getCell('F5').value, '30+ Gecikmiş');
  assert.equal(groupSheet.getCell('A6').value, 'G1');
  assert.equal(groupSheet.getCell('B6').value, 'Grup 1');
  assert.equal(groupSheet.getCell('D6').value, 500);
  assert.equal(groupSheet.getCell('E6').value, 500);
  assert.equal(groupSheet.getCell('F6').value, 500);
  assert.equal(groupSheet.getCell('L6').value, 500);
  assert.equal(groupSheet.getCell('A7').value, 'TOPLAM');
  assert.deepEqual(groupSheet.getCell('E7').value, { formula: 'SUM(E6:E6)' });
  assert.equal(groupSheet.views[0].ySplit, 5);
  assert.equal(groupSheet.autoFilter.to.row, 6);

  const tahsildarSheet = workbook.getWorksheet('Tahsildar Özeti');
  assert.ok(tahsildarSheet);
  assert.equal(tahsildarSheet.getCell('A1').value, 'Stok Gruplu Yaşlandırma · Tahsildar Özeti');
  assert.equal(tahsildarSheet.getCell('A5').value, 'Tahsildar');
  assert.equal(tahsildarSheet.getCell('E5').value, '30+ Gecikmiş');
  assert.equal(tahsildarSheet.getCell('A6').value, 'THS01');
  assert.equal(tahsildarSheet.getCell('D6').value, 500);
  assert.equal(tahsildarSheet.getCell('E6').value, 500);
  assert.equal(tahsildarSheet.getCell('F6').value, 1);
  assert.equal(tahsildarSheet.getCell('G6').value, 1);
  assert.equal(tahsildarSheet.getCell('K6').value, 500);
  assert.equal(tahsildarSheet.getCell('A7').value, 'TOPLAM');
  assert.deepEqual(tahsildarSheet.getCell('D7').value, { formula: 'SUM(D6:D6)' });

  const customerSheet = workbook.getWorksheet('Cari Özeti');
  assert.ok(customerSheet);
  assert.equal(customerSheet.getCell('A5').value, 'Cari Kod');
  assert.equal(customerSheet.getCell('H5').value, '30+ Gecikmiş');
  assert.equal(customerSheet.getCell('A6').value, 'C1');
  assert.equal(customerSheet.getCell('B6').value, 'Test Cari');
  assert.equal(customerSheet.getCell('E6').value, 0);
  assert.equal(customerSheet.getCell('F6').value, 500);
  assert.equal(customerSheet.getCell('G6').value, 500);
  assert.equal(customerSheet.getCell('H6').value, 500);
  assert.equal(customerSheet.getCell('I6').value, 41);
  assert.equal(customerSheet.getCell('J6').value instanceof Date, true);
  assert.equal(customerSheet.getCell('M6').value, 0);
  assert.equal(customerSheet.getCell('P6').value, 500);

  const invoiceSheet = workbook.getWorksheet('Fatura Detayı');
  assert.ok(invoiceSheet);
  assert.equal(invoiceSheet.getCell('A5').value, 'Cari Kod');
  assert.equal(invoiceSheet.getCell('H5').value, 'Durum');
  assert.equal(invoiceSheet.getCell('L5').value, 'Grup Payı');
  assert.equal(invoiceSheet.getCell('A6').value, 'C1');
  assert.equal(invoiceSheet.getCell('D6').value, 'G1');
  assert.equal(invoiceSheet.getCell('E6').value, 'Grup 1');
  assert.equal(invoiceSheet.getCell('F6').value instanceof Date, true);
  assert.equal(invoiceSheet.getCell('H6').value, 'Kısmi Ödenmiş');
  assert.equal(invoiceSheet.getCell('I6').value, 1000);
  assert.equal(invoiceSheet.getCell('J6').value, 500);
  assert.equal(invoiceSheet.getCell('K6').value, 500);
  assert.equal(invoiceSheet.getCell('L6').value, 500);
  assert.equal(invoiceSheet.getCell('M6').value, 41);
  assert.equal(invoiceSheet.getCell('N6').value, '31-45');
  assert.equal(invoiceSheet.getCell('O6').value, 500);
  assert.equal(invoiceSheet.getCell('A7').value, 'TOPLAM');
  assert.deepEqual(invoiceSheet.getCell('L7').value, { formula: 'SUM(L6:L6)' });
  assert.deepEqual(invoiceSheet.getCell('O7').value, { formula: 'SUM(O6:O6)' });
});

test('FIFO Excel dosyası yeniden okunabilir', async () => {
  const workbook = buildAgingFifoWorkbook(sampleData());
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());

  assert.ok(buffer.length > 0);

  const readWorkbook = new ExcelJS.Workbook();
  await readWorkbook.xlsx.load(buffer);

  const groupSheet = readWorkbook.getWorksheet('Grup Özeti');
  const tahsildarSheet = readWorkbook.getWorksheet('Tahsildar Özeti');
  const customerSheet = readWorkbook.getWorksheet('Cari Özeti');
  const invoiceSheet = readWorkbook.getWorksheet('Fatura Detayı');

  assert.ok(groupSheet);
  assert.ok(tahsildarSheet);
  assert.ok(customerSheet);
  assert.ok(invoiceSheet);
  assert.equal(groupSheet.getCell('A6').value, 'G1');
  assert.equal(customerSheet.getCell('B6').value, 'Test Cari');
  assert.equal(invoiceSheet.getCell('L6').value, 500);
});
