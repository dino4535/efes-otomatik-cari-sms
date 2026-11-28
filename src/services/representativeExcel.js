'use strict';

const ExcelJS = require('exceljs');

const HEADERS = [
  'Temsilci',
  'Cari',
  'Borçlu',
  'Ciro',
  'Tahsilat',
  'Tahsilat %',
  'Açık Bakiye',
  'Cari Bakiye',
  '30+ Gecikmiş',
  'Gecikmiş Cari',
  'Ort. Tahsilat (Gün)',
  'Cari Bakiye Dönüş Hızı',
  '1 TL Ciro İçin Bakiye',
  'Bayi Başı Ort. Bakiye',
  'Bayi Başı Ort. Gecikme',
];

const AMOUNT_COLUMNS = [4, 5, 7, 8, 9, 14, 15];
const COUNT_COLUMNS = [2, 3, 10];
const DATA_START_ROW = 6;
const HEADER_ROW = 5;
const LAST_COLUMN = HEADERS.length;

const thinBorder = {
  top: { style: 'thin', color: { argb: 'FFD9E2EC' } },
  left: { style: 'thin', color: { argb: 'FFD9E2EC' } },
  bottom: { style: 'thin', color: { argb: 'FFD9E2EC' } },
  right: { style: 'thin', color: { argb: 'FFD9E2EC' } },
};

function formatMoney(value) {
  return new Intl.NumberFormat('tr-TR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value || 0));
}

function formatDateOnly(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  return match ? `${match[3]}.${match[2]}.${match[1]}` : String(value || '');
}

function toExcelDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) return value || null;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

function styleHeader(row) {
  row.height = 30;
  row.eachCell({ includeEmpty: true }, (cell) => {
    cell.font = { size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = thinBorder;
  });
}

function fillSheetHeader(worksheet, data) {
  const summary = data.summary || {};
  worksheet.mergeCells(`A1:${String.fromCharCode(64 + LAST_COLUMN)}1`);
  const titleCell = worksheet.getCell('A1');
  titleCell.value = 'Temsilci Performans Raporu';
  titleCell.font = { name: 'Calibri', size: 16, bold: true, color: { argb: 'FF1F4E78' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left' };
  worksheet.getRow(1).height = 26;

  worksheet.mergeCells(`A2:${String.fromCharCode(64 + LAST_COLUMN)}2`);
  const metaCell = worksheet.getCell('A2');
  metaCell.value = [
    `Dönem: ${formatDateOnly(data.startDate)} - ${formatDateOnly(data.endDate)}`,
    `Veritabanı: ${data.database || ''}`,
    `Şube: ${data.branch}`,
  ].join('   |   ');
  metaCell.font = { size: 10, color: { argb: 'FF475569' } };
  metaCell.alignment = { vertical: 'middle', horizontal: 'left' };
  worksheet.getRow(2).height = 20;

  worksheet.mergeCells(`A3:${String.fromCharCode(64 + LAST_COLUMN)}3`);
  const summaryCell = worksheet.getCell('A3');
  summaryCell.value = [
    `Temsilci: ${Number(summary.representativeCount || 0)}`,
    `Cari: ${Number(summary.dealerCount || 0)}`,
    `Ciro: ${formatMoney(summary.ciro)} TL`,
    `Tahsilat: ${formatMoney(summary.tahsilat)} TL`,
    `Açık Bakiye: ${formatMoney(summary.totalDebt)} TL`,
    `30+ Gecikmiş: ${formatMoney(summary.overdue30)} TL`,
  ].join('   |   ');
  summaryCell.font = { size: 10, color: { argb: 'FF475569' } };
  summaryCell.alignment = { vertical: 'middle', horizontal: 'left' };
  worksheet.getRow(3).height = 20;

  worksheet.getRow(4).height = 8;

  const headerRow = worksheet.getRow(HEADER_ROW);
  headerRow.values = HEADERS;
  styleHeader(headerRow);
}

function addPerformanceSheet(workbook, data) {
  const worksheet = workbook.addWorksheet('Temsilci Performansı', {
    views: [{ state: 'frozen', ySplit: HEADER_ROW }],
    pageSetup: {
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      paperSize: 9,
      printTitlesRow: `${HEADER_ROW}:${HEADER_ROW}`,
    },
  });

  fillSheetHeader(worksheet, data);

  const widths = [30, 9, 9, 16, 16, 11, 16, 16, 16, 11, 14, 13, 16, 17, 17];
  widths.forEach((width, index) => {
    worksheet.getColumn(index + 1).width = width;
  });

  const rows = data.representatives || [];
  rows.forEach((rep, index) => {
    const row = worksheet.getRow(DATA_START_ROW + index);
    row.values = [
      rep.temsilci || 'Atanmamış',
      Number(rep.dealerCount || 0),
      Number(rep.debtorCount || 0),
      Number(rep.ciro || 0),
      Number(rep.tahsilat || 0),
      rep.collectionRate === null || rep.collectionRate === undefined ? null : Number(rep.collectionRate),
      Number(rep.totalDebt || 0),
      Number(rep.balance || 0),
      Number(rep.overdue30 || 0),
      Number(rep.overdueDealerCount || 0),
      rep.avgCollectionDays === null || rep.avgCollectionDays === undefined
        ? null
        : Number(rep.avgCollectionDays),
      rep.moneyTurnover === null || rep.moneyTurnover === undefined
        ? null
        : Number(rep.moneyTurnover),
      rep.balancePerCiro === null || rep.balancePerCiro === undefined
        ? null
        : Number(rep.balancePerCiro),
      Number(rep.avgDebtPerDealer || 0),
      Number(rep.avgOverduePerDealer || 0),
    ];
    row.height = 18;
    row.eachCell({ includeEmpty: true }, (cell, columnNumber) => {
      cell.font = { size: 10 };
      cell.border = thinBorder;
      cell.alignment = { vertical: 'middle', horizontal: 'left' };

      if (AMOUNT_COLUMNS.includes(columnNumber)) {
        cell.numFmt = '#,##0.00;[Red]-#,##0.00';
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
      } else if (COUNT_COLUMNS.includes(columnNumber)) {
        cell.numFmt = '0';
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
      } else if (columnNumber === 6) {
        cell.numFmt = '0.0"%"';
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
      } else if (columnNumber === 11) {
        cell.numFmt = '0.0';
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
      } else if (columnNumber === 12) {
        cell.numFmt = '0.00" kez"';
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
      } else if (columnNumber === 13) {
        cell.numFmt = '0.00" TL"';
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
      }
    });

    if (Number(rep.overdue30 || 0) > 0) {
      row.getCell(9).font = { size: 10, bold: true, color: { argb: 'FFC0392B' } };
    }
    if (Number(rep.collectionRate || 0) > 0 && Number(rep.collectionRate) < 100) {
      row.getCell(6).font = { size: 10, color: { argb: 'FFB45309' } };
    }
    if (index % 2 === 1) {
      row.eachCell({ includeEmpty: true }, (cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF6F9FC' } };
      });
    }
  });

  const lastDataRow = DATA_START_ROW + rows.length - 1;
  const totalsRowNumber = lastDataRow + 1;
  const totalsRow = worksheet.getRow(totalsRowNumber);
  const summary = data.summary || {};
  totalsRow.values = [
    'TOPLAM',
    Number(summary.dealerCount || 0),
    Number(summary.debtorCount || 0),
    Number(summary.ciro || 0),
    Number(summary.tahsilat || 0),
    summary.collectionRate === null || summary.collectionRate === undefined
      ? null
      : Number(summary.collectionRate),
    Number(summary.totalDebt || 0),
    Number(summary.totalBalance || 0),
    Number(summary.overdue30 || 0),
    Number(summary.overdueDealerCount || 0),
    summary.avgCollectionDays === null || summary.avgCollectionDays === undefined
      ? null
      : Number(summary.avgCollectionDays),
    summary.moneyTurnover === null || summary.moneyTurnover === undefined
      ? null
      : Number(summary.moneyTurnover),
    summary.balancePerCiro === null || summary.balancePerCiro === undefined
      ? null
      : Number(summary.balancePerCiro),
    Number(summary.avgDebtPerDealer || 0),
    Number(summary.avgOverduePerDealer || 0),
  ];
  totalsRow.height = 22;
  totalsRow.eachCell({ includeEmpty: true }, (cell, columnNumber) => {
    cell.font = { size: 10, bold: true, color: { argb: 'FF1F4E78' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8F1FA' } };
    cell.border = {
      ...thinBorder,
      top: { style: 'medium', color: { argb: 'FF1F4E78' } },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'left' };

    if (AMOUNT_COLUMNS.includes(columnNumber)) {
      cell.numFmt = '#,##0.00;[Red]-#,##0.00';
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
    } else if (COUNT_COLUMNS.includes(columnNumber)) {
      cell.numFmt = '0';
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
    } else if (columnNumber === 6) {
      cell.numFmt = '0.0"%"';
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
    } else if (columnNumber === 11) {
      cell.numFmt = '0.0';
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
    } else if (columnNumber === 12) {
      cell.numFmt = '0.00" kez"';
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
    } else if (columnNumber === 13) {
      cell.numFmt = '0.00" TL"';
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
    }
  });

  const filterEndRow = rows.length ? lastDataRow : HEADER_ROW;
  worksheet.autoFilter = {
    from: { row: HEADER_ROW, column: 1 },
    to: { row: filterEndRow, column: LAST_COLUMN },
  };
}

function addTopSheet(workbook, data) {
  const worksheet = workbook.addWorksheet('Top 10 Bayi');
  worksheet.getColumn(1).width = 6;
  worksheet.getColumn(2).width = 14;
  worksheet.getColumn(3).width = 42;
  worksheet.getColumn(4).width = 30;
  worksheet.getColumn(5).width = 16;
  worksheet.getColumn(6).width = 16;
  worksheet.getColumn(7).width = 10;
  worksheet.getColumn(8).width = 4;
  worksheet.getColumn(9).width = 6;
  worksheet.getColumn(10).width = 14;
  worksheet.getColumn(11).width = 42;
  worksheet.getColumn(12).width = 30;
  worksheet.getColumn(13).width = 16;
  worksheet.getColumn(14).width = 16;
  worksheet.getColumn(15).width = 10;

  function block(startColumn, title, rows, amountKey, daysKey) {
    const letter = String.fromCharCode(64 + startColumn);
    worksheet.mergeCells(`${letter}1:${String.fromCharCode(64 + startColumn + 5)}1`);
    const titleCell = worksheet.getCell(`${letter}1`);
    titleCell.value = title;
    titleCell.font = { size: 13, bold: true, color: { argb: 'FF1F4E78' } };
    titleCell.alignment = { vertical: 'middle', horizontal: 'left' };

    const header = worksheet.getRow(3);
    const headers = ['Sıra', 'Cari Kod', 'Cari İsim', 'Temsilci', amountKey, 'En Yaşlı Gün'];
    headers.forEach((value, index) => {
      const cell = header.getCell(startColumn + index);
      cell.value = value;
      cell.font = { size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = thinBorder;
    });

    rows.forEach((dealer, index) => {
      const row = worksheet.getRow(4 + index);
      const values = [
        index + 1,
        dealer.cariKod,
        dealer.cariIsim,
        dealer.temsilci || 'Atanmamış',
        Number(dealer[amountKey === 'Açık Bakiye' ? 'totalDebt' : 'overdue30'] || 0),
        Number(dealer[daysKey] || 0),
      ];
      values.forEach((value, offset) => {
        const cell = row.getCell(startColumn + offset);
        cell.value = value;
        cell.font = { size: 10 };
        cell.border = thinBorder;
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
        if (offset === 4) {
          cell.numFmt = '#,##0.00;[Red]-#,##0.00';
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
        } else if (offset === 0 || offset === 5) {
          cell.numFmt = '0';
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
        }
      });
    });
  }

  block(1, 'En Yüksek Bakiyeli 10 Bayi', data.topDebt || [], 'Açık Bakiye', 'oldestDays');
  block(9, 'En Gecikmiş 10 Bayi', data.topOverdue || [], '30+ Gecikmiş', 'oldestDays');
}

function buildRepresentativeWorkbook(data) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Efes Cari SMS';
  workbook.created = new Date();
  workbook.modified = new Date();
  workbook.calcProperties.fullCalcOnLoad = true;

  addPerformanceSheet(workbook, data);
  addTopSheet(workbook, data);
  return workbook;
}

module.exports = {
  buildRepresentativeWorkbook,
  HEADERS,
};
