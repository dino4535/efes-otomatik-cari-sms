'use strict';

const express = require('express');
const { getAgingFifo, invalidateAgingFifoCache } = require('../services/agingFifo');
const { buildAgingFifoWorkbook } = require('../services/agingFifoExcel');
const { requirePermission } = require('../middleware/auth');
const { audit } = require('../services/audit');
const { resolveUserScope } = require('../services/users');
const { isValidDateOnly } = require('../utils/dates');

const router = express.Router();

function parseBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on', 'dahil'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off', 'hariç', 'haric'].includes(normalized)) return false;
  return fallback;
}

function optionsFrom(source = {}) {
  return {
    asOf: isValidDateOnly(source.asOf) ? source.asOf : undefined,
    threshold: source.threshold !== undefined && source.threshold !== ''
      ? Number(source.threshold)
      : undefined,
    group: source.group ? String(source.group) : '',
    groups: source.groups
      ? String(source.groups).split(',').map((value) => value.trim()).filter(Boolean)
      : (source.group ? [String(source.group)] : []),
    status: source.status ? String(source.status) : '',
    search: source.search ? String(source.search) : '',
    bucket: source.bucket ? String(source.bucket) : '',
    overdueOnly: parseBoolean(source.overdueOnly, false),
  };
}

function queryOptions(req) {
  const scope = resolveUserScope(req.user);
  return {
    ...optionsFrom(req.query),
    branch: scope.branch,
    database: scope.database,
  };
}

router.get('/', requirePermission('aging.view'), async (req, res) => {
  const data = await getAgingFifo(queryOptions(req));
  return res.json({ ok: true, data });
});

router.post('/refresh', requirePermission('aging.view'), async (req, res) => {
  invalidateAgingFifoCache();
  const scope = resolveUserScope(req.user);
  const options = {
    ...optionsFrom({ ...req.query, ...(req.body || {}) }),
    branch: scope.branch,
    database: scope.database,
    force: true,
  };
  const data = await getAgingFifo(options);
  audit(req, 'aging.fifo.refresh', 'aging', data.asOf, {
    asOf: data.asOf,
    database: data.database,
    branch: data.branch,
    threshold: data.threshold,
    customerCount: data.summary.debtorCount,
    invoiceCount: data.summary.invoiceCount,
  });
  return res.json({ ok: true, data });
});

router.get('/export.xlsx', requirePermission('aging.export'), async (req, res) => {
  const data = await getAgingFifo(queryOptions(req));
  const workbook = buildAgingFifoWorkbook(data);
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  const fileName = `efes-stok-gruplu-yaslandirma-${data.asOf}-${data.threshold}g.xlsx`;
  audit(req, 'aging.fifo.export', 'aging', data.asOf, {
    asOf: data.asOf,
    database: data.database,
    branch: data.branch,
    threshold: data.threshold,
    rowCount: data.summary.invoiceCount,
    format: 'xlsx',
  });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.setHeader('Content-Length', buffer.length);
  return res.send(buffer);
});

router.get('/export.csv', requirePermission('aging.export'), async (req, res) => {
  const data = await getAgingFifo(queryOptions(req));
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
    ...data.bucketsMeta.map((bucket) => bucket.label),
  ];

  const number = (value) => Number(value || 0).toFixed(2).replace('.', ',');
  const cell = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;

  const lines = [headers.map(cell).join(';')];
  for (const customer of data.customers) {
    lines.push([
      customer.cariKod,
      customer.cariIsim,
      customer.temsilci || '',
      customer.phone || customer.rawPhone || '',
      number(customer.openTotal),
      number(customer.partialTotal),
      number(customer.totalDebt),
      number(customer.overdue),
      customer.oldestDays,
      customer.oldestDate || '',
      customer.invoiceCount,
      customer.groupCount,
      ...data.bucketsMeta.map((bucket) => number(customer.buckets[bucket.key])),
    ].map(cell).join(';'));
  }

  const csv = `\uFEFF${lines.join('\r\n')}\r\n`;
  const fileName = `efes-stok-gruplu-yaslandirma-${data.asOf}-${data.threshold}g.csv`;
  audit(req, 'aging.fifo.export', 'aging', data.asOf, {
    asOf: data.asOf,
    database: data.database,
    branch: data.branch,
    threshold: data.threshold,
    rowCount: data.customers.length,
    format: 'csv',
  });

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  return res.send(csv);
});

module.exports = router;
