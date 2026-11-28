'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');

const { aggregateRepresentativeRevenue } = require('../src/services/representativeRevenue');
const { buildRepresentativeRevenueWorkbook } = require('../src/services/representativeRevenueExcel');

function months(values = {}) {
  return Array.from({ length: 12 }, (_, index) => Number(values[index] || 0));
}

function dealerData() {
  return {
    year: 2026,
    startDate: '2026-01-01',
    endDate: '2026-12-31',
    asOf: '2026-12-31',
    database: 'TEST',
    branch: 3,
    customerType: 'A',
    flags: {
      includeDevir: false,
      includeDiscount: false,
      includeInvestment: false,
      includeContribution: false,
      includeReturn: false,
    },
    generatedAt: '2026-12-31T12:00:00.000Z',
    months: Array.from({ length: 12 }, (_, index) => ({
      index,
      key: `2026-${String(index + 1).padStart(2, '0')}`,
      label: ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'][index],
      active: true,
    })),
    dealers: [
      {
        cariKod: 'C1', cariIsim: 'Cari 1',
        temsilciKod: 'R1', temsilciAdi: 'Temsilci 1', temsilci: 'R1 (Temsilci 1)',
        months: months({ 0: 1000 }), ciro: 1000, tahsilat: 800,
        totalDebt: 200, overdue30: 50, balance: 200, avgCollectionDays: 10,
      },
      {
        cariKod: 'C2', cariIsim: 'Cari 2',
        temsilciKod: 'R1', temsilciAdi: 'Temsilci 1', temsilci: 'R1 (Temsilci 1)',
        months: months({ 1: 500 }), ciro: 500, tahsilat: 400,
        totalDebt: 100, overdue30: 0, balance: 100, avgCollectionDays: 20,
      },
      {
        cariKod: 'C3', cariIsim: 'Cari 3',
        temsilciKod: 'R2', temsilciAdi: 'Temsilci 2', temsilci: 'R2 (Temsilci 2)',
        months: months({ 2: 700 }), ciro: 700, tahsilat: 700,
        totalDebt: 0, overdue30: 0, balance: 0, avgCollectionDays: 5,
      },
      {
        cariKod: 'C4', cariIsim: 'Cari 4',
        temsilciKod: null, temsilciAdi: null, temsilci: 'Atanmamış',
        months: months({ 3: 300 }), ciro: 300, tahsilat: 100,
        totalDebt: 200, overdue30: 200, balance: 200, avgCollectionDays: null,
      },
    ],
  };
}

test('temsilci aylık ciro analizi bayi cirolarını temsilci bazında toplar', () => {
  const data = aggregateRepresentativeRevenue(dealerData());
  const r1 = data.representatives.find((rep) => rep.temsilciKod === 'R1');
  const r2 = data.representatives.find((rep) => rep.temsilciKod === 'R2');
  const unassigned = data.representatives.find((rep) => !rep.temsilciKod);

  assert.equal(data.summary.representativeCount, 2);
  assert.equal(data.summary.unassignedCount, 1);
  assert.equal(data.summary.dealerCount, 4);
  assert.equal(data.summary.debtorCount, 3);
  assert.equal(data.summary.ciro, 2500);
  assert.equal(data.summary.tahsilat, 2000);
  assert.equal(data.summary.collectionRate, 80);
  assert.equal(data.summary.totalDebt, 500);
  assert.equal(data.summary.overdue30, 250);
  assert.equal(data.summary.avgCollectionDays, 10.2);

  assert.equal(r1.dealerCount, 2);
  assert.equal(r1.debtorCount, 2);
  assert.equal(r1.overdueDealerCount, 1);
  assert.equal(r1.ciro, 1500);
  assert.equal(r1.tahsilat, 1200);
  assert.equal(r1.collectionRate, 80);
  assert.equal(r1.totalDebt, 300);
  assert.equal(r1.overdue30, 50);
  assert.equal(r1.avgCollectionDays, 13.3);
  assert.equal(r1.avgCiroPerDealer, 750);
  assert.deepEqual(r1.months, [1000, 500, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

  assert.equal(r2.dealerCount, 1);
  assert.equal(r2.debtorCount, 0);
  assert.equal(r2.ciro, 700);
  assert.equal(r2.collectionRate, 100);
  assert.equal(r2.avgCollectionDays, 5);

  assert.equal(unassigned.temsilci, 'Atanmamış');
  assert.equal(unassigned.ciro, 300);
  assert.equal(unassigned.collectionRate, 33.3);
  assert.equal(unassigned.avgCollectionDays, null);
});

test('temsilci aylık ciro Excel çıktısı aylık sütunları ve toplamı içerir', async () => {
  const data = aggregateRepresentativeRevenue(dealerData());
  const workbook = buildRepresentativeRevenueWorkbook(data);
  const sheet = workbook.getWorksheet('Temsilci Aylık Ciro');

  assert.ok(sheet);
  assert.equal(sheet.getCell('A1').value, 'Temsilci Aylık Ciro Analizi - 2026');
  assert.equal(sheet.getCell('A6').value, 'Temsilci');
  assert.equal(sheet.getCell('D6').value, 'Ocak');
  assert.equal(sheet.getCell('P6').value, 'Yıllık Ciro');
  assert.equal(sheet.getCell('U6').value, 'Ort. Tahsilat (Gün)');
  assert.equal(sheet.getCell('A7').value, 'R1 (Temsilci 1)');
  assert.equal(sheet.getCell('D7').value, 1000);
  assert.equal(sheet.getCell('P7').value, 1500);
  assert.equal(sheet.getCell('Q7').value, 1200);
  assert.equal(sheet.getCell('R7').value, 80);
  assert.equal(sheet.getCell('A10').value, 'TOPLAM');
  assert.equal(sheet.getCell('P10').value, 2500);

  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  const readWorkbook = new ExcelJS.Workbook();
  await readWorkbook.xlsx.load(buffer);
  assert.ok(readWorkbook.getWorksheet('Temsilci Aylık Ciro'));
});
