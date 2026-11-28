'use strict';

(function () {
  const page = document.querySelector('.page-head[data-today]');
  if (!page) return;

  const today = page.dataset.today;
  const el = (id) => document.getElementById(id);
  const els = {
    refresh: el('repRefresh'),
    export: el('repExport'),
    start: el('repStartDate'),
    end: el('repEndDate'),
    search: el('repSearch'),
    rep: el('repFilter'),
    reset: el('repReset'),
    meta: el('repMeta'),
    tableCount: el('repTableCount'),
    tableSummary: el('repTableSummary'),
    body: el('repBody'),
    topDebtBody: el('repTopDebtBody'),
    topOverdueBody: el('repTopOverdueBody'),
    kpiCount: el('repKpiCount'),
    kpiCountSub: el('repKpiCountSub'),
    kpiCiro: el('repKpiCiro'),
    kpiCiroSub: el('repKpiCiroSub'),
    kpiTahsilat: el('repKpiTahsilat'),
    kpiTahsilatSub: el('repKpiTahsilatSub'),
    kpiOverdue: el('repKpiOverdue'),
    kpiOverdueSub: el('repKpiOverdueSub'),
    kpiDays: el('repKpiDays'),
    kpiDaysSub: el('repKpiDaysSub'),
    kpiTurnover: el('repKpiTurnover'),
    kpiTurnoverSub: el('repKpiTurnoverSub'),
    kpiBalancePerCiro: el('repKpiBalancePerCiro'),
    kpiBalancePerCiroSub: el('repKpiBalancePerCiroSub'),
    noteSummary: el('repNoteSummary'),
  };

  const state = {
    data: null,
    loading: false,
    filters: { search: '', rep: '' },
  };

  const numberFormat = new Intl.NumberFormat('tr-TR');
  const dayFormat = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 });
  const turnoverFormat = new Intl.NumberFormat('tr-TR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  function money(value) {
    return App.money(value, true);
  }

  function count(value) {
    return numberFormat.format(Number(value || 0));
  }

  function percent(value) {
    if (value === null || value === undefined) return '—';
    return `${dayFormat.format(Number(value))}%`;
  }

  function days(value) {
    if (value === null || value === undefined) return '—';
    return `${dayFormat.format(Number(value))} gün`;
  }

  function turnover(value) {
    if (value === null || value === undefined) return '—';
    return `${turnoverFormat.format(Number(value))} kez`;
  }

  function perCiro(value) {
    if (value === null || value === undefined) return '—';
    return `${turnoverFormat.format(Number(value))} TL`;
  }

  function repLabel(rep) {
    if (!rep.temsilciKod) return '<span class="badge badge-muted">Atanmamış</span>';
    const name = rep.temsilciAdi && rep.temsilciAdi !== rep.temsilciKod
      ? `<span class="rep-sub">${App.escapeHtml(rep.temsilciAdi)}</span>`
      : '';
    return `<div class="rep-cell"><strong>${App.escapeHtml(rep.temsilciKod)}</strong>${name}</div>`;
  }

  function filtered() {
    if (!state.data) return [];
    const needle = state.filters.search.toLocaleLowerCase('tr');
    return state.data.representatives.filter((rep) => {
      if (state.filters.rep === '__none__' && rep.temsilciKod) return false;
      if (state.filters.rep && state.filters.rep !== '__none__' && rep.temsilciKod !== state.filters.rep) {
        return false;
      }
      if (!needle) return true;
      const haystack = [rep.temsilci, rep.temsilciKod, rep.temsilciAdi].join(' ').toLocaleLowerCase('tr');
      return haystack.includes(needle);
    });
  }

  function populateRepFilter() {
    if (!state.data || !els.rep) return;
    const selected = state.filters.rep;
    const reps = state.data.representatives
      .filter((rep) => rep.temsilciKod)
      .map((rep) => ({ code: rep.temsilciKod, label: rep.temsilci }))
      .sort((a, b) => a.label.localeCompare(b.label, 'tr'));
    const hasUnassigned = state.data.representatives.some((rep) => !rep.temsilciKod);
    els.rep.innerHTML = [
      '<option value="">Tümü</option>',
      ...reps.map((rep) => `<option value="${App.escapeHtml(rep.code)}">${App.escapeHtml(rep.label)}</option>`),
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
    els.kpiCount.textContent = count(summary.representativeCount);
    els.kpiCountSub.textContent = summary.unassignedCount
      ? `${count(summary.dealerCount)} cari · ${count(summary.unassignedCount)} atanmamış grup`
      : `${count(summary.dealerCount)} cari`;
    els.kpiCiro.textContent = money(summary.ciro);
    els.kpiCiroSub.textContent = summary.collectionRate === null
      ? 'Tahsilat oranı hesaplanamadı'
      : `Tahsilat oranı ${percent(summary.collectionRate)}`;
    els.kpiTahsilat.textContent = money(summary.tahsilat);
    els.kpiTahsilatSub.textContent = `Ort. ${days(summary.avgCollectionDays)}`;
    els.kpiOverdue.textContent = money(summary.overdue30);
    els.kpiOverdueSub.textContent = `${count(summary.overdueDealerCount)} cari · ${percent(
      summary.totalDebt > 0 ? (summary.overdue30 / summary.totalDebt) * 100 : null,
    )} pay`;
    els.kpiDays.textContent = days(summary.avgCollectionDays);
    els.kpiDaysSub.textContent = 'Fatura tarihinden tahsilata';
    els.kpiTurnover.textContent = turnover(summary.moneyTurnover);
    els.kpiTurnoverSub.textContent =
      summary.moneyTurnover === null || summary.moneyTurnover === undefined
        ? 'Hesaplanamadı'
        : `1 TL bakiye = ${turnoverFormat.format(Number(summary.moneyTurnover))} TL ciro`;
    els.kpiBalancePerCiro.textContent = perCiro(summary.balancePerCiro);
    els.kpiBalancePerCiroSub.textContent =
      summary.balancePerCiro === null || summary.balancePerCiro === undefined
        ? 'Ciro olmadığı için hesaplanamadı'
        : `Toplam bakiye ${money(summary.totalBalance)}`;

    if (els.noteSummary) {
      const averagePerCiro = summary.moneyTurnover > 0 ? 1 / summary.moneyTurnover : null;
      els.noteSummary.innerHTML =
        `Bu dönemde cari bakiye dönüş hızı <strong>${turnover(summary.moneyTurnover)}</strong>. ` +
        `Ortalama bakiyeye göre 1 TL ciro için <strong>${perCiro(averagePerCiro)}</strong>, ` +
        `dönem sonu toplam bakiyesine göre <strong>${perCiro(summary.balancePerCiro)}</strong> cari bakiye taşındı.`;
    }
  }

  function renderTable() {
    const rows = filtered();
    const totalDebt = rows.reduce((sum, rep) => sum + Number(rep.totalDebt || 0), 0);
    const totalOverdue = rows.reduce((sum, rep) => sum + Number(rep.overdue30 || 0), 0);
    els.tableCount.textContent = `${count(rows.length)} temsilci`;
    els.tableSummary.textContent = rows.length
      ? ` · ${money(totalDebt)} açık bakiye · ${money(totalOverdue)} 30+ gecikmiş`
      : '';

    if (!rows.length) {
      els.body.innerHTML = '<tr><td colspan="14" class="empty-state">Filtrelere uyan temsilci bulunamadı.</td></tr>';
      return;
    }

    els.body.innerHTML = rows.map((rep) => {
      const rateClass = rep.collectionRate === null
        ? 'money-muted'
        : (rep.collectionRate >= 100 ? 'money-success' : (rep.collectionRate < 50 ? 'money-danger' : ''));
      return `
        <tr>
          <td>${repLabel(rep)}</td>
          <td class="num">${count(rep.dealerCount)}</td>
          <td class="num">${count(rep.debtorCount)}</td>
          <td class="num money">${money(rep.ciro)}</td>
          <td class="num money">${money(rep.tahsilat)}</td>
          <td class="num money ${rateClass}">${percent(rep.collectionRate)}</td>
          <td class="num money">${money(rep.totalDebt)}</td>
          <td class="num money ${rep.overdue30 > 0 ? 'money-danger' : ''}">${money(rep.overdue30)}</td>
          <td class="num">${count(rep.overdueDealerCount)}</td>
          <td class="num">${days(rep.avgCollectionDays)}</td>
          <td class="num">${turnover(rep.moneyTurnover)}</td>
          <td class="num">${perCiro(rep.balancePerCiro)}</td>
          <td class="num money">${money(rep.avgDebtPerDealer)}</td>
          <td class="num money">${money(rep.avgOverduePerDealer)}</td>
        </tr>
      `;
    }).join('');
  }

  function renderTopList(body, rows, mode) {
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="5" class="empty-state">Kayıt bulunmuyor.</td></tr>';
      return;
    }
    body.innerHTML = rows.map((dealer, index) => {
      const amount = mode === 'overdue' ? dealer.overdue30 : dealer.totalDebt;
      const secondary = mode === 'overdue' ? `${dealer.oldestDays} gün` : money(dealer.overdue30);
      return `
        <tr>
          <td class="num">${index + 1}</td>
          <td>
            <div class="cari-cell">
              <strong>${App.escapeHtml(dealer.cariIsim)}</strong>
              <span>${App.escapeHtml(dealer.cariKod)}</span>
            </div>
          </td>
          <td>${App.escapeHtml(dealer.temsilci || 'Atanmamış')}</td>
          <td class="num money ${mode === 'overdue' ? 'money-danger' : ''}">${money(amount)}</td>
          <td class="num">${mode === 'overdue' ? App.escapeHtml(secondary) : secondary}</td>
        </tr>
      `;
    }).join('');
  }

  function renderTop() {
    if (!state.data) return;
    renderTopList(els.topDebtBody, state.data.topDebt || [], 'debt');
    renderTopList(els.topOverdueBody, state.data.topOverdue || [], 'overdue');
  }

  function renderMeta() {
    if (!state.data) return;
    const data = state.data;
    els.meta.textContent =
      `Dönem: ${App.formatDate(data.startDate)} - ${App.formatDate(data.endDate)} · ` +
      `Veritabanı: ${data.database} · Şube: ${data.branch} · ` +
      `${count(data.summary.representativeCount)} temsilci · ${count(data.summary.dealerCount)} cari · ` +
      `Son hesaplama: ${App.formatDateTime(data.generatedAt)}`;
    if (els.export) {
      els.export.href = `/api/representatives/export.xlsx?startDate=${encodeURIComponent(data.startDate)}` +
        `&endDate=${encodeURIComponent(data.endDate)}`;
    }
  }

  function renderAll() {
    populateRepFilter();
    renderKpis();
    renderTable();
    renderTop();
    renderMeta();
  }

  function setLoading(loading) {
    state.loading = loading;
    if (els.refresh) els.refresh.disabled = loading;
    if (els.export && loading) els.export.classList.add('is-disabled');
    if (els.export && !loading) els.export.classList.remove('is-disabled');
  }

  function queryParams() {
    const params = new URLSearchParams();
    if (els.start.value) params.set('startDate', els.start.value);
    if (els.end.value) params.set('endDate', els.end.value);
    return params;
  }

  async function load(force = false) {
    if (state.loading) return;
    if (els.start.value && els.end.value && els.start.value > els.end.value) {
      App.toast('Başlangıç tarihi bitiş tarihinden sonra olamaz.', 'warning');
      return;
    }
    setLoading(true);
    if (!force) {
      els.meta.textContent = 'Veriler yükleniyor…';
      els.body.innerHTML = '<tr><td colspan="14" class="empty-state">Veriler yükleniyor…</td></tr>';
      els.topDebtBody.innerHTML = '<tr><td colspan="5" class="empty-state">Yükleniyor…</td></tr>';
      els.topOverdueBody.innerHTML = '<tr><td colspan="5" class="empty-state">Yükleniyor…</td></tr>';
    }

    try {
      const params = queryParams();
      let data;
      if (force) {
        data = await App.api('/api/representatives/refresh', {
          method: 'POST',
          body: {
            startDate: els.start.value,
            endDate: els.end.value,
          },
        });
      } else {
        data = await App.api(`/api/representatives?${params.toString()}`);
      }
      state.data = data;
      renderAll();
      if (force) App.toast('Temsilci performans verileri yenilendi.', 'success');
    } catch (error) {
      els.meta.textContent = `Veriler yüklenemedi: ${error.message}`;
      els.body.innerHTML = `<tr><td colspan="14" class="empty-state">${App.escapeHtml(error.message)}</td></tr>`;
      els.topDebtBody.innerHTML = `<tr><td colspan="5" class="empty-state">${App.escapeHtml(error.message)}</td></tr>`;
      els.topOverdueBody.innerHTML = `<tr><td colspan="5" class="empty-state">${App.escapeHtml(error.message)}</td></tr>`;
      App.toast(error.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  function bindEvents() {
    if (els.search) {
      els.search.addEventListener('input', App.debounce(() => {
        state.filters.search = els.search.value.trim();
        renderTable();
      }, 200));
    }
    if (els.rep) {
      els.rep.addEventListener('change', () => {
        state.filters.rep = els.rep.value;
        renderTable();
      });
    }
    els.start.addEventListener('change', () => load(false));
    els.end.addEventListener('change', () => load(false));
    els.refresh.addEventListener('click', () => load(true));
    els.reset.addEventListener('click', () => {
      els.end.value = today;
      els.start.value = `${today.slice(0, 7)}-01`;
      els.search.value = '';
      els.rep.value = '';
      state.filters = { search: '', rep: '' };
      load(false);
    });
  }

  bindEvents();
  load(false);
})();
