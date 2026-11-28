'use strict';

const { getDealerRevenue } = require('./dealerRevenue');

const UNASSIGNED_KEY = '__unassigned__';

function round1(value) {
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : null;
}

function round2(value) {
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
}

function repsKey(dealer) {
  return String(dealer.temsilciKod || '').trim() || UNASSIGNED_KEY;
}

/**
 * Bayi bazlı aylık ciro sonuçlarını temsilci bazında toplar. Ciro kuralları
 * bayi ciro analiziyle aynıdır; böylece iki ekran aynı dönemde aynı sonucu verir.
 */
function aggregateRepresentativeRevenue(dealerData) {
  const reps = new Map();

  for (const dealer of dealerData.dealers || []) {
    const key = repsKey(dealer);
    const rep = reps.get(key) || {
      temsilciKod: dealer.temsilciKod || null,
      temsilciAdi: dealer.temsilciAdi || null,
      temsilci: dealer.temsilci || 'Atanmamış',
      dealerCount: 0,
      debtorCount: 0,
      overdueDealerCount: 0,
      months: Array(12).fill(0),
      ciro: 0,
      tahsilat: 0,
      totalDebt: 0,
      overdue30: 0,
      balance: 0,
      collectionDaysWeight: 0,
      collectionAmountWeight: 0,
    };

    rep.dealerCount += 1;
    if (Number(dealer.totalDebt || 0) > 0) rep.debtorCount += 1;
    if (Number(dealer.overdue30 || 0) > 0) rep.overdueDealerCount += 1;

    for (let month = 0; month < 12; month += 1) {
      rep.months[month] += Number(dealer.months?.[month] || 0);
    }
    rep.ciro += Number(dealer.ciro || 0);
    rep.tahsilat += Number(dealer.tahsilat || 0);
    rep.totalDebt += Number(dealer.totalDebt || 0);
    rep.overdue30 += Number(dealer.overdue30 || 0);
    rep.balance += Number(dealer.balance || 0);

    const amount = Number(dealer.tahsilat || 0);
    if (
      amount > 0
      && dealer.avgCollectionDays !== null
      && dealer.avgCollectionDays !== undefined
    ) {
      const days = Number(dealer.avgCollectionDays);
      if (Number.isFinite(days)) {
        rep.collectionDaysWeight += days * amount;
        rep.collectionAmountWeight += amount;
      }
    }

    reps.set(key, rep);
  }

  const representatives = [...reps.values()].map((rep) => ({
    temsilciKod: rep.temsilciKod,
    temsilciAdi: rep.temsilciAdi,
    temsilci: rep.temsilci,
    dealerCount: rep.dealerCount,
    debtorCount: rep.debtorCount,
    overdueDealerCount: rep.overdueDealerCount,
    months: rep.months.map((value) => round2(value)),
    ciro: round2(rep.ciro),
    tahsilat: round2(rep.tahsilat),
    collectionRate: rep.ciro > 0 ? round1((rep.tahsilat / rep.ciro) * 100) : null,
    totalDebt: round2(rep.totalDebt),
    overdue30: round2(rep.overdue30),
    balance: round2(rep.balance),
    avgCollectionDays: rep.collectionAmountWeight > 0
      ? round1(rep.collectionDaysWeight / rep.collectionAmountWeight)
      : null,
    avgCiroPerDealer: rep.dealerCount > 0 ? round2(rep.ciro / rep.dealerCount) : null,
  }));

  representatives.sort((a, b) => {
    if ((a.temsilciKod === null) !== (b.temsilciKod === null)) {
      return a.temsilciKod === null ? 1 : -1;
    }
    if (b.ciro !== a.ciro) return b.ciro - a.ciro;
    return a.temsilci.localeCompare(b.temsilci, 'tr');
  });

  const dealerCount = representatives.reduce((sum, rep) => sum + rep.dealerCount, 0);
  const debtorCount = representatives.reduce((sum, rep) => sum + rep.debtorCount, 0);
  const totalCiro = representatives.reduce((sum, rep) => sum + rep.ciro, 0);
  const totalTahsilat = representatives.reduce((sum, rep) => sum + rep.tahsilat, 0);
  const totalDebt = representatives.reduce((sum, rep) => sum + rep.totalDebt, 0);
  const totalOverdue = representatives.reduce((sum, rep) => sum + rep.overdue30, 0);
  const totalDaysWeight = representatives.reduce((sum, rep) => {
    if (rep.avgCollectionDays === null || rep.tahsilat <= 0) return sum;
    return sum + (rep.avgCollectionDays * rep.tahsilat);
  }, 0);
  const totalAmountWeight = representatives.reduce((sum, rep) => (
    rep.avgCollectionDays !== null && rep.tahsilat > 0 ? sum + rep.tahsilat : sum
  ), 0);

  return {
    year: dealerData.year,
    startDate: dealerData.startDate,
    endDate: dealerData.endDate,
    asOf: dealerData.asOf,
    database: dealerData.database,
    branch: dealerData.branch,
    customerType: dealerData.customerType,
    flags: dealerData.flags,
    generatedAt: dealerData.generatedAt,
    months: dealerData.months,
    summary: {
      representativeCount: representatives.filter((rep) => rep.temsilciKod).length,
      unassignedCount: representatives.filter((rep) => !rep.temsilciKod).length,
      dealerCount,
      debtorCount,
      ciro: round2(totalCiro),
      tahsilat: round2(totalTahsilat),
      collectionRate: totalCiro > 0 ? round1((totalTahsilat / totalCiro) * 100) : null,
      totalDebt: round2(totalDebt),
      overdue30: round2(totalOverdue),
      avgCollectionDays: totalAmountWeight > 0 ? round1(totalDaysWeight / totalAmountWeight) : null,
      avgCiroPerDealer: dealerCount > 0 ? round2(totalCiro / dealerCount) : null,
    },
    representatives,
  };
}

async function getRepresentativeRevenue(options = {}) {
  const dealerData = await getDealerRevenue(options);
  return aggregateRepresentativeRevenue(dealerData);
}

module.exports = {
  getRepresentativeRevenue,
  aggregateRepresentativeRevenue,
};
