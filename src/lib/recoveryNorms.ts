import {
  AccountCasework,
  AssignmentCharge,
  EvaluatedNormResult,
  NPAAccount,
  NormPriorityLevel,
  PortfolioType,
  RecoveryNorm,
  SMAAccount,
} from '../types/recovery';

export const PRIORITY_LABELS: Record<NormPriorityLevel, string> = {
  P1_Critical: 'P1 Critical',
  P2_High: 'P2 High',
  P3_Standard: 'P3 Standard',
  P4_Monitor: 'P4 Monitor',
};

export const PRIORITY_SCORES: Record<NormPriorityLevel, number> = {
  P1_Critical: 95,
  P2_High: 75,
  P3_Standard: 50,
  P4_Monitor: 25,
};

export const DEFAULT_RECOVERY_NORMS: RecoveryNorm[] = [
  {
    id: 'norm_npa_drt_25l',
    name: 'High-Value NPA (>= Rs 20L Book) · DRT & SARFAESI Track',
    portfolioType: 'NPA',
    segmentScope: 'ALL',
    minAmount: 2000000,
    maxAmount: null,
    minAgeOrDays: 0,
    priorityLevel: 'P1_Critical',
    prescribedAction: 'Issue SARFAESI 13(2) / DRT Original Application & Assign Counsel',
    legalForum: 'DRT / SARFAESI',
    firstFollowUpSlaDays: 2,
    recurringCadence: 'Daily',
    recommendedNoticeType: 'SARFAESI_13_2',
    noticeIssueDeadlineDays: 5,
    assignmentEscalationDays: 7,
    defaultAssigneeCategory: 'DRT_Advocate',
    isActive: true,
  },
  {
    id: 'norm_npa_msme_cgtmse',
    name: 'MSME NPA (Rs 1L – Rs 20L) · CGTMSE Claim & Commercial Suit',
    portfolioType: 'NPA',
    segmentScope: 'MSME',
    minAmount: 100000,
    maxAmount: 2000000,
    minAgeOrDays: 0,
    priorityLevel: 'P2_High',
    prescribedAction: 'Verify CGTMSE Lock-in, Serve Sec 13(2)/Legal Notice & Assign Valuer',
    legalForum: 'Commercial Court / SARFAESI',
    firstFollowUpSlaDays: 4,
    recurringCadence: 'Weekly',
    recommendedNoticeType: 'Legal_Notice',
    noticeIssueDeadlineDays: 7,
    assignmentEscalationDays: 10,
    defaultAssigneeCategory: 'Advocate',
    isActive: true,
  },
  {
    id: 'norm_npa_agri_rr',
    name: 'Agriculture NPA (>= Rs 1L) · Revenue Recovery & Lok Adalat',
    portfolioType: 'NPA',
    segmentScope: 'AGRICULTURE',
    minAmount: 100000,
    maxAmount: 2000000,
    minAgeOrDays: 0,
    priorityLevel: 'P2_High',
    prescribedAction: 'Schedule Permanent Lok Adalat / Tehsildar Revenue Recovery Notice',
    legalForum: 'Revenue Recovery / Lok Adalat',
    firstFollowUpSlaDays: 5,
    recurringCadence: 'Weekly',
    recommendedNoticeType: 'Revenue_Recovery',
    noticeIssueDeadlineDays: 10,
    assignmentEscalationDays: 14,
    defaultAssigneeCategory: 'Employee',
    isActive: true,
  },
  {
    id: 'norm_npa_seizure_5l',
    name: 'Secured Retail / Others NPA (>= Rs 3L) · Seizure & Civil Suit',
    portfolioType: 'NPA',
    segmentScope: 'ALL',
    minAmount: 300000,
    maxAmount: 2000000,
    minAgeOrDays: 0,
    priorityLevel: 'P2_High',
    prescribedAction: 'Issue Hypothecation / Sec 13(4) Seizure Notice & Depute Agent',
    legalForum: 'Civil / Commercial Court',
    firstFollowUpSlaDays: 4,
    recurringCadence: 'Weekly',
    recommendedNoticeType: 'Seizure_Notice_13_4',
    noticeIssueDeadlineDays: 7,
    assignmentEscalationDays: 10,
    defaultAssigneeCategory: 'Recovery_Seizure_Agent',
    isActive: true,
  },
  {
    id: 'norm_npa_micro_default',
    name: 'Small NPA (< Rs 3L) · Lok Adalat & Branch Follow-Up',
    portfolioType: 'NPA',
    segmentScope: 'ALL',
    minAmount: 0,
    maxAmount: null,
    minAgeOrDays: 0,
    priorityLevel: 'P3_Standard',
    prescribedAction: 'Send Recall / Lok Adalat Notice & Weekly IVR/WhatsApp Cadence',
    legalForum: 'Permanent Lok Adalat',
    firstFollowUpSlaDays: 7,
    recurringCadence: 'Fortnightly',
    recommendedNoticeType: 'Lok_Adalat',
    noticeIssueDeadlineDays: 14,
    assignmentEscalationDays: 21,
    defaultAssigneeCategory: 'Employee',
    isActive: true,
  },
  {
    id: 'norm_sma2_critical',
    name: 'SMA2 Critical (>= 61 Days Overdue) · Slippage Prevention',
    portfolioType: 'SMA',
    segmentScope: 'ALL',
    minAmount: 0,
    maxAmount: null,
    minAgeOrDays: 61,
    priorityLevel: 'P1_Critical',
    prescribedAction: 'Daily IVR/Call, Check CA/SB Set-Off & Issue Overdue Recall Notice',
    legalForum: 'Preventive / CA-SB Set-Off',
    firstFollowUpSlaDays: 1,
    recurringCadence: 'Daily',
    recommendedNoticeType: 'Recall_Notice',
    noticeIssueDeadlineDays: 3,
    assignmentEscalationDays: 3,
    defaultAssigneeCategory: 'Employee',
    isActive: true,
  },
  {
    id: 'norm_sma1_high',
    name: 'SMA1 Escalating (31–60 Days Overdue) · Field & Guarantor Contact',
    portfolioType: 'SMA',
    segmentScope: 'ALL',
    minAmount: 0,
    maxAmount: null,
    minAgeOrDays: 31,
    priorityLevel: 'P2_High',
    prescribedAction: 'Trigger Weekly SMS/WhatsApp + Co-Obligant & Field Officer Follow-Up',
    legalForum: 'Preventive Follow-Up',
    firstFollowUpSlaDays: 3,
    recurringCadence: 'Weekly',
    recommendedNoticeType: 'Recall_Notice',
    noticeIssueDeadlineDays: 7,
    assignmentEscalationDays: 7,
    defaultAssigneeCategory: 'Employee',
    isActive: true,
  },
  {
    id: 'norm_sma0_early',
    name: 'SMA0 Early Arrears (1–30 Days) · Automated Digital Nudge',
    portfolioType: 'SMA',
    segmentScope: 'ALL',
    minAmount: 0,
    maxAmount: null,
    minAgeOrDays: 0,
    priorityLevel: 'P4_Monitor',
    prescribedAction: 'Send Automated SMS/WhatsApp Reminder & Monitor Installment Cure',
    legalForum: 'Automated Digital Outreach',
    firstFollowUpSlaDays: 7,
    recurringCadence: 'Fortnightly',
    recommendedNoticeType: 'None',
    noticeIssueDeadlineDays: 14,
    assignmentEscalationDays: 14,
    defaultAssigneeCategory: 'Employee',
    isActive: true,
  },
];

export function addDaysIso(baseIso: string, days: number): string {
  const dt = new Date(`${baseIso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) {
    const fallback = new Date();
    fallback.setUTCDate(fallback.getUTCDate() + days);
    return fallback.toISOString().slice(0, 10);
  }
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function diffDaysIso(fromIso: string, toIso: string): number {
  const a = new Date(`${fromIso.slice(0, 10)}T00:00:00Z`).getTime();
  const b = new Date(`${toIso.slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}

export const BRANCH_REFERENCE_DATE_ISO = '2026-12-04';

export function evaluateAccountNorm(
  portfolioType: PortfolioType,
  account: NPAAccount | SMAAccount,
  casework: AccountCasework | undefined,
  assignmentCharges: AssignmentCharge[],
  norms: RecoveryNorm[],
  referenceDateIso = BRANCH_REFERENCE_DATE_ISO
): EvaluatedNormResult {
  const amount =
    portfolioType === 'NPA'
      ? (account as NPAAccount).bookLiability
      : (account as SMAAccount).overdueAmount;
  const sector = (account.sector || 'OTHERS').toUpperCase();
  const ageOrDays =
    portfolioType === 'NPA'
      ? (account as NPAAccount).npaAgeYears
      : (account as SMAAccount).revisedOverdueDays;

  const activeNorms = norms.filter((n) => n.isActive && n.portfolioType === portfolioType);

  // Match all qualifying norms and pick highest priority (and specific segment over ALL)
  const matching = activeNorms
    .filter((n) => {
      if (n.segmentScope !== 'ALL' && n.segmentScope !== sector) return false;
      if (amount < n.minAmount) return false;
      if (n.maxAmount !== null && amount >= n.maxAmount) return false;
      if (ageOrDays < n.minAgeOrDays) return false;
      return true;
    })
    .sort((a, b) => {
      const scoreDiff = PRIORITY_SCORES[b.priorityLevel] - PRIORITY_SCORES[a.priorityLevel];
      if (scoreDiff !== 0) return scoreDiff;
      if (a.segmentScope !== 'ALL' && b.segmentScope === 'ALL') return -1;
      if (a.segmentScope === 'ALL' && b.segmentScope !== 'ALL') return 1;
      return b.minAmount - a.minAmount;
    });

  const matched =
    matching[0] ||
    DEFAULT_RECOVERY_NORMS.find((n) => n.portfolioType === portfolioType) ||
    DEFAULT_RECOVERY_NORMS[0];

  const targetFollowUpDate =
    casework?.nextFollowUpDate || addDaysIso(referenceDateIso, matched.firstFollowUpSlaDays);
  const noticeDueDate = addDaysIso(referenceDateIso, matched.noticeIssueDeadlineDays);
  const assignmentDueDate = addDaysIso(referenceDateIso, matched.assignmentEscalationDays);

  const hasChargeAssignment = assignmentCharges.some((c) => c.accountNo === account.accountNo);
  const isAssigned = Boolean(
    hasChargeAssignment ||
      casework?.suitFile.advocateId ||
      casework?.seizureTracking.assignedAgentId
  );

  const daysUntilFollowUpDue = diffDaysIso(referenceDateIso, targetFollowUpDate);

  let slaStatus: EvaluatedNormResult['slaStatus'] = 'On_Schedule';
  if (casework?.followUpStatus === 'Settled' || casework?.followUpStatus === 'Closed') {
    slaStatus = 'Completed';
  } else if (daysUntilFollowUpDue < 0) {
    slaStatus = 'SLA_Overdue';
  } else if (daysUntilFollowUpDue <= 2 || (!isAssigned && matched.priorityLevel === 'P1_Critical')) {
    slaStatus = 'Due_Soon';
  }

  return {
    norm: matched,
    priorityScore: PRIORITY_SCORES[matched.priorityLevel],
    targetFollowUpDate,
    noticeDueDate,
    assignmentDueDate,
    slaStatus,
    daysUntilFollowUpDue,
    isAssigned,
  };
}
