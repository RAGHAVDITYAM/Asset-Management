export type PortfolioType = 'NPA' | 'SMA';

export type FollowUpStatus =
  | 'Pending'
  | 'Contacted'
  | 'PTP_Active'
  | 'Legal_Initiated'
  | 'Seizure_Assigned'
  | 'Settled'
  | 'Closed';

export type AutoCadence = 'None' | 'Daily' | 'Weekly' | 'Fortnightly';

export type OutreachChannel = 'IVR' | 'SMS' | 'WhatsApp' | 'Email' | 'Notice';

export type NoticeType =
  | 'None'
  | 'Recall_Notice'
  | 'Legal_Notice'
  | 'SARFAESI_13_2'
  | 'Seizure_Notice_13_4'
  | 'Lok_Adalat'
  | 'Revenue_Recovery'
  | 'Civil_Suit_Intimation';

export type DeliveryStatus =
  | 'Queued'
  | 'Sent'
  | 'Delivered'
  | 'Read'
  | 'Served'
  | 'Responded'
  | 'Failed';

export type NoticeLifecycleStatus =
  | 'Not_Applicable'
  | 'Drafted'
  | 'Printed'
  | 'Dispatched'
  | 'Served'
  | 'Acknowledged'
  | 'Executed'
  | 'Expired';

export type EmpanelledCategory =
  | 'Advocate'
  | 'DRT_Advocate'
  | 'High_Court_Advocate'
  | 'Valuer'
  | 'SARFAESI_Valuer'
  | 'Recovery_Seizure_Agent'
  | 'Employee';

export type TaskType =
  | 'Suit_Filing'
  | 'Seizure_Execution'
  | 'Asset_Valuation'
  | 'Legal_Notice'
  | 'Recovery_FollowUp';

export type AmountBucketKey =
  | 'ALL'
  | 'UNDER_1L'
  | '1L_TO_5L'
  | '5L_TO_10L'
  | '10L_TO_25L'
  | 'ABOVE_25L';

export interface NPAAccount {
  accountNo: string;
  customerId: string;
  borrowerName: string;
  contactNumber: string;
  address: string;
  customerType: string;
  email: string;
  accountStatus: string;
  sanctionDate: string;
  npaDate: string;
  overdueDate: string;
  sectorCode: string;
  sector: string;
  subSector: string;
  scheme: string;
  industryDesc: string;
  product: string;
  doubtfulType: string;
  assetClass: string;
  doubtfulDate: string;
  priorityFlag: string;
  staffFlag: string;
  lpdStatus: string;
  overdueInterest: number;
  contractualLiability: number;
  bookLiability: number;
  sanctionAmount: number;
  overdueAmount: number;
  demandAmount: number;
  productCode: string;
  npaReason: string;
  otherDebits: number;
  penalInterestOverdue: number;
  feesOverdue: number;
  npaAgeYears: number;
}

export interface SMAAccount {
  accountNo: string;
  customerId: string;
  borrowerName: string;
  fbExposure: number;
  overdueAmount: number;
  revisedOverdueDays: number;
  revisedCategory: 'SMA0' | 'SMA1' | 'SMA2' | string;
  caSbAccount: string;
  caSbBalance: number;
  phoneNo: string;
  address: string;
  parts: string;
  industryDesc: string;
  sector: string;
  reason: string;
  existingOverdueDate: string;
  existingOverdueDays: number;
  existingCategory: string;
  restructuringFlag: string;
  staffStatus: string;
  revisedOverdueDate: string;
  restructuredDate: string;
  liability: number;
  limit: number | null;
  sanctionDate: string;
  schemeDesc: string;
  subSector: string;
  productCode: string;
  product: string;
  npaDate: string;
  revNpaDate: string;
  daysToNpa: number | null;
  email: string;
  coobligantName: string;
  coobligantPhone: string;
  guarantorName: string;
  guarantorPhone: string;
  internalRiskRating: string;
}

export interface SuitFileDetails {
  suitFiled: boolean;
  caseNumber: string;
  filingCourt: string;
  advocateId: string;
  advocateName: string;
  suitStatus: string;
  courtFeePrescribed: number;
  courtFeePaid: number;
  advocateFeePrescribed: number;
  advocateFeePaid: number;
  otherSuitCharges: number;
  suitFilingDate: string;
  nextHearingDate: string;
  remarks: string;
}

export interface CgtmseDetails {
  isCovered: boolean;
  guaranteeNumber: string;
  claimIntimationDate: string;
  claimStatus: string;
  claimAmount: number;
  claimDetails: string;
  claimReceiptAmount: number;
  claimReceiptDate: string;
  refundAmount: number;
}

export interface SeizureTrackingDetails {
  seizureStatus: string;
  assignedAgentId: string;
  assignedAgentName: string;
  seizureNoticeId: string;
  seizureDate: string;
  assetDetails: string;
  agentFeePrescribed: number;
  agentFeePaid: number;
  seizureRemarks: string;
}

export interface AiRecommendation {
  recommendedAction: string;
  legalForum: string;
  priorityTier: string;
  priorityScore: number;
  rationale: string;
  actionSteps: string[];
  draftSms?: string;
  draftWhatsapp?: string;
  draftIvrScript?: string;
  draftEmailSubject?: string;
  draftEmailBody?: string;
  generatedAt: string;
}

export type AccountPresentStatus =
  | 'Active_Recoverable'
  | 'Wilful_Defaulter'
  | 'Borrower_Deceased'
  | 'Legal_Heirs_Taken_Over'
  | 'Asset_Sold_Alienated'
  | 'Absconding_Untraceable'
  | 'Unit_Closed_Defunct'
  | 'OTS_In_Process'
  | 'Restructured_Upgraded'
  | 'Write_Off_Recommended'
  | 'Other';

export type RepaymentStatus =
  | 'No_Recovery'
  | 'Partial_Repayment'
  | 'OTS_Proposed'
  | 'OTS_Sanctioned'
  | 'OTS_In_Default'
  | 'Full_Settled_Closed'
  | 'Upgraded_Regularized';

export interface RepaymentOtsDetails {
  repaymentStatus: RepaymentStatus;
  totalRepaidAmount: number;
  lastPaymentDate: string;
  lastPaymentAmount: number;
  isOtsApplicable: boolean;
  otsApprovalRef: string;
  otsSanctionDate: string;
  otsSanctionAmount: number;
  otsSpotPayment: number;
  otsSpotPaidDate: string;
  otsBalanceAmount: number;
  otsBalanceDueDate: string;
  repaymentRemarks: string;
}

export interface AccountCasework {
  caseId: string;
  accountNo: string;
  portfolioType: PortfolioType;
  borrowerName: string;
  followUpStatus: FollowUpStatus;
  presentStatus?: AccountPresentStatus;
  presentStatusNotes?: string;
  repaymentDetails?: RepaymentOtsDetails;
  commitmentSummary: string;
  ptpDate: string;
  ptpAmount: number;
  nextFollowUpDate: string;
  contactPhoneOverride: string;
  contactEmailOverride: string;
  autoCadence: AutoCadence;
  autoChannels: ('IVR' | 'SMS' | 'WhatsApp' | 'Email')[];
  suitFile: SuitFileDetails;
  cgtmse: CgtmseDetails;
  seizureTracking: SeizureTrackingDetails;
  aiRecommendation?: AiRecommendation;
  ownerUid: string;
}

export interface OutreachLog {
  id: string;
  accountNo: string;
  portfolioType: PortfolioType;
  borrowerName: string;
  channel: OutreachChannel;
  noticeType: NoticeType;
  recipientContact: string;
  subject: string;
  messageBody: string;
  deliveryStatus: DeliveryStatus;
  noticeStatus: NoticeLifecycleStatus;
  assignedAgentId: string;
  assignedAgentName: string;
  isAutoFollowUp: boolean;
  cadenceFrequency: AutoCadence;
  sentAtIso: string;
  deliveryNote: string;
  ownerUid: string;
}

export interface EmpanelledPerson {
  id: string;
  name: string;
  category: EmpanelledCategory;
  empanelmentCode: string;
  phone: string;
  email: string;
  jurisdiction: string;
  prescribedBaseFee: number;
  suitOrSeizureCharge: number;
  incentiveRatePct: number;
  incentiveFlatBonus: number;
  incentiveNotes: string;
  isActive: boolean;
  ownerUid: string;
}

export interface AssignmentCharge {
  id: string;
  personId: string;
  personName: string;
  personCategory: EmpanelledCategory;
  accountNo: string;
  borrowerName: string;
  taskType: TaskType;
  prescribedFee: number;
  additionalCharges: number;
  paidAmount: number;
  incentiveAmount: number;
  paymentStatus: 'Unpaid' | 'Partially_Paid' | 'Paid';
  workStatus: 'Assigned' | 'In_Progress' | 'Completed' | 'Closed';
  assignedDateIso: string;
  notes: string;
  ownerUid: string;
}

export type ActiveView =
  | 'overview'
  | 'npa'
  | 'sma'
  | 'registry'
  | 'empanelled'
  | 'admin';

export interface NpaFilterPreset {
  bucket?: AmountBucketKey;
  assetClass?: string;
  sector?: string;
  presentStatus?: AccountPresentStatus | 'ALL';
  priorityMode?:
    | 'ALL'
    | 'P1_CRITICAL'
    | 'SLA_DUE'
    | 'HIGH_VALUE'
    | 'DEEP_AGING'
    | 'SUIT_FILED'
    | 'SEIZURE_ACTIVE'
    | 'CGTMSE_ELIGIBLE'
    | 'OTS_ACTIVE'
    | 'SPECIAL_STATUS';
  timestamp: number;
}

export interface SmaFilterPreset {
  bucket?: AmountBucketKey;
  category?: string;
  priorityMode?: 'ALL' | 'IMMINENT_NPA' | 'SMA2_CRITICAL' | 'CASB_SETOFF' | 'AUTO_ACTIVE';
  timestamp: number;
}

export interface AssociateSession {
  token: string;
  personId: string;
  empanelmentCode: string;
  name: string;
  category: EmpanelledCategory;
  expiresAt: number;
}

export interface BulkAssignInput {
  personId: string;
  taskType: TaskType;
  accounts: { portfolioType: PortfolioType; accountNo: string; borrowerName: string }[];
  prescribedFee: number;
  additionalCharges: number;
  paidAmount: number;
  incentiveAmount: number;
  notes: string;
  nextFollowUpDate?: string;
  autoCadence?: AutoCadence;
  filingCourt?: string;
}

export type NormPriorityLevel = 'P1_Critical' | 'P2_High' | 'P3_Standard' | 'P4_Monitor';

export interface RecoveryNorm {
  id: string;
  name: string;
  portfolioType: PortfolioType;
  segmentScope: 'ALL' | 'AGRICULTURE' | 'MSME' | 'RETAIL' | 'OTHERS';
  minAmount: number;
  maxAmount: number | null;
  minAgeOrDays: number;
  priorityLevel: NormPriorityLevel;
  prescribedAction: string;
  legalForum: string;
  firstFollowUpSlaDays: number;
  recurringCadence: AutoCadence;
  recommendedNoticeType: NoticeType;
  noticeIssueDeadlineDays: number;
  assignmentEscalationDays: number;
  defaultAssigneeCategory: EmpanelledCategory;
  isActive: boolean;
}

export interface EvaluatedNormResult {
  norm: RecoveryNorm;
  priorityScore: number;
  targetFollowUpDate: string;
  noticeDueDate: string;
  assignmentDueDate: string;
  slaStatus: 'SLA_Overdue' | 'Due_Soon' | 'On_Schedule' | 'Completed';
  daysUntilFollowUpDue: number;
  isAssigned: boolean;
}

export interface PortfolioBrief {
  headline: string;
  curtailmentInsights: string[];
  topPriorities: string[];
  recommendedCampaign: string;
}

export type OtpChannel = 'email' | 'sms' | 'whatsapp';

export type OtpPurpose =
  | 'associate_login'
  | 'associate_reset'
  | 'admin_login'
  | 'admin_reset';

export type LoginHubTab = 'associate' | 'admin' | 'officer';

export interface OtpGatewayStatus {
  smtpConfigured: boolean;
  smsWebhookConfigured: boolean;
  whatsappWebhookConfigured: boolean;
  mode: 'live' | 'hybrid' | 'preview_relay';
  bootstrapAdminEmailMasked: string;
}

export interface OtpSendResult {
  challengeId: string;
  purpose: OtpPurpose;
  channel: OtpChannel;
  maskedDestination: string;
  expiresAt: number;
  retryAfterSec: number;
  deliveryStatus: 'Delivered' | 'Preview_Relay';
  deliveryProvider: string;
  deliveryDiagnostic: string;
  previewOtp?: string;
}

