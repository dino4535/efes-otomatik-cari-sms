'use strict';

const express = require('express');
const {
  getRepresentativePerformance,
  invalidateRepresentativeCache,
  firstDayOfMonth,
} = require('../services/representatives');
const { buildRepresentativeWorkbook } = require('../services/representativeExcel');
const { getRepresentativeRevenue } = require('../services/representativeRevenue');
const { buildRepresentativeRevenueWorkbook } = require('../services/representativeRevenueExcel');
const { invalidateDealerRevenueCache, normalizeFlags } = require('../services/dealerRevenue');
const { requirePermission } = require('../middleware/auth');
const { audit } = require('../services/audit');
const { resolveUserScope } = require('../services/users');
const { todayInIstanbul, isValidDateOnly } = require('../utils/dates');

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
  const today = todayInIstanbul();
  const endDate = isValidDateOnly(source.endDate) ? source.endDate : today;
  const startDate = isValidDateOnly(source.startDate)
    ? source.startDate
    : firstDayOfMonth(endDate);
  return {
    startDate,
    endDate,
    force: parseBoolean(source.refresh) || parseBoolean(source.force),
  };
}

function monthlyOptionsFrom(source = {}) {
  return {
    year: source.year,
    ...normalizeFlags(source),
  };
}

router.get('/', requirePermission('representatives.view'), async (req, res) => {
  const scope = resolveUserScope(req.user);
  const data = await getRepresentativePerformance({
    ...scope,
    ...optionsFrom(req.query),
  });
  return res.json({ ok: true, data });
});

router.post('/refresh', requirePermission('representatives.view'), async (req, res) => {
  invalidateRepresentativeCache();
  const scope = resolveUserScope(req.user);
  const data = await getRepresentativePerformance({
    ...scope,
    ...optionsFrom({ ...req.query, ...(req.body || {}) }),
    force: true,
  });
  audit(req, 'representatives.refresh', 'representatives', `${data.startDate}:${data.endDate}`, {
    database: data.database,
    branch: data.branch,
    startDate: data.startDate,
    endDate: data.endDate,
    representativeCount: data.summary.representativeCount,
  });
  return res.json({ ok: true, data });
});

router.get('/monthly', requirePermission('representatives.view'), async (req, res) => {
  const scope = resolveUserScope(req.user);
  const data = await getRepresentativeRevenue({
    ...scope,
    ...monthlyOptionsFrom(req.query),
  });
  return res.json({ ok: true, data });
});

router.post('/monthly/refresh', requirePermission('representatives.view'), async (req, res) => {
  invalidateDealerRevenueCache();
  const scope = resolveUserScope(req.user);
  const data = await getRepresentativeRevenue({
    ...scope,
    ...monthlyOptionsFrom({ ...req.query, ...(req.body || {}) }),
  });
  audit(req, 'representatives.monthly.refresh', 'representatives', String(data.year), {
    database: data.database,
    branch: data.branch,
    year: data.year,
    flags: data.flags,
    representativeCount: data.summary.representativeCount,
  });
  return res.json({ ok: true, data });
});

router.get('/monthly/export.xlsx', requirePermission('representatives.export'), async (req, res) => {
  const scope = resolveUserScope(req.user);
  const data = await getRepresentativeRevenue({
    ...scope,
    ...monthlyOptionsFrom(req.query),
  });
  const workbook = buildRepresentativeRevenueWorkbook(data);
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  const fileName = `efes-temsilci-aylik-ciro-${data.year}.xlsx`;

  audit(req, 'representatives.monthly.export', 'representatives', String(data.year), {
    database: data.database,
    branch: data.branch,
    year: data.year,
    flags: data.flags,
    rowCount: data.representatives.length,
    format: 'xlsx',
  });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.setHeader('Content-Length', buffer.length);
  return res.send(buffer);
});

router.get('/export.xlsx', requirePermission('representatives.export'), async (req, res) => {
  const scope = resolveUserScope(req.user);
  const data = await getRepresentativePerformance({
    ...scope,
    ...optionsFrom(req.query),
  });
  const workbook = buildRepresentativeWorkbook(data);
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  const fileName = `efes-temsilci-performansi-${data.startDate}_${data.endDate}.xlsx`;

  audit(req, 'representatives.export', 'representatives', `${data.startDate}:${data.endDate}`, {
    database: data.database,
    branch: data.branch,
    startDate: data.startDate,
    endDate: data.endDate,
    rowCount: data.representatives.length,
    format: 'xlsx',
  });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.setHeader('Content-Length', buffer.length);
  return res.send(buffer);
});

module.exports = router;
