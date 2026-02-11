export type ViewId =
  | "overview"
  | "bills"
  | "reminders"
  | "budgets"
  | "loans"
  | "analytics"
  | "company"
  | "settings";

export interface Income {
  id: string;
  name: string;
  amount: number;
  source: "manual" | "company";
}

export type BillSchedule = "recurring" | "one_time";

export interface Bill {
  id: string;
  name: string;
  amount: number;
  schedule: BillSchedule;
  startMonth?: string;
  month?: string;
  dueDate?: string;
  dueDay?: number;
  paidMonths: Record<string, boolean>;
}

export interface BudgetCategory {
  id: string;
  name: string;
  limit: number;
  spent: number;
}

export interface Loan {
  id: string;
  name: string;
  originalAmount: number;
  remainingAmount: number;
  interestRate: number;
  monthlyPayment: number;
}

export type AdultAgeBand = "18-24" | "25-50" | "51-70" | "71+";

export type ChildAgeBand = "0" | "1-3" | "4-6" | "7-10" | "11-14" | "15-17";

export interface HouseholdProfile {
  adults: number;
  adultAgeBand: AdultAgeBand;
  children: Record<ChildAgeBand, number>;
  allMealsAtHome: boolean;
}

export type CompanyType = "ab" | "enskild";

export type VatRate = 0 | 6 | 12 | 25;

export interface CompanyInvoice {
  id: string;
  date: string;
  description: string;
  amountExVat: number;
  vatRate: VatRate;
  recurring: boolean;
}

export interface CompanyExpense {
  id: string;
  date: string;
  description: string;
  amountExVat: number;
  vatRate: VatRate;
  deductibleVat: boolean;
  deductibleIncomeTax: boolean;
}

export interface CompanySettings {
  companyType: CompanyType;
  vatPeriodMonths: 1 | 3 | 12;
  vatPeriodStartMonth: number;
  yearlyTaxRate: number;
}

export interface CompanyLedger {
  invoices: CompanyInvoice[];
  expenses: CompanyExpense[];
  settings: CompanySettings;
}

export interface LedgerData {
  month: string;
  incomes: Income[];
  bills: Bill[];
  budgets: BudgetCategory[];
  loans: Loan[];
  targetSavingsPercent: number;
  reminderDaysBefore: number;
  householdProfile: HouseholdProfile;
  company: CompanyLedger;
}

export interface SavingsGuidance {
  minPercent: number;
  maxPercent: number;
  emergencyMonths: number;
  rationale: string;
}

export interface RecommendedAllocation {
  foodGuideline: number;
  entertainmentGuideline: number;
  personalGuideline: number;
  householdGuideline: number;
  savingsGuideline: number;
  foodRecommended: number;
  entertainmentRecommended: number;
  personalRecommended: number;
  householdRecommended: number;
  savingsRecommended: number;
  affordabilityRatio: number;
  totalGuidelineOutflow: number;
  totalRecommendedOutflow: number;
}

export interface BillReminder {
  billId: string;
  billName: string;
  amount: number;
  dueDay: number;
  dueDateIso: string;
  daysUntil: number;
  status: "overdue" | "due_today" | "due_soon" | "upcoming";
}

export interface VatPeriodSummary {
  startDate: string;
  endDate: string;
  outputVat: number;
  inputVat: number;
  vatToPay: number;
  taxableSalesExVat: number;
  taxableCostsExVat: number;
  deductibleIncomeTaxCostsExVat: number;
  profitBeforeTax: number;
  estimatedTaxReserve: number;
  estimatedCashAfterVatAndTaxReserve: number;
}

export interface YearlyTaxSummary {
  year: number;
  revenueExVat: number;
  deductibleCostExVat: number;
  profitBeforeTax: number;
  estimatedYearTax: number;
  estimatedProfitAfterTax: number;
  vatReservedForYear: number;
  estimatedCashAfterVatAndTaxReserve: number;
}
