import { type ReactNode, useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from "recharts";
import {
  AlarmClockCheck,
  BarChart3,
  BellRing,
  BriefcaseBusiness,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  HandCoins,
  Landmark,
  LayoutDashboard,
  Menu,
  PiggyBank,
  Plus,
  ReceiptText,
  Settings,
  Trash2,
  Upload,
  Wallet
} from "lucide-react";
import {
  calculateCompanyMonthlyNetIncome,
  calculateVatPeriodSummary,
  calculateYearlyTaxSummary,
  formatCurrency,
  formatMonthLabel,
  getBillDueDateForMonth,
  getBillReminders,
  getBillsForMonth,
  getDefaultData,
  getRecommendedAllocation,
  getSavingsGuidance,
  normalizeLedgerData,
  shiftMonth
} from "./finance";
import type { AdultAgeBand, BillSchedule, ChildAgeBand, CompanyType, LedgerData, VatRate, ViewId } from "./types";

declare global {
  interface Window {
    ledgerApi?: {
      load: () => Promise<unknown>;
      save: (data: LedgerData) => Promise<boolean>;
      exportData: (data: LedgerData) => Promise<{ ok: boolean; filePath?: string }>;
      importData: () => Promise<{ ok: boolean; data?: unknown }>;
    };
  }
}

const STORAGE_KEY = "ledger-premium-data-v1";

const NAV_ITEMS: Array<{ id: ViewId; label: string; icon: React.ComponentType<any> }> = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "bills", label: "Bills", icon: ReceiptText },
  { id: "reminders", label: "Reminders", icon: BellRing },
  { id: "budgets", label: "Budgets", icon: PiggyBank },
  { id: "loans", label: "Loans", icon: HandCoins },
  { id: "analytics", label: "Analytics", icon: BarChart3 },
  { id: "company", label: "Company", icon: BriefcaseBusiness },
  { id: "settings", label: "Settings", icon: Settings }
];

const CHART_COLORS = ["#1672ff", "#2f8dff", "#4ba5ff", "#87c6ff", "#cce4ff"];

const ADULT_AGE_OPTIONS: AdultAgeBand[] = ["18-24", "25-50", "51-70", "71+"];

const CHILD_AGE_BANDS: Array<{ band: ChildAgeBand; label: string }> = [
  { band: "0", label: "0 years" },
  { band: "1-3", label: "1-3 years" },
  { band: "4-6", label: "4-6 years" },
  { band: "7-10", label: "7-10 years" },
  { band: "11-14", label: "11-14 years" },
  { band: "15-17", label: "15-17 years" }
];

const VAT_RATES: VatRate[] = [25, 12, 6, 0];

function uid(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

function num(input: string): number {
  const parsed = Number(input);
  return Number.isFinite(parsed) ? parsed : 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function reorderById<T extends { id: string }>(items: T[], draggedId: string, targetId: string): T[] {
  const fromIndex = items.findIndex((item) => item.id === draggedId);
  const toIndex = items.findIndex((item) => item.id === targetId);
  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) {
    return items;
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function monthFromDateIso(dateIso: string): string | null {
  const match = dateIso.match(/^(\d{4})-(\d{2})-\d{2}$/);
  if (!match) return null;
  return `${match[1]}-${match[2]}`;
}

function statusLabel(status: "overdue" | "due_today" | "due_soon" | "upcoming"): string {
  if (status === "overdue") return "Overdue";
  if (status === "due_today") return "Due today";
  if (status === "due_soon") return "Due soon";
  return "Upcoming";
}

function billScheduleLabel(schedule: BillSchedule, month?: string): string {
  if (schedule === "one_time") {
    return month ? `One-time (${formatMonthLabel(month)})` : "One-time";
  }
  return "Recurring monthly";
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [activeView, setActiveView] = useState<ViewId>("overview");
  const [collapsed, setCollapsed] = useState(false);
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const [saveLabel, setSaveLabel] = useState("Loading local data...");
  const [data, setData] = useState<LedgerData>(getDefaultData());

  const [incomeForm, setIncomeForm] = useState({ name: "", amount: "", source: "manual" as "manual" | "company" });
  const [billForm, setBillForm] = useState({
    name: "",
    amount: "",
    dueDate: "",
    dueDay: "",
    schedule: "recurring" as BillSchedule
  });
  const [budgetForm, setBudgetForm] = useState({ name: "", limit: "", spent: "" });
  const [loanForm, setLoanForm] = useState({
    name: "",
    originalAmount: "",
    remainingAmount: "",
    interestRate: "",
    monthlyPayment: ""
  });
  const [invoiceForm, setInvoiceForm] = useState({
    date: todayIso(),
    description: "",
    amountExVat: "",
    vatRate: "25",
    recurring: false
  });
  const [expenseForm, setExpenseForm] = useState({
    date: todayIso(),
    description: "",
    amountExVat: "",
    vatRate: "25",
    deductibleVat: true,
    deductibleIncomeTax: true
  });
  const [dragBillId, setDragBillId] = useState<string | null>(null);
  const [dragInvoiceId, setDragInvoiceId] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;

    async function loadData() {
      try {
        let source: unknown = null;
        if (window.ledgerApi) {
          source = await window.ledgerApi.load();
        } else {
          const raw = localStorage.getItem(STORAGE_KEY);
          source = raw ? JSON.parse(raw) : null;
        }

        if (!alive) {
          return;
        }

        setData(normalizeLedgerData(source));
        setSaveLabel("All changes are saved locally.");
      } catch {
        if (alive) {
          setData(getDefaultData());
          setSaveLabel("Loaded defaults. Saving will continue locally.");
        }
      } finally {
        if (alive) {
          setReady(true);
        }
      }
    }

    loadData();

    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!ready) {
      return;
    }

    const timer = setTimeout(async () => {
      try {
        if (window.ledgerApi) {
          await window.ledgerApi.save(data);
        } else {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
        }
        setSaveLabel(`Saved ${new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}`);
      } catch {
        setSaveLabel("Unable to save data.");
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [data, ready]);

  const companyMonthlyNetIncome = useMemo(
    () => calculateCompanyMonthlyNetIncome(data.company, data.month),
    [data.company, data.month]
  );

  const monthlyIncome = useMemo(
    () =>
      data.incomes.reduce((sum, item) => {
        if (item.source === "company") {
          return sum + Math.max(companyMonthlyNetIncome, 0);
        }
        return sum + Math.max(item.amount, 0);
      }, 0),
    [data.incomes, companyMonthlyNetIncome]
  );

  const monthlyBills = useMemo(() => getBillsForMonth(data.bills, data.month), [data.bills, data.month]);

  const sortedMonthlyBills = useMemo(
    () =>
      [...monthlyBills].sort((a, b) => {
        const aPaid = !!a.paidMonths[data.month];
        const bPaid = !!b.paidMonths[data.month];
        if (aPaid !== bPaid) return aPaid ? 1 : -1;

        const aDue = getBillDueDateForMonth(a, data.month)?.getTime() ?? Number.MAX_SAFE_INTEGER;
        const bDue = getBillDueDateForMonth(b, data.month)?.getTime() ?? Number.MAX_SAFE_INTEGER;
        if (aDue !== bDue) return aDue - bDue;
        return a.name.localeCompare(b.name);
      }),
    [monthlyBills, data.month]
  );

  const totalBills = useMemo(
    () => monthlyBills.reduce((sum, bill) => sum + Math.max(bill.amount, 0), 0),
    [monthlyBills]
  );

  const paidBills = useMemo(
    () => monthlyBills.filter((bill) => bill.paidMonths[data.month]).length,
    [monthlyBills, data.month]
  );

  const budgetLimit = useMemo(
    () => data.budgets.reduce((sum, budget) => sum + Math.max(budget.limit, 0), 0),
    [data.budgets]
  );

  const budgetSpent = useMemo(
    () => data.budgets.reduce((sum, budget) => sum + Math.max(budget.spent, 0), 0),
    [data.budgets]
  );

  const totalLoanBalance = useMemo(
    () => data.loans.reduce((sum, loan) => sum + Math.max(loan.remainingAmount, 0), 0),
    [data.loans]
  );

  const monthlyLoanPayments = useMemo(
    () => data.loans.reduce((sum, loan) => sum + Math.max(loan.monthlyPayment, 0), 0),
    [data.loans]
  );

  const monthlyInterestEstimate = useMemo(
    () =>
      data.loans.reduce(
        (sum, loan) => sum + Math.max(loan.remainingAmount, 0) * (Math.max(loan.interestRate, 0) / 100 / 12),
        0
      ),
    [data.loans]
  );

  const fixedExpenses = totalBills + monthlyLoanPayments;
  const totalExpenses = totalBills + budgetSpent + monthlyLoanPayments;
  const moneyLeft = monthlyIncome - totalExpenses;
  const yearlyIncome = monthlyIncome * 12;

  const savingsGuidance = getSavingsGuidance(monthlyIncome);
  const emergencyBufferTarget = totalExpenses * savingsGuidance.emergencyMonths;

  const allocation = useMemo(
    () =>
      getRecommendedAllocation({
        monthlyIncome,
        fixedExpenses,
        targetSavingsPercent: data.targetSavingsPercent,
        householdProfile: data.householdProfile
      }),
    [monthlyIncome, fixedExpenses, data.targetSavingsPercent, data.householdProfile]
  );

  const projectedYearlySavings = Math.max(allocation.savingsRecommended, 0) * 12;

  const billReminders = useMemo(
    () =>
      getBillReminders({
        bills: data.bills,
        month: data.month,
        reminderDaysBefore: data.reminderDaysBefore
      }),
    [data.bills, data.month, data.reminderDaysBefore]
  );

  const urgentReminders = billReminders.filter((reminder) => reminder.status !== "upcoming");

  const dueBillIdSet = useMemo(() => new Set(monthlyBills.map((bill) => bill.id)), [monthlyBills]);

  const sortedBillsForLibrary = useMemo(
    () =>
      [...data.bills].sort((a, b) => {
        const aDue = dueBillIdSet.has(a.id);
        const bDue = dueBillIdSet.has(b.id);
        if (aDue !== bDue) return aDue ? -1 : 1;

        const aPaid = aDue ? !!a.paidMonths[data.month] : false;
        const bPaid = bDue ? !!b.paidMonths[data.month] : false;
        if (aPaid !== bPaid) return aPaid ? 1 : -1;

        const aDueTime = aDue ? getBillDueDateForMonth(a, data.month)?.getTime() ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
        const bDueTime = bDue ? getBillDueDateForMonth(b, data.month)?.getTime() ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
        if (aDueTime !== bDueTime) return aDueTime - bDueTime;
        return a.name.localeCompare(b.name);
      }),
    [data.bills, dueBillIdSet, data.month]
  );

  const vatSummary = useMemo(() => calculateVatPeriodSummary(data.company, data.month), [data.company, data.month]);
  const yearlyTaxSummary = useMemo(
    () => calculateYearlyTaxSummary(data.company, Number(data.month.slice(0, 4))),
    [data.company, data.month]
  );

  const addIncome = () => {
    if (!incomeForm.name.trim()) {
      return;
    }
    if (incomeForm.source === "manual" && num(incomeForm.amount) <= 0) {
      return;
    }

    setData((prev) => ({
      ...prev,
      incomes: [
        ...prev.incomes,
        {
          id: uid("inc"),
          name: incomeForm.name.trim(),
          amount: incomeForm.source === "manual" ? num(incomeForm.amount) : 0,
          source: incomeForm.source
        }
      ]
    }));

    setIncomeForm({ name: "", amount: "", source: "manual" });
  };

  const addBill = () => {
    if (!billForm.name.trim() || num(billForm.amount) <= 0) {
      return;
    }

    const selectedDueMonth = billForm.dueDate ? monthFromDateIso(billForm.dueDate) : null;
    const resolvedMonth = selectedDueMonth ?? data.month;
    const dueDayFromDate = billForm.dueDate ? Number(billForm.dueDate.slice(-2)) : undefined;
    const fallbackDueDay = num(billForm.dueDay) || undefined;
    const dueDay = dueDayFromDate ?? fallbackDueDay;

    setData((prev) => ({
      ...prev,
      bills: [
        ...prev.bills,
        {
          id: uid("bill"),
          name: billForm.name.trim(),
          amount: num(billForm.amount),
          schedule: billForm.schedule,
          startMonth: billForm.schedule === "recurring" ? resolvedMonth : undefined,
          month: billForm.schedule === "one_time" ? resolvedMonth : undefined,
          dueDate: billForm.dueDate || undefined,
          dueDay,
          paidMonths: {}
        }
      ]
    }));

    setBillForm({ name: "", amount: "", dueDate: "", dueDay: "", schedule: "recurring" });
  };

  const addBudget = () => {
    if (!budgetForm.name.trim() || num(budgetForm.limit) <= 0) {
      return;
    }

    setData((prev) => ({
      ...prev,
      budgets: [
        ...prev.budgets,
        {
          id: uid("bud"),
          name: budgetForm.name.trim(),
          limit: num(budgetForm.limit),
          spent: Math.max(0, num(budgetForm.spent))
        }
      ]
    }));

    setBudgetForm({ name: "", limit: "", spent: "" });
  };

  const addLoan = () => {
    if (!loanForm.name.trim() || num(loanForm.remainingAmount) <= 0) {
      return;
    }

    setData((prev) => ({
      ...prev,
      loans: [
        ...prev.loans,
        {
          id: uid("loan"),
          name: loanForm.name.trim(),
          originalAmount: Math.max(num(loanForm.originalAmount), num(loanForm.remainingAmount)),
          remainingAmount: num(loanForm.remainingAmount),
          interestRate: Math.max(num(loanForm.interestRate), 0),
          monthlyPayment: Math.max(num(loanForm.monthlyPayment), 0)
        }
      ]
    }));

    setLoanForm({ name: "", originalAmount: "", remainingAmount: "", interestRate: "", monthlyPayment: "" });
  };

  const addInvoice = () => {
    if (!invoiceForm.description.trim() || num(invoiceForm.amountExVat) <= 0 || !invoiceForm.date) {
      return;
    }

    setData((prev) => ({
      ...prev,
      company: {
        ...prev.company,
        invoices: [
          ...prev.company.invoices,
          {
            id: uid("inv"),
            date: invoiceForm.date,
            description: invoiceForm.description.trim(),
            amountExVat: Math.max(num(invoiceForm.amountExVat), 0),
            vatRate: (num(invoiceForm.vatRate) as VatRate) || 25,
            recurring: invoiceForm.recurring
          }
        ]
      }
    }));

    setInvoiceForm({ date: todayIso(), description: "", amountExVat: "", vatRate: "25", recurring: false });
  };

  const addExpense = () => {
    if (!expenseForm.description.trim() || num(expenseForm.amountExVat) <= 0 || !expenseForm.date) {
      return;
    }

    setData((prev) => ({
      ...prev,
      company: {
        ...prev.company,
        expenses: [
          ...prev.company.expenses,
          {
            id: uid("exp"),
            date: expenseForm.date,
            description: expenseForm.description.trim(),
            amountExVat: Math.max(num(expenseForm.amountExVat), 0),
            vatRate: (num(expenseForm.vatRate) as VatRate) || 25,
            deductibleVat: expenseForm.deductibleVat,
            deductibleIncomeTax: expenseForm.deductibleIncomeTax
          }
        ]
      }
    }));

    setExpenseForm({
      date: todayIso(),
      description: "",
      amountExVat: "",
      vatRate: "25",
      deductibleVat: true,
      deductibleIncomeTax: true
    });
  };

  const toggleBillPaid = (billId: string) => {
    setData((prev) => ({
      ...prev,
      bills: prev.bills.map((bill) => {
        if (bill.id !== billId) {
          return bill;
        }

        return {
          ...bill,
          paidMonths: {
            ...bill.paidMonths,
            [prev.month]: !bill.paidMonths[prev.month]
          }
        };
      })
    }));
  };

  const removeIncome = (incomeId: string) => {
    setData((prev) => ({ ...prev, incomes: prev.incomes.filter((income) => income.id !== incomeId) }));
  };

  const removeBill = (billId: string) => {
    setData((prev) => ({ ...prev, bills: prev.bills.filter((bill) => bill.id !== billId) }));
  };

  const removeBudget = (budgetId: string) => {
    setData((prev) => ({ ...prev, budgets: prev.budgets.filter((budget) => budget.id !== budgetId) }));
  };

  const removeLoan = (loanId: string) => {
    setData((prev) => ({ ...prev, loans: prev.loans.filter((loan) => loan.id !== loanId) }));
  };

  const removeInvoice = (invoiceId: string) => {
    setData((prev) => ({
      ...prev,
      company: {
        ...prev.company,
        invoices: prev.company.invoices.filter((invoice) => invoice.id !== invoiceId)
      }
    }));
  };

  const removeExpense = (expenseId: string) => {
    setData((prev) => ({
      ...prev,
      company: {
        ...prev.company,
        expenses: prev.company.expenses.filter((expense) => expense.id !== expenseId)
      }
    }));
  };

  const reorderBills = (targetBillId: string) => {
    if (!dragBillId || dragBillId === targetBillId) return;
    setData((prev) => ({
      ...prev,
      bills: reorderById(prev.bills, dragBillId, targetBillId)
    }));
    setDragBillId(null);
  };

  const reorderInvoices = (targetInvoiceId: string) => {
    if (!dragInvoiceId || dragInvoiceId === targetInvoiceId) return;
    setData((prev) => ({
      ...prev,
      company: {
        ...prev.company,
        invoices: reorderById(prev.company.invoices, dragInvoiceId, targetInvoiceId)
      }
    }));
    setDragInvoiceId(null);
  };

  const setMonth = (delta: number) => {
    setData((prev) => ({ ...prev, month: shiftMonth(prev.month, delta) }));
  };

  const exportData = async () => {
    if (window.ledgerApi) {
      const result = await window.ledgerApi.exportData(data);
      if (result.ok) {
        setSaveLabel(`Exported to ${result.filePath ?? "file"}`);
      }
      return;
    }

    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "ledger-export.json";
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const importData = async () => {
    if (!window.ledgerApi) {
      setSaveLabel("Import is available in the desktop app.");
      return;
    }

    const result = await window.ledgerApi.importData();
    if (result.ok && result.data) {
      setData(normalizeLedgerData(result.data));
      setSaveLabel("Imported and saved.");
    }
  };

  const analyticsCashflow = [
    { label: "Income", value: monthlyIncome },
    { label: "Expenses", value: totalExpenses },
    { label: "Left", value: moneyLeft }
  ];

  const analyticsObligations = [
    { name: "Bills", value: totalBills },
    { name: "Budgets", value: budgetSpent },
    { name: "Loan Payments", value: monthlyLoanPayments }
  ].filter((item) => item.value > 0);

  const paymentProgress = [
    { name: "Paid", value: paidBills },
    { name: "Left", value: Math.max(monthlyBills.length - paidBills, 0) }
  ];

  const recommendedPlanData = [
    { name: "Food", value: allocation.foodRecommended },
    { name: "Entertainment", value: allocation.entertainmentRecommended },
    { name: "Personal", value: allocation.personalRecommended },
    { name: "Shared", value: allocation.householdRecommended },
    { name: "Savings", value: allocation.savingsRecommended }
  ].filter((entry) => entry.value > 0);

  const sortedInvoices = data.company.invoices;
  const sortedExpenses = [...data.company.expenses].sort((a, b) => b.date.localeCompare(a.date));

  return (
    <div className="app-shell">
      <aside className={`sidebar ${collapsed ? "collapsed" : ""} ${mobileSidebar ? "mobile-open" : ""}`}>
        <div className="sidebar-top">
          <button className="icon-btn" onClick={() => setCollapsed((prev) => !prev)} aria-label="Toggle sidebar">
            <Menu size={18} />
          </button>
          {!collapsed ? <span className="brand">Ledger+</span> : null}
        </div>

        <nav className="nav-links">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                className={`nav-link ${active ? "active" : ""}`}
                onClick={() => {
                  setActiveView(item.id);
                  setMobileSidebar(false);
                }}
              >
                <Icon size={18} />
                {!collapsed ? <span>{item.label}</span> : null}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-foot">
          {!collapsed ? (
            <>
              <div className="small-label">Urgent reminders</div>
              <div className="sidebar-number">{urgentReminders.length}</div>
            </>
          ) : (
            <BellRing size={18} />
          )}
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <div className="topbar-left">
            <button className="icon-btn mobile-only" onClick={() => setMobileSidebar(true)} aria-label="Open sidebar">
              <Menu size={18} />
            </button>
            <div>
              <h1>{formatMonthLabel(data.month)}</h1>
              <p>{saveLabel}</p>
            </div>
          </div>

          <div className="topbar-controls">
            <div className="month-switcher">
              <button className="icon-btn" onClick={() => setMonth(-1)} aria-label="Previous month">
                <ChevronLeft size={16} />
              </button>
              <span>{formatMonthLabel(data.month)}</span>
              <button className="icon-btn" onClick={() => setMonth(1)} aria-label="Next month">
                <ChevronRight size={16} />
              </button>
            </div>
            <button className="icon-btn" onClick={exportData} aria-label="Export">
              <Download size={16} />
            </button>
            <button className="icon-btn" onClick={importData} aria-label="Import">
              <Upload size={16} />
            </button>
          </div>
        </header>

        <section className="metrics-grid">
          <MetricCard icon={<Wallet size={18} />} label="Monthly Income" value={formatCurrency(monthlyIncome)} />
          <MetricCard icon={<ReceiptText size={18} />} label="Monthly Expenses" value={formatCurrency(totalExpenses)} />
          <MetricCard
            icon={<Landmark size={18} />}
            label="Money Left"
            value={formatCurrency(moneyLeft)}
            accent={moneyLeft >= 0 ? "positive" : "negative"}
          />
          <MetricCard icon={<BarChart3 size={18} />} label="Yearly Income" value={formatCurrency(yearlyIncome)} />
        </section>

        {activeView === "overview" ? (
          <section className="view-grid">
            <div className="card">
              <h3>Financial Snapshot</h3>
              <div className="row-line">
                <span>Paid bills this month</span>
                <strong>
                  {paidBills}/{monthlyBills.length}
                </strong>
              </div>
              <div className="row-line">
                <span>Bills left to complete</span>
                <strong>{Math.max(monthlyBills.length - paidBills, 0)}</strong>
              </div>
              <div className="row-line">
                <span>Urgent reminders</span>
                <strong>{urgentReminders.length}</strong>
              </div>
              <div className="row-line">
                <span>Total loan balance</span>
                <strong>{formatCurrency(totalLoanBalance)}</strong>
              </div>
              <div className="row-line">
                <span>Monthly interest estimate</span>
                <strong>{formatCurrency(monthlyInterestEstimate)}</strong>
              </div>
            </div>

            <div className="card">
              <h3>Konsumentverket-Based Plan</h3>
              <p className="muted">Dynamic recommendation from household profile, income, and fixed commitments.</p>
              <div className="row-line">
                <span>Save this month</span>
                <strong>{formatCurrency(allocation.savingsRecommended)}</strong>
              </div>
              <div className="row-line">
                <span>Food budget target</span>
                <strong>{formatCurrency(allocation.foodRecommended)}</strong>
              </div>
              <div className="row-line">
                <span>Entertainment target</span>
                <strong>{formatCurrency(allocation.entertainmentRecommended)}</strong>
              </div>
              <div className="row-line">
                <span>Projected yearly savings</span>
                <strong>{formatCurrency(projectedYearlySavings)}</strong>
              </div>
              <div className="row-line">
                <span>Suggested emergency buffer</span>
                <strong>{formatCurrency(emergencyBufferTarget)}</strong>
              </div>
              {allocation.affordabilityRatio < 1 ? (
                <p className="muted small warning-text">
                  This month is below full guideline capacity, so recommendations are scaled to fit your actual margin.
                </p>
              ) : null}
            </div>

            <div className="card wide">
              <h3>Quick Bills for {formatMonthLabel(data.month)}</h3>
              {sortedMonthlyBills.length === 0 ? (
                <p className="muted">No due bills this month.</p>
              ) : (
                <div className="list">
                  {sortedMonthlyBills.map((bill) => {
                    const paid = !!bill.paidMonths[data.month];
                    const dueDate = getBillDueDateForMonth(bill, data.month);
                    return (
                      <div className={`list-item ${paid ? "paid-item" : ""}`} key={bill.id}>
                        <div>
                          <div className="item-title">{bill.name}</div>
                          <div className="item-subtitle">
                            {billScheduleLabel(bill.schedule, bill.month)}
                            {dueDate ? ` • Due ${dueDate.toLocaleDateString("sv-SE")}` : ""}
                          </div>
                        </div>
                        <div className="item-actions">
                          <span>{formatCurrency(bill.amount)}</span>
                          <button
                            className={`ghost-btn checkmark-btn ${paid ? "checked" : ""}`}
                            onClick={() => toggleBillPaid(bill.id)}
                            title="Mark as paid"
                          >
                            <CheckCircle2 size={16} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        ) : null}

        {activeView === "bills" ? (
          <section className="view-grid">
            <div className="card">
              <h3>Add Bill</h3>
              <div className="form-grid">
                <input
                  placeholder="Bill name"
                  value={billForm.name}
                  onChange={(event) => setBillForm((prev) => ({ ...prev, name: event.target.value }))}
                />
                <input
                  placeholder="Amount (SEK)"
                  type="number"
                  value={billForm.amount}
                  onChange={(event) => setBillForm((prev) => ({ ...prev, amount: event.target.value }))}
                />
                <input
                  type="date"
                  value={billForm.dueDate}
                  onChange={(event) => setBillForm((prev) => ({ ...prev, dueDate: event.target.value }))}
                />
                <label className="checkbox-label glass-checkbox">
                  <input
                    type="checkbox"
                    checked={billForm.schedule === "recurring"}
                    onChange={(event) =>
                      setBillForm((prev) => ({ ...prev, schedule: event.target.checked ? "recurring" : "one_time" }))
                    }
                  />
                  Recurring every month
                </label>
                <input
                  placeholder="Fallback due day"
                  type="number"
                  min={1}
                  max={31}
                  value={billForm.dueDay}
                  onChange={(event) => setBillForm((prev) => ({ ...prev, dueDay: event.target.value }))}
                />
              </div>
              <button className="primary-btn" onClick={addBill}>
                <Plus size={16} /> Add bill
              </button>
            </div>

            <div className="card wide">
              <h3>Bill Library</h3>
              <p className="muted">Recurring bills repeat monthly. One-time bills only apply to the selected month.</p>
              <div className="list">
                {sortedBillsForLibrary.map((bill) => {
                  const paid = !!bill.paidMonths[data.month] && dueBillIdSet.has(bill.id);
                  const dueThisMonth = dueBillIdSet.has(bill.id);
                  const dueDate = dueThisMonth ? getBillDueDateForMonth(bill, data.month) : null;
                  return (
                    <div
                      className={`list-item draggable-item ${dragBillId === bill.id ? "dragging" : ""} ${paid ? "paid-item" : ""}`}
                      key={bill.id}
                      draggable
                      onDragStart={() => setDragBillId(bill.id)}
                      onDragEnd={() => setDragBillId(null)}
                      onDragOver={(event) => event.preventDefault()}
                      onDrop={() => reorderBills(bill.id)}
                    >
                      <div>
                        <div className="item-title">{bill.name}</div>
                        <div className="item-subtitle">
                          {billScheduleLabel(bill.schedule, bill.month)}
                          {dueDate ? ` • Due ${dueDate.toLocaleDateString("sv-SE")}` : ""}
                          {dueThisMonth ? " • Due this month" : " • Not due this month"}
                        </div>
                      </div>
                      <div className="item-actions">
                        <span>{formatCurrency(bill.amount)}</span>
                        {dueThisMonth ? (
                          <button className={`ghost-btn checkmark-btn ${paid ? "checked" : ""}`} onClick={() => toggleBillPaid(bill.id)}>
                            <CheckCircle2 size={16} />
                          </button>
                        ) : null}
                        <button className="ghost-btn" onClick={() => removeBill(bill.id)}>
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        ) : null}

        {activeView === "reminders" ? (
          <section className="view-grid">
            <div className="card">
              <h3>Reminder Settings</h3>
              <p className="muted">Show reminders this many days before due date.</p>
              <input
                type="range"
                min={1}
                max={20}
                value={data.reminderDaysBefore}
                onChange={(event) => {
                  const days = num(event.target.value);
                  setData((prev) => ({ ...prev, reminderDaysBefore: clamp(days, 1, 31) }));
                }}
              />
              <div className="row-line">
                <span>Days before due date</span>
                <strong>{data.reminderDaysBefore}</strong>
              </div>
              <div className="row-line">
                <span>Active reminders this month</span>
                <strong>{billReminders.length}</strong>
              </div>
            </div>

            <div className="card wide">
              <h3>Upcoming Bill Reminders</h3>
              {billReminders.length === 0 ? (
                <p className="muted">No reminders. Add due dates to bills to enable reminder tracking.</p>
              ) : (
                <div className="list">
                  {billReminders.map((reminder) => (
                    <div className="list-item" key={reminder.billId}>
                      <div>
                        <div className="item-title">{reminder.billName}</div>
                        <div className="item-subtitle">
                          Due day {reminder.dueDay} • {statusLabel(reminder.status)}
                          {reminder.daysUntil >= 0
                            ? ` (${reminder.daysUntil} days left)`
                            : ` (${Math.abs(reminder.daysUntil)} days late)`}
                        </div>
                      </div>
                      <div className="item-actions">
                        <span>{formatCurrency(reminder.amount)}</span>
                        <span className={`reminder-badge ${reminder.status}`}>{statusLabel(reminder.status)}</span>
                        <button className="ghost-btn checkmark-btn" onClick={() => toggleBillPaid(reminder.billId)} title="Mark paid">
                          <AlarmClockCheck size={16} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        ) : null}

        {activeView === "budgets" ? (
          <section className="view-grid">
            <div className="card">
              <h3>Add Budget Category</h3>
              <div className="form-grid">
                <input
                  placeholder="Category name"
                  value={budgetForm.name}
                  onChange={(event) => setBudgetForm((prev) => ({ ...prev, name: event.target.value }))}
                />
                <input
                  placeholder="Monthly limit"
                  type="number"
                  value={budgetForm.limit}
                  onChange={(event) => setBudgetForm((prev) => ({ ...prev, limit: event.target.value }))}
                />
                <input
                  placeholder="Spent so far"
                  type="number"
                  value={budgetForm.spent}
                  onChange={(event) => setBudgetForm((prev) => ({ ...prev, spent: event.target.value }))}
                />
              </div>
              <button className="primary-btn" onClick={addBudget}>
                <Plus size={16} /> Add budget
              </button>
            </div>

            <div className="card wide">
              <h3>Budget Control</h3>
              <div className="list">
                {data.budgets.map((budget) => {
                  const usage = budget.limit > 0 ? (budget.spent / budget.limit) * 100 : 0;
                  return (
                    <div key={budget.id} className="list-item budget-item">
                      <div>
                        <div className="item-title">{budget.name}</div>
                        <div className="item-subtitle">
                          {formatCurrency(budget.spent)} / {formatCurrency(budget.limit)} ({usage.toFixed(0)}%)
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(budget.limit, 1)}
                          value={Math.min(budget.spent, Math.max(budget.limit, 1))}
                          onChange={(event) => {
                            const spent = num(event.target.value);
                            setData((prev) => ({
                              ...prev,
                              budgets: prev.budgets.map((item) =>
                                item.id === budget.id ? { ...item, spent: Math.max(spent, 0) } : item
                              )
                            }));
                          }}
                        />
                      </div>
                      <button className="ghost-btn" onClick={() => removeBudget(budget.id)}>
                        <Trash2 size={16} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        ) : null}

        {activeView === "loans" ? (
          <section className="view-grid">
            <div className="card">
              <h3>Add Loan</h3>
              <div className="form-grid">
                <input
                  placeholder="Loan name"
                  value={loanForm.name}
                  onChange={(event) => setLoanForm((prev) => ({ ...prev, name: event.target.value }))}
                />
                <input
                  placeholder="Original amount"
                  type="number"
                  value={loanForm.originalAmount}
                  onChange={(event) => setLoanForm((prev) => ({ ...prev, originalAmount: event.target.value }))}
                />
                <input
                  placeholder="Remaining amount"
                  type="number"
                  value={loanForm.remainingAmount}
                  onChange={(event) => setLoanForm((prev) => ({ ...prev, remainingAmount: event.target.value }))}
                />
                <input
                  placeholder="Interest %"
                  type="number"
                  value={loanForm.interestRate}
                  onChange={(event) => setLoanForm((prev) => ({ ...prev, interestRate: event.target.value }))}
                />
                <input
                  placeholder="Monthly payment"
                  type="number"
                  value={loanForm.monthlyPayment}
                  onChange={(event) => setLoanForm((prev) => ({ ...prev, monthlyPayment: event.target.value }))}
                />
              </div>
              <button className="primary-btn" onClick={addLoan}>
                <Plus size={16} /> Add loan
              </button>
            </div>

            <div className="card wide">
              <h3>Loan Portfolio</h3>
              <div className="row-line">
                <span>Total remaining loan balance</span>
                <strong>{formatCurrency(totalLoanBalance)}</strong>
              </div>
              <div className="row-line">
                <span>Estimated monthly interest</span>
                <strong>{formatCurrency(monthlyInterestEstimate)}</strong>
              </div>
              <div className="list">
                {data.loans.map((loan) => {
                  const progress = loan.originalAmount > 0 ? 100 - (loan.remainingAmount / loan.originalAmount) * 100 : 0;
                  const monthsLeft = loan.monthlyPayment > 0 ? Math.ceil(loan.remainingAmount / loan.monthlyPayment) : null;
                  return (
                    <div key={loan.id} className="list-item loan-item">
                      <div>
                        <div className="item-title">{loan.name}</div>
                        <div className="item-subtitle">
                          {formatCurrency(loan.remainingAmount)} left at {loan.interestRate.toFixed(2)}%
                        </div>
                        <div className="item-subtitle">
                          Progress {Math.max(progress, 0).toFixed(0)}%
                          {monthsLeft ? ` • ~${monthsLeft} months left` : ""}
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(loan.originalAmount, 1)}
                          value={Math.min(loan.remainingAmount, Math.max(loan.originalAmount, 1))}
                          onChange={(event) => {
                            const remaining = num(event.target.value);
                            setData((prev) => ({
                              ...prev,
                              loans: prev.loans.map((item) =>
                                item.id === loan.id ? { ...item, remainingAmount: Math.max(remaining, 0) } : item
                              )
                            }));
                          }}
                        />
                      </div>
                      <button className="ghost-btn" onClick={() => removeLoan(loan.id)}>
                        <Trash2 size={16} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        ) : null}

        {activeView === "analytics" ? (
          <section className="view-grid">
            <div className="card chart-card">
              <h3>Monthly Cashflow</h3>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={analyticsCashflow}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#d7e5ff" />
                  <XAxis dataKey="label" stroke="#5c6f92" />
                  <YAxis stroke="#5c6f92" />
                  <Tooltip formatter={(value: number | string | undefined) => formatCurrency(Number(value ?? 0))} />
                  <Bar dataKey="value" radius={[8, 8, 0, 0]}>
                    {analyticsCashflow.map((entry, index) => (
                      <Cell key={`${entry.label}-${index}`} fill={entry.value >= 0 ? CHART_COLORS[index] : "#ec4f70"} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="card chart-card">
              <h3>Expense Composition</h3>
              <ResponsiveContainer width="100%" height={260}>
                <PieChart>
                  <Pie data={analyticsObligations} dataKey="value" nameKey="name" innerRadius={55} outerRadius={85}>
                    {analyticsObligations.map((entry, index) => (
                      <Cell key={`${entry.name}-${index}`} fill={CHART_COLORS[index % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(value: number | string | undefined) => formatCurrency(Number(value ?? 0))} />
                </PieChart>
              </ResponsiveContainer>
            </div>

            <div className="card chart-card wide">
              <h3>Recommended Allocation</h3>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={recommendedPlanData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#d7e5ff" />
                  <XAxis dataKey="name" stroke="#5c6f92" />
                  <YAxis stroke="#5c6f92" />
                  <Tooltip formatter={(value: number | string | undefined) => formatCurrency(Number(value ?? 0))} />
                  <Bar dataKey="value" radius={[8, 8, 0, 0]} fill="#1672ff" />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="card chart-card wide">
              <h3>Bill Completion</h3>
              <ResponsiveContainer width="100%" height={260}>
                <LineChart data={paymentProgress}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#d7e5ff" />
                  <XAxis dataKey="name" stroke="#5c6f92" />
                  <YAxis stroke="#5c6f92" />
                  <Tooltip />
                  <Line type="monotone" dataKey="value" stroke="#1672ff" strokeWidth={3} dot={{ r: 5 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </section>
        ) : null}

        {activeView === "company" ? (
          <section className="view-grid">
            <div className="card">
              <h3>Company Settings</h3>
              <div className="form-grid">
                <label>
                  Company type
                  <select
                    value={data.company.settings.companyType}
                    onChange={(event) => {
                      const companyType = event.target.value as CompanyType;
                      setData((prev) => ({
                        ...prev,
                        company: {
                          ...prev.company,
                          settings: {
                            ...prev.company.settings,
                            companyType,
                            yearlyTaxRate: companyType === "ab" ? 20.6 : prev.company.settings.yearlyTaxRate
                          }
                        }
                      }));
                    }}
                  >
                    <option value="ab">Aktiebolag (AB)</option>
                    <option value="enskild">Enskild firma</option>
                  </select>
                </label>
                <label>
                  VAT period
                  <select
                    value={String(data.company.settings.vatPeriodMonths)}
                    onChange={(event) => {
                      const value = Number(event.target.value);
                      const vatPeriodMonths = (value === 1 || value === 12 ? value : 3) as 1 | 3 | 12;
                      setData((prev) => ({
                        ...prev,
                        company: {
                          ...prev.company,
                          settings: {
                            ...prev.company.settings,
                            vatPeriodMonths
                          }
                        }
                      }));
                    }}
                  >
                    <option value="1">Monthly</option>
                    <option value="3">Quarterly</option>
                    <option value="12">Yearly</option>
                  </select>
                </label>
                <label>
                  VAT period starts month
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={data.company.settings.vatPeriodStartMonth}
                    onChange={(event) => {
                      const vatPeriodStartMonth = clamp(num(event.target.value), 1, 12);
                      setData((prev) => ({
                        ...prev,
                        company: {
                          ...prev.company,
                          settings: {
                            ...prev.company.settings,
                            vatPeriodStartMonth
                          }
                        }
                      }));
                    }}
                  />
                </label>
                <label>
                  Year-end tax rate %
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={data.company.settings.yearlyTaxRate}
                    onChange={(event) => {
                      const yearlyTaxRate = clamp(num(event.target.value), 0, 100);
                      setData((prev) => ({
                        ...prev,
                        company: {
                          ...prev.company,
                          settings: {
                            ...prev.company.settings,
                            yearlyTaxRate
                          }
                        }
                      }));
                    }}
                  />
                </label>
              </div>
              <p className="muted small">
                VAT calculation uses invoices (output VAT) minus deductible expense VAT (input VAT) for the selected
                reporting period.
              </p>
              <div className="row-line">
                <span>Estimated company net income this month</span>
                <strong>{formatCurrency(companyMonthlyNetIncome)}</strong>
              </div>
            </div>

            <div className="card">
              <h3>Add Invoice</h3>
              <div className="form-grid">
                <input
                  type="date"
                  value={invoiceForm.date}
                  onChange={(event) => setInvoiceForm((prev) => ({ ...prev, date: event.target.value }))}
                />
                <input
                  placeholder="Description"
                  value={invoiceForm.description}
                  onChange={(event) => setInvoiceForm((prev) => ({ ...prev, description: event.target.value }))}
                />
                <input
                  placeholder="Amount ex VAT"
                  type="number"
                  value={invoiceForm.amountExVat}
                  onChange={(event) => setInvoiceForm((prev) => ({ ...prev, amountExVat: event.target.value }))}
                />
                <select
                  value={invoiceForm.vatRate}
                  onChange={(event) => setInvoiceForm((prev) => ({ ...prev, vatRate: event.target.value }))}
                >
                  {VAT_RATES.map((rate) => (
                    <option key={rate} value={String(rate)}>
                      {rate}% VAT
                    </option>
                  ))}
                </select>
                <label className="checkbox-label glass-checkbox">
                  <input
                    type="checkbox"
                    checked={invoiceForm.recurring}
                    onChange={(event) => setInvoiceForm((prev) => ({ ...prev, recurring: event.target.checked }))}
                  />
                  Recurring monthly invoice
                </label>
              </div>
              <button className="primary-btn" onClick={addInvoice}>
                <Plus size={16} /> Add invoice
              </button>
            </div>

            <div className="card">
              <h3>Add Expense</h3>
              <div className="form-grid">
                <input
                  type="date"
                  value={expenseForm.date}
                  onChange={(event) => setExpenseForm((prev) => ({ ...prev, date: event.target.value }))}
                />
                <input
                  placeholder="Description"
                  value={expenseForm.description}
                  onChange={(event) => setExpenseForm((prev) => ({ ...prev, description: event.target.value }))}
                />
                <input
                  placeholder="Amount ex VAT"
                  type="number"
                  value={expenseForm.amountExVat}
                  onChange={(event) => setExpenseForm((prev) => ({ ...prev, amountExVat: event.target.value }))}
                />
                <select
                  value={expenseForm.vatRate}
                  onChange={(event) => setExpenseForm((prev) => ({ ...prev, vatRate: event.target.value }))}
                >
                  {VAT_RATES.map((rate) => (
                    <option key={rate} value={String(rate)}>
                      {rate}% VAT
                    </option>
                  ))}
                </select>
              </div>
              <div className="checkbox-row">
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={expenseForm.deductibleVat}
                    onChange={(event) => setExpenseForm((prev) => ({ ...prev, deductibleVat: event.target.checked }))}
                  />
                  Deductible VAT
                </label>
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={expenseForm.deductibleIncomeTax}
                    onChange={(event) =>
                      setExpenseForm((prev) => ({ ...prev, deductibleIncomeTax: event.target.checked }))
                    }
                  />
                  Deductible in income tax
                </label>
              </div>
              <button className="primary-btn" onClick={addExpense}>
                <Plus size={16} /> Add expense
              </button>
            </div>

            <div className="card wide">
              <h3>VAT Summary ({vatSummary.startDate} to {vatSummary.endDate})</h3>
              <div className="row-line">
                <span>Taxable sales (ex VAT)</span>
                <strong>{formatCurrency(vatSummary.taxableSalesExVat)}</strong>
              </div>
              <div className="row-line">
                <span>Deductible VAT expenses (ex VAT)</span>
                <strong>{formatCurrency(vatSummary.taxableCostsExVat)}</strong>
              </div>
              <div className="row-line">
                <span>Deductible income-tax expenses (ex VAT)</span>
                <strong>{formatCurrency(vatSummary.deductibleIncomeTaxCostsExVat)}</strong>
              </div>
              <div className="row-line">
                <span>Output VAT (invoices)</span>
                <strong>{formatCurrency(vatSummary.outputVat)}</strong>
              </div>
              <div className="row-line">
                <span>Input VAT (deductible expenses)</span>
                <strong>{formatCurrency(vatSummary.inputVat)}</strong>
              </div>
              <div className="row-line">
                <span>VAT to pay / reclaim</span>
                <strong className={vatSummary.vatToPay >= 0 ? "warning-text" : "success-text"}>
                  {formatCurrency(vatSummary.vatToPay)}
                </strong>
              </div>
              <div className="row-line">
                <span>Profit before tax (ex VAT)</span>
                <strong>{formatCurrency(vatSummary.profitBeforeTax)}</strong>
              </div>
              <div className="row-line">
                <span>Tax reserve for period</span>
                <strong>{formatCurrency(vatSummary.estimatedTaxReserve)}</strong>
              </div>
              <div className="row-line">
                <span>Estimated cash after VAT + tax reserve</span>
                <strong>{formatCurrency(vatSummary.estimatedCashAfterVatAndTaxReserve)}</strong>
              </div>
              <p className="muted small">
                Profit is calculated from ex-VAT amounts. VAT is reported separately to Skatteverket and does not reduce
                accounting profit by itself.
              </p>
            </div>

            <div className="card wide">
              <h3>Year-End Tax Estimate ({yearlyTaxSummary.year})</h3>
              <div className="row-line">
                <span>Revenue ex VAT</span>
                <strong>{formatCurrency(yearlyTaxSummary.revenueExVat)}</strong>
              </div>
              <div className="row-line">
                <span>Deductible expenses ex VAT</span>
                <strong>{formatCurrency(yearlyTaxSummary.deductibleCostExVat)}</strong>
              </div>
              <div className="row-line">
                <span>Profit before tax</span>
                <strong>{formatCurrency(yearlyTaxSummary.profitBeforeTax)}</strong>
              </div>
              <div className="row-line">
                <span>Estimated tax ({data.company.settings.yearlyTaxRate}%)</span>
                <strong>{formatCurrency(yearlyTaxSummary.estimatedYearTax)}</strong>
              </div>
              <div className="row-line">
                <span>Estimated profit after tax</span>
                <strong>{formatCurrency(yearlyTaxSummary.estimatedProfitAfterTax)}</strong>
              </div>
              <div className="row-line">
                <span>VAT reserve for year</span>
                <strong>{formatCurrency(yearlyTaxSummary.vatReservedForYear)}</strong>
              </div>
              <div className="row-line">
                <span>Estimated cash after VAT + tax reserve</span>
                <strong>{formatCurrency(yearlyTaxSummary.estimatedCashAfterVatAndTaxReserve)}</strong>
              </div>
              <p className="muted small">
                This is a planning estimate, not a filed tax declaration. Final tax depends on full bookkeeping,
                adjustments, and Skatteverket rules for your company type.
              </p>
            </div>

            <div className="card">
              <h3>Invoices</h3>
              <div className="list compact">
                {sortedInvoices.map((invoice) => (
                  <div
                    className={`list-item draggable-item ${dragInvoiceId === invoice.id ? "dragging" : ""}`}
                    key={invoice.id}
                    draggable
                    onDragStart={() => setDragInvoiceId(invoice.id)}
                    onDragEnd={() => setDragInvoiceId(null)}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={() => reorderInvoices(invoice.id)}
                  >
                    <div>
                      <div className="item-title">{invoice.description}</div>
                      <div className="item-subtitle">
                        {invoice.date} • {invoice.vatRate}% VAT • {invoice.recurring ? "Recurring monthly" : "One-time"}
                      </div>
                    </div>
                    <div className="item-actions">
                      <span>{formatCurrency(invoice.amountExVat)}</span>
                      <button className="ghost-btn" onClick={() => removeInvoice(invoice.id)}>
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="card">
              <h3>Expenses</h3>
              <div className="list compact">
                {sortedExpenses.map((expense) => (
                  <div className="list-item" key={expense.id}>
                    <div>
                      <div className="item-title">{expense.description}</div>
                      <div className="item-subtitle">
                        {expense.date} • {expense.vatRate}% VAT • {expense.deductibleVat ? "VAT deductible" : "No VAT deduction"}
                      </div>
                    </div>
                    <div className="item-actions">
                      <span>{formatCurrency(expense.amountExVat)}</span>
                      <button className="ghost-btn" onClick={() => removeExpense(expense.id)}>
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="card wide">
              <h3>Official Guidance Links</h3>
              <ul className="source-list">
                <li>
                  Skatteverket VAT reporting (Moms):
                  <a href="https://www.skatteverket.se/foretag/moms" target="_blank" rel="noreferrer">
                    skatteverket.se/foretag/moms
                  </a>
                </li>
                <li>
                  Skatteverket VAT rates in Sweden:
                  <a
                    href="https://www.skatteverket.se/foretag/moms/saljavarorochtjanster/momssatserochundantagfranmoms.4.58d555751259e4d66168000409.html"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Momssatser
                  </a>
                </li>
                <li>
                  Skatteverket corporate income tax:
                  <a href="https://www.skatteverket.se/foretag/skatterochavdrag/bolagsskatt.4.58d555751259e4d661680003940.html" target="_blank" rel="noreferrer">
                    Bolagsskatt
                  </a>
                </li>
                <li>
                  Verksamt start/manage business tax overview:
                  <a href="https://verksamt.se/skatter-avgifter" target="_blank" rel="noreferrer">
                    verksamt.se/skatter-avgifter
                  </a>
                </li>
                <li>
                  Bolagsverket annual accounts and filings:
                  <a href="https://bolagsverket.se/" target="_blank" rel="noreferrer">
                    bolagsverket.se
                  </a>
                </li>
                <li>
                  Konsumentverket budgeting support:
                  <a href="https://www.konsumentverket.se/ekonomi/budgetkalkylen-att-gora-en-budget/" target="_blank" rel="noreferrer">
                    Budgetkalkylen
                  </a>
                </li>
              </ul>
            </div>
          </section>
        ) : null}

        {activeView === "settings" ? (
          <section className="view-grid">
            <div className="card">
              <h3>Income Streams</h3>
              <div className="form-grid">
                <input
                  placeholder="Income source"
                  value={incomeForm.name}
                  onChange={(event) => setIncomeForm((prev) => ({ ...prev, name: event.target.value }))}
                />
                <select
                  value={incomeForm.source}
                  onChange={(event) =>
                    setIncomeForm((prev) => ({ ...prev, source: event.target.value as "manual" | "company" }))
                  }
                >
                  <option value="manual">Manual amount</option>
                  <option value="company">Company net (auto)</option>
                </select>
                {incomeForm.source === "manual" ? (
                  <input
                    placeholder="Amount / month"
                    type="number"
                    value={incomeForm.amount}
                    onChange={(event) => setIncomeForm((prev) => ({ ...prev, amount: event.target.value }))}
                  />
                ) : (
                  <div className="inline-note">Uses company profit after tax estimate for selected month.</div>
                )}
              </div>
              <button className="primary-btn" onClick={addIncome}>
                <Plus size={16} /> Add income
              </button>

              <div className="list compact">
                {data.incomes.map((income) => (
                  <div className="list-item" key={income.id}>
                    <div>
                      <div className="item-title">{income.name}</div>
                      <div className="item-subtitle">
                        {income.source === "company"
                          ? `${formatCurrency(companyMonthlyNetIncome)} / month (company auto)`
                          : `${formatCurrency(income.amount)} / month`}
                      </div>
                    </div>
                    <button className="ghost-btn" onClick={() => removeIncome(income.id)}>
                      <Trash2 size={16} />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="card">
              <h3>Target Savings Rate</h3>
              <p className="muted">Target is adapted to your current income bracket and fixed monthly obligations.</p>
              <input
                type="range"
                min={5}
                max={30}
                value={data.targetSavingsPercent}
                onChange={(event) => {
                  const target = num(event.target.value);
                  setData((prev) => ({ ...prev, targetSavingsPercent: target }));
                }}
              />
              <div className="row-line">
                <span>Target</span>
                <strong>{data.targetSavingsPercent}%</strong>
              </div>
              <div className="row-line">
                <span>Recommended range</span>
                <strong>
                  {savingsGuidance.minPercent}% - {savingsGuidance.maxPercent}%
                </strong>
              </div>
              <div className="row-line">
                <span>Recommended savings now</span>
                <strong>{formatCurrency(allocation.savingsRecommended)}</strong>
              </div>
            </div>

            <div className="card wide">
              <h3>Household Profile for Dynamic Guidelines</h3>
              <div className="form-grid profile-grid">
                <label>
                  Adults
                  <input
                    type="number"
                    min={0}
                    max={8}
                    value={data.householdProfile.adults}
                    onChange={(event) => {
                      const adults = clamp(num(event.target.value), 0, 8);
                      setData((prev) => ({
                        ...prev,
                        householdProfile: {
                          ...prev.householdProfile,
                          adults
                        }
                      }));
                    }}
                  />
                </label>
                <label>
                  Adult age group
                  <select
                    value={data.householdProfile.adultAgeBand}
                    onChange={(event) => {
                      const ageBand = event.target.value as AdultAgeBand;
                      setData((prev) => ({
                        ...prev,
                        householdProfile: {
                          ...prev.householdProfile,
                          adultAgeBand: ageBand
                        }
                      }));
                    }}
                  >
                    {ADULT_AGE_OPTIONS.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={data.householdProfile.allMealsAtHome}
                    onChange={(event) => {
                      const allMealsAtHome = event.target.checked;
                      setData((prev) => ({
                        ...prev,
                        householdProfile: {
                          ...prev.householdProfile,
                          allMealsAtHome
                        }
                      }));
                    }}
                  />
                  All meals cooked at home
                </label>
              </div>

              <div className="child-grid">
                {CHILD_AGE_BANDS.map((entry) => (
                  <label key={entry.band}>
                    {entry.label}
                    <input
                      type="number"
                      min={0}
                      max={6}
                      value={data.householdProfile.children[entry.band]}
                      onChange={(event) => {
                        const count = clamp(num(event.target.value), 0, 6);
                        setData((prev) => ({
                          ...prev,
                          householdProfile: {
                            ...prev.householdProfile,
                            children: {
                              ...prev.householdProfile.children,
                              [entry.band]: count
                            }
                          }
                        }));
                      }}
                    />
                  </label>
                ))}
              </div>

              <div className="row-line">
                <span>Food recommendation</span>
                <strong>{formatCurrency(allocation.foodRecommended)}</strong>
              </div>
              <div className="row-line">
                <span>Entertainment recommendation</span>
                <strong>{formatCurrency(allocation.entertainmentRecommended)}</strong>
              </div>
              <div className="row-line">
                <span>Personal monthly costs</span>
                <strong>{formatCurrency(allocation.personalRecommended)}</strong>
              </div>
              <div className="row-line">
                <span>Shared household costs</span>
                <strong>{formatCurrency(allocation.householdRecommended)}</strong>
              </div>
            </div>
          </section>
        ) : null}
      </main>
    </div>
  );
}

function MetricCard({
  icon,
  label,
  value,
  accent
}: {
  icon: ReactNode;
  label: string;
  value: string;
  accent?: "positive" | "negative";
}) {
  return (
    <article className={`metric-card ${accent ?? ""}`}>
      <div className="metric-icon">{icon}</div>
      <div>
        <p>{label}</p>
        <h2>{value}</h2>
      </div>
    </article>
  );
}
