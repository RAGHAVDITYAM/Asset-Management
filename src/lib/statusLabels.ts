import {
  AccountPresentStatus,
  DeliveryStatus,
  EmpanelledCategory,
  FollowUpStatus,
  NoticeType,
  RepaymentOtsDetails,
  RepaymentStatus,
  TaskType,
} from '../types/recovery';

export const PRESENT_STATUS_LABELS: Record<AccountPresentStatus, string> = {
  Active_Recoverable: 'Active / Recoverable',
  Wilful_Defaulter: 'Wilful Defaulter',
  Borrower_Deceased: 'Borrower Deceased',
  Legal_Heirs_Taken_Over: 'Legal Heirs Taken Over',
  Asset_Sold_Alienated: 'Asset Sold / Alienated',
  Absconding_Untraceable: 'Absconding / Untraceable',
  Unit_Closed_Defunct: 'Unit / Business Closed',
  OTS_In_Process: 'OTS Settlement In Process',
  Restructured_Upgraded: 'Restructured / Upgraded',
  Write_Off_Recommended: 'Write-Off Recommended',
  Other: 'Other Status',
};

export const PRESENT_STATUS_OPTIONS: { value: AccountPresentStatus; label: string }[] = (
  Object.keys(PRESENT_STATUS_LABELS) as AccountPresentStatus[]
).map((value) => ({
  value,
  label: PRESENT_STATUS_LABELS[value],
}));

export const REPAYMENT_STATUS_LABELS: Record<RepaymentStatus, string> = {
  No_Recovery: 'No Recovery Yet',
  Partial_Repayment: 'Partial Repayment',
  OTS_Proposed: 'OTS Proposed',
  OTS_Sanctioned: 'OTS Sanctioned',
  OTS_In_Default: 'OTS Overdue / In Default',
  Full_Settled_Closed: 'Full Settled / Closed',
  Upgraded_Regularized: 'Upgraded / Regularized',
};

export const REPAYMENT_STATUS_OPTIONS: { value: RepaymentStatus; label: string }[] = (
  Object.keys(REPAYMENT_STATUS_LABELS) as RepaymentStatus[]
).map((value) => ({
  value,
  label: REPAYMENT_STATUS_LABELS[value],
}));

export const DELIVERY_STATUS_OPTIONS: DeliveryStatus[] = [
  'Queued',
  'Sent',
  'Delivered',
  'Read',
  'Served',
  'Responded',
  'Failed',
];

export const FOLLOWUP_STATUS_OPTIONS: FollowUpStatus[] = [
  'Pending',
  'Contacted',
  'PTP_Active',
  'Legal_Initiated',
  'Seizure_Assigned',
  'Settled',
  'Closed',
];

export const NOTICE_TYPE_OPTIONS: { value: NoticeType; label: string }[] = [
  { value: 'None', label: 'Standard Follow-up (No Notice)' },
  { value: 'Recall_Notice', label: 'Recall / Overdue Demand Notice' },
  { value: 'Legal_Notice', label: 'Advocate Legal Demand Notice' },
  { value: 'SARFAESI_13_2', label: 'SARFAESI Sec 13(2) Notice' },
  { value: 'Seizure_Notice_13_4', label: 'Seizure & Possession Sec 13(4)' },
  { value: 'Lok_Adalat', label: 'Permanent Lok Adalat Notice' },
  { value: 'Revenue_Recovery', label: 'Revenue Recovery Notice' },
  { value: 'Civil_Suit_Intimation', label: 'Civil / Commercial Pre-Suit Notice' },
];

export const EMPANELLED_CATEGORY_LABELS: Record<EmpanelledCategory | 'ALL', string> = {
  ALL: 'All Empanelled',
  Advocate: 'Civil Advocates',
  DRT_Advocate: 'DRT Advocates',
  High_Court_Advocate: 'High Court Advocates',
  Valuer: 'Valuers',
  SARFAESI_Valuer: 'SARFAESI Valuers',
  Recovery_Seizure_Agent: 'Recovery & Seizure Agents',
  Employee: 'Branch Employees',
};

export const EMPANELLED_ROLE_OPTIONS: {
  value: EmpanelledCategory;
  label: string;
  prefix: string;
}[] = [
  { value: 'Advocate', label: 'Advocate (Civil / Commercial)', prefix: 'KAR-BLG-ADV' },
  { value: 'DRT_Advocate', label: 'DRT Advocate', prefix: 'DRT-BNG' },
  { value: 'High_Court_Advocate', label: 'High Court Advocate', prefix: 'HCK-DWD' },
  { value: 'Valuer', label: 'Valuer', prefix: 'VAL-BLG' },
  { value: 'SARFAESI_Valuer', label: 'SARFAESI Valuer', prefix: 'IBBI-SARF' },
  { value: 'Recovery_Seizure_Agent', label: 'Recovery / Seizure Agent', prefix: 'REC-BLG' },
  { value: 'Employee', label: 'Branch Employee', prefix: 'EMP-00691' },
];

export const TASK_TYPE_OPTIONS: { value: TaskType; label: string }[] = [
  { value: 'Suit_Filing', label: 'Suit Filing' },
  { value: 'Seizure_Execution', label: 'Seizure Execution' },
  { value: 'Asset_Valuation', label: 'Asset Valuation' },
  { value: 'Legal_Notice', label: 'Legal Notice' },
  { value: 'Recovery_FollowUp', label: 'Recovery Follow-Up' },
];

export function createEmptyRepaymentDetails(): RepaymentOtsDetails {
  return {
    repaymentStatus: 'No_Recovery',
    totalRepaidAmount: 0,
    lastPaymentDate: '',
    lastPaymentAmount: 0,
    isOtsApplicable: false,
    otsApprovalRef: '',
    otsSanctionDate: '',
    otsSanctionAmount: 0,
    otsSpotPayment: 0,
    otsSpotPaidDate: '',
    otsBalanceAmount: 0,
    otsBalanceDueDate: '',
    repaymentRemarks: '',
  };
}

export function isOtsRepaymentStatus(status?: RepaymentStatus): boolean {
  return status === 'OTS_Proposed' || status === 'OTS_Sanctioned' || status === 'OTS_In_Default';
}
