'use strict';

const express = require('express');
const {
  getDealerRevenue,
  invalidateDealerRevenueCache,
  normalizeFlags,
} = require('../services/dealerRevenue');
const { buildDealerRevenueWorkbook } = require('../services/dealerRevenueExcel');
const { requirePermission } = require('../middleware/auth');
const { audit } = require('../services/audit');
const { resolveUserScope } = require('../services/users');

const router = express.Router();

function optionsFrom(source = {}) {
  return {
    year: source.year,
    ...normalizeFlags(source),
  };
}

router.get('/', requirePermission('revenue.view'), async (req, res) => {
  const scope = resolveUserScope(req.user);
  const data = await getDealerRevenue({
    ...scope,
    ...optionsFrom(req.query),
  });
  return res.json({ ok: true, data });
});

router.post('/refresh', requirePermission('revenue.view'), async (req, res) => {
  invalidateDealerRevenueCache();
  const scope = resolveUserScope(req.user);
  const data = await getDealerRevenue({
    ...scope,
    ...optionsFrom({ ...req.query, ...(req.body || {}) }),
  });
  audit(req, 'revenue.refresh', 'revenue', String(data.year), {
    database: data.database,
    branch: data.branch,
    year: data.year,
    flags: data.flags,
    dealerCount: data.summary.dealerCount,
  });
  return res.json({ ok: true, data });
});

router.get('/export.xlsx', requirePermission('revenue.export'), async (req, res) => {
  const scope = resolveUserScope(req.user);
  const data = await getDealerRevenue({
    ...scope,
    ...optionsFrom(req.query),
  });
  const workbook = buildDealerRevenueWorkbook(data);
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  const fileName = `efes-bayi-ciro-analizi-${data.year}.xlsx`;

  audit(req, 'revenue.export', 'revenue', String(data.year), {
    database: data.database,
    branch: data.branch,
    year: data.year,
    flags: data.flags,
    rowCount: data.dealers.length,
    format: 'xlsx',
  });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.setHeader('Content-Length', buffer.length);
  return res.send(buffer);
});

module.exports = router;
