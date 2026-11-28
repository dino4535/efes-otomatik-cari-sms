'use strict';

(function () {
  const page = document.querySelector('.page-head[data-today]');
  if (!page) return;

  const today = page.dataset.today;
  const el = (id) => document.getElementById(id);
  const els = {
    refresh: el('revRefresh'),
    export: el('revExport'),
    year: el('revYear'),
    search: el('revSearch'),
    rep: el('revRep'),
    reset: el('revReset'),
    includeDevir: el('revIncludeDevir'),
    includeDiscount: el('revIncludeDiscount'),
    includeInvestment: el('revIncludeInvestment'),
    includeContribution: el('revIncludeContribution'),
    includeReturn: el('revIncludeReturn'),
    meta: el('revMeta'),
    tableCount: el('revTableCount'),
    tableSummary: el('revTableSummary'),
    body: el('revBody'),
    prev: el('revPrev'),
    next: el('revNext'),
    pageInfo: el('revPageInfo'),
    monthGroupYear: el('revMonthGroupYear'),
    kpiDealers: el('revKpiDealers'),
    kpiDealersSub: el('revKpiDealersSub'),
    kpiCiro: el('revKpiCiro'),
    kpiCiroSub: el('revKpiCiroSub'),
    kpiTahsilat: el('revKpiTahsilat'),
    kpiTahsilatSub: el('revKpiTahsilatSub'),
    kpiRate: el('revKpiRate'),
    kpiRateSub: el('revKpiRateSub'),
    kpiDebt: el('revKpiDebt'),
    kpiDebtSub: el('revKpiDebtSub'),
    kpiOverdue: el('revKpiOverdue'),
    kpiOverdueSub: el('revKpiOverdueSub'),
  };

  const state = {
    data: null,
    loading: false,
    page: 1,
    pageSize: 50,
    filters: { search: '', rep: '' },
  };

  const numberFormat = new Intl.NumberFormat('tr-TR');
  const percentFormat = new Intl.NumberFormat('tr-TR', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const dayFormat = new Intl.NumberFormat('tr-TR', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });

  function money(value) {
    return App.money(value);
  }

  function count(value) {
    return numberFormat.format(Number(value || 0));
  }

  function percent(value) {
    if (value === null || value === undefined) return '—';
    return `${percentFormat.format(Number(value))}%`;
  }

  function days(value) {
    if (value === null || value === undefined) return '—';
    return `${dayFormat.format(Number(value))} gün`;
  }

  function repLabel(dealer) {
    if (!dealer.temsilciKod) return '<span class="badge badge-muted">Atanmamış</span>';
    return App.escapeHtml(dealer.temsilci || dealer.temsilciKod);
  }

  function filteredDealers() {
    if (!state.data) return [];
    const needle = state.filters.search.toLocaleLowerCase('tr');
    return state.data.dealers.filter((dealer) => {
      if (state.filters.rep === '__none__' && dealer.temsilciKod) return false;
      if (state.filters.rep && state.filters.rep !== '__none__' && dealer.temsilciKod !== state.filters.rep) {
        return false;
      }
      if (!needle) return true;
      const haystack = [
        dealer.cariKod,
        dealer.cariIsim,
        dealer.temsilci,
        dealer.temsilciAdi,
      ].join(' ').toLocaleLowerCase('tr');
      return haystack.includes(needle);
    });
  }

  function populateRepFilter() {
    if (!state.data || !els.rep) return;
    const selected = state.filters.rep;
    const reps = new Map();
    for (const dealer of state.data.dealers) {
      if (!dealer.temsilciKod) continue;
      reps.set(dealer.temsilciKod, dealer.temsilci || dealer.temsilciKod);
    }
    const options = [...reps.entries()]
      .sort((a, b) => a[1].localeCompare(b[1], 'tr'));
    const hasUnassigned = state.data.dealers.some((dealer) => !dealer.temsilciKod);
    els.rep.innerHTML = [
      '<option value="">Tümü</option>',
      ...options.map(([code, label]) => `<option value="${App.escapeHtml(code)}">${App.escapeHtml(label)}</option>`),
      ...(hasUnassigned ? ['<option value="__none__">Atanmamış</option>'] : []),
    ].join('');
    els.rep.value = selected && [...els.rep.options].some((option) => option.value === selected)
      ? selected
      : '';
    state.filters.rep = els.rep.value;
  }

  function renderKpis() {
    if (!state.data) return;
    const summary = state.data.summary;
    els.kpiDealers.textContent = count(summary.dealerCount);
    els.kpiDealersSub.textContent = `${state.data.year} yılı · ${state.data.asOf === state.data.endDate ? 'yıl sonu' : 'bugün itibarıyla'}`;
    els.kpiCiro.textContent = money(summary.ciro);
    const lastActiveMonth = [...state.data.months].reverse().find((month) => month.active);
    els.kpiCiroSub.textContent = `Ocak - ${lastActiveMonth?.label || 'Aralık'} ${state.data.year}`;
    els.kpiTahsilat.textContent = money(summary.tahsilat);
    els.kpiTahsilatSub.textContent = `Tahsilat oranı ${percent(summary.collectionRate)}`;
    els.kpiRate.textContent = percent(summary.collectionRate);
    els.kpiRateSub.textContent = `Ort. tahsilat ${days(summary.avgCollectionDays)}`;
    els.kpiDebt.textContent = money(summary.totalDebt);
    els.kpiDebtSub.textContent = `Ciroya göre ${summary.ciro > 0 ? `%${percentFormat.format((summary.totalDebt / summary.ciro) * 100)}` : '—'}`;
    els.kpiOverdue.textContent = money(summary.overdue30);
    els.kpiOverdueSub.textContent = state.data.asOf === state.data.endDate
      ? 'Yıl sonu itibarıyla'
      : 'Bugün itibarıyla';
  }

  function monthlyCell(value, active) {
    if (!active || Number(value || 0) === 0) {
      return '<td class="num money money-muted">—</td>';
    }
    const className = Number(value) < 0 ? 'money-danger' : '';
    return `<td class="num money ${className}">${money(value)}</td>`;
  }

  function renderTable() {
    const dealers = filteredDealers();
    const pages = Math.max(1, Math.ceil(dealers.length / state.pageSize));
    if (state.page > pages) state.page = pages;
    const start = (state.page - 1) * state.pageSize;
    const rows = dealers.slice(start, start + state.pageSize);

    const totalCiro = dealers.reduce((sum, dealer) => sum + Number(dealer.ciro || 0), 0);
    const totalTahsilat = dealers.reduce((sum, dealer) => sum + Number(dealer.tahsilat || 0), 0);
    els.tableCount.textContent = `${count(dealers.length)} bayi`;
    els.tableSummary.textContent = dealers.length
      ? ` · ${money(totalCiro)} ciro · ${money(totalTahsilat)} tahsilat`
      : '';
    els.pageInfo.textContent = `${state.page} / ${pages}`;
    els.prev.disabled = state.page <= 1;
    els.next.disabled = state.page >= pages;

    if (!rows.length) {
      els.body.innerHTML = '<tr><td colspan="21" class="empty-state">Filtrelere uyan bayi bulunamadı.</td></tr>';
      return;
    }

    els.body.innerHTML = rows.map((dealer) => {
      const rateClass = dealer.collectionRate === null
        ? 'money-muted'
        : (dealer.collectionRate >= 100 ? 'money-success' : (dealer.collectionRate < 50 ? 'money-danger' : ''));
      const monthly = (state.data.months || [])
        .map((month) => monthlyCell(dealer.months?.[month.index] || 0, month.active))
        .join('');
      return `
        <tr>
          <td>
            <div class="cari-cell">
              <strong>${App.escapeHtml(dealer.cariIsim)}</strong>
              <span>${App.escapeHtml(dealer.cariKod)}${dealer.oldestDays ? ` · ${dealer.oldestDays} gün` : ''}</span>
            </div>
          </td>
          <td>${repLabel(dealer)}</td>
          ${monthly}
          <td class="num money">${money(dealer.ciro)}</td>
          <td class="num money">${money(dealer.tahsilat)}</td>
          <td class="num money ${rateClass}">${percent(dealer.collectionRate)}</td>
          <td class="num money">${money(dealer.totalDebt)}</td>
          <td class="num money ${dealer.overdue30 > 0 ? 'money-danger' : ''}">${money(dealer.overdue30)}</td>
          <td class="num">${days(dealer.avgCollectionDays)}</td>
        </tr>
      `;
    }).join('');
  }

  function renderMeta() {
    if (!state.data) return;
    const data = state.data;
    const included = [
      'Normal satış faturaları',
      ...(data.flags.includeContribution ? ['İşletme katkı payı'] : []),
      ...(data.flags.includeDevir ? ['Devirler'] : []),
      ...(data.flags.includeDiscount ? ['İskonto faturaları'] : []),
      ...(data.flags.includeInvestment ? ['Yatırım faturaları'] : []),
      ...(data.flags.includeReturn ? ['İade faturaları'] : []),
    ];
    els.meta.textContent =
      `Yıl: ${data.year} · Dönem: 01.01.${data.year} - ${App.formatDate(data.asOf)} · ` +
      `${data.database} / Şube ${data.branch} · Ciroya dahil: ${included.join(', ')} · ` +
      `Son hesaplama: ${App.formatDateTime(data.generatedAt)}`;
    if (els.monthGroupYear) els.monthGroupYear.textContent = data.year;
    if (els.export) {
      const params = new URLSearchParams({
        year: String(data.year),
        devir: data.flags.includeDevir ? '1' : '0',
        iskonto: data.flags.includeDiscount ? '1' : '0',
        yatirim: data.flags.includeInvestment ? '1' : '0',
        katki: data.flags.includeContribution ? '1' : '0',
        iade: data.flags.includeReturn ? '1' : '0',
      });
      els.export.href = `/api/dealer-revenue/export.xlsx?${params.toString()}`;
    }
  }

  function renderAll() {
    populateRepFilter();
    renderKpis();
    renderTable();
    renderMeta();
  }

  function setLoading(loading) {
    state.loading = loading;
    if (els.refresh) els.refresh.disabled = loading;
    if (els.export) els.export.classList.toggle('is-disabled', loading);
  }

  function queryParams() {
    const params = new URLSearchParams();
    params.set('year', els.year.value);
    params.set('devir', els.includeDevir.checked ? '1' : '0');
    params.set('iskonto', els.includeDiscount.checked ? '1' : '0');
    params.set('yatirim', els.includeInvestment.checked ? '1' : '0');
    params.set('katki', els.includeContribution.checked ? '1' : '0');
    params.set('iade', els.includeReturn.checked ? '1' : '0');
    return params;
  }

  async function load(force = false) {
    if (state.loading) return;
    setLoading(true);
    if (!force) {
      els.meta.textContent = 'Veriler yükleniyor…';
      els.body.innerHTML = '<tr><td colspan="21" class="empty-state">Veriler yükleniyor…</td></tr>';
    }

    try {
      const params = queryParams();
      let data;
      if (force) {
        data = await App.api('/api/dealer-revenue/refresh', {
          method: 'POST',
          body: {
            year: Number(els.year.value),
            devir: els.includeDevir.checked ? '1' : '0',
            iskonto: els.includeDiscount.checked ? '1' : '0',
            yatirim: els.includeInvestment.checked ? '1' : '0',
            katki: els.includeContribution.checked ? '1' : '0',
            iade: els.includeReturn.checked ? '1' : '0',
          },
        });
      } else {
        data = await App.api(`/api/dealer-revenue?${params.toString()}`);
      }
      state.data = data;
      state.page = 1;
      renderAll();
      if (force) App.toast('Bayi ciro analizi yenilendi.', 'success');
    } catch (error) {
      els.meta.textContent = `Veriler yüklenemedi: ${error.message}`;
      els.body.innerHTML = `<tr><td colspan="21" class="empty-state">${App.escapeHtml(error.message)}</td></tr>`;
      App.toast(error.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  function bindEvents() {
    els.search.addEventListener('input', App.debounce(() => {
      state.filters.search = els.search.value.trim();
      state.page = 1;
      renderTable();
    }, 200));

    els.rep.addEventListener('change', () => {
      state.filters.rep = els.rep.value;
      state.page = 1;
      renderTable();
    });

    els.year.addEventListener('change', () => load(false));
    for (const toggle of [
      els.includeDevir,
      els.includeDiscount,
      els.includeInvestment,
      els.includeContribution,
      els.includeReturn,
    ]) {
      toggle.addEventListener('change', () => load(false));
    }

    els.reset.addEventListener('click', () => {
      els.search.value = '';
      els.rep.value = '';
      els.includeDevir.checked = false;
      els.includeDiscount.checked = false;
      els.includeInvestment.checked = false;
      els.includeContribution.checked = false;
      els.includeReturn.checked = false;
      state.filters = { search: '', rep: '' };
      state.page = 1;
      load(false);
    });

    els.prev.addEventListener('click', () => {
      if (state.page > 1) {
        state.page -= 1;
        renderTable();
      }
    });
    els.next.addEventListener('click', () => {
      const pages = Math.max(1, Math.ceil(filteredDealers().length / state.pageSize));
      if (state.page < pages) {
        state.page += 1;
        renderTable();
      }
    });

    els.refresh.addEventListener('click', () => load(true));
  }

  bindEvents();
  load(false);
})();
