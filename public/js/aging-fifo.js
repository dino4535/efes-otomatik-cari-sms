'use strict';

(function () {
  const App = window.App;
  const PAGE_SIZE = 100;

  const els = {
    asOf: document.getElementById('fifoAsOf'),
    threshold: document.getElementById('fifoThreshold'),
    groupFilter: document.getElementById('fifoGroupFilter'),
    groupSelection: document.getElementById('fifoGroupSelection'),
    groupOptions: document.getElementById('fifoGroupOptions'),
    status: document.getElementById('fifoStatus'),
    search: document.getElementById('fifoSearch'),
    onlyOverdue: document.getElementById('fifoOnlyOverdue'),
    reset: document.getElementById('fifoReset'),
    refresh: document.getElementById('refreshFifo'),
    export: document.getElementById('exportFifo'),
    meta: document.getElementById('fifoMeta'),
    bucketRow: document.getElementById('fifoBucketRow'),
    invoiceBody: document.getElementById('fifoInvoiceBody'),
    invoiceFoot: document.getElementById('fifoInvoiceFoot'),
    invoiceCount: document.getElementById('fifoInvoiceCount'),
    invoiceSummary: document.getElementById('fifoInvoiceSummary'),
    pageInfo: document.getElementById('fifoPageInfo'),
    prev: document.getElementById('fifoPrev'),
    next: document.getElementById('fifoNext'),
    groupHead: document.getElementById('fifoGroupHead'),
    groupBody: document.getElementById('fifoGroupBody'),
    groupFoot: document.getElementById('fifoGroupFoot'),
    groupCount: document.getElementById('fifoGroupCount'),
    groupSummary: document.getElementById('fifoGroupSummary'),
    customerHead: document.getElementById('fifoCustomerHead'),
    customerBody: document.getElementById('fifoCustomerBody'),
    customerFoot: document.getElementById('fifoCustomerFoot'),
    customerCount: document.getElementById('fifoCustomerCount'),
    customerSummary: document.getElementById('fifoCustomerSummary'),
    tahsildarHead: document.getElementById('fifoTahsildarHead'),
    tahsildarBody: document.getElementById('fifoTahsildarBody'),
    tahsildarFoot: document.getElementById('fifoTahsildarFoot'),
    tahsildarCount: document.getElementById('fifoTahsildarCount'),
    tahsildarSummary: document.getElementById('fifoTahsildarSummary'),
    overdueLabel: document.getElementById('fifoOverdueLabel'),
    overdueCustomerLabel: document.getElementById('fifoOverdueCustomerLabel'),
    onlyOverdueLabel: document.getElementById('fifoOnlyOverdueLabel'),
    overdueColumn: document.getElementById('fifoOverdueColumn'),
  };

  const state = {
    data: null,
    invoices: [],
    loading: false,
    tab: 'invoices',
    page: 1,
    defaultThreshold: Number(els.threshold?.value || 30),
    filters: {
      search: '',
      groups: [],
      status: '',
      bucket: '',
      onlyOverdue: false,
    },
  };

  let searchTimer = null;

  function money(value) {
    return App.money(value);
  }

  function statusBadge(status) {
    return status === 'partial'
      ? '<span class="badge badge-warning">Kısmi Ödenmiş</span>'
      : '<span class="badge badge-success">Tamamen Açık</span>';
  }

  function daysClass(invoice) {
    if (invoice.overdue) return 'days-danger';
    if (invoice.days > 14) return 'days-warning';
    return 'days-success';
  }

  function emptyState(colspan, message) {
    return `<tr><td colspan="${colspan}" class="empty-state">${App.escapeHtml(message)}</td></tr>`;
  }

  function invoiceKey(invoice) {
    return `${invoice.cariKod}\u0000${invoice.belgeNo}`;
  }

  function filteredInvoices({ ignoreBucket = false } = {}) {
    if (!state.data) return [];
    const needle = state.filters.search.toLocaleLowerCase('tr');
    const rows = state.invoices.filter((invoice) => {
      if (state.filters.groups.length && !state.filters.groups.includes(invoice.groupCode)) return false;
      if (state.filters.status && invoice.status !== state.filters.status) return false;
      if (!ignoreBucket && state.filters.bucket && invoice.bucket !== state.filters.bucket) return false;
      if (state.filters.onlyOverdue && !invoice.overdue) return false;
      if (!needle) return true;
      const haystack = [
        invoice.cariKod,
        invoice.cariIsim,
        invoice.temsilci,
        invoice.tahsildarKod,
        invoice.belgeNo,
        invoice.groupCode,
        invoice.groupName,
      ].join(' ').toLocaleLowerCase('tr');
      return haystack.includes(needle);
    });

    return rows.sort((a, b) =>
      a.date.localeCompare(b.date)
      || a.cariIsim.localeCompare(b.cariIsim, 'tr')
      || String(a.belgeNo).localeCompare(String(b.belgeNo), 'tr')
      || a.groupCode.localeCompare(b.groupCode, 'tr'));
  }

  function emptyBucketMap() {
    return Object.fromEntries((state.data?.bucketsMeta || []).map((bucket) => [bucket.key, 0]));
  }

  function filteredGroups(invoiceRows = filteredInvoices()) {
    const rows = invoiceRows;
    const map = new Map();
    for (const invoice of rows) {
      let group = map.get(invoice.groupCode);
      if (!group) {
        group = {
          groupCode: invoice.groupCode,
          groupName: invoice.groupName,
          totalDebt: 0,
          openTotal: 0,
          partialTotal: 0,
          overdue: 0,
          invoiceKeys: new Set(),
          customerKeys: new Set(),
          buckets: emptyBucketMap(),
        };
        map.set(invoice.groupCode, group);
      }
      const amount = Number(invoice.remaining || 0);
      group.totalDebt += amount;
      if (invoice.status === 'partial') group.partialTotal += amount;
      else group.openTotal += amount;
      if (invoice.overdue) group.overdue += amount;
      group.buckets[invoice.bucket] += amount;
      group.invoiceKeys.add(invoiceKey(invoice));
      group.customerKeys.add(invoice.cariKod);
    }
    return [...map.values()]
      .map((group) => ({
        ...group,
        invoiceCount: group.invoiceKeys.size,
        customerCount: group.customerKeys.size,
      }))
      .sort((a, b) => b.totalDebt - a.totalDebt || a.groupCode.localeCompare(b.groupCode, 'tr'));
  }

  function filteredCustomers(invoiceRows = filteredInvoices()) {
    const rows = invoiceRows;
    const map = new Map();
    for (const invoice of rows) {
      let customer = map.get(invoice.cariKod);
      if (!customer) {
        customer = {
          cariKod: invoice.cariKod,
          cariIsim: invoice.cariIsim,
          temsilci: invoice.temsilci,
          totalDebt: 0,
          openTotal: 0,
          partialTotal: 0,
          overdue: 0,
          oldestDays: 0,
          oldestDate: null,
          invoiceKeys: new Set(),
          groupKeys: new Set(),
          buckets: emptyBucketMap(),
        };
        map.set(invoice.cariKod, customer);
      }
      const amount = Number(invoice.remaining || 0);
      customer.totalDebt += amount;
      if (invoice.status === 'partial') customer.partialTotal += amount;
      else customer.openTotal += amount;
      if (invoice.overdue) customer.overdue += amount;
      if (invoice.days > customer.oldestDays || customer.oldestDate === null) {
        customer.oldestDays = invoice.days;
        customer.oldestDate = invoice.date;
      }
      customer.buckets[invoice.bucket] += amount;
      customer.invoiceKeys.add(invoiceKey(invoice));
      customer.groupKeys.add(invoice.groupCode);
    }
    return [...map.values()]
      .map((customer) => ({
        ...customer,
        invoiceCount: customer.invoiceKeys.size,
        groupCount: customer.groupKeys.size,
      }))
      .sort((a, b) => b.overdue - a.overdue
        || b.totalDebt - a.totalDebt
        || a.cariIsim.localeCompare(b.cariIsim, 'tr'));
  }

  function summarizeInvoices(rows) {
    const buckets = emptyBucketMap();
    const invoiceKeys = new Set();
    const openInvoiceKeys = new Set();
    const partialInvoiceKeys = new Set();
    const overdueInvoiceKeys = new Set();
    const customerKeys = new Set();
    const overdueCustomerKeys = new Set();
    let totalDebt = 0;
    let openTotal = 0;
    let partialTotal = 0;
    let overdue = 0;

    for (const invoice of rows) {
      const amount = Number(invoice.remaining || 0);
      const key = invoiceKey(invoice);
      invoiceKeys.add(key);
      customerKeys.add(invoice.cariKod);
      if (invoice.status === 'partial') {
        partialTotal += amount;
        partialInvoiceKeys.add(key);
      } else {
        openTotal += amount;
        openInvoiceKeys.add(key);
      }
      if (invoice.overdue) {
        overdue += amount;
        overdueInvoiceKeys.add(key);
        overdueCustomerKeys.add(invoice.cariKod);
      }
      buckets[invoice.bucket] += amount;
      totalDebt += amount;
    }

    return {
      debtorCount: customerKeys.size,
      overdueCustomerCount: overdueCustomerKeys.size,
      invoiceCount: invoiceKeys.size,
      openInvoiceCount: openInvoiceKeys.size,
      partialInvoiceCount: partialInvoiceKeys.size,
      overdueInvoiceCount: overdueInvoiceKeys.size,
      totalDebt,
      openTotal,
      partialTotal,
      overdue,
      overdueRatio: totalDebt > 0 ? (overdue / totalDebt) * 100 : 0,
      buckets,
    };
  }

  function filteredTahsildar(invoiceRows = filteredInvoices()) {
    const rows = invoiceRows;
    const map = new Map();
    for (const invoice of rows) {
      const tahsildarKod = String(invoice.tahsildarKod || '').trim() || '(Atanmamış)';
      let tahsildar = map.get(tahsildarKod);
      if (!tahsildar) {
        tahsildar = {
          tahsildarKod,
          totalDebt: 0,
          openTotal: 0,
          partialTotal: 0,
          overdue: 0,
          invoiceKeys: new Set(),
          customerKeys: new Set(),
          buckets: emptyBucketMap(),
        };
        map.set(tahsildarKod, tahsildar);
      }
      const amount = Number(invoice.remaining || 0);
      tahsildar.totalDebt += amount;
      if (invoice.status === 'partial') tahsildar.partialTotal += amount;
      else tahsildar.openTotal += amount;
      if (invoice.overdue) tahsildar.overdue += amount;
      tahsildar.buckets[invoice.bucket] += amount;
      tahsildar.invoiceKeys.add(invoiceKey(invoice));
      tahsildar.customerKeys.add(invoice.cariKod);
    }
    return [...map.values()]
      .map((tahsildar) => ({
        ...tahsildar,
        invoiceCount: tahsildar.invoiceKeys.size,
        customerCount: tahsildar.customerKeys.size,
      }))
      .sort((a, b) => b.totalDebt - a.totalDebt
        || a.tahsildarKod.localeCompare(b.tahsildarKod, 'tr'));
  }

  function renderKpis() {
    const summary = summarizeInvoices(filteredInvoices({ ignoreBucket: true }));
    document.getElementById('fifoKpiTotal').textContent = App.money(summary.totalDebt, true);
    document.getElementById('fifoKpiOverdue').textContent = App.money(summary.overdue, true);
    document.getElementById('fifoKpiOverdueCustomers').textContent = App.number(summary.overdueCustomerCount);
    document.getElementById('fifoKpiOpen').textContent = App.money(summary.openTotal, true);
    document.getElementById('fifoKpiPartial').textContent = App.money(summary.partialTotal, true);

    document.getElementById('fifoKpiTotalSub').textContent =
      `${App.number(summary.debtorCount)} cari · ${App.number(summary.invoiceCount)} fatura`;
    document.getElementById('fifoKpiOverdueSub').textContent =
      summary.totalDebt > 0
        ? `Toplam borcun %${Number(summary.overdueRatio || 0).toFixed(1)}'i · ${App.number(summary.overdueInvoiceCount)} fatura`
        : '—';
    document.getElementById('fifoKpiCustomerSub').textContent =
      `${App.number(summary.debtorCount)} cari içinde`;
    document.getElementById('fifoKpiOpenSub').textContent =
      `${App.number(summary.openInvoiceCount)} fatura · hiç ödeme yok`;
    document.getElementById('fifoKpiPartialSub').textContent =
      `${App.number(summary.partialInvoiceCount)} fatura · kısmi ödeme var`;
  }

  function renderBucketChips() {
    if (!state.data) return;
    const summary = summarizeInvoices(filteredInvoices({ ignoreBucket: true }));
    const chips = [
      `<button type="button" class="bucket-chip${state.filters.bucket ? '' : ' active'}" data-bucket="">
        <span>Tümü</span>
        <strong>${money(summary.totalDebt)}</strong>
      </button>`,
      ...state.data.bucketsMeta.map((bucket) => `
        <button type="button" class="bucket-chip${bucket.overdue ? ' bucket-danger' : ''}${state.filters.bucket === bucket.key ? ' active' : ''}" data-bucket="${App.escapeHtml(bucket.key)}">
          <span>${App.escapeHtml(bucket.label)} Gün</span>
          <strong>${money(summary.buckets[bucket.key])}</strong>
        </button>
      `),
    ];
    els.bucketRow.innerHTML = chips.join('');
  }

  function renderMeta() {
    if (!state.data) return;
    const data = state.data;
    const bucketLabels = data.bucketsMeta.map((bucket) => bucket.label).join(' · ');
    const groupSource = data.groupFallbackDatabase
      ? ` · Eksik gruplar: ${data.groupFallbackDatabase}`
      : '';
    const carryOverYears = (data.carryOver?.databases || [])
      .map((database) => String(database).match(/(\d{4})$/)?.[1])
      .filter(Boolean)
      .join('/');
    const carryOverSource = data.carryOver?.keys
      ? ` · 01.01 devir${carryOverYears ? ` (${carryOverYears})` : ''}: `
        + `${data.carryOver.exact} fatura, ${data.carryOver.customer} cari, ${data.carryOver.fallback} varsayılan`
      : '';
    els.meta.textContent =
      `Veritabanı: ${data.database} · Şube: ${data.branch}${groupSource}${carryOverSource} · Rapor tarihi: ${App.formatDate(data.asOf)} · `
      + `Eşik: ${data.threshold}+ gün · Kovalar: ${bucketLabels} · `
      + `${App.number(data.movementCount)} hareket / ${App.number(data.customerCount)} cari · `
      + `Son hesaplama: ${App.formatDateTime(data.generatedAt)}`;

    els.overdueLabel.textContent = `${data.threshold}+ Gün Gecikmiş`;
    els.overdueCustomerLabel.textContent = `${data.threshold}+ Borçlu Cari`;
    els.onlyOverdueLabel.textContent = `Yalnızca ${data.threshold}+ gecikmiş`;
    els.overdueColumn.textContent = `${data.threshold}+ Gecikmiş`;

    if (els.export) {
      const params = new URLSearchParams();
      params.set('asOf', data.asOf);
      params.set('threshold', String(data.threshold));
      if (state.filters.groups.length) params.set('groups', state.filters.groups.join(','));
      if (state.filters.status) params.set('status', state.filters.status);
      if (state.filters.search) params.set('search', state.filters.search);
      if (state.filters.bucket) params.set('bucket', state.filters.bucket);
      if (state.filters.onlyOverdue) params.set('overdueOnly', '1');
      els.export.href = `/api/aging-fifo/export.xlsx?${params.toString()}`;
    }
  }

  function groupSelectionLabel(groups) {
    if (!groups.length) return 'Tümü';
    if (groups.length === 1) {
      const group = state.data?.groups.find((item) => item.groupCode === groups[0]);
      return group
        ? `${group.groupCode} · ${group.groupName || ''}`
        : groups[0];
    }
    return `${groups.length} grup seçili`;
  }

  function populateGroupFilter() {
    if (!state.data) return;
    const groups = [...state.data.groups]
      .sort((a, b) => a.groupCode.localeCompare(b.groupCode, 'tr'));
    const valid = new Set(groups.map((group) => group.groupCode));
    state.filters.groups = state.filters.groups.filter((code) => valid.has(code));
    const selected = new Set(state.filters.groups);
    const allChecked = selected.size === 0;

    els.groupOptions.innerHTML = [
      `<label class="multi-select-option multi-select-all">
        <input type="checkbox" data-group-all${allChecked ? ' checked' : ''}>
        <span>Tümü</span>
      </label>`,
      ...groups.map((group) => `
        <label class="multi-select-option">
          <input type="checkbox" data-group="${App.escapeHtml(group.groupCode)}"${selected.has(group.groupCode) ? ' checked' : ''}>
          <span>${App.escapeHtml(group.groupCode)} · ${App.escapeHtml(group.groupName || '')}</span>
        </label>
      `),
    ].join('');
    els.groupSelection.textContent = groupSelectionLabel(state.filters.groups);
  }

  function renderInvoiceTable() {
    const rows = filteredInvoices();
    const totalRemaining = rows.reduce((sum, row) => sum + Number(row.remaining || 0), 0);
    const totalOverdue = rows.reduce((sum, row) => sum + (row.overdue ? Number(row.remaining || 0) : 0), 0);
    const uniqueInvoices = new Set(rows.map(invoiceKey)).size;
    const invoiceAmounts = new Map();
    const paidAmounts = new Map();
    for (const row of rows) {
      const key = invoiceKey(row);
      if (!invoiceAmounts.has(key)) invoiceAmounts.set(key, Number(row.invoiceAmount || 0));
      if (!paidAmounts.has(key)) paidAmounts.set(key, Number(row.paid || 0));
    }
    const totalInvoiceAmount = [...invoiceAmounts.values()].reduce((sum, value) => sum + value, 0);
    const totalPaid = [...paidAmounts.values()].reduce((sum, value) => sum + value, 0);
    const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    state.page = Math.min(Math.max(1, state.page), pageCount);
    const start = (state.page - 1) * PAGE_SIZE;
    const pageRows = rows.slice(start, start + PAGE_SIZE);

    els.invoiceCount.textContent = `${App.number(rows.length)} fatura-grup satırı`;
    els.invoiceSummary.textContent = rows.length
      ? ` · ${App.number(uniqueInvoices)} fatura · ${App.money(totalRemaining, true)} kalan · ${App.money(totalOverdue, true)} eşik üstü`
      : '';
    els.pageInfo.textContent = `${state.page}. sayfa / ${pageCount} · ${App.number(rows.length)} satır`;
    els.prev.disabled = state.page <= 1;
    els.next.disabled = state.page >= pageCount;

    if (!rows.length) {
      els.invoiceBody.innerHTML = emptyState(11, 'Filtrelere uyan fatura bulunamadı.');
      els.invoiceFoot.innerHTML = '';
      return;
    }

    els.invoiceFoot.innerHTML = `
      <td>TOPLAM</td>
      <td>${App.number(uniqueInvoices)} fatura</td>
      <td></td>
      <td></td>
      <td></td>
      <td class="num money">${App.money(totalInvoiceAmount)}</td>
      <td class="num money">${App.money(totalPaid)}</td>
      <td class="num money">${App.money(totalRemaining)}</td>
      <td></td>
      <td></td>
      <td class="num money money-danger">${App.money(totalOverdue)}</td>
    `;

    els.invoiceBody.innerHTML = pageRows.map((invoice) => {
      const shareNote = invoice.invoiceGroupCount > 1
        ? `<span class="fifo-share-note">Fatura kalanı: ${App.money(invoice.invoiceRemaining)}</span>`
        : '';
      return `
        <tr>
          <td>
            <div class="cari-cell">
              <strong>${App.escapeHtml(invoice.cariIsim)}</strong>
              <span>${App.escapeHtml(invoice.cariKod)}${invoice.temsilci ? ` · ${App.escapeHtml(invoice.temsilci)}` : ''}</span>
            </div>
          </td>
          <td>
            <div class="cari-cell">
              <strong>${App.escapeHtml(invoice.groupCode)}</strong>
              <span>${App.escapeHtml(invoice.groupName || '')}</span>
            </div>
          </td>
          <td>${App.formatDate(invoice.date)}</td>
          <td>${App.escapeHtml(invoice.belgeNo || '—')}</td>
          <td>${statusBadge(invoice.status)}</td>
          <td class="num money">${App.money(invoice.invoiceAmount)}</td>
          <td class="num money">${App.money(invoice.paid)}</td>
          <td class="num money">${App.money(invoice.remaining)}${shareNote}</td>
          <td class="num"><span class="days-pill ${daysClass(invoice)}">${invoice.days} gün</span></td>
          <td>${App.escapeHtml(invoice.bucketLabel)}</td>
          <td class="num money ${invoice.overdue ? 'money-danger' : 'money-muted'}">${invoice.overdue ? App.money(invoice.remaining) : '—'}</td>
        </tr>
      `;
    }).join('');
  }

  function renderGroupTable() {
    const buckets = state.data?.bucketsMeta || [];
    els.groupHead.innerHTML = [
      '<th>Grup</th>',
      '<th class="num">Açık Fatura</th>',
      '<th class="num">Kısmi Kalan</th>',
      '<th class="num">Toplam Kalan</th>',
      `<th class="num">${App.escapeHtml(String(state.data?.threshold || ''))}+ Gecikmiş</th>`,
      '<th class="num">Fatura</th>',
      '<th class="num">Cari</th>',
      ...buckets.map((bucket) => `<th class="num">${App.escapeHtml(bucket.label)}</th>`),
    ].join('');

    const invoiceRows = filteredInvoices();
    const rows = filteredGroups(invoiceRows);
    const summary = summarizeInvoices(invoiceRows);
    els.groupCount.textContent = `${App.number(rows.length)} stok grubu`;
    els.groupSummary.textContent = rows.length
      ? ` · ${App.money(summary.totalDebt, true)} kalan · ${App.money(summary.overdue, true)} eşik üstü`
      : '';

    const colspan = 7 + buckets.length;
    if (!rows.length) {
      els.groupBody.innerHTML = emptyState(colspan, 'Filtrelere uyan stok grubu bulunamadı.');
      els.groupFoot.innerHTML = '';
      return;
    }

    els.groupFoot.innerHTML = `
      <td>TOPLAM</td>
      <td class="num money">${App.money(summary.openTotal)}</td>
      <td class="num money">${App.money(summary.partialTotal)}</td>
      <td class="num money">${App.money(summary.totalDebt)}</td>
      <td class="num money ${summary.overdue > 0 ? 'money-danger' : 'money-muted'}">${summary.overdue > 0 ? App.money(summary.overdue) : '—'}</td>
      <td class="num">${App.number(summary.invoiceCount)}</td>
      <td class="num">${App.number(summary.debtorCount)}</td>
      ${buckets.map((bucket) => `<td class="num money ${bucket.overdue && summary.buckets[bucket.key] > 0 ? 'money-danger' : ''}">${App.money(summary.buckets[bucket.key])}</td>`).join('')}
    `;

    els.groupBody.innerHTML = rows.map((group) => `
      <tr class="clickable-row" data-fifo-group="${App.escapeHtml(group.groupCode)}">
        <td>
          <div class="cari-cell">
            <strong>${App.escapeHtml(group.groupCode)}</strong>
            <span>${App.escapeHtml(group.groupName || '')}</span>
          </div>
        </td>
        <td class="num money">${App.money(group.openTotal)}</td>
        <td class="num money">${App.money(group.partialTotal)}</td>
        <td class="num money">${App.money(group.totalDebt)}</td>
        <td class="num money ${group.overdue > 0 ? 'money-danger' : 'money-muted'}">${group.overdue > 0 ? App.money(group.overdue) : '—'}</td>
        <td class="num">${App.number(group.invoiceCount)}</td>
        <td class="num">${App.number(group.customerCount)}</td>
        ${buckets.map((bucket) => `<td class="num money ${bucket.overdue && group.buckets[bucket.key] > 0 ? 'money-danger' : ''}">${App.money(group.buckets[bucket.key])}</td>`).join('')}
      </tr>
    `).join('');
  }

  function renderCustomerTable() {
    const buckets = state.data?.bucketsMeta || [];
    els.customerHead.innerHTML = [
      '<th>Cari</th>',
      '<th>Temsilci</th>',
      '<th class="num">Açık Fatura</th>',
      '<th class="num">Kısmi Kalan</th>',
      '<th class="num">Toplam Kalan</th>',
      `<th class="num">${App.escapeHtml(String(state.data?.threshold || ''))}+ Gecikmiş</th>`,
      '<th class="num">En Yaşlı</th>',
      '<th class="num">Fatura</th>',
      '<th class="num">Grup</th>',
      ...buckets.map((bucket) => `<th class="num">${App.escapeHtml(bucket.label)}</th>`),
    ].join('');

    const invoiceRows = filteredInvoices();
    const rows = filteredCustomers(invoiceRows);
    const summary = summarizeInvoices(invoiceRows);
    const groupCount = new Set(invoiceRows.map((row) => row.groupCode)).size;
    els.customerCount.textContent = `${App.number(rows.length)} cari`;
    els.customerSummary.textContent = rows.length
      ? ` · ${App.money(summary.totalDebt, true)} kalan · ${App.money(summary.overdue, true)} eşik üstü`
      : '';

    const colspan = 9 + buckets.length;
    if (!rows.length) {
      els.customerBody.innerHTML = emptyState(colspan, 'Filtrelere uyan cari bulunamadı.');
      els.customerFoot.innerHTML = '';
      return;
    }

    els.customerFoot.innerHTML = `
      <td>TOPLAM</td>
      <td>${App.number(summary.debtorCount)} cari</td>
      <td class="num money">${App.money(summary.openTotal)}</td>
      <td class="num money">${App.money(summary.partialTotal)}</td>
      <td class="num money">${App.money(summary.totalDebt)}</td>
      <td class="num money ${summary.overdue > 0 ? 'money-danger' : 'money-muted'}">${summary.overdue > 0 ? App.money(summary.overdue) : '—'}</td>
      <td>—</td>
      <td class="num">${App.number(summary.invoiceCount)}</td>
      <td class="num">${App.number(groupCount)}</td>
      ${buckets.map((bucket) => `<td class="num money ${bucket.overdue && summary.buckets[bucket.key] > 0 ? 'money-danger' : ''}">${App.money(summary.buckets[bucket.key])}</td>`).join('')}
    `;

    els.customerBody.innerHTML = rows.map((customer) => `
      <tr class="clickable-row" data-fifo-customer="${App.escapeHtml(customer.cariKod)}">
        <td>
          <div class="cari-cell">
            <strong>${App.escapeHtml(customer.cariIsim)}</strong>
            <span>${App.escapeHtml(customer.cariKod)}</span>
          </div>
        </td>
        <td class="rep-cell">${customer.temsilci ? App.escapeHtml(customer.temsilci) : '<span class="muted">Atanmamış</span>'}</td>
        <td class="num money">${App.money(customer.openTotal)}</td>
        <td class="num money">${App.money(customer.partialTotal)}</td>
        <td class="num money">${App.money(customer.totalDebt)}</td>
        <td class="num money ${customer.overdue > 0 ? 'money-danger' : 'money-muted'}">${customer.overdue > 0 ? App.money(customer.overdue) : '—'}</td>
        <td class="num"><span class="days-pill ${customer.overdue > 0 ? 'days-danger' : (customer.oldestDays > 14 ? 'days-warning' : 'days-success')}">${customer.oldestDays} gün</span></td>
        <td class="num">${App.number(customer.invoiceCount)}</td>
        <td class="num">${App.number(customer.groupCount)}</td>
        ${buckets.map((bucket) => `<td class="num money ${bucket.overdue && customer.buckets[bucket.key] > 0 ? 'money-danger' : ''}">${App.money(customer.buckets[bucket.key])}</td>`).join('')}
      </tr>
    `).join('');
  }

  function renderTahsildarTable() {
    const buckets = state.data?.bucketsMeta || [];
    els.tahsildarHead.innerHTML = [
      '<th>Tahsildar</th>',
      '<th class="num">Açık Fatura</th>',
      '<th class="num">Kısmi Kalan</th>',
      '<th class="num">Toplam Kalan</th>',
      `<th class="num">${App.escapeHtml(String(state.data?.threshold || ''))}+ Gecikmiş</th>`,
      '<th class="num">Fatura</th>',
      '<th class="num">Cari</th>',
      ...buckets.map((bucket) => `<th class="num">${App.escapeHtml(bucket.label)}</th>`),
    ].join('');

    const invoiceRows = filteredInvoices();
    const rows = filteredTahsildar(invoiceRows);
    const summary = summarizeInvoices(invoiceRows);
    els.tahsildarCount.textContent = `${App.number(rows.length)} tahsildar`;
    els.tahsildarSummary.textContent = rows.length
      ? ` · ${App.money(summary.totalDebt, true)} kalan · ${App.money(summary.overdue, true)} eşik üstü`
      : '';

    const colspan = 7 + buckets.length;
    if (!rows.length) {
      els.tahsildarBody.innerHTML = emptyState(colspan, 'Tahsildar özeti bulunamadı.');
      els.tahsildarFoot.innerHTML = '';
      return;
    }

    els.tahsildarFoot.innerHTML = `
      <td>TOPLAM</td>
      <td class="num money">${App.money(summary.openTotal)}</td>
      <td class="num money">${App.money(summary.partialTotal)}</td>
      <td class="num money">${App.money(summary.totalDebt)}</td>
      <td class="num money ${summary.overdue > 0 ? 'money-danger' : 'money-muted'}">${summary.overdue > 0 ? App.money(summary.overdue) : '—'}</td>
      <td class="num">${App.number(summary.invoiceCount)}</td>
      <td class="num">${App.number(summary.debtorCount)}</td>
      ${buckets.map((bucket) => `<td class="num money ${bucket.overdue && summary.buckets[bucket.key] > 0 ? 'money-danger' : ''}">${App.money(summary.buckets[bucket.key])}</td>`).join('')}
    `;

    els.tahsildarBody.innerHTML = rows.map((tahsildar) => `
      <tr>
        <td>
          <div class="cari-cell">
            <strong>${App.escapeHtml(tahsildar.tahsildarKod)}</strong>
          </div>
        </td>
        <td class="num money">${App.money(tahsildar.openTotal)}</td>
        <td class="num money">${App.money(tahsildar.partialTotal)}</td>
        <td class="num money">${App.money(tahsildar.totalDebt)}</td>
        <td class="num money ${tahsildar.overdue > 0 ? 'money-danger' : 'money-muted'}">${tahsildar.overdue > 0 ? App.money(tahsildar.overdue) : '—'}</td>
        <td class="num">${App.number(tahsildar.invoiceCount)}</td>
        <td class="num">${App.number(tahsildar.customerCount)}</td>
        ${buckets.map((bucket) => `<td class="num money ${bucket.overdue && tahsildar.buckets[bucket.key] > 0 ? 'money-danger' : ''}">${App.money(tahsildar.buckets[bucket.key])}</td>`).join('')}
      </tr>
    `).join('');
  }

  function renderAll() {
    if (!state.data) return;
    populateGroupFilter();
    renderKpis();
    renderBucketChips();
    renderMeta();
    renderInvoiceTable();
    renderGroupTable();
    renderCustomerTable();
    renderTahsildarTable();
  }

  function switchTab(tab) {
    state.tab = tab;
    document.querySelectorAll('[data-fifo-tab]').forEach((button) => {
      button.classList.toggle('active', button.dataset.fifoTab === tab);
    });
    document.querySelectorAll('[data-fifo-panel]').forEach((panel) => {
      panel.classList.toggle('hidden', panel.dataset.fifoPanel !== tab);
    });
  }

  function setLoading(loading) {
    state.loading = loading;
    if (els.refresh) els.refresh.disabled = loading;
  }

  async function loadFifo(force = false) {
    if (state.loading) return;
    setLoading(true);
    const asOf = els.asOf.value;
    const threshold = els.threshold.value;
    const params = new URLSearchParams();
    if (asOf) params.set('asOf', asOf);
    if (threshold) params.set('threshold', threshold);

    try {
      let data;
      if (force) {
        data = await App.api('/api/aging-fifo/refresh', {
          method: 'POST',
          body: { asOf, threshold: Number(threshold) },
        });
      } else {
        data = await App.api(`/api/aging-fifo?${params.toString()}`);
      }
      state.data = data;
      state.invoices = data.customers.flatMap((customer) => customer.invoices || []);
      state.page = 1;
      if (state.filters.bucket && !data.bucketsMeta.some((bucket) => bucket.key === state.filters.bucket)) {
        state.filters.bucket = '';
      }
      const availableGroups = new Set(data.groups.map((group) => group.groupCode));
      state.filters.groups = state.filters.groups.filter((code) => availableGroups.has(code));
      renderAll();
      if (force) App.toast('Stok gruplu yaşlandırma verileri yenilendi.', 'success');
    } catch (error) {
      els.meta.textContent = `Veriler yüklenemedi: ${error.message}`;
      els.invoiceBody.innerHTML = emptyState(11, error.message);
      App.toast(error.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  function resetFilters() {
    state.filters = {
      search: '',
      groups: [],
      status: '',
      bucket: '',
      onlyOverdue: false,
    };
    els.search.value = '';
    els.groupFilter.open = false;
    els.status.value = '';
    els.onlyOverdue.checked = false;
    els.threshold.value = String(state.defaultThreshold);
    state.page = 1;
    loadFifo(false);
  }

  function applyClientFilters() {
    state.filters.search = els.search.value.trim();
    state.filters.status = els.status.value;
    state.filters.onlyOverdue = els.onlyOverdue.checked;
    state.page = 1;
    renderAll();
  }

  els.bucketRow.addEventListener('click', (event) => {
    const button = event.target.closest('[data-bucket]');
    if (!button) return;
    state.filters.bucket = button.dataset.bucket || '';
    state.page = 1;
    renderAll();
  });

  els.groupBody.addEventListener('click', (event) => {
    const row = event.target.closest('[data-fifo-group]');
    if (!row) return;
    state.filters.groups = row.dataset.fifoGroup ? [row.dataset.fifoGroup] : [];
    state.filters.bucket = '';
    state.page = 1;
    els.groupFilter.open = false;
    switchTab('invoices');
    renderAll();
  });

  els.customerBody.addEventListener('click', (event) => {
    const row = event.target.closest('[data-fifo-customer]');
    if (!row) return;
    state.filters.search = row.dataset.fifoCustomer;
    state.filters.bucket = '';
    state.page = 1;
    els.search.value = state.filters.search;
    switchTab('invoices');
    renderAll();
  });

  els.groupOptions.addEventListener('change', (event) => {
    const all = event.target.closest('[data-group-all]');
    const item = event.target.closest('[data-group]');
    if (all) {
      if (!event.target.checked) {
        event.target.checked = true;
        return;
      }
      state.filters.groups = [];
    } else if (item) {
      const code = item.dataset.group;
      if (item.checked) {
        if (!state.filters.groups.includes(code)) state.filters.groups.push(code);
      } else {
        state.filters.groups = state.filters.groups.filter((value) => value !== code);
      }
    }
    state.page = 1;
    renderAll();
  });

  document.addEventListener('click', (event) => {
    if (els.groupFilter && !els.groupFilter.contains(event.target)) {
      els.groupFilter.open = false;
    }
  });

  els.status.addEventListener('change', applyClientFilters);
  els.onlyOverdue.addEventListener('change', applyClientFilters);
  els.search.addEventListener('input', () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(applyClientFilters, 220);
  });

  els.asOf.addEventListener('change', () => {
    state.filters.bucket = '';
    state.page = 1;
    loadFifo(false);
  });

  els.threshold.addEventListener('change', () => {
    const parsed = Number(els.threshold.value);
    const value = Number.isFinite(parsed)
      ? Math.min(3650, Math.max(1, Math.trunc(parsed)))
      : state.defaultThreshold;
    els.threshold.value = String(value);
    state.filters.bucket = '';
    state.page = 1;
    loadFifo(false);
  });

  els.prev.addEventListener('click', () => {
    if (state.page <= 1) return;
    state.page -= 1;
    renderInvoiceTable();
  });

  els.next.addEventListener('click', () => {
    const total = filteredInvoices().length;
    if (state.page >= Math.ceil(total / PAGE_SIZE)) return;
    state.page += 1;
    renderInvoiceTable();
  });

  document.querySelectorAll('[data-fifo-tab]').forEach((button) => {
    button.addEventListener('click', () => switchTab(button.dataset.fifoTab));
  });

  els.refresh.addEventListener('click', () => loadFifo(true));
  els.reset.addEventListener('click', resetFilters);

  loadFifo(false);
})();
