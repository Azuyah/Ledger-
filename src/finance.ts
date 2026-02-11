import type {
  AdultAgeBand,
  Bill,
  BillReminder,
  ChildAgeBand,
  CompanyLedger,
  HouseholdProfile,
  LedgerData,
  RecommendedAllocation,
  SavingsGuidance,
  VatPeriodSummary,
  YearlyTaxSummary
} from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;

const PERSON_REFERENCE_COSTS: Record<AdultAgeBand | ChildAgeBand, {
  foodHome: number;
  foodNoLunch: number;
  leisure: number;
  totalOther: number;
}> = {
  "0": { foodHome: 1030, foodNoLunch: 710, leisure: 120, totalOther: 2920 },
  "1-3": { foodHome: 1100, foodNoLunch: 830, leisure: 240, totalOther: 2730 },
  "4-6": { foodHome: 1710, foodNoLunch: 1330, leisure: 420, totalOther: 2000 },
  "7-10": { foodHome: 2130, foodNoLunch: 1650, leisure: 450, totalOther: 2090 },
  "11-14": { foodHome: 2650, foodNoLunch: 2060, leisure: 410, totalOther: 2070 },
  "15-17": { foodHome: 3050, foodNoLunch: 2370, leisure: 520, totalOther: 2390 },
  "18-24": { foodHome: 2840, foodNoLunch: 2200, leisure: 630, totalOther: 2200 },
  "25-50": { foodHome: 2730, foodNoLunch: 2120, leisure: 600, totalOther: 2140 },
  "51-70": { foodHome: 2490, foodNoLunch: 1940, leisure: 590, totalOther: 2070 },
  "71+": { foodHome: 2450, foodNoLunch: 1900, leisure: 560, totalOther: 1940 }
};

const SHARED_HOUSEHOLD_COST_BY_SIZE = [3530, 4390, 5500, 6530, 7510, 8410, 9330];

const CHILD_AGE_BANDS: ChildAgeBand[] = ["0", "1-3", "4-6", "7-10", "11-14", "15-17"];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function sanitizeNumber(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function sanitizeCount(value: unknown): number {
  return Math.max(Math.floor(sanitizeNumber(value, 0)), 0);
}

function parseMonth(month: string): { year: number; month: number } {
  const [yRaw, mRaw] = month.split("-").map(Number);
  const year = Number.isFinite(yRaw) ? yRaw : new Date().getFullYear();
  const monthNum = clamp(Number.isFinite(mRaw) ? mRaw : 1, 1, 12);
  return { year, month: monthNum };
}

function monthToIndex(month: string): number {
  const parts = parseMonth(month);
  return parts.year * 12 + (parts.month - 1);
}

function monthIndexToMonthString(index: number): string {
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return `${year}-${String(month).padStart(2, "0")}`;
}

function getMonthDate(month: string, day: number): Date {
  const parsed = parseMonth(month);
  const maxDay = new Date(parsed.year, parsed.month, 0).getDate();
  const safeDay = clamp(day, 1, maxDay);
  return new Date(parsed.year, parsed.month - 1, safeDay);
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function toIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function monthFromIsoDate(dateIso: string): string | null {
  const trimmed = dateIso.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return null;
  }
  return `${match[1]}-${match[2]}`;
}

function withinRange(dateIso: string, startIso: string, endIso: string): boolean {
  return dateIso >= startIso && dateIso <= endIso;
}

function dayFromIsoDate(dateIso?: string): number | null {
  if (!dateIso) return null;
  const match = dateIso.match(/^\d{4}-\d{2}-(\d{2})$/);
  if (!match) return null;
  const d = Number(match[1]);
  return Number.isFinite(d) ? clamp(d, 1, 31) : null;
}

function isRecurringBillDue(bill: Bill, month: string): boolean {
  const start = bill.startMonth ?? month;
  const diff = monthToIndex(month) - monthToIndex(start);
  return diff >= 0;
}

function countRecurringOccurrencesInRange(firstDateIso: string, startIso: string, endIso: string): number {
  const firstMonth = monthFromIsoDate(firstDateIso);
  const startMonth = monthFromIsoDate(startIso);
  const endMonth = monthFromIsoDate(endIso);
  if (!firstMonth || !startMonth || !endMonth) {
    return 0;
  }

  const firstIndex = monthToIndex(firstMonth);
  const startIndex = monthToIndex(startMonth);
  const endIndex = monthToIndex(endMonth);

  if (firstIndex > endIndex) {
    return 0;
  }

  const effectiveStart = Math.max(firstIndex, startIndex);
  return endIndex - effectiveStart + 1;
}

function invoiceOccurrencesInRange(invoice: CompanyLedger["invoices"][number], startIso: string, endIso: string): number {
  if (invoice.recurring) {
    return countRecurringOccurrencesInRange(invoice.date, startIso, endIso);
  }
  return withinRange(invoice.date, startIso, endIso) ? 1 : 0;
}

function getHouseholdSize(profile: HouseholdProfile): number {
  const children = CHILD_AGE_BANDS.reduce((sum, band) => sum + sanitizeCount(profile.children[band] ?? 0), 0);
  return sanitizeCount(profile.adults) + children;
}

function getSharedHouseholdCost(size: number): number {
  if (size <= 0) {
    return 0;
  }

  if (size <= SHARED_HOUSEHOLD_COST_BY_SIZE.length) {
    return SHARED_HOUSEHOLD_COST_BY_SIZE[size - 1];
  }

  const lastKnown = SHARED_HOUSEHOLD_COST_BY_SIZE[SHARED_HOUSEHOLD_COST_BY_SIZE.length - 1];
  const increment =
    SHARED_HOUSEHOLD_COST_BY_SIZE[SHARED_HOUSEHOLD_COST_BY_SIZE.length - 1] -
    SHARED_HOUSEHOLD_COST_BY_SIZE[SHARED_HOUSEHOLD_COST_BY_SIZE.length - 2];
  return lastKnown + (size - SHARED_HOUSEHOLD_COST_BY_SIZE.length) * increment;
}

function getProfileGuidelineCosts(profile: HouseholdProfile) {
  const adultCount = sanitizeCount(profile.adults);
  const adultCosts = PERSON_REFERENCE_COSTS[profile.adultAgeBand];
  const adultFood = (profile.allMealsAtHome ? adultCosts.foodHome : adultCosts.foodNoLunch) * adultCount;
  const adultLeisure = adultCosts.leisure * adultCount;
  const adultPersonal = (adultCosts.totalOther - adultCosts.leisure) * adultCount;

  let childFood = 0;
  let childLeisure = 0;
  let childPersonal = 0;

  for (const band of CHILD_AGE_BANDS) {
    const count = sanitizeCount(profile.children[band] ?? 0);
    const costs = PERSON_REFERENCE_COSTS[band];
    const food = profile.allMealsAtHome ? costs.foodHome : costs.foodNoLunch;

    childFood += food * count;
    childLeisure += costs.leisure * count;
    childPersonal += (costs.totalOther - costs.leisure) * count;
  }

  const householdGuideline = getSharedHouseholdCost(getHouseholdSize(profile));

  return {
    foodGuideline: adultFood + childFood,
    entertainmentGuideline: adultLeisure + childLeisure,
    personalGuideline: adultPersonal + childPersonal,
    householdGuideline
  };
}

function parseLegacyBillKind(bill: any): "recurring" | "one_time" {
  if (bill.schedule === "recurring" || bill.schedule === "one_time") {
    return bill.schedule;
  }
  if (bill.kind === "fixed") {
    return "recurring";
  }
  return "one_time";
}

function sanitizeBill(raw: any, fallbackMonth: string): Bill {
  const schedule = parseLegacyBillKind(raw);
  const due = sanitizeNumber(raw.dueDay, NaN);
  const dueDate = typeof raw.dueDate === "string" ? raw.dueDate : undefined;

  return {
    id: typeof raw.id === "string" ? raw.id : `bill-${Math.random().toString(36).slice(2, 9)}`,
    name: typeof raw.name === "string" ? raw.name : "Untitled bill",
    amount: Math.max(sanitizeNumber(raw.amount), 0),
    schedule,
    startMonth: schedule === "recurring" ? (typeof raw.startMonth === "string" ? raw.startMonth : fallbackMonth) : undefined,
    month: schedule === "one_time" ? (typeof raw.month === "string" ? raw.month : fallbackMonth) : undefined,
    dueDate,
    dueDay:
      Number.isFinite(due)
        ? clamp(Math.floor(due), 1, 31)
        : dayFromIsoDate(dueDate ?? undefined) ?? undefined,
    paidMonths: raw.paidMonths && typeof raw.paidMonths === "object" ? raw.paidMonths : {}
  };
}

function getVatPeriodBounds(month: string, periodMonths: 1 | 3 | 12, startMonth: number): { startDate: string; endDate: string } {
  const currentIndex = monthToIndex(month);
  const parsed = parseMonth(month);
  const anchorIndex = parsed.year * 12 + (clamp(startMonth, 1, 12) - 1);
  const step = Math.floor((currentIndex - anchorIndex) / periodMonths);
  const periodStartIndex = anchorIndex + step * periodMonths;
  const periodEndIndex = periodStartIndex + periodMonths - 1;

  const startMonthValue = monthIndexToMonthString(periodStartIndex);
  const endMonthValue = monthIndexToMonthString(periodEndIndex);

  return {
    startDate: toIsoDate(getMonthDate(startMonthValue, 1)),
    endDate: toIsoDate(getMonthDate(endMonthValue, 31))
  };
}

export function getCurrentMonth(): string {
  const now = new Date();
  const month = `${now.getMonth() + 1}`.padStart(2, "0");
  return `${now.getFullYear()}-${month}`;
}

export function formatMonthLabel(month: string): string {
  const parts = parseMonth(month);
  return new Date(parts.year, parts.month - 1, 1).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric"
  });
}

export function shiftMonth(month: string, delta: number): string {
  const shiftedIndex = monthToIndex(month) + delta;
  return monthIndexToMonthString(shiftedIndex);
}

export function formatCurrency(value: number): string {
  return new Intl.NumberFormat("sv-SE", {
    style: "currency",
    currency: "SEK",
    maximumFractionDigits: 0
  }).format(value);
}

export function getBillsForMonth(bills: Bill[], month: string): Bill[] {
  return bills.filter((bill) => {
    if (bill.schedule === "one_time") {
      return bill.month === month;
    }
    return isRecurringBillDue(bill, month);
  });
}

export function getBillDueDateForMonth(bill: Bill, month: string): Date | null {
  if (bill.schedule === "one_time" && bill.dueDate) {
    const dueMonth = monthFromIsoDate(bill.dueDate);
    if (dueMonth === month) {
      const day = dayFromIsoDate(bill.dueDate) ?? bill.dueDay ?? 1;
      return getMonthDate(month, day);
    }
  }

  const day = bill.dueDay ?? dayFromIsoDate(bill.dueDate ?? undefined);
  if (day == null) return null;
  return getMonthDate(month, day);
}

export function getSavingsGuidance(monthlyIncome: number): SavingsGuidance {
  if (monthlyIncome <= 25000) {
    return {
      minPercent: 8,
      maxPercent: 12,
      emergencyMonths: 2,
      rationale: "Lower-income households normally need a practical buffer with predictable monthly habits."
    };
  }

  if (monthlyIncome <= 45000) {
    return {
      minPercent: 12,
      maxPercent: 18,
      emergencyMonths: 3,
      rationale: "Middle-income households can usually combine long-term savings with a larger safety buffer."
    };
  }

  return {
    minPercent: 15,
    maxPercent: 22,
    emergencyMonths: 4,
    rationale: "Higher-income households usually tolerate a stronger long-term savings rate without reducing liquidity."
  };
}

export function getRecommendedAllocation(args: {
  monthlyIncome: number;
  fixedExpenses: number;
  targetSavingsPercent: number;
  householdProfile: HouseholdProfile;
}): RecommendedAllocation {
  const savingsGuidance = getSavingsGuidance(args.monthlyIncome);
  const clampedSavingsPercent = clamp(args.targetSavingsPercent, savingsGuidance.minPercent, savingsGuidance.maxPercent);
  const baseCosts = getProfileGuidelineCosts(args.householdProfile);

  const savingsGuideline = Math.max(args.monthlyIncome, 0) * (clampedSavingsPercent / 100);
  const totalGuidelineOutflow =
    args.fixedExpenses +
    baseCosts.foodGuideline +
    baseCosts.entertainmentGuideline +
    baseCosts.personalGuideline +
    baseCosts.householdGuideline +
    savingsGuideline;

  const variableCapacity = Math.max(args.monthlyIncome - args.fixedExpenses, 0);
  const baselineVariableNeeds =
    baseCosts.foodGuideline +
    baseCosts.entertainmentGuideline +
    baseCosts.personalGuideline +
    baseCosts.householdGuideline +
    savingsGuideline;

  if (baselineVariableNeeds <= 0) {
    return {
      ...baseCosts,
      savingsGuideline,
      foodRecommended: 0,
      entertainmentRecommended: 0,
      personalRecommended: 0,
      householdRecommended: 0,
      savingsRecommended: 0,
      affordabilityRatio: 1,
      totalGuidelineOutflow,
      totalRecommendedOutflow: args.fixedExpenses
    };
  }

  const ratio = clamp(variableCapacity / baselineVariableNeeds, 0, 1);

  let foodRecommended = baseCosts.foodGuideline * ratio;
  let entertainmentRecommended = baseCosts.entertainmentGuideline * ratio;
  let personalRecommended = baseCosts.personalGuideline * ratio;
  let householdRecommended = baseCosts.householdGuideline * ratio;
  let savingsRecommended = savingsGuideline * ratio;

  if (ratio >= 1) {
    const surplus = variableCapacity - baselineVariableNeeds;
    savingsRecommended += surplus * 0.4;
  }

  const totalRecommendedOutflow =
    args.fixedExpenses + foodRecommended + entertainmentRecommended + personalRecommended + householdRecommended + savingsRecommended;

  return {
    ...baseCosts,
    savingsGuideline,
    foodRecommended,
    entertainmentRecommended,
    personalRecommended,
    householdRecommended,
    savingsRecommended,
    affordabilityRatio: ratio,
    totalGuidelineOutflow,
    totalRecommendedOutflow
  };
}

export function getBillReminders(args: {
  bills: Bill[];
  month: string;
  reminderDaysBefore: number;
  referenceDate?: Date;
}): BillReminder[] {
  const monthBills = getBillsForMonth(args.bills, args.month);
  const monthStart = getMonthDate(args.month, 1);
  const monthEnd = getMonthDate(args.month, 31);
  const currentMonth = getCurrentMonth();

  let baselineDate = startOfDay(args.referenceDate ?? new Date());
  if (args.month < currentMonth) {
    baselineDate = startOfDay(monthEnd);
  }
  if (args.month > currentMonth) {
    baselineDate = startOfDay(monthStart);
  }

  const reminderDays = clamp(Math.floor(args.reminderDaysBefore), 1, 31);

  return monthBills
    .filter((bill) => !bill.paidMonths[args.month] && (typeof bill.dueDay === "number" || !!bill.dueDate))
    .map((bill) => {
      const dueDate = getBillDueDateForMonth(bill, args.month);
      if (!dueDate) {
        return null;
      }
      const daysUntil = Math.ceil((startOfDay(dueDate).getTime() - baselineDate.getTime()) / DAY_MS);

      let status: BillReminder["status"] = "upcoming";
      if (daysUntil < 0) {
        status = "overdue";
      } else if (daysUntil === 0) {
        status = "due_today";
      } else if (daysUntil <= reminderDays) {
        status = "due_soon";
      }

      return {
        billId: bill.id,
        billName: bill.name,
        amount: bill.amount,
        dueDay: dueDate.getDate(),
        dueDateIso: dueDate.toISOString(),
        daysUntil,
        status
      };
    })
    .filter((item): item is BillReminder => item !== null)
    .sort((a, b) => {
      const weights: Record<BillReminder["status"], number> = {
        overdue: 0,
        due_today: 1,
        due_soon: 2,
        upcoming: 3
      };

      const weightDiff = weights[a.status] - weights[b.status];
      if (weightDiff !== 0) {
        return weightDiff;
      }

      return a.daysUntil - b.daysUntil;
    });
}

export function calculateVatPeriodSummary(company: CompanyLedger, month: string): VatPeriodSummary {
  const bounds = getVatPeriodBounds(month, company.settings.vatPeriodMonths, company.settings.vatPeriodStartMonth);

  let outputVat = 0;
  let inputVat = 0;
  let taxableSalesExVat = 0;
  let taxableCostsExVat = 0;
  let deductibleIncomeTaxCostsExVat = 0;

  for (const invoice of company.invoices) {
    const occurrences = invoiceOccurrencesInRange(invoice, bounds.startDate, bounds.endDate);
    if (occurrences <= 0) {
      continue;
    }
    const amountExVat = Math.max(invoice.amountExVat, 0) * occurrences;
    taxableSalesExVat += amountExVat;
    outputVat += amountExVat * (invoice.vatRate / 100);
  }

  for (const expense of company.expenses) {
    if (!withinRange(expense.date, bounds.startDate, bounds.endDate)) {
      continue;
    }

    const amountExVat = Math.max(expense.amountExVat, 0);
    if (expense.deductibleVat) {
      taxableCostsExVat += amountExVat;
      inputVat += amountExVat * (expense.vatRate / 100);
    }
    if (expense.deductibleIncomeTax) {
      deductibleIncomeTaxCostsExVat += amountExVat;
    }
  }

  const profitBeforeTax = taxableSalesExVat - deductibleIncomeTaxCostsExVat;
  const estimatedTaxReserve =
    profitBeforeTax > 0 ? profitBeforeTax * (clamp(company.settings.yearlyTaxRate, 0, 100) / 100) : 0;
  const vatToPay = outputVat - inputVat;
  const estimatedCashAfterVatAndTaxReserve = taxableSalesExVat - deductibleIncomeTaxCostsExVat - vatToPay - estimatedTaxReserve;

  return {
    startDate: bounds.startDate,
    endDate: bounds.endDate,
    outputVat,
    inputVat,
    vatToPay,
    taxableSalesExVat,
    taxableCostsExVat,
    deductibleIncomeTaxCostsExVat,
    profitBeforeTax,
    estimatedTaxReserve,
    estimatedCashAfterVatAndTaxReserve
  };
}

export function calculateYearlyTaxSummary(company: CompanyLedger, year: number): YearlyTaxSummary {
  let revenueExVat = 0;
  let deductibleCostExVat = 0;
  let outputVat = 0;
  let inputVat = 0;
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;

  for (const invoice of company.invoices) {
    const occurrences = invoiceOccurrencesInRange(invoice, yearStart, yearEnd);
    if (occurrences <= 0) continue;
    const amountExVat = Math.max(invoice.amountExVat, 0) * occurrences;
    revenueExVat += amountExVat;
    outputVat += amountExVat * (invoice.vatRate / 100);
  }

  for (const expense of company.expenses) {
    if (expense.date.startsWith(`${year}-`) && expense.deductibleIncomeTax) {
      deductibleCostExVat += Math.max(expense.amountExVat, 0);
    }
    if (expense.date.startsWith(`${year}-`) && expense.deductibleVat) {
      inputVat += Math.max(expense.amountExVat, 0) * (expense.vatRate / 100);
    }
  }

  const profitBeforeTax = revenueExVat - deductibleCostExVat;
  const rate = clamp(company.settings.yearlyTaxRate, 0, 100);
  const estimatedYearTax = profitBeforeTax > 0 ? profitBeforeTax * (rate / 100) : 0;
  const vatReservedForYear = outputVat - inputVat;
  const estimatedCashAfterVatAndTaxReserve = revenueExVat - deductibleCostExVat - estimatedYearTax - vatReservedForYear;

  return {
    year,
    revenueExVat,
    deductibleCostExVat,
    profitBeforeTax,
    estimatedYearTax,
    estimatedProfitAfterTax: profitBeforeTax - estimatedYearTax,
    vatReservedForYear,
    estimatedCashAfterVatAndTaxReserve
  };
}

export function calculateCompanyMonthlyNetIncome(company: CompanyLedger, month: string): number {
  const start = `${month}-01`;
  const end = toIsoDate(getMonthDate(month, 31));

  let revenueExVat = 0;
  let deductibleCostExVat = 0;

  for (const invoice of company.invoices) {
    const occurrences = invoiceOccurrencesInRange(invoice, start, end);
    if (occurrences > 0) {
      revenueExVat += Math.max(invoice.amountExVat, 0) * occurrences;
    }
  }

  for (const expense of company.expenses) {
    if (expense.deductibleIncomeTax && withinRange(expense.date, start, end)) {
      deductibleCostExVat += Math.max(expense.amountExVat, 0);
    }
  }

  const profitBeforeTax = revenueExVat - deductibleCostExVat;
  const estimatedTax = profitBeforeTax > 0 ? profitBeforeTax * (clamp(company.settings.yearlyTaxRate, 0, 100) / 100) : 0;
  return profitBeforeTax - estimatedTax;
}

export function getDefaultData(): LedgerData {
  const month = getCurrentMonth();
  const today = toIsoDate(new Date());
  return {
    month,
    incomes: [
      {
        id: "inc-company",
        name: "Company (after tax estimate)",
        amount: 0,
        source: "company"
      }
    ],
    bills: [
      {
        id: "bill-rent",
        name: "Rent",
        amount: 12500,
        schedule: "recurring",
        startMonth: month,
        dueDate: `${month}-28`,
        dueDay: 28,
        paidMonths: {}
      },
      {
        id: "bill-spotify",
        name: "Spotify",
        amount: 119,
        schedule: "recurring",
        startMonth: month,
        dueDate: `${month}-12`,
        dueDay: 12,
        paidMonths: {}
      },
      {
        id: "bill-netflix",
        name: "Netflix",
        amount: 199,
        schedule: "recurring",
        startMonth: month,
        dueDate: `${month}-16`,
        dueDay: 16,
        paidMonths: {}
      },
      {
        id: "bill-vet",
        name: "Vet Bill",
        amount: 1900,
        schedule: "one_time",
        month,
        dueDate: `${month}-14`,
        dueDay: 14,
        paidMonths: {}
      }
    ],
    budgets: [
      {
        id: "bud-groceries",
        name: "Groceries",
        limit: 4500,
        spent: 2200
      },
      {
        id: "bud-transport",
        name: "Transport",
        limit: 1400,
        spent: 620
      },
      {
        id: "bud-fun",
        name: "Leisure",
        limit: 2500,
        spent: 970
      }
    ],
    loans: [
      {
        id: "loan-car",
        name: "Car Loan",
        originalAmount: 145000,
        remainingAmount: 89000,
        interestRate: 5.6,
        monthlyPayment: 2800
      }
    ],
    targetSavingsPercent: 15,
    reminderDaysBefore: 5,
    householdProfile: {
      adults: 1,
      adultAgeBand: "25-50",
      children: {
        "0": 0,
        "1-3": 0,
        "4-6": 0,
        "7-10": 0,
        "11-14": 0,
        "15-17": 0
      },
      allMealsAtHome: true
    },
    company: {
      invoices: [
        {
          id: "inv-1",
          date: today,
          description: "Client website invoice",
          amountExVat: 25000,
          vatRate: 25,
          recurring: true
        }
      ],
      expenses: [
        {
          id: "exp-1",
          date: today,
          description: "Software subscriptions",
          amountExVat: 1800,
          vatRate: 25,
          deductibleVat: true,
          deductibleIncomeTax: true
        }
      ],
      settings: {
        companyType: "ab",
        vatPeriodMonths: 3,
        vatPeriodStartMonth: 1,
        yearlyTaxRate: 20.6
      }
    }
  };
}

export function normalizeLedgerData(input: unknown): LedgerData {
  const base = getDefaultData();
  if (!input || typeof input !== "object") {
    return base;
  }

  const source = input as Partial<LedgerData>;
  const month = typeof source.month === "string" ? source.month : base.month;

  const nextChildren: Record<ChildAgeBand, number> = {
    "0": sanitizeCount(source.householdProfile?.children?.["0"] ?? base.householdProfile.children["0"]),
    "1-3": sanitizeCount(source.householdProfile?.children?.["1-3"] ?? base.householdProfile.children["1-3"]),
    "4-6": sanitizeCount(source.householdProfile?.children?.["4-6"] ?? base.householdProfile.children["4-6"]),
    "7-10": sanitizeCount(source.householdProfile?.children?.["7-10"] ?? base.householdProfile.children["7-10"]),
    "11-14": sanitizeCount(source.householdProfile?.children?.["11-14"] ?? base.householdProfile.children["11-14"]),
    "15-17": sanitizeCount(source.householdProfile?.children?.["15-17"] ?? base.householdProfile.children["15-17"])
  };

  const householdProfile: HouseholdProfile = {
    adults: sanitizeCount(source.householdProfile?.adults ?? base.householdProfile.adults),
    adultAgeBand: source.householdProfile?.adultAgeBand ?? base.householdProfile.adultAgeBand,
    children: nextChildren,
    allMealsAtHome:
      typeof source.householdProfile?.allMealsAtHome === "boolean"
        ? source.householdProfile.allMealsAtHome
        : base.householdProfile.allMealsAtHome
  };

  const rawBills = Array.isArray(source.bills) ? source.bills : base.bills;
  const bills = rawBills.map((bill) => sanitizeBill(bill as any, month));

  const company = source.company ?? base.company;
  const normalizedCompany: CompanyLedger = {
    invoices: Array.isArray(company.invoices)
      ? company.invoices.map((invoice) => ({
          id: typeof invoice.id === "string" ? invoice.id : `inv-${Math.random().toString(36).slice(2, 9)}`,
          date: typeof invoice.date === "string" ? invoice.date : toIsoDate(new Date()),
          description: typeof invoice.description === "string" ? invoice.description : "Invoice",
          amountExVat: Math.max(sanitizeNumber(invoice.amountExVat), 0),
          vatRate: [0, 6, 12, 25].includes(Number(invoice.vatRate)) ? (Number(invoice.vatRate) as 0 | 6 | 12 | 25) : 25,
          recurring: typeof invoice.recurring === "boolean" ? invoice.recurring : false
        }))
      : base.company.invoices,
    expenses: Array.isArray(company.expenses)
      ? company.expenses.map((expense) => ({
          id: typeof expense.id === "string" ? expense.id : `exp-${Math.random().toString(36).slice(2, 9)}`,
          date: typeof expense.date === "string" ? expense.date : toIsoDate(new Date()),
          description: typeof expense.description === "string" ? expense.description : "Expense",
          amountExVat: Math.max(sanitizeNumber(expense.amountExVat), 0),
          vatRate: [0, 6, 12, 25].includes(Number(expense.vatRate)) ? (Number(expense.vatRate) as 0 | 6 | 12 | 25) : 25,
          deductibleVat: typeof expense.deductibleVat === "boolean" ? expense.deductibleVat : true,
          deductibleIncomeTax: typeof expense.deductibleIncomeTax === "boolean" ? expense.deductibleIncomeTax : true
        }))
      : base.company.expenses,
    settings: {
      companyType: company.settings?.companyType === "enskild" ? "enskild" : "ab",
      vatPeriodMonths:
        company.settings?.vatPeriodMonths === 1 || company.settings?.vatPeriodMonths === 12
          ? company.settings.vatPeriodMonths
          : 3,
      vatPeriodStartMonth: clamp(Math.floor(sanitizeNumber(company.settings?.vatPeriodStartMonth, 1)), 1, 12),
      yearlyTaxRate: clamp(sanitizeNumber(company.settings?.yearlyTaxRate, base.company.settings.yearlyTaxRate), 0, 100)
    }
  };

  return {
    month,
    incomes: Array.isArray(source.incomes)
      ? source.incomes.map((income) => ({
          id: typeof income.id === "string" ? income.id : `inc-${Math.random().toString(36).slice(2, 9)}`,
          name: typeof income.name === "string" ? income.name : "Income",
          amount: Math.max(sanitizeNumber(income.amount), 0),
          source: income.source === "company" ? "company" : "manual"
        }))
      : base.incomes,
    bills,
    budgets: Array.isArray(source.budgets) ? source.budgets : base.budgets,
    loans: Array.isArray(source.loans) ? source.loans : base.loans,
    targetSavingsPercent:
      typeof source.targetSavingsPercent === "number" ? source.targetSavingsPercent : base.targetSavingsPercent,
    reminderDaysBefore:
      typeof source.reminderDaysBefore === "number" ? clamp(source.reminderDaysBefore, 1, 31) : base.reminderDaysBefore,
    householdProfile,
    company: normalizedCompany
  };
}
