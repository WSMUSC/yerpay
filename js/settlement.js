/**
 * Pure settlement & currency math for เย๋ร์Pay.
 * Uses integer satang/cents to prevent floating-point drift.
 */

export const CURRENCIES = {
  THB: { code: "THB", symbol: "฿", decimals: 2 },
  USD: { code: "USD", symbol: "$", decimals: 2 },
  EUR: { code: "EUR", symbol: "€", decimals: 2 },
  JPY: { code: "JPY", symbol: "¥", decimals: 0 },
};

export const CATEGORIES = {
  snack: { label: "ขนม", icon: "🍪" },
  drink: { label: "เครื่องดื่ม", icon: "🧋" },
  transport: { label: "เดินทาง", icon: "🚐" },
  stay: { label: "ที่พัก", icon: "🏨" },
  activity: { label: "เที่ยว", icon: "🎟️" },
  food: { label: "อาหาร", icon: "🍜" },
  other: { label: "อื่นๆ", icon: "🛍️" },
  settlement: { label: "โอนคืน", icon: "💸" },
};

export function getCurrencyMeta(code = "THB") {
  return CURRENCIES[code] || CURRENCIES.THB;
}

export function toMinorUnits(amount, currencyCode = "THB") {
  const { decimals } = getCurrencyMeta(currencyCode);
  return Math.round(Number(amount) * Math.pow(10, decimals));
}

export function fromMinorUnits(minor, currencyCode = "THB") {
  const { decimals } = getCurrencyMeta(currencyCode);
  return minor / Math.pow(10, decimals);
}

export function formatMoney(amount, currencyCode = "THB", { showSign = false } = {}) {
  const { symbol, decimals } = getCurrencyMeta(currencyCode);
  const num = Number(amount) || 0;
  const abs = Math.abs(num);
  const isWhole = Math.abs(abs - Math.round(abs)) < 0.005;
  const formatted = abs.toLocaleString("en-US", {
    minimumFractionDigits: decimals === 0 || isWhole ? 0 : decimals,
    maximumFractionDigits: decimals,
  });
  const sign = num < -0.0001 ? "-" : showSign && num > 0.0001 ? "+" : "";
  return `${sign}${symbol}${formatted}`;
}

export function computeExpenseSharesMinor(expense, currencyCode = "THB") {
  const totalMinor = toMinorUnits(expense.amount, currencyCode);
  const shares = {};

  if (expense.splitMode === "exact" && expense.splits) {
    let assigned = 0;
    const entries = Object.entries(expense.splits);
    for (const [personId, val] of entries) {
      const m = toMinorUnits(val, currencyCode);
      if (m > 0) {
        shares[personId] = m;
        assigned += m;
      }
    }
    if (entries.length > 0 && assigned !== totalMinor) {
      const firstId = entries[0][0];
      shares[firstId] = (shares[firstId] || 0) + (totalMinor - assigned);
    }
    return shares;
  }

  if (expense.splitMode === "shares" && expense.splits) {
    const entries = Object.entries(expense.splits).filter(([, w]) => Number(w) > 0);
    const totalWeight = entries.reduce((sum, [, w]) => sum + Number(w), 0);
    if (totalWeight <= 0) return shares;

    let assigned = 0;
    const remainders = [];
    for (const [personId, weight] of entries) {
      const exact = (totalMinor * Number(weight)) / totalWeight;
      const base = Math.floor(exact);
      shares[personId] = base;
      assigned += base;
      remainders.push({ personId, frac: exact - base });
    }
    let rem = totalMinor - assigned;
    remainders.sort((a, b) => b.frac - a.frac);
    for (let i = 0; i < rem && i < remainders.length; i++) {
      shares[remainders[i].personId] += 1;
    }
    return shares;
  }

  const participants =
    Array.isArray(expense.participants) && expense.participants.length > 0
      ? expense.participants
      : Object.keys(expense.splits || {});

  if (participants.length === 0) return shares;
  const base = Math.floor(totalMinor / participants.length);
  let rem = totalMinor - base * participants.length;
  for (const personId of participants) {
    shares[personId] = base + (rem > 0 ? 1 : 0);
    if (rem > 0) rem -= 1;
  }
  return shares;
}

export function calculateTripSummary(trip) {
  const currency = trip.currency || "THB";
  const travelers = trip.travelers || [];
  const expenses = trip.expenses || [];

  const statsById = {};
  for (const t of travelers) {
    statsById[t.id] = {
      id: t.id,
      name: t.name,
      paidMinor: 0,
      shareMinor: 0,
      netMinor: 0,
    };
  }

  let totalSpentMinor = 0;
  let expenseCount = 0;

  for (const exp of expenses) {
    const totalMinor = toMinorUnits(exp.amount, currency);
    const sharesMinor = computeExpenseSharesMinor(exp, currency);
    const isSettlement = exp.category === "settlement";

    if (statsById[exp.paidBy]) {
      statsById[exp.paidBy].netMinor += totalMinor;
      if (!isSettlement) statsById[exp.paidBy].paidMinor += totalMinor;
    }

    for (const [personId, shareM] of Object.entries(sharesMinor)) {
      if (statsById[personId]) {
        statsById[personId].netMinor -= shareM;
        if (!isSettlement) statsById[personId].shareMinor += shareM;
      }
    }

    if (!isSettlement) {
      totalSpentMinor += totalMinor;
      expenseCount += 1;
    }
  }

  // Greedy minimum transfers
  const debtors = [];
  const creditors = [];
  for (const s of Object.values(statsById)) {
    if (s.netMinor < -1) debtors.push({ id: s.id, name: s.name, amountMinor: -s.netMinor });
    else if (s.netMinor > 1) creditors.push({ id: s.id, name: s.name, amountMinor: s.netMinor });
  }

  debtors.sort((a, b) => b.amountMinor - a.amountMinor);
  creditors.sort((a, b) => b.amountMinor - a.amountMinor);

  const transfers = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const d = debtors[i];
    const c = creditors[j];
    const payMinor = Math.min(d.amountMinor, c.amountMinor);
    if (payMinor > 0) {
      transfers.push({
        fromId: d.id,
        fromName: d.name,
        toId: c.id,
        toName: c.name,
        amount: fromMinorUnits(payMinor, currency),
      });
    }
    d.amountMinor -= payMinor;
    c.amountMinor -= payMinor;
    if (d.amountMinor <= 0) i++;
    if (c.amountMinor <= 0) j++;
  }

  const balances = Object.values(statsById)
    .map((s) => ({
      id: s.id,
      name: s.name,
      paid: fromMinorUnits(s.paidMinor, currency),
      share: fromMinorUnits(s.shareMinor, currency),
      net: fromMinorUnits(Math.abs(s.netMinor) <= 1 ? 0 : s.netMinor, currency),
    }))
    .sort((a, b) => b.net - a.net);

  const totalSpent = fromMinorUnits(totalSpentMinor, currency);
  const avgPerPerson = travelers.length > 0 ? totalSpent / travelers.length : 0;

  return {
    currency,
    totalSpent,
    avgPerPerson,
    expenseCount,
    balances,
    transfers,
  };
}

export function buildGroupChatSummary(trip, summary) {
  const lines = [
    `เย๋ร์Pay — ${trip.name}`,
    `ยอดรวม: ${formatMoney(summary.totalSpent, summary.currency)} (${summary.expenseCount} รายการ)`,
    "",
  ];

  if (summary.transfers.length === 0) {
    lines.push("เคลียร์ยอดครบทุกคนแล้ว ✓");
  } else {
    lines.push("ยอดที่ต้องโอน:");
    for (const t of summary.transfers) {
      lines.push(`• ${t.fromName} → ${t.toName}: ${formatMoney(t.amount, summary.currency)}`);
    }
  }

  return lines.join("\n");
}
