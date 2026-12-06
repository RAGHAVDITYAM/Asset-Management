import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  Briefcase,
  CheckCircle2,
  Layers,
  Plus,
  Search,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useRecovery } from '../context/RecoveryContext';
import { AMOUNT_BUCKETS, formatINR, matchesAmountBucket } from '../lib/csvParser';
import {
  addDaysIso,
  BRANCH_REFERENCE_DATE_ISO,
  evaluateAccountNorm,
  PRIORITY_LABELS,
} from '../lib/recoveryNorms';
import { EMPANELLED_CATEGORY_LABELS } from '../lib/statusLabels';
import { BarComparisonChart, ChartDatum } from './VisualCharts';
import {
  AmountBucketKey,
  AssignmentCharge,
  AutoCadence,
  EmpanelledCategory,
  EmpanelledPerson,
  NormPriorityLevel,
  PortfolioType,
  TaskType,
} from '../types/recovery';

function defaultTaskForCategory(category: EmpanelledCategory): TaskType {
  if (category === 'Recovery_Seizure_Agent') return 'Seizure_Execution';
  if (category === 'Advocate' || category === 'DRT_Advocate' || category === 'High_Court_Advocate') {
    return 'Suit_Filing';
  }
  if (category === 'Valuer' || category === 'SARFAESI_Valuer') return 'Asset_Valuation';
  return 'Recovery_FollowUp';
}

interface PickerAccount {
  portfolioType: PortfolioType;
  accountNo: string;
  borrowerName: string;
  sector: string;
  product: string;
  amount: number;
  subLabel: string;
  priorityLevel: NormPriorityLevel;
  legalForum: string;
  recommendedAssigneeCategory: EmpanelledCategory;
  recommendedFollowUpSlaDays: number;
  recommendedCadence: AutoCadence;
  slaStatus: 'SLA_Overdue' | 'Due_Soon' | 'On_Schedule' | 'Completed';
}

export function EmpanelledDashboard() {
  const {
    empanelledPersons,
    assignmentCharges,
    outreachLogs,
    npaAccounts,
    smaAccounts,
    caseworkMap,
    recoveryNorms,
    upsertAssignmentCharge,
    bulkAssignAccounts,
    deleteAssignmentCharge,
    openAccountDrawer,
    branchRole,
    notify,
  } = useRecovery();

  const [deskTab, setDeskTab] = useState<'ledger' | 'bulk' | 'performance'>('ledger');
  const [catFilter, setCatFilter] = useState<EmpanelledCategory | 'ALL'>('ALL');
  const [selectedPersonId, setSelectedPersonId] = useState<string>('ALL');

  // Dynamic Ledger Search & Filters
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [ledgerStatusFilter, setLedgerStatusFilter] = useState<'ALL' | AssignmentCharge['workStatus']>('ALL');
  const [ledgerTaskFilter, setLedgerTaskFilter] = useState<'ALL' | TaskType>('ALL');
  const [ledgerPayFilter, setLedgerPayFilter] = useState<'ALL' | 'Unpaid' | 'Partially_Paid' | 'Paid'>('ALL');

  // Inline Payment / Fee Settlement editor state
  const [editingPaymentId, setEditingPaymentId] = useState<string | null>(null);
  const [payDraftPaid, setPayDraftPaid] = useState(0);
  const [payDraftAdditional, setPayDraftAdditional] = useState(0);
  const [payDraftIncentive, setPayDraftIncentive] = useState(0);

  // Interactive "Assign Accounts for Action" Modal (can be opened directly from any Empanelled card)
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [modalPersonId, setModalPersonId] = useState(empanelledPersons[0]?.id ?? '');
  const [modalTaskType, setModalTaskType] = useState<TaskType>('Suit_Filing');
  const [modalPrescribedFee, setModalPrescribedFee] = useState(0);
  const [modalAdditionalCharges, setModalAdditionalCharges] = useState(0);
  const [modalPaidAmount, setModalPaidAmount] = useState(0);
  const [modalIncentive, setModalIncentive] = useState(0);
  const [modalFilingCourt, setModalFilingCourt] = useState('');
  const [modalFollowUpDate, setModalFollowUpDate] = useState(
    addDaysIso(BRANCH_REFERENCE_DATE_ISO, 3)
  );
  const [modalAutoCadence, setModalAutoCadence] = useState<AutoCadence>('Weekly');
  const [modalNotes, setModalNotes] = useState('');
  const [modalPortfolio, setModalPortfolio] = useState<'ALL' | PortfolioType>('ALL');
  const [modalSector, setModalSector] = useState('ALL');
  const [modalMatchRoleOnly, setModalMatchRoleOnly] = useState(false);
  const [modalUnassignedOnly, setModalUnassignedOnly] = useState(true);
  const [modalSearch, setModalSearch] = useState('');
  const [modalSelectedKeys, setModalSelectedKeys] = useState<Set<string>>(new Set());
  const [modalSubmitting, setModalSubmitting] = useState(false);

  // Bulk assignment workspace state
  const [bulkPersonId, setBulkPersonId] = useState(empanelledPersons[0]?.id ?? '');
  const [bulkTaskType, setBulkTaskType] = useState<TaskType>('Recovery_FollowUp');
  const [bulkPrescribedFee, setBulkPrescribedFee] = useState(
    empanelledPersons[0]?.suitOrSeizureCharge || empanelledPersons[0]?.prescribedBaseFee || 0
  );
  const [bulkAdditionalCharges, setBulkAdditionalCharges] = useState(0);
  const [bulkPaidAmount, setBulkPaidAmount] = useState(0);
  const [bulkIncentive, setBulkIncentive] = useState(empanelledPersons[0]?.incentiveFlatBonus || 0);
  const [bulkNotes, setBulkNotes] = useState('');
  const [bulkPortfolio, setBulkPortfolio] = useState<'ALL' | PortfolioType>('ALL');
  const [bulkSector, setBulkSector] = useState('ALL');
  const [bulkBucket, setBulkBucket] = useState<AmountBucketKey>('ALL');
  const [bulkSearch, setBulkSearch] = useState('');
  const [bulkUnassignedOnly, setBulkUnassignedOnly] = useState(true);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [bulkSubmitting, setBulkSubmitting] = useState(false);

  const accountExposureLookup = useMemo(() => {
    const map = new Map<
      string,
      { portfolioType: PortfolioType; amount: number; noticeAmount: number; sector: string }
    >();
    npaAccounts.forEach((a) =>
      map.set(a.accountNo, {
        portfolioType: 'NPA',
        amount: a.bookLiability,
        noticeAmount: a.contractualLiability,
        sector: a.sector || 'OTHERS',
      })
    );
    smaAccounts.forEach((a) => {
      if (!map.has(a.accountNo)) {
        map.set(a.accountNo, {
          portfolioType: 'SMA',
          amount: a.overdueAmount,
          noticeAmount: a.overdueAmount,
          sector: a.sector || 'OTHERS',
        });
      }
    });
    return map;
  }, [npaAccounts, smaAccounts]);

  const filteredPersons = useMemo(() => {
    if (catFilter === 'ALL') return empanelledPersons;
    return empanelledPersons.filter((p) => p.category === catFilter);
  }, [empanelledPersons, catFilter]);

  const roleMetrics = useMemo(() => {
    const byCat = new Map<
      EmpanelledCategory,
      { members: number; cases: number; exposure: number; billed: number; paid: number }
    >();
    empanelledPersons.forEach((p) => {
      const cur = byCat.get(p.category) ?? { members: 0, cases: 0, exposure: 0, billed: 0, paid: 0 };
      cur.members += 1;
      byCat.set(p.category, cur);
    });
    const seenByCat = new Map<EmpanelledCategory, Set<string>>();
    assignmentCharges.forEach((c) => {
      const cur = byCat.get(c.personCategory) ?? { members: 0, cases: 0, exposure: 0, billed: 0, paid: 0 };
      cur.cases += 1;
      cur.billed += c.prescribedFee + c.additionalCharges;
      cur.paid += c.paidAmount;
      const seen = seenByCat.get(c.personCategory) ?? new Set<string>();
      if (!seen.has(c.accountNo)) {
        seen.add(c.accountNo);
        seenByCat.set(c.personCategory, seen);
        cur.exposure += accountExposureLookup.get(c.accountNo)?.amount ?? 0;
      }
      byCat.set(c.personCategory, cur);
    });
    return Array.from(byCat.entries());
  }, [empanelledPersons, assignmentCharges, accountExposureLookup]);

  const personSummaries = useMemo(() => {
    return filteredPersons.map((p) => {
      const charges = assignmentCharges.filter((c) => c.personId === p.id);
      const totalBilled = charges.reduce((s, c) => s + c.prescribedFee + c.additionalCharges, 0);
      const totalPaid = charges.reduce((s, c) => s + c.paidAmount, 0);
      const totalYetToPay = Math.max(0, totalBilled - totalPaid);
      const totalIncentive = charges.reduce((s, c) => s + c.incentiveAmount, 0);
      const completedCount = charges.filter(
        (c) => c.workStatus === 'Completed' || c.workStatus === 'Closed'
      ).length;
      const inProgressCount = charges.filter((c) => c.workStatus === 'In_Progress').length;
      const noticeCount = outreachLogs.filter((l) => l.assignedAgentId === p.id).length;

      let exposureHandled = 0;
      let slaOnTrackCount = 0;
      let slaOverdueCount = 0;
      const seen = new Set<string>();
      charges.forEach((c) => {
        if (!seen.has(c.accountNo)) {
          seen.add(c.accountNo);
          exposureHandled += accountExposureLookup.get(c.accountNo)?.amount ?? 0;
        }
        const npa = npaAccounts.find((a) => a.accountNo === c.accountNo);
        const sma = smaAccounts.find((a) => a.accountNo === c.accountNo);
        if (npa || sma) {
          const pt = npa ? 'NPA' : 'SMA';
          const cw = caseworkMap[`${pt}_${c.accountNo}`];
          const normRes = evaluateAccountNorm(
            pt,
            (npa ?? sma)!,
            cw,
            assignmentCharges,
            recoveryNorms
          );
          if (normRes.slaStatus === 'SLA_Overdue') slaOverdueCount += 1;
          else slaOnTrackCount += 1;
        } else {
          slaOnTrackCount += 1;
        }
      });

      const completionRate = charges.length > 0 ? Math.round((completedCount / charges.length) * 100) : 0;
      const slaComplianceRate =
        charges.length > 0 ? Math.round((slaOnTrackCount / charges.length) * 100) : 100;
      const noticesExecuted = outreachLogs.filter(
        (l) =>
          l.assignedAgentId === p.id &&
          (['Served', 'Acknowledged', 'Executed'].includes(l.noticeStatus) ||
            ['Served', 'Responded'].includes(l.deliveryStatus))
      ).length;
      const ratingTier =
        charges.length === 0
          ? 'No Assignments'
          : completionRate >= 75 && slaComplianceRate >= 75
          ? 'Exemplary'
          : completionRate >= 40 && slaComplianceRate >= 60
          ? 'On Track'
          : 'Needs Attention';

      return {
        person: p,
        activeCount: charges.length,
        inProgressCount,
        completedCount,
        completionRate,
        slaOnTrackCount,
        slaOverdueCount,
        slaComplianceRate,
        ratingTier,
        exposureHandled,
        noticeCount,
        noticesExecuted,
        totalBilled,
        totalPaid,
        totalYetToPay,
        totalIncentive,
      };
    });
  }, [
    filteredPersons,
    assignmentCharges,
    outreachLogs,
    accountExposureLookup,
    npaAccounts,
    smaAccounts,
    caseworkMap,
    recoveryNorms,
  ]);

  const filteredCharges = useMemo(() => {
    const q = ledgerSearch.trim().toLowerCase();
    return assignmentCharges.filter((c) => {
      if (catFilter !== 'ALL' && c.personCategory !== catFilter) return false;
      if (selectedPersonId !== 'ALL' && c.personId !== selectedPersonId) return false;
      if (ledgerStatusFilter !== 'ALL' && c.workStatus !== ledgerStatusFilter) return false;
      if (ledgerTaskFilter !== 'ALL' && c.taskType !== ledgerTaskFilter) return false;
      if (ledgerPayFilter !== 'ALL' && c.paymentStatus !== ledgerPayFilter) return false;
      if (q) {
        const hay = `${c.accountNo} ${c.borrowerName} ${c.personName} ${c.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    assignmentCharges,
    catFilter,
    selectedPersonId,
    ledgerStatusFilter,
    ledgerTaskFilter,
    ledgerPayFilter,
    ledgerSearch,
  ]);

  const totals = useMemo(() => {
    const prescribed = filteredCharges.reduce((s, c) => s + c.prescribedFee + c.additionalCharges, 0);
    const paid = filteredCharges.reduce((s, c) => s + c.paidAmount, 0);
    const yetToPay = Math.max(0, prescribed - paid);
    const incentives = filteredCharges.reduce((s, c) => s + c.incentiveAmount, 0);
    const completed = filteredCharges.filter(
      (c) => c.workStatus === 'Completed' || c.workStatus === 'Closed'
    ).length;
    return { prescribed, paid, yetToPay, incentives, completed };
  }, [filteredCharges]);

  const assignedAccountMap = useMemo(() => {
    const map = new Map<string, string[]>();
    assignmentCharges.forEach((c) => {
      if (c.workStatus === 'Closed') return;
      const list = map.get(c.accountNo) ?? [];
      list.push(`${c.personName} (${c.taskType.replace(/_/g, ' ')})`);
      map.set(c.accountNo, list);
    });
    return map;
  }, [assignmentCharges]);

  const purposeAssignedMap = useMemo(() => {
    const map = new Map<string, AssignmentCharge>();
    assignmentCharges.forEach((c) => {
      if (c.workStatus === 'Closed') return;
      map.set(`${c.accountNo}__${c.taskType}`, c);
    });
    return map;
  }, [assignmentCharges]);

  const allPickerAccounts = useMemo<PickerAccount[]>(() => {
    const npaRows: PickerAccount[] = npaAccounts.map((a) => {
      const cw = caseworkMap[`NPA_${a.accountNo}`];
      const normRes = evaluateAccountNorm('NPA', a, cw, assignmentCharges, recoveryNorms);
      return {
        portfolioType: 'NPA',
        accountNo: a.accountNo,
        borrowerName: a.borrowerName,
        sector: a.sector || 'OTHERS',
        product: a.product,
        amount: a.bookLiability,
        subLabel: `${a.assetClass}${a.doubtfulType ? ` · ${a.doubtfulType}` : ''}`,
        priorityLevel: normRes.norm.priorityLevel,
        legalForum: normRes.norm.legalForum,
        recommendedAssigneeCategory: normRes.norm.defaultAssigneeCategory,
        recommendedFollowUpSlaDays: normRes.norm.firstFollowUpSlaDays,
        recommendedCadence: normRes.norm.recurringCadence,
        slaStatus: normRes.slaStatus,
      };
    });
    const smaRows: PickerAccount[] = smaAccounts.map((a) => {
      const cw = caseworkMap[`SMA_${a.accountNo}`];
      const normRes = evaluateAccountNorm('SMA', a, cw, assignmentCharges, recoveryNorms);
      return {
        portfolioType: 'SMA',
        accountNo: a.accountNo,
        borrowerName: a.borrowerName,
        sector: a.sector || 'OTHERS',
        product: a.product,
        amount: a.overdueAmount,
        subLabel: `${a.revisedCategory} · ${a.revisedOverdueDays}d`,
        priorityLevel: normRes.norm.priorityLevel,
        legalForum: normRes.norm.legalForum,
        recommendedAssigneeCategory: normRes.norm.defaultAssigneeCategory,
        recommendedFollowUpSlaDays: normRes.norm.firstFollowUpSlaDays,
        recommendedCadence: normRes.norm.recurringCadence,
        slaStatus: normRes.slaStatus,
      };
    });
    return [...npaRows, ...smaRows].sort((a, b) => b.amount - a.amount);
  }, [npaAccounts, smaAccounts, caseworkMap, assignmentCharges, recoveryNorms]);

  const filteredPickerAccounts = useMemo(() => {
    const q = bulkSearch.trim().toLowerCase();
    return allPickerAccounts.filter((item) => {
      if (bulkPortfolio !== 'ALL' && item.portfolioType !== bulkPortfolio) return false;
      if (bulkSector !== 'ALL' && item.sector.toUpperCase() !== bulkSector) return false;
      if (!matchesAmountBucket(item.amount, bulkBucket)) return false;
      if (bulkUnassignedOnly && purposeAssignedMap.has(`${item.accountNo}__${bulkTaskType}`)) {
        return false;
      }
      if (q) {
        const hay = `${item.accountNo} ${item.borrowerName} ${item.product} ${item.sector}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    allPickerAccounts,
    bulkPortfolio,
    bulkSector,
    bulkBucket,
    bulkUnassignedOnly,
    bulkTaskType,
    bulkSearch,
    purposeAssignedMap,
  ]);

  const modalTargetPerson = useMemo(
    () => empanelledPersons.find((p) => p.id === modalPersonId) ?? empanelledPersons[0] ?? null,
    [empanelledPersons, modalPersonId]
  );

  const modalFilteredAccounts = useMemo(() => {
    const q = modalSearch.trim().toLowerCase();
    return allPickerAccounts.filter((item) => {
      if (modalPortfolio !== 'ALL' && item.portfolioType !== modalPortfolio) return false;
      if (modalSector !== 'ALL' && item.sector.toUpperCase() !== modalSector) return false;
      if (modalUnassignedOnly && purposeAssignedMap.has(`${item.accountNo}__${modalTaskType}`)) {
        return false;
      }
      if (
        modalMatchRoleOnly &&
        modalTargetPerson &&
        item.recommendedAssigneeCategory !== modalTargetPerson.category
      ) {
        return false;
      }
      if (q) {
        const hay = `${item.accountNo} ${item.borrowerName} ${item.product} ${item.sector} ${item.legalForum}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    allPickerAccounts,
    modalPortfolio,
    modalSector,
    modalUnassignedOnly,
    modalTaskType,
    modalMatchRoleOnly,
    modalTargetPerson,
    modalSearch,
    purposeAssignedMap,
  ]);

  function openAssignForPerson(person: EmpanelledPerson) {
    setModalPersonId(person.id);
    const defaultTask = defaultTaskForCategory(person.category);
    setModalTaskType(defaultTask);
    setModalPrescribedFee(person.suitOrSeizureCharge || person.prescribedBaseFee);
    setModalAdditionalCharges(0);
    setModalPaidAmount(0);
    setModalIncentive(person.incentiveFlatBonus);
    setModalFilingCourt(person.jurisdiction || '');
    setModalFollowUpDate(
      addDaysIso(BRANCH_REFERENCE_DATE_ISO, defaultTask === 'Suit_Filing' ? 3 : 5)
    );
    setModalAutoCadence(defaultTask === 'Recovery_FollowUp' ? 'Daily' : 'Weekly');
    setModalNotes('');
    setModalPortfolio(
      person.category === 'DRT_Advocate' || person.category === 'High_Court_Advocate' ? 'NPA' : 'ALL'
    );
    setModalSector('ALL');
    setModalMatchRoleOnly(false);
    setModalUnassignedOnly(true);
    setModalSearch('');
    setModalSelectedKeys(new Set());
    setAssignModalOpen(true);
  }

  function handleModalPersonSwitch(personId: string) {
    const person = empanelledPersons.find((p) => p.id === personId);
    if (!person) return;
    setModalPersonId(person.id);
    setModalTaskType(defaultTaskForCategory(person.category));
    setModalPrescribedFee(person.suitOrSeizureCharge || person.prescribedBaseFee);
    setModalIncentive(person.incentiveFlatBonus);
    setModalFilingCourt(person.jurisdiction || '');
  }

  function toggleModalAccount(key: string, accountNo: string) {
    const conflict = purposeAssignedMap.get(`${accountNo}__${modalTaskType}`);
    if (conflict && conflict.personId !== modalTargetPerson?.id) {
      notify(
        `A/c ${accountNo} is already assigned to ${conflict.personName} for ${modalTaskType.replace(/_/g, ' ')}.`,
        'error'
      );
      return;
    }
    setModalSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function handleExecuteModalAssignment(e: React.FormEvent) {
    e.preventDefault();
    if (!modalTargetPerson) return;
    const chosen = allPickerAccounts.filter((a) =>
      modalSelectedKeys.has(`${a.portfolioType}_${a.accountNo}`)
    );
    if (chosen.length === 0) {
      notify('Select at least one account to assign.', 'error');
      return;
    }

    setModalSubmitting(true);
    try {
      await bulkAssignAccounts({
        personId: modalTargetPerson.id,
        taskType: modalTaskType,
        accounts: chosen.map((a) => ({
          portfolioType: a.portfolioType,
          accountNo: a.accountNo,
          borrowerName: a.borrowerName,
        })),
        prescribedFee: modalPrescribedFee,
        additionalCharges: modalAdditionalCharges,
        paidAmount: modalPaidAmount,
        incentiveAmount: modalIncentive,
        notes:
          modalNotes ||
          `Assigned ${modalTaskType.replace(/_/g, ' ')} to ${modalTargetPerson.name} for action`,
        nextFollowUpDate: modalFollowUpDate,
        autoCadence: modalAutoCadence,
        filingCourt: modalFilingCourt,
      });
      setSelectedPersonId(modalTargetPerson.id);
      setAssignModalOpen(false);
    } finally {
      setModalSubmitting(false);
    }
  }

  function handleBulkPersonChange(personId: string) {
    setBulkPersonId(personId);
    const p = empanelledPersons.find((x) => x.id === personId);
    if (!p) return;
    setBulkPrescribedFee(p.suitOrSeizureCharge || p.prescribedBaseFee);
    setBulkIncentive(p.incentiveFlatBonus);
    setBulkTaskType(defaultTaskForCategory(p.category));
    setSelectedKeys(new Set());
  }

  function toggleSelectAccount(key: string, accountNo: string) {
    const conflict = purposeAssignedMap.get(`${accountNo}__${bulkTaskType}`);
    if (conflict && conflict.personId !== bulkPersonId) {
      notify(
        `A/c ${accountNo} is already assigned to ${conflict.personName} for ${bulkTaskType.replace(/_/g, ' ')}.`,
        'error'
      );
      return;
    }
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function selectBatch(limit?: number) {
    const unlocked = filteredPickerAccounts.filter((item) => {
      const conflict = purposeAssignedMap.get(`${item.accountNo}__${bulkTaskType}`);
      return !conflict || conflict.personId === bulkPersonId;
    });
    const subset = limit ? unlocked.slice(0, limit) : unlocked.slice(0, 100);
    setSelectedKeys(new Set(subset.map((a) => `${a.portfolioType}_${a.accountNo}`)));
  }

  async function handleExecuteBulkAssignment(e: React.FormEvent) {
    e.preventDefault();
    const person = empanelledPersons.find((p) => p.id === bulkPersonId);
    if (!person) {
      notify('Select an empanelled associate or employee.', 'error');
      return;
    }
    const chosen = allPickerAccounts.filter((a) =>
      selectedKeys.has(`${a.portfolioType}_${a.accountNo}`)
    );
    if (chosen.length === 0) {
      notify('Select at least one account from the queue below.', 'error');
      return;
    }

    setBulkSubmitting(true);
    try {
      await bulkAssignAccounts({
        personId: person.id,
        taskType: bulkTaskType,
        accounts: chosen.map((a) => ({
          portfolioType: a.portfolioType,
          accountNo: a.accountNo,
          borrowerName: a.borrowerName,
        })),
        prescribedFee: bulkPrescribedFee,
        additionalCharges: bulkAdditionalCharges,
        paidAmount: bulkPaidAmount,
        incentiveAmount: bulkIncentive,
        notes: bulkNotes,
      });
      setSelectedKeys(new Set());
      setDeskTab('ledger');
    } finally {
      setBulkSubmitting(false);
    }
  }

  function resolvePortfolioType(accountNo: string): PortfolioType {
    return npaAccounts.some((a) => a.accountNo === accountNo) ? 'NPA' : 'SMA';
  }

  function openPaymentEditor(chg: AssignmentCharge) {
    setEditingPaymentId(chg.id);
    setPayDraftPaid(chg.paidAmount);
    setPayDraftAdditional(chg.additionalCharges);
    setPayDraftIncentive(chg.incentiveAmount);
  }

  async function savePaymentEditor(chg: AssignmentCharge) {
    await upsertAssignmentCharge({
      ...chg,
      paidAmount: Math.max(0, payDraftPaid),
      additionalCharges: Math.max(0, payDraftAdditional),
      incentiveAmount: Math.max(0, payDraftIncentive),
    });
    setEditingPaymentId(null);
  }

  const bulkSelectedPerson = empanelledPersons.find((p) => p.id === bulkPersonId);
  const selectedModalTotalAmount = useMemo(
    () =>
      allPickerAccounts
        .filter((a) => modalSelectedKeys.has(`${a.portfolioType}_${a.accountNo}`))
        .reduce((s, a) => s + a.amount, 0),
    [allPickerAccounts, modalSelectedKeys]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <div className="text-xs font-medium text-slate-500">
            Advocates, Valuers, Seizure Agents & Branch Staff Operations
          </div>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">
            Empanelled Desk, Live Workload & Action Assignment
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setDeskTab('ledger')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                deskTab === 'ledger' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Interactive Roster & Ledger
            </button>
            <button
              type="button"
              onClick={() => setDeskTab('bulk')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                deskTab === 'bulk' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Batch Assignment Queue
            </button>
            <button
              type="button"
              onClick={() => setDeskTab('performance')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                deskTab === 'performance' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              Performance Review
            </button>
          </div>
          {empanelledPersons[0] && (
            <button
              type="button"
              onClick={() => {
                const target =
                  (selectedPersonId !== 'ALL' &&
                    empanelledPersons.find((p) => p.id === selectedPersonId)) ||
                  filteredPersons[0] ||
                  empanelledPersons[0];
                if (target) openAssignForPerson(target);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Assign Accounts for Action
            </button>
          )}
        </div>
      </div>

      {/* Live Totals Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Total Prescribed & Suit Charges</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatINR(totals.prescribed)}
          </div>
          <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-1">
            {filteredCharges.length} active assignments · {totals.completed} completed
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Charges Paid to Date</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {formatINR(totals.paid)}
          </div>
          <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-1">
            Settlement rate{' '}
            {totals.prescribed > 0 ? Math.round((totals.paid / totals.prescribed) * 100) : 0}%
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Balance Yet to Pay</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1">
            {formatINR(totals.yetToPay)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Pending professional & court settlement
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Incentives Accrued</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-blue-700 mt-1">
            {formatINR(totals.incentives)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Linked to realization & closure milestones
          </div>
        </div>
      </div>

      {deskTab === 'performance' ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <BarComparisonChart
              title="Fee Settlement & Pending Receivables by Member"
              subtitle="Click any bar to inspect that member's ledger"
              primarySeriesLabel="Paid to Date"
              primaryColor="#059669"
              secondarySeriesLabel="Yet to Pay"
              secondaryColor="#d97706"
              activeKey={selectedPersonId !== 'ALL' ? selectedPersonId : undefined}
              onSelect={(personId) => {
                setSelectedPersonId(personId);
                setDeskTab('ledger');
              }}
              data={personSummaries
                .filter((s) => s.activeCount > 0 || s.totalBilled > 0)
                .slice(0, 8)
                .map(
                  (s): ChartDatum => ({
                    key: s.person.id,
                    label: s.person.name,
                    value: s.totalPaid,
                    secondaryValue: s.totalYetToPay,
                    count: s.activeCount,
                    color: '#059669',
                  })
                )}
            />

            <BarComparisonChart
              title="Exposure Handled by Empanelled Member"
              subtitle="Book Liability (NPA) & Overdue Exposure (SMA) · Click to inspect ledger"
              primarySeriesLabel="Exposure Handled"
              primaryColor="#0f172a"
              activeKey={selectedPersonId !== 'ALL' ? selectedPersonId : undefined}
              onSelect={(personId) => {
                setSelectedPersonId(personId);
                setDeskTab('ledger');
              }}
              data={personSummaries
                .filter((s) => s.exposureHandled > 0)
                .sort((a, b) => b.exposureHandled - a.exposureHandled)
                .slice(0, 8)
                .map(
                  (s): ChartDatum => ({
                    key: s.person.id,
                    label: s.person.name,
                    value: s.exposureHandled,
                    count: s.activeCount,
                    color: '#0f172a',
                  })
                )}
            />
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Team &amp; Individual SLA Execution Scorecard ({personSummaries.length} Panel Records)
                </h2>
                <p className="text-xs text-slate-500">
                  Tracks case completion, Norm SLA adherence, notice service execution, and fee settlement.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg">
                {(Object.keys(EMPANELLED_CATEGORY_LABELS) as (EmpanelledCategory | 'ALL')[]).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCatFilter(cat)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                      catFilter === cat ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {EMPANELLED_CATEGORY_LABELS[cat]}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Member &amp; Role</th>
                    <th className="px-4 py-3 font-semibold text-right">Assigned / Done</th>
                    <th className="px-4 py-3 font-semibold text-right">Completion</th>
                    <th className="px-4 py-3 font-semibold text-right">Norm SLA Adherence</th>
                    <th className="px-4 py-3 font-semibold text-right">Notices Served</th>
                    <th className="px-4 py-3 font-semibold text-right">Exposure Handled</th>
                    <th className="px-4 py-3 font-semibold text-right">Paid / Due Fees</th>
                    <th className="px-4 py-3 font-semibold">Review Tier</th>
                    <th className="px-4 py-3 font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {personSummaries.map((s) => (
                    <tr key={s.person.id} className="hover:bg-slate-50 align-top">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{s.person.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {s.person.category.replace(/_/g, ' ')} · {s.person.empanelmentCode}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900">
                        {s.completedCount} / {s.activeCount}
                        <div className="text-[11px] text-slate-500">{s.inProgressCount} active</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {s.completionRate}%
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        <div className={s.slaOverdueCount > 0 ? 'text-amber-700 font-semibold' : 'text-emerald-700 font-semibold'}>
                          {s.slaComplianceRate}%
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {s.slaOverdueCount} SLA overdue
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">
                        {s.noticesExecuted} / {s.noticeCount}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {formatINR(s.exposureHandled, true)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        <div className="text-emerald-700 font-semibold">{formatINR(s.totalPaid)}</div>
                        <div className="text-[11px] text-amber-700">Due {formatINR(s.totalYetToPay)}</div>
                      </td>
                      <td className="px-4 py-3 font-medium">
                        <span
                          className={
                            s.ratingTier === 'Exemplary'
                              ? 'text-emerald-700'
                              : s.ratingTier === 'On Track'
                              ? 'text-blue-700'
                              : s.ratingTier === 'Needs Attention'
                              ? 'text-red-700'
                              : 'text-slate-500'
                          }
                        >
                          {s.ratingTier}
                        </span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPersonId(s.person.id);
                            setDeskTab('ledger');
                          }}
                          className="px-2.5 py-1 text-[11px] font-medium text-blue-700 border border-blue-200 rounded hover:bg-blue-50"
                        >
                          Inspect Ledger
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : deskTab === 'bulk' ? (
        <div className="space-y-5">
          {/* Bulk Assignment Parameters */}
          <form
            onSubmit={handleExecuteBulkAssignment}
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Bulk Assignment & Dynamic Casework Sync
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Select an Advocate, Valuer, Seizure Agent, or Employee, filter target accounts below, and assign in batch.
                </p>
              </div>
              <div className="font-mono tabular-nums text-slate-700">
                Selected: <strong>{selectedKeys.size}</strong> accounts · Est. Fee Pool:{' '}
                <strong>
                  {formatINR(selectedKeys.size * (bulkPrescribedFee + bulkAdditionalCharges))}
                </strong>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Assign To (Associate / Employee)</label>
                <select
                  value={bulkPersonId}
                  onChange={(e) => handleBulkPersonChange(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  {empanelledPersons.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.category.replace(/_/g, ' ')} ({p.empanelmentCode})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Task Category</label>
                <select
                  value={bulkTaskType}
                  onChange={(e) => {
                    setBulkTaskType(e.target.value as TaskType);
                    setSelectedKeys(new Set());
                  }}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="Recovery_FollowUp">Recovery Follow-Up</option>
                  <option value="Legal_Notice">Legal / Demand Notice</option>
                  <option value="Suit_Filing">Suit Filing</option>
                  <option value="Seizure_Execution">Seizure Execution</option>
                  <option value="Asset_Valuation">Asset Valuation</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Fee Per Account (INR)</label>
                <input
                  type="number"
                  min={0}
                  value={bulkPrescribedFee}
                  onChange={(e) => setBulkPrescribedFee(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Incentive Per Account (INR)</label>
                <input
                  type="number"
                  min={0}
                  value={bulkIncentive}
                  onChange={(e) => setBulkIncentive(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Misc Charges / Account</label>
                <input
                  type="number"
                  min={0}
                  value={bulkAdditionalCharges}
                  onChange={(e) => setBulkAdditionalCharges(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Advance Paid / Account</label>
                <input
                  type="number"
                  min={0}
                  value={bulkPaidAmount}
                  onChange={(e) => setBulkPaidAmount(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Batch Instructions / Notes</label>
                <input
                  type="text"
                  value={bulkNotes}
                  onChange={(e) => setBulkNotes(e.target.value)}
                  placeholder="e.g. Saundatti Q4 Pre-Lok Adalat & Seizure Drive"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <div className="text-slate-500">
                Assigning syncs directly to each account&apos;s Casework, Follow-Up Status, and {bulkSelectedPerson?.name || 'Associate'}&apos;s secured workspace.
              </div>
              <button
                type="submit"
                disabled={bulkSubmitting || selectedKeys.size === 0}
                className="px-5 py-2 bg-blue-700 text-white rounded-lg hover:bg-blue-800 disabled:opacity-50 font-medium whitespace-nowrap"
              >
                {bulkSubmitting
                  ? 'Assigning & Syncing...'
                  : `Assign ${selectedKeys.size} Selected Accounts to ${bulkSelectedPerson?.name ?? 'Associate'}`}
              </button>
            </div>
          </form>

          {/* Filterable Account Multi-Select Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 space-y-3 bg-slate-50 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
                    {(['ALL', 'NPA', 'SMA'] as const).map((pt) => (
                      <button
                        key={pt}
                        type="button"
                        onClick={() => setBulkPortfolio(pt)}
                        className={`px-2.5 py-1 rounded font-medium ${
                          bulkPortfolio === pt ? 'bg-slate-900 text-white' : 'text-slate-600'
                        }`}
                      >
                        {pt === 'ALL' ? 'All Portfolios' : pt}
                      </button>
                    ))}
                  </div>

                  <select
                    value={bulkSector}
                    onChange={(e) => setBulkSector(e.target.value)}
                    className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                    aria-label="Filter sector"
                  >
                    <option value="ALL">All Sectors</option>
                    <option value="AGRICULTURE">Agriculture</option>
                    <option value="MSME">MSME</option>
                    <option value="RETAIL">Retail</option>
                    <option value="OTHERS">Others</option>
                  </select>

                  <select
                    value={bulkBucket}
                    onChange={(e) => setBulkBucket(e.target.value as AmountBucketKey)}
                    className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                    aria-label="Filter amount range"
                  >
                    <option value="ALL">All Exposure Bands</option>
                    {AMOUNT_BUCKETS.map((b) => (
                      <option key={b.key} value={b.key}>
                        {b.label}
                      </option>
                    ))}
                  </select>

                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bulkUnassignedOnly}
                      onChange={(e) => setBulkUnassignedOnly(e.target.checked)}
                    />
                    <span>Available for {bulkTaskType.replace(/_/g, ' ')}</span>
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={bulkSearch}
                      onChange={(e) => setBulkSearch(e.target.value)}
                      placeholder="Search account or borrower..."
                      className="pl-8 pr-3 py-1.5 bg-white border border-slate-200 rounded-lg w-52"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => selectBatch(10)}
                    className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 font-medium"
                  >
                    Select Top 10
                  </button>
                  <button
                    type="button"
                    onClick={() => selectBatch(50)}
                    className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 font-medium"
                  >
                    Select Top 50
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedKeys(new Set())}
                    className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 text-slate-600"
                  >
                    Clear
                  </button>
                </div>
              </div>
              <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                Showing {Math.min(60, filteredPickerAccounts.length)} of {filteredPickerAccounts.length} matching accounts (sorted highest exposure first)
              </div>
            </div>

            <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
                  <tr>
                    <th className="px-4 py-2.5 w-10">Pick</th>
                    <th className="px-4 py-2.5 font-semibold">Portfolio & Classification</th>
                    <th className="px-4 py-2.5 font-semibold">Account & Borrower</th>
                    <th className="px-4 py-2.5 font-semibold">Sector & Action Norm</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Exposure / Overdue</th>
                    <th className="px-4 py-2.5 font-semibold">Current Assignment</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredPickerAccounts.slice(0, 60).map((item) => {
                    const key = `${item.portfolioType}_${item.accountNo}`;
                    const checked = selectedKeys.has(key);
                    const existingNames = assignedAccountMap.get(item.accountNo);
                    const conflict = purposeAssignedMap.get(`${item.accountNo}__${bulkTaskType}`);
                    const isLockedForOther = Boolean(conflict && conflict.personId !== bulkPersonId);
                    const cw = caseworkMap[key];
                    return (
                      <tr
                        key={key}
                        onClick={() => !isLockedForOther && toggleSelectAccount(key, item.accountNo)}
                        className={`transition-colors ${
                          isLockedForOther
                            ? 'bg-slate-50/70 opacity-65 cursor-not-allowed'
                            : checked
                            ? 'bg-blue-50/70 cursor-pointer'
                            : 'hover:bg-slate-50 cursor-pointer'
                        }`}
                      >
                        <td className="px-4 py-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={isLockedForOther}
                            onChange={() => toggleSelectAccount(key, item.accountNo)}
                            onClick={(e) => e.stopPropagation()}
                            aria-label={`Select ${item.accountNo}`}
                          />
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <div className="font-semibold text-slate-900">{item.portfolioType}</div>
                          <div className="text-[11px] text-slate-500 font-mono">{item.subLabel}</div>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-slate-900">{item.borrowerName}</div>
                          <div className="font-mono tabular-nums text-slate-500">{item.accountNo}</div>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="text-slate-800">{item.sector} · {item.legalForum}</div>
                          <div className="text-[11px] text-slate-500 truncate max-w-[220px]">
                            {PRIORITY_LABELS[item.priorityLevel]} · {item.product}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatINR(item.amount)}
                        </td>
                        <td className="px-4 py-2.5 text-[11px]">
                          {isLockedForOther && conflict ? (
                            <div className="text-red-700 font-semibold">
                              Locked: {conflict.personName} ({bulkTaskType.replace(/_/g, ' ')})
                            </div>
                          ) : existingNames && existingNames.length > 0 ? (
                            <span className="text-blue-700 font-medium">{existingNames.join(', ')}</span>
                          ) : cw && cw.followUpStatus !== 'Pending' ? (
                            <span className="text-slate-600">{cw.followUpStatus.replace(/_/g, ' ')}</span>
                          ) : (
                            <span className="text-slate-400">Available</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Interactive Role Utilization Strip */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                <Briefcase className="w-3.5 h-3.5 text-blue-700" />
                Live Role Workload & Exposure Allocation (Click any role to filter)
              </div>
              {catFilter !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => {
                    setCatFilter('ALL');
                    setSelectedPersonId('ALL');
                  }}
                  className="text-xs text-blue-700 hover:underline font-medium"
                >
                  Clear Role Filter
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2.5">
              {roleMetrics.map(([cat, stats]) => {
                const active = catFilter === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setCatFilter(active ? 'ALL' : cat);
                      setSelectedPersonId('ALL');
                    }}
                    className={`text-left p-2.5 rounded-lg border transition-colors ${
                      active
                        ? 'border-blue-700 bg-blue-50/40'
                        : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
                    }`}
                  >
                    <div className="text-[11px] font-semibold text-slate-800 truncate">
                      {cat.replace(/_/g, ' ')}
                    </div>
                    <div className="font-mono tabular-nums text-sm font-bold text-slate-900 mt-1">
                      {stats.cases} cases
                    </div>
                    <div className="font-mono tabular-nums text-[11px] text-slate-500">
                      {formatINR(stats.exposure, true)} · {stats.members} panel
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Category Filter Bar */}
          <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg w-fit">
            {(Object.keys(EMPANELLED_CATEGORY_LABELS) as (EmpanelledCategory | 'ALL')[]).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setCatFilter(cat);
                  setSelectedPersonId('ALL');
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  catFilter === cat ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {EMPANELLED_CATEGORY_LABELS[cat]}
              </button>
            ))}
          </div>

          {/* Interactive Empanelled Roster Cards with Direct Action Assignment */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {personSummaries.map(
              ({
                person,
                activeCount,
                inProgressCount,
                completedCount,
                completionRate,
                exposureHandled,
                noticeCount,
                totalBilled,
                totalPaid,
                totalYetToPay,
                totalIncentive,
              }) => {
                const isSelected = selectedPersonId === person.id;
                return (
                  <div
                    key={person.id}
                    className={`bg-white border rounded-xl p-4 transition-colors space-y-3 ${
                      isSelected ? 'border-blue-700 ring-1 ring-blue-700' : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedPersonId(isSelected ? 'ALL' : person.id)}
                        className="text-left min-w-0 flex-1"
                      >
                        <div className="text-sm font-semibold text-slate-900 hover:text-blue-700 truncate">
                          {person.name}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {person.category.replace(/_/g, ' ')} · {person.empanelmentCode}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => openAssignForPerson(person)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
                      >
                        <UserPlus className="w-3 h-3" />
                        Assign Accounts
                      </button>
                    </div>

                    <div className="text-xs text-slate-500 flex items-center justify-between gap-2">
                      <span className="truncate">{person.jurisdiction}</span>
                      <span className="font-mono tabular-nums text-slate-700 shrink-0">
                        Exposure {formatINR(exposureHandled, true)}
                      </span>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-600">
                        <span>
                          {activeCount} assigned ({inProgressCount} active · {completedCount} done)
                        </span>
                        <span>{completionRate}%</span>
                      </div>
                      <div className="h-1.5 bg-slate-100 rounded-xs overflow-hidden">
                        <div
                          className="h-full bg-blue-700 transition-all"
                          style={{ width: `${completionRate}%` }}
                        />
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-100 grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                      <div>
                        <div className="text-[11px] text-slate-500 font-sans">Billed</div>
                        <div className="font-semibold text-slate-900">{formatINR(totalBilled)}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500 font-sans">Paid</div>
                        <div className="font-semibold text-emerald-700">{formatINR(totalPaid)}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500 font-sans">Yet to Pay</div>
                        <div className="font-semibold text-amber-700">{formatINR(totalYetToPay)}</div>
                      </div>
                    </div>
                    <div className="text-[11px] text-slate-500 flex items-center justify-between pt-0.5">
                      <span>{noticeCount} notices · Base {formatINR(person.prescribedBaseFee)}</span>
                      <button
                        type="button"
                        onClick={() => setSelectedPersonId(isSelected ? 'ALL' : person.id)}
                        className="font-mono tabular-nums text-blue-700 hover:underline font-medium"
                      >
                        {isSelected ? 'Showing Cases (Reset)' : `Incentive ${formatINR(totalIncentive)}`}
                      </button>
                    </div>
                  </div>
                );
              }
            )}
          </div>

          {/* Interactive Assignment & Fee Settlement Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <h2 className="text-sm font-semibold text-slate-900">
                  Assigned Cases, Action Progress & Fee Settlement ({filteredCharges.length})
                </h2>
                {selectedPersonId !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => setSelectedPersonId('ALL')}
                    className="text-xs text-blue-700 hover:underline font-medium"
                  >
                    Show All Persons
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={ledgerSearch}
                    onChange={(e) => setLedgerSearch(e.target.value)}
                    placeholder="Filter account, borrower, notes..."
                    className="pl-8 pr-3 py-1.5 border border-slate-200 rounded-lg bg-slate-50 w-52"
                  />
                </div>
                <select
                  value={ledgerStatusFilter}
                  onChange={(e) =>
                    setLedgerStatusFilter(e.target.value as 'ALL' | AssignmentCharge['workStatus'])
                  }
                  className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
                  aria-label="Filter work status"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="Assigned">Assigned</option>
                  <option value="In_Progress">In Progress</option>
                  <option value="Completed">Completed</option>
                  <option value="Closed">Closed</option>
                </select>
                <select
                  value={ledgerTaskFilter}
                  onChange={(e) => setLedgerTaskFilter(e.target.value as 'ALL' | TaskType)}
                  className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
                  aria-label="Filter task type"
                >
                  <option value="ALL">All Action Types</option>
                  <option value="Suit_Filing">Suit Filing</option>
                  <option value="Seizure_Execution">Seizure Execution</option>
                  <option value="Asset_Valuation">Asset Valuation</option>
                  <option value="Legal_Notice">Legal Notice</option>
                  <option value="Recovery_FollowUp">Recovery Follow-Up</option>
                </select>
                <select
                  value={ledgerPayFilter}
                  onChange={(e) =>
                    setLedgerPayFilter(e.target.value as 'ALL' | 'Unpaid' | 'Partially_Paid' | 'Paid')
                  }
                  className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
                  aria-label="Filter payment status"
                >
                  <option value="ALL">All Payment States</option>
                  <option value="Unpaid">Unpaid</option>
                  <option value="Partially_Paid">Partially Paid</option>
                  <option value="Paid">Paid</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-semibold whitespace-nowrap">Assigned Professional</th>
                    <th className="px-4 py-3 font-semibold whitespace-nowrap">Account & Borrower</th>
                    <th className="px-4 py-3 font-semibold whitespace-nowrap">Action & Live Status</th>
                    <th className="px-4 py-3 font-semibold text-right whitespace-nowrap">Fee + Suit Charges</th>
                    <th className="px-4 py-3 font-semibold text-right whitespace-nowrap">Paid</th>
                    <th className="px-4 py-3 font-semibold text-right whitespace-nowrap">Yet to Pay</th>
                    <th className="px-4 py-3 font-semibold text-right whitespace-nowrap">Incentive</th>
                    <th className="px-4 py-3 font-semibold whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCharges.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                        No assignments match the active filters. Click &quot;Assign Accounts&quot; on any member card above to dispatch cases.
                      </td>
                    </tr>
                  ) : (
                    filteredCharges.map((chg) => {
                      const total = chg.prescribedFee + chg.additionalCharges;
                      const due = Math.max(0, total - chg.paidAmount);
                      const isEditingPay = editingPaymentId === chg.id;
                      return (
                        <React.Fragment key={chg.id}>
                          <tr className="hover:bg-slate-50 align-top">
                            <td className="px-4 py-3">
                              <div className="font-semibold text-slate-900">{chg.personName}</div>
                              <div className="text-[11px] text-slate-500">
                                {chg.personCategory.replace(/_/g, ' ')}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => openAccountDrawer(resolvePortfolioType(chg.accountNo), chg.accountNo)}
                                className="font-semibold text-blue-700 hover:underline text-left"
                              >
                                {chg.borrowerName}
                              </button>
                              <div className="font-mono tabular-nums text-slate-500">{chg.accountNo}</div>
                            </td>
                            <td className="px-4 py-3">
                              <div className="font-medium text-slate-800">{chg.taskType.replace(/_/g, ' ')}</div>
                              <div className="mt-1 flex items-center gap-2">
                                <select
                                  value={chg.workStatus}
                                  onChange={(e) =>
                                    upsertAssignmentCharge({
                                      ...chg,
                                      workStatus: e.target.value as AssignmentCharge['workStatus'],
                                    })
                                  }
                                  className="px-2 py-1 text-[11px] border border-slate-200 rounded bg-white font-medium text-slate-800"
                                  aria-label={`Update work status for ${chg.accountNo}`}
                                >
                                  <option value="Assigned">Assigned</option>
                                  <option value="In_Progress">In Progress</option>
                                  <option value="Completed">Completed</option>
                                  <option value="Closed">Closed</option>
                                </select>
                                <span className="font-mono tabular-nums text-[11px] text-slate-500">
                                  {chg.assignedDateIso}
                                </span>
                              </div>
                              {chg.notes && (
                                <div className="text-[11px] text-slate-500 truncate max-w-[220px] mt-1">
                                  {chg.notes}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums">
                              <div className="font-semibold text-slate-900">{formatINR(total)}</div>
                              <div className="text-[11px] text-slate-500">
                                Fee {formatINR(chg.prescribedFee)} + Chg {formatINR(chg.additionalCharges)}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-700 font-semibold">
                              {formatINR(chg.paidAmount)}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-amber-700 font-semibold">
                              {formatINR(due)}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-blue-700">
                              {formatINR(chg.incentiveAmount)}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    isEditingPay ? setEditingPaymentId(null) : openPaymentEditor(chg)
                                  }
                                  className="px-2 py-1 text-[11px] font-medium text-slate-700 border border-slate-200 rounded hover:bg-slate-100"
                                >
                                  {isEditingPay ? 'Close' : 'Pay / Chg'}
                                </button>
                                {due > 0 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      upsertAssignmentCharge({
                                        ...chg,
                                        paidAmount: total,
                                        workStatus: 'Completed',
                                      })
                                    }
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-emerald-700 border border-emerald-200 rounded hover:bg-emerald-50"
                                  >
                                    <CheckCircle2 className="w-3 h-3" />
                                    Settle
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={branchRole !== 'branch_admin'}
                                  onClick={() => deleteAssignmentCharge(chg.id)}
                                  className="p-1 text-slate-400 hover:text-red-600 rounded disabled:opacity-35"
                                  title={
                                    branchRole === 'branch_admin'
                                      ? 'Delete charge entry'
                                      : 'Branch Admin required to delete charge entry'
                                  }
                                  aria-label="Delete charge entry"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                          {isEditingPay && (
                            <tr className="bg-slate-50/80">
                              <td colSpan={8} className="px-4 py-3 border-t border-slate-200">
                                <div className="flex flex-wrap items-end gap-3 text-xs">
                                  <div>
                                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                      Additional Court / Seizure Chg
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      value={payDraftAdditional}
                                      onChange={(e) => setPayDraftAdditional(Number(e.target.value))}
                                      className="px-2.5 py-1.5 border border-slate-200 rounded bg-white font-mono w-36"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                      Total Paid Amount (INR)
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      value={payDraftPaid}
                                      onChange={(e) => setPayDraftPaid(Number(e.target.value))}
                                      className="px-2.5 py-1.5 border border-slate-200 rounded bg-white font-mono w-36"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                      Incentive Amount (INR)
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      value={payDraftIncentive}
                                      onChange={(e) => setPayDraftIncentive(Number(e.target.value))}
                                      className="px-2.5 py-1.5 border border-slate-200 rounded bg-white font-mono w-36"
                                    />
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => savePaymentEditor(chg)}
                                    className="px-3.5 py-1.5 bg-slate-900 text-white rounded font-medium hover:bg-slate-800"
                                  >
                                    Save Settlement
                                  </button>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Interactive Assign Accounts for Action Modal */}
      {assignModalOpen && modalTargetPerson && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 no-print"
          role="dialog"
          aria-modal="true"
          aria-label="Assign Accounts for Action"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
              <div>
                <div className="text-[11px] font-medium text-slate-500">
                  Direct Action Dispatch & Casework Sync
                </div>
                <h2 className="text-lg font-bold text-slate-900 mt-0.5">
                  Assign Accounts for Action · {modalTargetPerson.name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setAssignModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100"
                aria-label="Close assignment modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleExecuteModalAssignment} className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
              {/* Action & Fee Parameters */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Empanelled Assignee</label>
                  <select
                    value={modalPersonId}
                    onChange={(e) => handleModalPersonSwitch(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {empanelledPersons.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.category.replace(/_/g, ' ')})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Action / Task Type</label>
                  <select
                    value={modalTaskType}
                    onChange={(e) => {
                      setModalTaskType(e.target.value as TaskType);
                      setModalSelectedKeys(new Set());
                    }}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="Suit_Filing">Suit Filing</option>
                    <option value="Seizure_Execution">Seizure Execution</option>
                    <option value="Asset_Valuation">Asset Valuation</option>
                    <option value="Legal_Notice">Legal Notice</option>
                    <option value="Recovery_FollowUp">Recovery Follow-Up</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Forum / Court / Zone</label>
                  <input
                    type="text"
                    value={modalFilingCourt}
                    onChange={(e) => setModalFilingCourt(e.target.value)}
                    placeholder="e.g. DRT Bengaluru / Civil Court Saundatti"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Follow-Up SLA Date</label>
                  <input
                    type="date"
                    value={modalFollowUpDate}
                    onChange={(e) => setModalFollowUpDate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Prescribed Fee / Account</label>
                  <input
                    type="number"
                    min={0}
                    value={modalPrescribedFee}
                    onChange={(e) => setModalPrescribedFee(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Court / Seizure Chg</label>
                  <input
                    type="number"
                    min={0}
                    value={modalAdditionalCharges}
                    onChange={(e) => setModalAdditionalCharges(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Advance Paid / Account</label>
                  <input
                    type="number"
                    min={0}
                    value={modalPaidAmount}
                    onChange={(e) => setModalPaidAmount(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Incentive / Account</label>
                  <input
                    type="number"
                    min={0}
                    value={modalIncentive}
                    onChange={(e) => setModalIncentive(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Auto-Followup Cadence</label>
                  <select
                    value={modalAutoCadence}
                    onChange={(e) => setModalAutoCadence(e.target.value as AutoCadence)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="None">Manual Only</option>
                    <option value="Daily">Daily</option>
                    <option value="Weekly">Weekly</option>
                    <option value="Fortnightly">Fortnightly</option>
                  </select>
                </div>

                <div className="sm:col-span-2 lg:col-span-3">
                  <label className="block font-semibold text-slate-700 mb-1">Action Instructions / Remarks</label>
                  <input
                    type="text"
                    value={modalNotes}
                    onChange={(e) => setModalNotes(e.target.value)}
                    placeholder="Specific legal forum, asset seizure instructions, or SLA milestone..."
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              {/* Account Picker Filter Bar */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="p-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center p-0.5 bg-white border border-slate-200 rounded-lg">
                      {(['ALL', 'NPA', 'SMA'] as const).map((pt) => (
                        <button
                          key={pt}
                          type="button"
                          onClick={() => setModalPortfolio(pt)}
                          className={`px-2.5 py-1 rounded font-medium ${
                            modalPortfolio === pt ? 'bg-slate-900 text-white' : 'text-slate-600'
                          }`}
                        >
                          {pt}
                        </button>
                      ))}
                    </div>
                    <select
                      value={modalSector}
                      onChange={(e) => setModalSector(e.target.value)}
                      className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                      aria-label="Modal sector filter"
                    >
                      <option value="ALL">All Sectors</option>
                      <option value="AGRICULTURE">Agriculture</option>
                      <option value="MSME">MSME</option>
                      <option value="RETAIL">Retail</option>
                      <option value="OTHERS">Others</option>
                    </select>
                    <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg cursor-pointer">
                      <input
                        type="checkbox"
                        checked={modalMatchRoleOnly}
                        onChange={(e) => setModalMatchRoleOnly(e.target.checked)}
                      />
                      <span>Norm-Matched for Role</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg cursor-pointer">
                      <input
                        type="checkbox"
                        checked={modalUnassignedOnly}
                        onChange={(e) => setModalUnassignedOnly(e.target.checked)}
                      />
                      <span>Available for {modalTaskType.replace(/_/g, ' ')}</span>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={modalSearch}
                        onChange={(e) => setModalSearch(e.target.value)}
                        placeholder="Search borrower or A/c..."
                        className="pl-8 pr-3 py-1.5 bg-white border border-slate-200 rounded-lg w-48"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setModalSelectedKeys(
                          new Set(
                            modalFilteredAccounts
                              .filter((a) => {
                                const c = purposeAssignedMap.get(`${a.accountNo}__${modalTaskType}`);
                                return !c || c.personId === modalTargetPerson?.id;
                              })
                              .slice(0, 10)
                              .map((a) => `${a.portfolioType}_${a.accountNo}`)
                          )
                        )
                      }
                      className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 font-medium"
                    >
                      Top 10
                    </button>
                    <button
                      type="button"
                      onClick={() => setModalSelectedKeys(new Set())}
                      className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 text-slate-600"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="max-h-72 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
                      <tr>
                        <th className="px-3.5 py-2 w-10">Pick</th>
                        <th className="px-3.5 py-2 font-semibold">Portfolio</th>
                        <th className="px-3.5 py-2 font-semibold">Account & Borrower</th>
                        <th className="px-3.5 py-2 font-semibold">Norm Priority & Forum</th>
                        <th className="px-3.5 py-2 font-semibold text-right">Exposure</th>
                        <th className="px-3.5 py-2 font-semibold">Current Owner</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {modalFilteredAccounts.slice(0, 50).map((item) => {
                        const key = `${item.portfolioType}_${item.accountNo}`;
                        const checked = modalSelectedKeys.has(key);
                        const existing = assignedAccountMap.get(item.accountNo);
                        const conflict = purposeAssignedMap.get(`${item.accountNo}__${modalTaskType}`);
                        const isLockedForOther = Boolean(
                          conflict && conflict.personId !== modalTargetPerson?.id
                        );
                        return (
                          <tr
                            key={key}
                            onClick={() => !isLockedForOther && toggleModalAccount(key, item.accountNo)}
                            className={
                              isLockedForOther
                                ? 'bg-slate-50/70 opacity-65 cursor-not-allowed'
                                : checked
                                ? 'bg-blue-50/70 cursor-pointer'
                                : 'hover:bg-slate-50 cursor-pointer'
                            }
                          >
                            <td className="px-3.5 py-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={isLockedForOther}
                                onChange={() => toggleModalAccount(key, item.accountNo)}
                                onClick={(e) => e.stopPropagation()}
                                aria-label={`Pick ${item.accountNo}`}
                              />
                            </td>
                            <td className="px-3.5 py-2 whitespace-nowrap">
                              <div className="font-semibold text-slate-900">{item.portfolioType}</div>
                              <div className="text-[11px] font-mono text-slate-500">{item.subLabel}</div>
                            </td>
                            <td className="px-3.5 py-2">
                              <div className="font-semibold text-slate-900">{item.borrowerName}</div>
                              <div className="font-mono text-slate-500">{item.accountNo}</div>
                            </td>
                            <td className="px-3.5 py-2">
                              <div className="text-slate-800">
                                {PRIORITY_LABELS[item.priorityLevel]} · {item.legalForum}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {item.sector} · Norm Role {item.recommendedAssigneeCategory.replace(/_/g, ' ')}
                              </div>
                            </td>
                            <td className="px-3.5 py-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                              {formatINR(item.amount)}
                            </td>
                            <td className="px-3.5 py-2 text-[11px]">
                              {isLockedForOther && conflict ? (
                                <span className="text-red-700 font-semibold">
                                  Locked: {conflict.personName} ({modalTaskType.replace(/_/g, ' ')})
                                </span>
                              ) : existing && existing.length > 0 ? (
                                <span className="text-blue-700 font-medium">{existing.join(', ')}</span>
                              ) : (
                                <span className="text-slate-400">Available</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <div className="font-mono tabular-nums text-slate-700">
                  Selected: <strong>{modalSelectedKeys.size}</strong> accounts · Exposure{' '}
                  <strong>{formatINR(selectedModalTotalAmount, true)}</strong> · Fee Pool{' '}
                  <strong>
                    {formatINR(modalSelectedKeys.size * (modalPrescribedFee + modalAdditionalCharges))}
                  </strong>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setAssignModalOpen(false)}
                    className="px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 font-medium"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={modalSubmitting || modalSelectedKeys.size === 0}
                    className="px-5 py-2 bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 font-medium whitespace-nowrap"
                  >
                    {modalSubmitting
                      ? 'Dispatching...'
                      : `Assign ${modalSelectedKeys.size} Accounts to ${modalTargetPerson.name}`}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
