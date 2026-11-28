'use strict';

(function () {
  const page = document.querySelector('.page-head[data-today]');
  if (!page) return;

  const el = (id) => document.getElementById(id);
  const els = {
    refresh: el('rrevRefresh'),
    export: el('rrevExport'),
    year: el('rrevYear'),
    search: el('rrevSearch'),
    reset: el('rrevReset'),
    includeDevir: el('rrevIncludeDevir'),
    includeDiscount: el('rrevIncludeDiscount'),
    includeInvestment: el('rrevIncludeInvestment'),
    includeContribution: el('rrevIncludeContribution'),
    includeReturn: el('rrevIncludeReturn'),
    meta: el('rrevMeta'),
    tableCount: el('rrevTableCount'),
    tableSummary: el('rrevTableSummary'),
    body: el('rrevBody'),
    monthGroupYear: el('rrevMonthGroupYear'),
    kpiCount: el('rrevKpiCount'),
    kpiCountSub: el('rrevKpiCountSub'),
    kpiCiro: el('rrevKpiCiro'),
    kpiCiroSub: el('rrevKpiCiroSub'),
    kpiTahsilat: el('rrevKpiTahsilat'),
    kpiTahsilatSub: el('rrevKpiTahsilatSub'),
    kpiRate: el('rrevKpiRate'),
    kpiRateSub: el('rrevKpiRateSub'),
    kpiDebt: el('rrevKpiDebt'),
    kpiDebtSub: el('rrevKpiDebtSub'),
    kpiOverdue: el('rrevKpiOverdue'),
    kpiOverdueSub: el('rrevKpiOverdueSub'),
  };

  const state = {
    data: null,
    loading: false,
    search: '',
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

  function filtered() {
    if (!state.data) return [];
    const needle = state.search.toLocaleLowerCase('tr');
    if (!needle) return state.data.representatives;
    return state.data.representatives.filter((rep) => {
      const haystack = [rep.temsilci, rep.temsilciKod, rep.temsilciAdi].join(' ').toLocaleLowerCase('tr');
      return haystack.includes(needle);
    });
  }

  function renderKpis() {
    if (!state.data) return;
    const summary = state.data.summary;
    els.kpiCount.textContent = count(summary.representativeCount);
    els.kpiCountSub.textContent = summary.unassignedCount
      ? `${count(summary.dealerCount)} cari · ${count(summary.unassignedCount)} atanmamış grup`
      : `${count(summary.dealerCount)} cari`;
    els.kpiCiro.textContent = money(summary.ciro);
    const lastActiveMonth = [...state.data.months].reverse().find((month) => month.active);
    els.kpiCiroSub.textContent = `Ocak - ${lastActiveMonth?.label || 'Aralık'} ${state.data.year}`;
    els.kpiTahsilat.textContent = money(summary.tahsilat);
    els.kpiTahsilatSub.textContent = `Tahsilat oranı ${percent(summary.collectionRate)}`;
    els.kpiRate.textContent = percent(summary.collectionRate);
    els.kpiRateSub.textContent = `Ort. tahsilat ${days(summary.avgCollectionDays)}`;
    els.kpiDebt.textContent = money(summary.totalDebt);
    els.kpiDebtSub.textContent = summary.ciro > 0
      ? `Ciroya göre %${percentFormat.format((summary.totalDebt / summary.ciro) * 100)}`
      : 'Ciroya göre —';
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
    const reps = filtered();
    const totalCiro = reps.reduce((sum, rep) => sum + Number(rep.ciro || 0), 0);
    const totalTahsilat = reps.reduce((sum, rep) => sum + Number(rep.tahsilat || 0), 0);
    els.tableCount.textContent = `${count(reps.length)} temsilci`;
    els.tableSummary.textContent = reps.length
      ? ` · ${money(totalCiro)} ciro · ${money(totalTahsilat)} tahsilat`
      : '';

    if (!reps.length) {
      els.body.innerHTML = '<tr><td colspan="21" class="empty-state">Filtrelere uyan temsilci bulunamadı.</td></tr>';
      return;
    }

    els.body.innerHTML = reps.map((rep) => {
      const rateClass = rep.collectionRate === null
        ? 'money-muted'
        : (rep.collectionRate >= 100 ? 'money-success' : (rep.collectionRate < 50 ? 'money-danger' : ''));
      const monthly = (state.data.months || [])
        .map((month) => monthlyCell(rep.months?.[month.index] || 0, month.active))
        .join('');
      const name = rep.temsilciAdi && rep.temsilciAdi !== rep.temsilciKod
        ? `<span class="rep-sub">${App.escapeHtml(rep.temsilciAdi)}</span>`
        : '';
      return `
        <tr>
          <td>
            <div class="rep-cell">
              <strong>${App.escapeHtml(rep.temsilci || 'Atanmamış')}</strong>
              ${name}
            </div>
          </td>
          <td class="num">${count(rep.dealerCount)}</td>
          <td class="num">${count(rep.debtorCount)}</td>
          ${monthly}
          <td class="num money">${money(rep.ciro)}</td>
          <td class="num money">${money(rep.tahsilat)}</td>
          <td class="num money ${rateClass}">${percent(rep.collectionRate)}</td>
          <td class="num money">${money(rep.totalDebt)}</td>
          <td class="num money ${rep.overdue30 > 0 ? 'money-danger' : ''}">${money(rep.overdue30)}</td>
          <td class="num">${days(rep.avgCollectionDays)}</td>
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
      els.export.href = `/api/representatives/monthly/export.xlsx?${params.toString()}`;
    }
  }

  function renderAll() {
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
        data = await App.api('/api/representatives/monthly/refresh', {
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
        data = await App.api(`/api/representatives/monthly?${params.toString()}`);
      }
      state.data = data;
      renderAll();
      if (force) App.toast('Temsilci aylık ciro analizi yenilendi.', 'success');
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
      state.search = els.search.value.trim();
      renderTable();
    }, 200));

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
      els.includeDevir.checked = false;
      els.includeDiscount.checked = false;
      els.includeInvestment.checked = false;
      els.includeContribution.checked = false;
      els.includeReturn.checked = false;
      state.search = '';
      load(false);
    });

    els.refresh.addEventListener('click', () => load(true));
  }

  bindEvents();
  load(false);
})();
