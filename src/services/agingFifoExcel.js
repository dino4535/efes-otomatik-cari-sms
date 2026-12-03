'use strict';

const ExcelJS = require('exceljs');

const HEADER_ROW = 5;
const DATA_START_ROW = 6;
const TITLE_COLOR = 'FF1F4E78';
const HEADER_FILL = 'FF1F4E78';
const TOTAL_FILL = 'FFE8F1FA';
const ZEBRA_FILL = 'FFF6F9FC';
const DANGER_COLOR = 'FFC0392B';
const MUTED_COLOR = 'FF475569';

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

function columnLetter(columnNumber) {
  let value = columnNumber;
  let letters = '';
  while (value > 0) {
    const remainder = (value - 1) % 26;
    letters = String.fromCharCode(65 + remainder) + letters;
    value = Math.floor((value - 1) / 26);
  }
  return letters;
}

function addTitle(worksheet, lastColumn, title, meta, summary) {
  const lastLetter = columnLetter(lastColumn);
  worksheet.mergeCells(`A1:${lastLetter}1`);
  const titleCell = worksheet.getCell('A1');
  titleCell.value = title;
  titleCell.font = { name: 'Calibri', size: 16, bold: true, color: { argb: TITLE_COLOR } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left' };
  worksheet.getRow(1).height = 26;

  worksheet.mergeCells(`A2:${lastLetter}2`);
  const metaCell = worksheet.getCell('A2');
  metaCell.value = meta;
  metaCell.font = { size: 10, color: { argb: MUTED_COLOR } };
  metaCell.alignment = { vertical: 'middle', horizontal: 'left' };
  worksheet.getRow(2).height = 20;

  worksheet.mergeCells(`A3:${lastLetter}3`);
  const summaryCell = worksheet.getCell('A3');
  summaryCell.value = summary;
  summaryCell.font = { size: 10, color: { argb: MUTED_COLOR } };
  summaryCell.alignment = { vertical: 'middle', horizontal: 'left' };
  worksheet.getRow(3).height = 20;

  worksheet.getRow(4).height = 8;
}

function addHeader(worksheet, headers, widths) {
  const headerRow = worksheet.getRow(HEADER_ROW);
  headerRow.values = headers;
  headerRow.height = 32;
  headerRow.eachCell({ includeEmpty: true }, (cell) => {
    cell.font = { size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = thinBorder;
  });
  widths.forEach((width, index) => {
    worksheet.getColumn(index + 1).width = width;
  });
}

function styleAmount(cell) {
  cell.numFmt = '#,##0.00;[Red]-#,##0.00';
  cell.alignment = { vertical: 'middle', horizontal: 'right' };
}

function styleCount(cell) {
  cell.numFmt = '0';
  cell.alignment = { vertical: 'middle', horizontal: 'right' };
}

function styleDataRow(row, amountColumns, countColumns, dateColumns) {
  row.height = 18;
  row.eachCell({ includeEmpty: true }, (cell, columnNumber) => {
    cell.font = { size: 10 };
    cell.border = thinBorder;
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
    if (amountColumns.includes(columnNumber)) styleAmount(cell);
    else if (countColumns.includes(columnNumber)) styleCount(cell);
    else if (dateColumns.includes(columnNumber)) {
      cell.numFmt = 'dd.mm.yyyy';
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    }
  });
}

function styleTotalsRow(row, amountColumns, countColumns) {
  row.height = 22;
  row.eachCell({ includeEmpty: true }, (cell, columnNumber) => {
    cell.font = { size: 10, bold: true, color: { argb: TITLE_COLOR } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: TOTAL_FILL } };
    cell.border = {
      ...thinBorder,
      top: { style: 'medium', color: { argb: TITLE_COLOR } },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
    if (amountColumns.includes(columnNumber)) styleAmount(cell);
    else if (countColumns.includes(columnNumber)) styleCount(cell);
  });
}

function setupSheet(workbook, name, widths, views) {
  const worksheet = workbook.addWorksheet(name, {
    views: views || [{ state: 'frozen', ySplit: HEADER_ROW }],
    pageSetup: {
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      paperSize: 9,
      printTitlesRow: `${HEADER_ROW}:${HEADER_ROW}`,
    },
  });
  widths.forEach((width, index) => {
    worksheet.getColumn(index + 1).width = width;
  });
  return worksheet;
}

function buildGroupSheet(workbook, data, meta) {
  const bucketMeta = data.bucketsMeta || [];
  const headers = [
    'Grup Kodu',
    'Grup Adı',
    'Açık Fatura',
    'Kısmi Kalan',
    'Toplam Kalan',
    `${data.threshold}+ Gecikmiş`,
    'Fatura Sayısı',
    'Cari Sayısı',
    ...bucketMeta.map((bucket) => bucket.label),
  ];
  const widths = [14, 30, 15, 15, 15, 16, 12, 12, ...bucketMeta.map(() => 12)];
  const worksheet = setupSheet(workbook, 'Grup Özeti', widths);
  const lastColumn = headers.length;
  const amountColumns = [3, 4, 5, 6, ...bucketMeta.map((_, index) => 9 + index)];
  const countColumns = [7, 8];
  const bucketStartColumn = 9;

  addTitle(
    worksheet,
    lastColumn,
    'Stok Gruplu Yaşlandırma · Stok Grubu Özeti',
    meta,
    `Toplam Açık Borç: ${formatMoney(data.summary.totalDebt)} TL   |   `
      + `Tamamen Açık: ${formatMoney(data.summary.openTotal)} TL   |   `
      + `Kısmi Ödenmiş: ${formatMoney(data.summary.partialTotal)} TL   |   `
      + `${data.threshold}+ Gecikmiş: ${formatMoney(data.summary.overdue)} TL`,
  );
  addHeader(worksheet, headers, widths);

  data.groups.forEach((group, index) => {
    const row = worksheet.getRow(DATA_START_ROW + index);
    row.values = [
      group.groupCode,
      group.groupName || '',
      Number(group.openTotal || 0),
      Number(group.partialTotal || 0),
      Number(group.totalDebt || 0),
      Number(group.overdue || 0),
      Number(group.invoiceCount || 0),
      Number(group.customerCount || 0),
      ...bucketMeta.map((bucket) => Number(group.buckets?.[bucket.key] || 0)),
    ];
    styleDataRow(row, amountColumns, countColumns, []);
    if (Number(group.overdue || 0) > 0) {
      row.getCell(6).font = { size: 10, bold: true, color: { argb: DANGER_COLOR } };
    }
    bucketMeta.forEach((bucket, bucketIndex) => {
      if (bucket.overdue && Number(group.buckets?.[bucket.key] || 0) > 0) {
        row.getCell(bucketStartColumn + bucketIndex).font = {
          size: 10,
          bold: true,
          color: { argb: DANGER_COLOR },
        };
      }
    });
    if (index % 2 === 1) {
      row.eachCell({ includeEmpty: true }, (cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ZEBRA_FILL } };
      });
    }
  });

  const lastDataRow = DATA_START_ROW + data.groups.length - 1;
  const totalsRow = worksheet.getRow(lastDataRow + 1);
  totalsRow.getCell(1).value = 'TOPLAM';
  totalsRow.getCell(2).value = `${data.groups.length} stok grubu`;
  const hasData = data.groups.length > 0;
  const sum = (columnNumber) => {
    if (!hasData) return 0;
    const letter = columnLetter(columnNumber);
    return { formula: `SUM(${letter}${DATA_START_ROW}:${letter}${lastDataRow})` };
  };
  for (const columnNumber of amountColumns) {
    totalsRow.getCell(columnNumber).value = sum(columnNumber);
  }
  styleTotalsRow(totalsRow, amountColumns, countColumns);

  worksheet.autoFilter = {
    from: { row: HEADER_ROW, column: 1 },
    to: { row: hasData ? lastDataRow : HEADER_ROW, column: lastColumn },
  };
  return worksheet;
}

function buildTahsildarSheet(workbook, data, meta) {
  const bucketMeta = data.bucketsMeta || [];
  const headers = [
    'Tahsildar',
    'Açık Fatura',
    'Kısmi Kalan',
    'Toplam Kalan',
    `${data.threshold}+ Gecikmiş`,
    'Fatura Sayısı',
    'Cari Sayısı',
    ...bucketMeta.map((bucket) => bucket.label),
  ];
  const widths = [20, 15, 15, 15, 16, 12, 12, ...bucketMeta.map(() => 12)];
  const worksheet = setupSheet(workbook, 'Tahsildar Özeti', widths);
  const lastColumn = headers.length;
  const amountColumns = [2, 3, 4, 5, ...bucketMeta.map((_, index) => 8 + index)];
  const countColumns = [6, 7];
  const bucketStartColumn = 8;
  const rows = Array.isArray(data.tahsildarGroups) ? data.tahsildarGroups : [];

  addTitle(
    worksheet,
    lastColumn,
    'Stok Gruplu Yaşlandırma · Tahsildar Özeti',
    meta,
    `Tahsildar: ${rows.length}   |   `
      + `Toplam Açık Borç: ${formatMoney(data.summary.totalDebt)} TL   |   `
      + `${data.threshold}+ Gecikmiş: ${formatMoney(data.summary.overdue)} TL`,
  );
  addHeader(worksheet, headers, widths);

  rows.forEach((tahsildar, index) => {
    const row = worksheet.getRow(DATA_START_ROW + index);
    row.values = [
      tahsildar.tahsildarKod || '',
      Number(tahsildar.openTotal || 0),
      Number(tahsildar.partialTotal || 0),
      Number(tahsildar.totalDebt || 0),
      Number(tahsildar.overdue || 0),
      Number(tahsildar.invoiceCount || 0),
      Number(tahsildar.customerCount || 0),
      ...bucketMeta.map((bucket) => Number(tahsildar.buckets?.[bucket.key] || 0)),
    ];
    styleDataRow(row, amountColumns, countColumns, []);
    if (Number(tahsildar.overdue || 0) > 0) {
      row.getCell(5).font = { size: 10, bold: true, color: { argb: DANGER_COLOR } };
    }
    bucketMeta.forEach((bucket, bucketIndex) => {
      if (bucket.overdue && Number(tahsildar.buckets?.[bucket.key] || 0) > 0) {
        row.getCell(bucketStartColumn + bucketIndex).font = {
          size: 10,
          bold: true,
          color: { argb: DANGER_COLOR },
        };
      }
    });
    if (index % 2 === 1) {
      row.eachCell({ includeEmpty: true }, (cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ZEBRA_FILL } };
      });
    }
  });

  const lastDataRow = DATA_START_ROW + rows.length - 1;
  const totalsRow = worksheet.getRow(lastDataRow + 1);
  totalsRow.getCell(1).value = 'TOPLAM';
  totalsRow.getCell(1).alignment = { horizontal: 'left' };
  const hasData = rows.length > 0;
  const sum = (columnNumber) => {
    if (!hasData) return 0;
    const letter = columnLetter(columnNumber);
    return { formula: `SUM(${letter}${DATA_START_ROW}:${letter}${lastDataRow})` };
  };
  for (const columnNumber of amountColumns) {
    totalsRow.getCell(columnNumber).value = sum(columnNumber);
  }
  styleTotalsRow(totalsRow, amountColumns, countColumns);

  worksheet.autoFilter = {
    from: { row: HEADER_ROW, column: 1 },
    to: { row: hasData ? lastDataRow : HEADER_ROW, column: lastColumn },
  };
  return worksheet;
}

function buildCustomerSheet(workbook, data, meta) {
  const bucketMeta = data.bucketsMeta || [];
  const headers = [
    'Cari Kod',
    'Cari İsim',
    'Temsilci',
    'Telefon',
    'Açık Fatura',
    'Kısmi Kalan',
    'Toplam Kalan',
    `${data.threshold}+ Gecikmiş`,
    'En Yaşlı Gün',
    'En Yaşlı Fatura Tarihi',
    'Fatura Sayısı',
    'Grup Sayısı',
    ...bucketMeta.map((bucket) => bucket.label),
  ];
  const widths = [14, 40, 26, 16, 15, 15, 15, 16, 12, 18, 12, 12, ...bucketMeta.map(() => 12)];
  const worksheet = setupSheet(workbook, 'Cari Özeti', widths);
  const lastColumn = headers.length;
  const amountColumns = [5, 6, 7, 8, ...bucketMeta.map((_, index) => 13 + index)];
  const countColumns = [9, 11, 12];
  const dateColumns = [10];
  const bucketStartColumn = 13;

  addTitle(
    worksheet,
    lastColumn,
    'Stok Gruplu Yaşlandırma · Cari Özeti',
    meta,
    `Borçlu Cari: ${Number(data.summary.debtorCount || 0)}   |   `
      + `${data.threshold}+ Borçlu Cari: ${Number(data.summary.overdueCustomerCount || 0)}   |   `
      + `Fatura: ${Number(data.summary.invoiceCount || 0)}   |   `
      + `Stok Grubu: ${Number(data.summary.groupCount || 0)}`,
  );
  addHeader(worksheet, headers, widths);

  data.customers.forEach((customer, index) => {
    const row = worksheet.getRow(DATA_START_ROW + index);
    row.values = [
      customer.cariKod,
      customer.cariIsim,
      customer.temsilci || '',
      customer.phone || customer.rawPhone || '',
      Number(customer.openTotal || 0),
      Number(customer.partialTotal || 0),
      Number(customer.totalDebt || 0),
      Number(customer.overdue || 0),
      Number(customer.oldestDays || 0),
      toExcelDate(customer.oldestDate),
      Number(customer.invoiceCount || 0),
      Number(customer.groupCount || 0),
      ...bucketMeta.map((bucket) => Number(customer.buckets?.[bucket.key] || 0)),
    ];
    styleDataRow(row, amountColumns, countColumns, dateColumns);
    if (Number(customer.overdue || 0) > 0) {
      row.getCell(8).font = { size: 10, bold: true, color: { argb: DANGER_COLOR } };
    }
    if (Number(customer.oldestDays || 0) > data.threshold) {
      row.getCell(9).font = { size: 10, bold: true, color: { argb: DANGER_COLOR } };
    }
    bucketMeta.forEach((bucket, bucketIndex) => {
      if (bucket.overdue && Number(customer.buckets?.[bucket.key] || 0) > 0) {
        row.getCell(bucketStartColumn + bucketIndex).font = {
          size: 10,
          bold: true,
          color: { argb: DANGER_COLOR },
        };
      }
    });
    if (index % 2 === 1) {
      row.eachCell({ includeEmpty: true }, (cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ZEBRA_FILL } };
      });
    }
  });

  const lastDataRow = DATA_START_ROW + data.customers.length - 1;
  const totalsRow = worksheet.getRow(lastDataRow + 1);
  totalsRow.getCell(1).value = 'TOPLAM';
  totalsRow.getCell(2).value = `${data.customers.length} cari`;
  const hasData = data.customers.length > 0;
  const sum = (columnNumber) => {
    if (!hasData) return 0;
    const letter = columnLetter(columnNumber);
    return { formula: `SUM(${letter}${DATA_START_ROW}:${letter}${lastDataRow})` };
  };
  for (const columnNumber of amountColumns) {
    totalsRow.getCell(columnNumber).value = sum(columnNumber);
  }
  totalsRow.getCell(11).value = sum(11);
  totalsRow.getCell(12).value = sum(12);
  totalsRow.getCell(9).value = hasData
    ? { formula: `MAX(I${DATA_START_ROW}:I${lastDataRow})` }
    : 0;
  styleTotalsRow(totalsRow, amountColumns, countColumns);

  worksheet.autoFilter = {
    from: { row: HEADER_ROW, column: 1 },
    to: { row: hasData ? lastDataRow : HEADER_ROW, column: lastColumn },
  };
  return worksheet;
}

function buildInvoiceSheet(workbook, data, meta) {
  const headers = [
    'Cari Kod',
    'Cari İsim',
    'Temsilci',
    'Grup Kodu',
    'Grup Adı',
    'Fatura Tarihi',
    'Belge No',
    'Durum',
    'Fatura Tutarı',
    'Ödenen',
    'Fatura Kalan',
    'Grup Payı',
    'Gün',
    'Kova',
    `${data.threshold}+ Gecikmiş`,
  ];
  const widths = [14, 38, 24, 12, 26, 13, 22, 10, 15, 15, 15, 15, 8, 12, 16];
  const worksheet = setupSheet(workbook, 'Fatura Detayı', widths, [
    { state: 'frozen', xSplit: 3, ySplit: HEADER_ROW },
  ]);
  const lastColumn = headers.length;
  const amountColumns = [9, 10, 11, 12, 15];
  const countColumns = [13];

  addTitle(
    worksheet,
    lastColumn,
    'Stok Gruplu Yaşlandırma · Fatura Detayı',
    meta,
    `Fatura: ${Number(data.summary.invoiceCount || 0)}   |   `
      + `Açık: ${formatMoney(data.summary.openTotal)} TL   |   `
      + `Kısmi: ${formatMoney(data.summary.partialTotal)} TL   |   `
      + `${data.threshold}+ Gecikmiş: ${formatMoney(data.summary.overdue)} TL   |   `
      + 'Çok gruplu faturalarda fatura tutarı satırlarda tekrar eder; toplamda grup payı esastır.',
  );
  addHeader(worksheet, headers, widths);

  const rows = [];
  for (const customer of data.customers) {
    for (const invoice of customer.invoices || []) {
      rows.push(invoice);
    }
  }

  rows.forEach((invoice, index) => {
    const row = worksheet.getRow(DATA_START_ROW + index);
    row.values = [
      invoice.cariKod,
      invoice.cariIsim,
      invoice.temsilci || '',
      invoice.groupCode,
      invoice.groupName || '',
      toExcelDate(invoice.date),
      invoice.belgeNo,
      invoice.status === 'partial' ? 'Kısmi Ödenmiş' : 'Tamamen Açık',
      Number(invoice.invoiceAmount || 0),
      Number(invoice.paid || 0),
      Number(invoice.invoiceRemaining || 0),
      Number(invoice.remaining || 0),
      Number(invoice.days || 0),
      invoice.bucketLabel,
      Number(invoice.overdue ? invoice.remaining : 0),
    ];
    styleDataRow(row, amountColumns, countColumns, [6]);
    if (invoice.overdue) {
      row.getCell(15).font = { size: 10, bold: true, color: { argb: DANGER_COLOR } };
    }
    if (invoice.status === 'partial') {
      row.getCell(8).font = { size: 10, bold: true, color: { argb: 'FF92400E' } };
    }
    if (index % 2 === 1) {
      row.eachCell({ includeEmpty: true }, (cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ZEBRA_FILL } };
      });
    }
  });

  const lastDataRow = DATA_START_ROW + rows.length - 1;
  const totalsRow = worksheet.getRow(lastDataRow + 1);
  totalsRow.getCell(1).value = 'TOPLAM';
  totalsRow.getCell(2).value = `${rows.length} fatura-grup satırı`;
  const hasData = rows.length > 0;
  const sum = (columnNumber) => {
    if (!hasData) return 0;
    const letter = columnLetter(columnNumber);
    return { formula: `SUM(${letter}${DATA_START_ROW}:${letter}${lastDataRow})` };
  };
  totalsRow.getCell(12).value = sum(12);
  totalsRow.getCell(15).value = sum(15);
  styleTotalsRow(totalsRow, amountColumns, countColumns);

  worksheet.autoFilter = {
    from: { row: HEADER_ROW, column: 1 },
    to: { row: hasData ? lastDataRow : HEADER_ROW, column: lastColumn },
  };
  return worksheet;
}

function buildAgingFifoWorkbook(data) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Efes Cari SMS';
  workbook.created = new Date();
  workbook.modified = new Date();
  workbook.calcProperties.fullCalcOnLoad = true;

  const meta = [
    `Rapor Tarihi: ${formatDateOnly(data.asOf)}`,
    `Veritabanı: ${data.database || ''}`,
    `Şube: ${data.branch}`,
    data.groupFallbackDatabase ? `Grup Tamamlama: ${data.groupFallbackDatabase}` : '',
    data.carryOver?.databases?.length
      ? `01.01 Devir: ${data.carryOver.exact} fatura / ${data.carryOver.customer} cari / ${data.carryOver.fallback} varsayılan`
      : '',
    `Gecikme Eşiği: ${data.threshold}+ gün`,
    `Yöntem: Direkt FIFO (aynı gün birebir eşleştirme yok)`,
  ].filter(Boolean).join('   |   ');

  buildGroupSheet(workbook, data, meta);
  buildTahsildarSheet(workbook, data, meta);
  buildCustomerSheet(workbook, data, meta);
  buildInvoiceSheet(workbook, data, meta);

  return workbook;
}

module.exports = {
  buildAgingFifoWorkbook,
};
