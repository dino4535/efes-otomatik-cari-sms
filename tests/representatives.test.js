'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');

const {
  computeRepresentativePerformance,
} = require('../src/services/representatives');
const { buildRepresentativeWorkbook } = require('../src/services/representativeExcel');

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

function sample() {
  const customers = [
    customer('C1', 'Cari 1', 'R1', 'Temsilci 1'),
    customer('C2', 'Cari 2', 'R1', 'Temsilci 1'),
    customer('C3', 'Cari 3', 'R2', 'Temsilci 2'),
    customer('C4', 'Cari 4'),
  ];
  const movements = [
    movement({ id: 1, cari: 'C1', date: '2026-11-02', borc: 1000 }),
    movement({ id: 2, cari: 'C1', date: '2026-11-10', type: 'D', alacak: 400, vade: '2026-11-10' }),
    movement({ id: 3, cari: 'C1', date: '2026-11-15', borc: 500 }),
    movement({ id: 4, cari: 'C1', date: '2026-11-20', type: 'C', alacak: 100, vade: '2026-11-20' }),
    movement({ id: 5, cari: 'C2', date: '2026-10-20', borc: 2000 }),
    movement({ id: 6, cari: 'C2', date: '2026-11-05', type: 'D', alacak: 2000, vade: '2026-11-05' }),
    movement({ id: 7, cari: 'C3', date: '2026-09-01', borc: 1000 }),
    movement({ id: 8, cari: 'C4', date: '2026-11-25', borc: 300 }),
  ];
  return { customers, movements };
}

function compute() {
  const { customers, movements } = sample();
  return computeRepresentativePerformance({
    customers,
    movements,
    startDate: '2026-11-01',
    endDate: '2026-11-30',
    database: 'TEST',
    branch: 3,
  });
}

test('temsilci performansı ciro, tahsilat, bakiye ve gecikmeyi hesaplar', () => {
  const data = compute();
  const r1 = data.representatives.find((rep) => rep.temsilciKod === 'R1');
  const r2 = data.representatives.find((rep) => rep.temsilciKod === 'R2');
  const unassigned = data.representatives.find((rep) => !rep.temsilciKod);

  assert.equal(data.startDate, '2026-11-01');
  assert.equal(data.endDate, '2026-11-30');
  assert.equal(data.summary.dealerCount, 4);
  assert.equal(data.summary.debtorCount, 3);
  assert.equal(data.summary.overdueDealerCount, 1);
  assert.equal(data.summary.ciro, 1700);
  assert.equal(data.summary.tahsilat, 2400);
  assert.equal(data.summary.totalDebt, 2300);
  assert.equal(data.summary.overdue30, 1000);
  assert.equal(data.summary.avgCollectionDays, 14.8);
  assert.equal(data.summary.moneyTurnover, 0.64);
  assert.equal(data.summary.balancePerCiro, 1.35);

  assert.equal(r1.dealerCount, 2);
  assert.equal(r1.debtorCount, 1);
  assert.equal(r1.ciro, 1400);
  assert.equal(r1.tahsilat, 2400);
  assert.equal(r1.collectionRate, 171.4);
  assert.equal(r1.totalDebt, 1000);
  assert.equal(r1.overdue30, 0);
  assert.equal(r1.avgCollectionDays, 14.8);
  assert.equal(r1.moneyTurnover, 0.93);
  assert.equal(r1.balancePerCiro, 0.71);
  assert.equal(r1.avgDebtPerDealer, 500);
  assert.equal(r1.avgOverduePerDealer, 0);

  assert.equal(r2.dealerCount, 1);
  assert.equal(r2.ciro, 0);
  assert.equal(r2.totalDebt, 1000);
  assert.equal(r2.overdue30, 1000);
  assert.equal(r2.avgCollectionDays, null);
  assert.equal(r2.moneyTurnover, 0);
  assert.equal(r2.balancePerCiro, null);
  assert.equal(r2.avgOverduePerDealer, 1000);

  assert.equal(unassigned.temsilci, 'Atanmamış');
  assert.equal(unassigned.dealerCount, 1);
  assert.equal(unassigned.ciro, 300);
  assert.equal(unassigned.collectionRate, 0);
  assert.equal(unassigned.balancePerCiro, 1);
});

test('temsilci performansı top 10 listelerini bakiye ve gecikmeye göre sıralar', () => {
  const data = compute();

  assert.equal(data.topDebt.length, 3);
  assert.deepEqual(new Set(data.topDebt.map((dealer) => dealer.cariKod)), new Set(['C1', 'C3', 'C4']));
  assert.equal(data.topDebt[0].totalDebt, 1000);
  assert.equal(data.topOverdue.length, 1);
  assert.equal(data.topOverdue[0].cariKod, 'C3');
  assert.equal(data.topOverdue[0].overdue30, 1000);
  assert.equal(data.topOverdue[0].temsilci, 'R2 (Temsilci 2)');
});

test('temsilci performansı geçersiz tarih aralığını reddeder', () => {
  const { customers, movements } = sample();
  assert.throws(
    () => computeRepresentativePerformance({
      customers,
      movements,
      startDate: '2026-12-01',
      endDate: '2026-11-30',
    }),
    /Başlangıç tarihi/,
  );
});

test('temsilci performans Excel çıktısı başlık, veri ve top 10 sayfası içerir', async () => {
  const data = compute();
  const workbook = buildRepresentativeWorkbook(data);
  const sheet = workbook.getWorksheet('Temsilci Performansı');
  const top = workbook.getWorksheet('Top 10 Bayi');

  assert.ok(sheet);
  assert.ok(top);
  assert.equal(sheet.getCell('A1').value, 'Temsilci Performans Raporu');
  assert.match(sheet.getCell('A2').value, /Dönem: 01\.11\.2026 - 30\.11\.2026/);
  assert.equal(sheet.getCell('A5').value, 'Temsilci');
  assert.equal(sheet.getCell('L5').value, 'Cari Bakiye Dönüş Hızı');
  assert.equal(sheet.getCell('M5').value, '1 TL Ciro İçin Bakiye');
  assert.equal(sheet.getCell('O5').value, 'Bayi Başı Ort. Gecikme');
  assert.equal(sheet.getCell('A6').value, 'R1 (Temsilci 1)');
  assert.equal(sheet.getCell('D6').value, 1400);
  assert.equal(sheet.getCell('E6').value, 2400);
  assert.equal(sheet.getCell('F6').value, 171.4);
  assert.equal(sheet.getCell('L6').value, 0.93);
  assert.equal(sheet.getCell('M6').value, 0.71);
  assert.equal(sheet.getCell('A9').value, 'TOPLAM');
  assert.equal(sheet.getCell('D9').value, 1700);
  assert.equal(sheet.getCell('M9').value, 1.35);

  assert.equal(top.getCell('A1').value, 'En Yüksek Bakiyeli 10 Bayi');
  assert.equal(top.getCell('I1').value, 'En Gecikmiş 10 Bayi');
  assert.equal(top.getCell('A3').value, 'Sıra');
  assert.equal(top.getCell('I3').value, 'Sıra');
  assert.equal(top.getCell('B4').value, 'C1');

  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  assert.ok(buffer.length > 0);

  const readWorkbook = new ExcelJS.Workbook();
  await readWorkbook.xlsx.load(buffer);
  assert.ok(readWorkbook.getWorksheet('Temsilci Performansı'));
  assert.ok(readWorkbook.getWorksheet('Top 10 Bayi'));
});
