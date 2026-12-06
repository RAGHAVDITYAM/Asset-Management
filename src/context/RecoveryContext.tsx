import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AccountCasework,
  AccountPresentStatus,
  AssignmentCharge,
  AssociateSession,
  AutoCadence,
  BulkAssignInput,
  EmpanelledPerson,
  LoginHubTab,
  NPAAccount,
  OtpChannel,
  OtpPurpose,
  OtpSendResult,
  OutreachLog,
  PortfolioType,
  RecoveryNorm,
  RepaymentOtsDetails,
  RepaymentStatus,
  SMAAccount,
} from '../types/recovery';
import {
  OperationType,
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  sanitizeDocId,
  testConnection,
} from '../lib/firebase';
import {
  extractDatasetAsOnDate,
  parseCsvRows,
  parseNPACsv,
  parseSMACsv,
  triggerDownload,
} from '../lib/csvParser';
import { DEFAULT_RECOVERY_NORMS, evaluateAccountNorm } from '../lib/recoveryNorms';
import {
  DEFAULT_ASSIGNMENT_CHARGES,
  DEFAULT_CASEWORK,
  DEFAULT_EMPANELLED_PERSONS,
  DEFAULT_OUTREACH_LOGS,
} from '../lib/seedData';
import { createEmptyRepaymentDetails } from '../lib/statusLabels';
import {
  deduplicateAssignmentCharges,
  deduplicateEmpanelledPersons,
  deduplicateOutreachLogs,
  generateStandardUserId,
  isValidUserIdFormat,
  normalizeUserId,
} from '../lib/dedup';

const LOCAL_STORAGE_KEY = 'aegis_recovery_workspace_v1';
const LOCAL_NORMS_KEY = 'aegis_recovery_norms_v1';
const LOCAL_NPA_OVERRIDE_KEY = 'aegis_uploaded_npa_v1';
const LOCAL_SMA_OVERRIDE_KEY = 'aegis_uploaded_sma_v1';
const LOCAL_NPA_DATE_KEY = 'aegis_npa_data_date_v1';
const LOCAL_SMA_DATE_KEY = 'aegis_sma_data_date_v1';
const BOOTSTRAP_ADMIN_EMAIL = 'manjuv.cb@gmail.com';

interface LocalBackupState {
  caseworkMap: Record<string, AccountCasework>;
  outreachLogs: OutreachLog[];
  empanelledPersons: EmpanelledPerson[];
  assignmentCharges: AssignmentCharge[];
}

export function createEmptyCasework(
  portfolioType: PortfolioType,
  accountNo: string,
  borrowerName: string,
  ownerUid = 'local'
): AccountCasework {
  const safeAcct = sanitizeDocId(accountNo);
  return {
    caseId: `${portfolioType}_${safeAcct}`,
    accountNo: safeAcct,
    portfolioType,
    borrowerName: borrowerName.slice(0, 160) || 'Borrower',
    followUpStatus: 'Pending',
    presentStatus: 'Active_Recoverable',
    presentStatusNotes: '',
    repaymentDetails: createEmptyRepaymentDetails(),
    commitmentSummary: '',
    ptpDate: '',
    ptpAmount: 0,
    nextFollowUpDate: '',
    contactPhoneOverride: '',
    contactEmailOverride: '',
    autoCadence: 'None',
    autoChannels: [],
    suitFile: {
      suitFiled: false,
      caseNumber: '',
      filingCourt: '',
      advocateId: '',
      advocateName: '',
      suitStatus: 'Not Filed',
      courtFeePrescribed: 0,
      courtFeePaid: 0,
      advocateFeePrescribed: 0,
      advocateFeePaid: 0,
      otherSuitCharges: 0,
      suitFilingDate: '',
      nextHearingDate: '',
      remarks: '',
    },
    cgtmse: {
      isCovered: false,
      guaranteeNumber: '',
      claimIntimationDate: '',
      claimStatus: 'Not Covered',
      claimAmount: 0,
      claimDetails: '',
      claimReceiptAmount: 0,
      claimReceiptDate: '',
      refundAmount: 0,
    },
    seizureTracking: {
      seizureStatus: 'None',
      assignedAgentId: '',
      assignedAgentName: '',
      seizureNoticeId: '',
      seizureDate: '',
      assetDetails: '',
      agentFeePrescribed: 0,
      agentFeePaid: 0,
      seizureRemarks: '',
    },
    ownerUid,
  };
}

function clampNonNeg(val: unknown): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, 10000000000);
}

function clampStr(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.slice(0, maxLen);
}

const VALID_PRESENT_STATUSES: ReadonlySet<AccountPresentStatus> = new Set([
  'Active_Recoverable',
  'Wilful_Defaulter',
  'Borrower_Deceased',
  'Legal_Heirs_Taken_Over',
  'Asset_Sold_Alienated',
  'Absconding_Untraceable',
  'Unit_Closed_Defunct',
  'OTS_In_Process',
  'Restructured_Upgraded',
  'Write_Off_Recommended',
  'Other',
]);

const VALID_REPAYMENT_STATUSES: ReadonlySet<RepaymentStatus> = new Set([
  'No_Recovery',
  'Partial_Repayment',
  'OTS_Proposed',
  'OTS_Sanctioned',
  'OTS_In_Default',
  'Full_Settled_Closed',
  'Upgraded_Regularized',
]);

function sanitizePresentStatus(val: unknown): AccountPresentStatus {
  if (typeof val === 'string' && VALID_PRESENT_STATUSES.has(val as AccountPresentStatus)) {
    return val as AccountPresentStatus;
  }
  return 'Active_Recoverable';
}

function sanitizeRepaymentDetails(raw?: Partial<RepaymentOtsDetails>): RepaymentOtsDetails {
  const repStatus =
    typeof raw?.repaymentStatus === 'string' &&
    VALID_REPAYMENT_STATUSES.has(raw.repaymentStatus as RepaymentStatus)
      ? (raw.repaymentStatus as RepaymentStatus)
      : 'No_Recovery';
  const isOtsStatus =
    repStatus === 'OTS_Proposed' || repStatus === 'OTS_Sanctioned' || repStatus === 'OTS_In_Default';
  return {
    repaymentStatus: repStatus,
    totalRepaidAmount: clampNonNeg(raw?.totalRepaidAmount),
    lastPaymentDate: clampStr(raw?.lastPaymentDate ?? '', 32),
    lastPaymentAmount: clampNonNeg(raw?.lastPaymentAmount),
    isOtsApplicable: Boolean(raw?.isOtsApplicable || isOtsStatus),
    otsApprovalRef: clampStr(raw?.otsApprovalRef ?? '', 80),
    otsSanctionDate: clampStr(raw?.otsSanctionDate ?? '', 32),
    otsSanctionAmount: clampNonNeg(raw?.otsSanctionAmount),
    otsSpotPayment: clampNonNeg(raw?.otsSpotPayment),
    otsSpotPaidDate: clampStr(raw?.otsSpotPaidDate ?? '', 32),
    otsBalanceAmount: clampNonNeg(raw?.otsBalanceAmount),
    otsBalanceDueDate: clampStr(raw?.otsBalanceDueDate ?? '', 32),
    repaymentRemarks: clampStr(raw?.repaymentRemarks ?? '', 500),
  };
}

interface RecoveryContextValue {
  user: User | null;
  branchRole: 'branch_admin' | 'recovery_officer';
  authLoading: boolean;
  firestoreOnline: boolean;
  storageMode: 'cloud_and_local' | 'local_only';
  loadingData: boolean;
  dataError: string | null;
  toastMessage: { text: string; tone: 'success' | 'info' | 'error' } | null;
  notify: (text: string, tone?: 'success' | 'info' | 'error') => void;
  npaAccounts: NPAAccount[];
  smaAccounts: SMAAccount[];
  npaDataDate: string;
  smaDataDate: string;
  caseworkMap: Record<string, AccountCasework>;
  outreachLogs: OutreachLog[];
  empanelledPersons: EmpanelledPerson[];
  assignmentCharges: AssignmentCharge[];
  getCasework: (portfolioType: PortfolioType, accountNo: string, borrowerName: string) => AccountCasework;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  saveCasework: (cw: AccountCasework) => Promise<void>;
  logOutreach: (entry: Omit<OutreachLog, 'id' | 'ownerUid'>) => Promise<OutreachLog>;
  updateOutreachLog: (
    logId: string,
    updates: Partial<Pick<OutreachLog, 'deliveryStatus' | 'noticeStatus' | 'assignedAgentId' | 'assignedAgentName' | 'deliveryNote'>>
  ) => Promise<void>;
  runAutoFollowUpSweep: (frequencyFilter?: AutoCadence) => Promise<number>;
  upsertEmpanelledPerson: (person: EmpanelledPerson) => Promise<void>;
  deleteEmpanelledPerson: (personId: string) => Promise<void>;
  upsertAssignmentCharge: (charge: AssignmentCharge) => Promise<void>;
  bulkAssignAccounts: (input: BulkAssignInput) => Promise<number>;
  deleteAssignmentCharge: (chargeId: string) => Promise<void>;
  associateSession: AssociateSession | null;
  associateLoginModalOpen: boolean;
  loginHubTab: LoginHubTab;
  openLoginHub: (tab?: LoginHubTab) => void;
  closeAssociateLoginModal: () => void;
  authModalError: string | null;
  clearAuthModalError: () => void;
  associateWorkspaceOpen: boolean;
  openAssociateWorkspace: () => void;
  closeAssociateWorkspace: () => void;
  loginAssociate: (person: EmpanelledPerson, passcode: string) => Promise<void>;
  claimAssociatePasscode: (person: EmpanelledPerson, passcode: string) => Promise<void>;
  logoutAssociate: () => Promise<void>;
  updateAssociateTask: (params: {
    chargeId: string;
    accountNo: string;
    taskType?: AssignmentCharge['taskType'];
    workStatus: 'Assigned' | 'In_Progress' | 'Completed' | 'Closed';
    additionalCharges?: number;
    notes?: string;
    seizureStatus?: string;
    noticeId?: string;
    noticeStatus?: OutreachLog['noticeStatus'];
    deliveryStatus?: OutreachLog['deliveryStatus'];
  }) => Promise<void>;
  adminToken: string | null;
  adminLogin: (passcode: string) => Promise<void>;
  adminClaimPasscode: (passcode: string) => Promise<void>;
  adminLogout: () => Promise<void>;
  sendOtp: (params: {
    purpose: OtpPurpose;
    channel: OtpChannel;
    person?: EmpanelledPerson | null;
    customDestination?: string;
  }) => Promise<OtpSendResult>;
  verifyOtp: (params: {
    challengeId: string;
    otp: string;
    newPasscode?: string;
    purpose: OtpPurpose;
  }) => Promise<void>;
  resetAssociatePasscode: (params: {
    empanelmentCode: string;
    category: EmpanelledPerson['category'];
    newPasscode?: string;
    resetToUnclaimed?: boolean;
  }) => Promise<void>;
  resetEmpanelledUserId: (params: {
    personId: string;
    newEmpanelmentCode?: string;
    clearCredentials?: boolean;
  }) => Promise<string>;
  bulkResetEmpanelledUserIds: (params?: { clearCredentials?: boolean }) => Promise<number>;
  deduplicateWorkspaceData: () => Promise<{
    personsRemoved: number;
    chargesRemoved: number;
    logsRemoved: number;
  }>;
  importParsedAccounts: (
    type: PortfolioType,
    accounts: NPAAccount[] | SMAAccount[],
    mode: 'replace' | 'merge',
    dataDateIso?: string
  ) => void;
  resetPortfolioToBranchCsv: (type: PortfolioType) => Promise<void>;
  hasCustomUpload: { NPA: boolean; SMA: boolean };
  uploadModalPortfolio: PortfolioType | null;
  openUploadModal: (type: PortfolioType) => void;
  closeUploadModal: () => void;
  recoveryNorms: RecoveryNorm[];
  upsertRecoveryNorm: (norm: RecoveryNorm) => Promise<void>;
  deleteRecoveryNorm: (normId: string) => Promise<void>;
  resetDefaultNorms: () => Promise<void>;
  applyNormsToAccounts: (
    targets: { portfolioType: PortfolioType; accountNo: string; borrowerName: string }[]
  ) => Promise<number>;
  exportFullJsonBackup: () => void;
  importFullJsonBackup: (jsonText: string) => Promise<void>;
  selectedAccountRef: { portfolioType: PortfolioType; accountNo: string } | null;
  openAccountDrawer: (portfolioType: PortfolioType, accountNo: string) => void;
  closeAccountDrawer: () => void;
}

const RecoveryContext = createContext<RecoveryContextValue | null>(null);

export function RecoveryProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [firestoreOnline, setFirestoreOnline] = useState(true);
  const [loadingData, setLoadingData] = useState(true);
  const [dataError, setDataError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<{ text: string; tone: 'success' | 'info' | 'error' } | null>(null);

  const [npaAccounts, setNpaAccounts] = useState<NPAAccount[]>([]);
  const [smaAccounts, setSmaAccounts] = useState<SMAAccount[]>([]);
  const [npaDataDate, setNpaDataDate] = useState<string>('2026-12-01');
  const [smaDataDate, setSmaDataDate] = useState<string>('2026-12-03');
  const [hasCustomUpload, setHasCustomUpload] = useState<{ NPA: boolean; SMA: boolean }>({
    NPA: false,
    SMA: false,
  });
  const [uploadModalPortfolio, setUploadModalPortfolio] = useState<PortfolioType | null>(null);

  const [caseworkMap, setCaseworkMap] = useState<Record<string, AccountCasework>>(DEFAULT_CASEWORK);
  const [outreachLogs, setOutreachLogs] = useState<OutreachLog[]>(
    () => deduplicateOutreachLogs(DEFAULT_OUTREACH_LOGS).items
  );
  const [empanelledPersons, setEmpanelledPersons] = useState<EmpanelledPerson[]>(
    () => deduplicateEmpanelledPersons(DEFAULT_EMPANELLED_PERSONS).items
  );
  const [assignmentCharges, setAssignmentCharges] = useState<AssignmentCharge[]>(
    () => deduplicateAssignmentCharges(DEFAULT_ASSIGNMENT_CHARGES).items
  );
  const [recoveryNorms, setRecoveryNorms] = useState<RecoveryNorm[]>(DEFAULT_RECOVERY_NORMS);

  const [cloudCaseIds, setCloudCaseIds] = useState<Set<string>>(new Set());
  const [cloudLogIds, setCloudLogIds] = useState<Set<string>>(new Set());
  const [cloudPersonIds, setCloudPersonIds] = useState<Set<string>>(new Set());
  const [cloudChargeIds, setCloudChargeIds] = useState<Set<string>>(new Set());

  const [selectedAccountRef, setSelectedAccountRef] = useState<{ portfolioType: PortfolioType; accountNo: string } | null>(null);
  const [associateSession, setAssociateSession] = useState<AssociateSession | null>(null);
  const [associateLoginModalOpen, setAssociateLoginModalOpen] = useState(false);
  const [loginHubTab, setLoginHubTab] = useState<LoginHubTab>('associate');
  const [authModalError, setAuthModalError] = useState<string | null>(null);
  const [associateWorkspaceOpen, setAssociateWorkspaceOpen] = useState(false);
  const [adminToken, setAdminToken] = useState<string | null>(null);

  const branchRole: 'branch_admin' | 'recovery_officer' =
    Boolean(adminToken) ||
    (Boolean(user?.emailVerified) &&
      user?.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase())
      ? 'branch_admin'
      : 'recovery_officer';

  const notify = useCallback((text: string, tone: 'success' | 'info' | 'error' = 'info') => {
    setToastMessage({ text, tone });
    setTimeout(() => {
      setToastMessage((prev) => (prev?.text === text ? null : prev));
    }, 4200);
  }, []);

  // Load local cached workspace immediately with deduplication
  useEffect(() => {
    try {
      const saved = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<LocalBackupState>;
        if (parsed.caseworkMap) setCaseworkMap(parsed.caseworkMap);
        if (Array.isArray(parsed.outreachLogs)) {
          setOutreachLogs(deduplicateOutreachLogs(parsed.outreachLogs).items);
        }
        if (Array.isArray(parsed.empanelledPersons) && parsed.empanelledPersons.length > 0) {
          setEmpanelledPersons(deduplicateEmpanelledPersons(parsed.empanelledPersons).items);
        }
        if (Array.isArray(parsed.assignmentCharges)) {
          setAssignmentCharges(deduplicateAssignmentCharges(parsed.assignmentCharges).items);
        }
      }
      const savedNorms = localStorage.getItem(LOCAL_NORMS_KEY);
      if (savedNorms) {
        const parsedNorms = JSON.parse(savedNorms) as RecoveryNorm[];
        if (Array.isArray(parsedNorms) && parsedNorms.length > 0) {
          setRecoveryNorms(parsedNorms);
        }
      }
    } catch {
      // Ignore malformed cache
    }
  }, []);

  // Hydrate server-persisted Recovery Norms
  useEffect(() => {
    let active = true;
    fetch('/api/recovery-norms')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data || !Array.isArray(data.norms) || data.norms.length === 0) return;
        setRecoveryNorms(data.norms);
      })
      .catch(() => {
        // Fallback to local norms
      });
    return () => {
      active = false;
    };
  }, []);

  // Mirror state to localStorage for offline / dual-storage resilience
  useEffect(() => {
    try {
      const payload: LocalBackupState = {
        caseworkMap,
        outreachLogs,
        empanelledPersons,
        assignmentCharges,
      };
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota exceeded
    }
  }, [caseworkMap, outreachLogs, empanelledPersons, assignmentCharges]);

  // Load both branch CSV datasets (or custom uploaded Excel/CSV overrides) on mount
  useEffect(() => {
    let active = true;
    async function loadCsvDatasets() {
      setLoadingData(true);
      try {
        let customNpa: NPAAccount[] | null = null;
        let customSma: SMAAccount[] | null = null;
        let savedNpaDate: string | null = null;
        let savedSmaDate: string | null = null;
        try {
          const rawNpa = localStorage.getItem(LOCAL_NPA_OVERRIDE_KEY);
          if (rawNpa) {
            const parsed = JSON.parse(rawNpa);
            if (Array.isArray(parsed) && parsed.length > 0) {
              const npaMap = new Map<string, NPAAccount>();
              parsed.forEach((a: NPAAccount) => {
                if (a?.accountNo) npaMap.set(a.accountNo, a);
              });
              customNpa = Array.from(npaMap.values());
            }
          }
          const rawSma = localStorage.getItem(LOCAL_SMA_OVERRIDE_KEY);
          if (rawSma) {
            const parsed = JSON.parse(rawSma);
            if (Array.isArray(parsed) && parsed.length > 0) {
              const smaMap = new Map<string, SMAAccount>();
              parsed.forEach((a: SMAAccount) => {
                if (a?.accountNo) smaMap.set(a.accountNo, a);
              });
              customSma = Array.from(smaMap.values());
            }
          }
          savedNpaDate = localStorage.getItem(LOCAL_NPA_DATE_KEY);
          savedSmaDate = localStorage.getItem(LOCAL_SMA_DATE_KEY);
        } catch {
          // Ignore malformed override
        }

        if (customNpa && customSma) {
          if (!active) return;
          setNpaAccounts(customNpa);
          setSmaAccounts(customSma);
          if (savedNpaDate) setNpaDataDate(savedNpaDate);
          if (savedSmaDate) setSmaDataDate(savedSmaDate);
          setHasCustomUpload({ NPA: true, SMA: true });
          setDataError(null);
          return;
        }

        const [npaRes, smaRes] = await Promise.all([
          fetch('/assets/aistudio/291002_NPA_Details-Detailed__1__Sheet1__21e4a5d0.csv'),
          fetch('/assets/aistudio/131001A_Acct_wise_SMA_Part_A__1__Sheet1__931b1585.csv'),
        ]);
        if (!npaRes.ok || !smaRes.ok) {
          throw new Error('Failed to load branch SMA/NPA CSV datasets.');
        }
        const [npaText, smaText] = await Promise.all([npaRes.text(), smaRes.text()]);
        if (!active) return;

        const npaRows = parseCsvRows(npaText);
        const smaRows = parseCsvRows(smaText);
        const extractedNpaDate = extractDatasetAsOnDate(npaRows, '2026-12-01');
        const extractedSmaDate = extractDatasetAsOnDate(smaRows, '2026-12-03');

        setNpaAccounts(customNpa ?? parseNPACsv(npaText));
        setSmaAccounts(customSma ?? parseSMACsv(smaText));
        setNpaDataDate(customNpa && savedNpaDate ? savedNpaDate : extractedNpaDate);
        setSmaDataDate(customSma && savedSmaDate ? savedSmaDate : extractedSmaDate);
        setHasCustomUpload({ NPA: Boolean(customNpa), SMA: Boolean(customSma) });
        setDataError(null);
      } catch (err) {
        if (!active) return;
        setDataError(err instanceof Error ? err.message : 'Unable to parse CSV datasets.');
      } finally {
        if (active) setLoadingData(false);
      }
    }
    loadCsvDatasets();
    return () => {
      active = false;
    };
  }, []);

  // Hydrate any server-persisted Associate/Employee task updates into live state
  useEffect(() => {
    let active = true;
    fetch('/api/portal/synced-updates')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data || !Array.isArray(data.updates) || data.updates.length === 0) return;
        const updatesByCharge = new Map<string, any>();
        const updatesByNotice = new Map<string, any>();
        data.updates.forEach((u: any) => {
          updatesByCharge.set(u.chargeId, u);
          if (u.noticeId) updatesByNotice.set(u.noticeId, u);
        });
        setAssignmentCharges((prev) =>
          prev.map((c) => {
            const u = updatesByCharge.get(c.id);
            if (!u) return c;
            return {
              ...c,
              workStatus: u.workStatus ?? c.workStatus,
              additionalCharges:
                u.additionalCharges !== undefined ? Number(u.additionalCharges) : c.additionalCharges,
              notes: u.notes !== undefined ? u.notes : c.notes,
            };
          })
        );
        if (updatesByNotice.size > 0) {
          setOutreachLogs((prev) =>
            prev.map((l) => {
              const u = updatesByNotice.get(l.id);
              if (!u) return l;
              return {
                ...l,
                noticeStatus: u.noticeStatus ?? l.noticeStatus,
                deliveryStatus: u.deliveryStatus ?? l.deliveryStatus,
              };
            })
          );
        }
      })
      .catch(() => {
        // Non-blocking sync check
      });
    return () => {
      active = false;
    };
  }, []);

  // Firebase connection probe & auth state
  useEffect(() => {
    testConnection().then((res) => setFirestoreOnline(res.online));
    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      setAuthLoading(false);
      if (u && u.emailVerified) {
        try {
          const userDocRef = doc(db, 'users', sanitizeDocId(u.uid));
          await setDoc(
            userDocRef,
            {
              uid: sanitizeDocId(u.uid),
              displayName: clampStr(u.displayName || u.email || 'Branch Officer', 120),
              email: clampStr(u.email || '', 180),
              role: u.email === BOOTSTRAP_ADMIN_EMAIL ? 'branch_admin' : 'recovery_officer',
              branchCode: '00691',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          ).catch(() => {
            // Update existing profile timestamp cleanly if already created
            return updateDoc(userDocRef, {
              displayName: clampStr(u.displayName || u.email || 'Branch Officer', 120),
              updatedAt: serverTimestamp(),
            });
          });
        } catch {
          // Non-blocking profile touch
        }
      }
    });
    return () => unsub();
  }, []);

  // Seed Firestore workspace if empty when authenticated
  const seedCloudWorkspace = useCallback(async (uid: string) => {
    const safeUid = sanitizeDocId(uid);
    // 1. Seed Empanelled Persons first (required by assignment_charges exists() rule)
    for (const person of DEFAULT_EMPANELLED_PERSONS) {
      const pid = sanitizeDocId(person.id);
      await setDoc(doc(db, 'empanelled_persons', pid), {
        name: clampStr(person.name, 140),
        category: person.category,
        empanelmentCode: clampStr(person.empanelmentCode, 64),
        phone: clampStr(person.phone, 32),
        email: clampStr(person.email, 160),
        jurisdiction: clampStr(person.jurisdiction, 160),
        prescribedBaseFee: clampNonNeg(person.prescribedBaseFee),
        suitOrSeizureCharge: clampNonNeg(person.suitOrSeizureCharge),
        incentiveRatePct: Math.min(100, clampNonNeg(person.incentiveRatePct)),
        incentiveFlatBonus: clampNonNeg(person.incentiveFlatBonus),
        incentiveNotes: clampStr(person.incentiveNotes, 400),
        isActive: person.isActive,
        ownerUid: safeUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    // 2. Seed sample casework
    for (const cw of Object.values(DEFAULT_CASEWORK)) {
      const cid = sanitizeDocId(cw.caseId);
      await setDoc(doc(db, 'account_casework', cid), {
        accountNo: sanitizeDocId(cw.accountNo),
        portfolioType: cw.portfolioType,
        borrowerName: clampStr(cw.borrowerName, 160),
        followUpStatus: cw.followUpStatus,
        presentStatus: sanitizePresentStatus(cw.presentStatus),
        presentStatusNotes: clampStr(cw.presentStatusNotes ?? '', 400),
        repaymentDetails: sanitizeRepaymentDetails(cw.repaymentDetails),
        commitmentSummary: clampStr(cw.commitmentSummary, 1000),
        ptpDate: clampStr(cw.ptpDate, 32),
        ptpAmount: clampNonNeg(cw.ptpAmount),
        nextFollowUpDate: clampStr(cw.nextFollowUpDate, 32),
        contactPhoneOverride: clampStr(cw.contactPhoneOverride, 32),
        contactEmailOverride: clampStr(cw.contactEmailOverride, 160),
        autoCadence: cw.autoCadence,
        autoChannels: cw.autoChannels.slice(0, 4),
        suitFile: cw.suitFile,
        cgtmse: cw.cgtmse,
        seizureTracking: cw.seizureTracking,
        ...(cw.aiRecommendation ? { aiRecommendation: cw.aiRecommendation } : {}),
        ownerUid: safeUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    // 3. Seed sample outreach logs
    for (const log of DEFAULT_OUTREACH_LOGS) {
      const lid = sanitizeDocId(log.id);
      await setDoc(doc(db, 'outreach_logs', lid), {
        accountNo: sanitizeDocId(log.accountNo),
        portfolioType: log.portfolioType,
        borrowerName: clampStr(log.borrowerName, 160),
        channel: log.channel,
        noticeType: log.noticeType,
        recipientContact: clampStr(log.recipientContact, 160),
        subject: clampStr(log.subject, 240),
        messageBody: clampStr(log.messageBody, 8000),
        deliveryStatus: log.deliveryStatus,
        noticeStatus: log.noticeStatus,
        assignedAgentId: clampStr(log.assignedAgentId, 128),
        assignedAgentName: clampStr(log.assignedAgentName, 160),
        isAutoFollowUp: log.isAutoFollowUp,
        cadenceFrequency: log.cadenceFrequency,
        sentAtIso: clampStr(log.sentAtIso, 40),
        deliveryNote: clampStr(log.deliveryNote, 500),
        ownerUid: safeUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    // 4. Seed sample assignment charges
    for (const chg of DEFAULT_ASSIGNMENT_CHARGES) {
      const chgId = sanitizeDocId(chg.id);
      await setDoc(doc(db, 'assignment_charges', chgId), {
        personId: sanitizeDocId(chg.personId),
        personName: clampStr(chg.personName, 140),
        personCategory: chg.personCategory,
        accountNo: sanitizeDocId(chg.accountNo),
        borrowerName: clampStr(chg.borrowerName, 160),
        taskType: chg.taskType,
        prescribedFee: clampNonNeg(chg.prescribedFee),
        additionalCharges: clampNonNeg(chg.additionalCharges),
        paidAmount: clampNonNeg(chg.paidAmount),
        incentiveAmount: clampNonNeg(chg.incentiveAmount),
        paymentStatus: chg.paymentStatus,
        workStatus: chg.workStatus,
        assignedDateIso: clampStr(chg.assignedDateIso, 40),
        notes: clampStr(chg.notes, 600),
        ownerUid: safeUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }, []);

  // Firestore real-time subscriptions when authenticated
  useEffect(() => {
    if (!user || !user.emailVerified) {
      setCloudCaseIds(new Set());
      setCloudLogIds(new Set());
      setCloudPersonIds(new Set());
      setCloudChargeIds(new Set());
      return;
    }

    const isBootAdmin = user.email === BOOTSTRAP_ADMIN_EMAIL;
    const uid = sanitizeDocId(user.uid);
    let seededOnce = false;

    const makeQuery = (colName: string) =>
      isBootAdmin
        ? collection(db, colName)
        : query(collection(db, colName), where('ownerUid', '==', uid));

    const unsubPersons = onSnapshot(
      makeQuery('empanelled_persons'),
      async (snap) => {
        if (snap.empty && !seededOnce) {
          seededOnce = true;
          try {
            await seedCloudWorkspace(uid);
          } catch (err) {
            console.error('Seed cloud workspace warning:', err);
          }
          return;
        }
        const ids = new Set<string>();
        const list: EmpanelledPerson[] = snap.docs.map((d) => {
          ids.add(d.id);
          const data = d.data();
          return {
            id: d.id,
            name: data.name ?? '',
            category: data.category ?? 'Advocate',
            empanelmentCode: data.empanelmentCode ?? '',
            phone: data.phone ?? '',
            email: data.email ?? '',
            jurisdiction: data.jurisdiction ?? '',
            prescribedBaseFee: Number(data.prescribedBaseFee ?? 0),
            suitOrSeizureCharge: Number(data.suitOrSeizureCharge ?? 0),
            incentiveRatePct: Number(data.incentiveRatePct ?? 0),
            incentiveFlatBonus: Number(data.incentiveFlatBonus ?? 0),
            incentiveNotes: data.incentiveNotes ?? '',
            isActive: Boolean(data.isActive ?? true),
            ownerUid: data.ownerUid ?? uid,
          };
        });
        setCloudPersonIds(ids);
        if (list.length > 0) setEmpanelledPersons(deduplicateEmpanelledPersons(list).items);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'empanelled_persons')
    );

    const unsubCasework = onSnapshot(
      makeQuery('account_casework'),
      (snap) => {
        const ids = new Set<string>();
        const map: Record<string, AccountCasework> = { ...DEFAULT_CASEWORK };
        snap.docs.forEach((d) => {
          ids.add(d.id);
          const data = d.data();
          map[d.id] = {
            caseId: d.id,
            accountNo: data.accountNo,
            portfolioType: data.portfolioType,
            borrowerName: data.borrowerName,
            followUpStatus: data.followUpStatus,
            presentStatus: sanitizePresentStatus(data.presentStatus),
            presentStatusNotes: clampStr(data.presentStatusNotes ?? '', 400),
            repaymentDetails: sanitizeRepaymentDetails(data.repaymentDetails),
            commitmentSummary: data.commitmentSummary ?? '',
            ptpDate: data.ptpDate ?? '',
            ptpAmount: Number(data.ptpAmount ?? 0),
            nextFollowUpDate: data.nextFollowUpDate ?? '',
            contactPhoneOverride: data.contactPhoneOverride ?? '',
            contactEmailOverride: data.contactEmailOverride ?? '',
            autoCadence: data.autoCadence ?? 'None',
            autoChannels: Array.isArray(data.autoChannels) ? data.autoChannels : [],
            suitFile: data.suitFile,
            cgtmse: data.cgtmse,
            seizureTracking: data.seizureTracking,
            aiRecommendation: data.aiRecommendation,
            ownerUid: data.ownerUid ?? uid,
          };
        });
        setCloudCaseIds(ids);
        setCaseworkMap(map);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'account_casework')
    );

    const unsubLogs = onSnapshot(
      makeQuery('outreach_logs'),
      (snap) => {
        const ids = new Set<string>();
        const list: OutreachLog[] = snap.docs
          .map((d) => {
            ids.add(d.id);
            const data = d.data();
            return {
              id: d.id,
              accountNo: data.accountNo,
              portfolioType: data.portfolioType,
              borrowerName: data.borrowerName,
              channel: data.channel,
              noticeType: data.noticeType,
              recipientContact: data.recipientContact ?? '',
              subject: data.subject ?? '',
              messageBody: data.messageBody ?? '',
              deliveryStatus: data.deliveryStatus ?? 'Sent',
              noticeStatus: data.noticeStatus ?? 'Not_Applicable',
              assignedAgentId: data.assignedAgentId ?? '',
              assignedAgentName: data.assignedAgentName ?? '',
              isAutoFollowUp: Boolean(data.isAutoFollowUp),
              cadenceFrequency: data.cadenceFrequency ?? 'None',
              sentAtIso: data.sentAtIso ?? '',
              deliveryNote: data.deliveryNote ?? '',
              ownerUid: data.ownerUid ?? uid,
            } as OutreachLog;
          })
          .sort((a, b) => b.sentAtIso.localeCompare(a.sentAtIso));
        setCloudLogIds(ids);
        if (list.length > 0) setOutreachLogs(deduplicateOutreachLogs(list).items);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'outreach_logs')
    );

    const unsubCharges = onSnapshot(
      makeQuery('assignment_charges'),
      (snap) => {
        const ids = new Set<string>();
        const list: AssignmentCharge[] = snap.docs.map((d) => {
          ids.add(d.id);
          const data = d.data();
          return {
            id: d.id,
            personId: data.personId,
            personName: data.personName,
            personCategory: data.personCategory,
            accountNo: data.accountNo,
            borrowerName: data.borrowerName,
            taskType: data.taskType,
            prescribedFee: Number(data.prescribedFee ?? 0),
            additionalCharges: Number(data.additionalCharges ?? 0),
            paidAmount: Number(data.paidAmount ?? 0),
            incentiveAmount: Number(data.incentiveAmount ?? 0),
            paymentStatus: data.paymentStatus ?? 'Unpaid',
            workStatus: data.workStatus ?? 'Assigned',
            assignedDateIso: data.assignedDateIso ?? '',
            notes: data.notes ?? '',
            ownerUid: data.ownerUid ?? uid,
          };
        });
        setCloudChargeIds(ids);
        if (list.length > 0) setAssignmentCharges(deduplicateAssignmentCharges(list).items);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'assignment_charges')
    );

    return () => {
      unsubPersons();
      unsubCasework();
      unsubLogs();
      unsubCharges();
    };
  }, [user, seedCloudWorkspace]);

  const signInWithGoogle = useCallback(async () => {
    setAuthModalError(null);
    try {
      googleProvider.setCustomParameters({ prompt: 'select_account' });
      const cred = await signInWithPopup(auth, googleProvider);
      if (!cred.user.emailVerified) {
        setAuthModalError('Google account email is not verified. Cloud sync requires a verified email.');
        notify('Google account email is not verified.', 'error');
        return;
      }
      notify(`Signed in as ${cred.user.email} · Cloud Firestore sync active.`, 'success');
    } catch (err: unknown) {
      const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code: string }).code) : '';
      let msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      if (code === 'auth/popup-blocked') {
        msg = 'Sign-in popup was blocked by the browser or iframe. Allow popups for this site and click Retry.';
      } else if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        msg = 'Google sign-in window was closed before completing authentication.';
      } else if (code === 'auth/unauthorized-domain') {
        msg = 'This preview hostname is not listed under Firebase Authorized Domains. Use Branch Admin Passcode / OTP or add this domain in Firebase Auth settings.';
      }
      setAuthModalError(msg);
      notify(msg, 'error');
    }
  }, [notify]);

  const signOutUser = useCallback(async () => {
    await firebaseSignOut(auth);
    setAuthModalError(null);
    notify('Signed out of Cloud account. Local workspace cache remains active.', 'info');
  }, [notify]);

  const getCasework = useCallback(
    (portfolioType: PortfolioType, accountNo: string, borrowerName: string): AccountCasework => {
      const key = `${portfolioType}_${sanitizeDocId(accountNo)}`;
      return (
        caseworkMap[key] ??
        createEmptyCasework(portfolioType, accountNo, borrowerName, user ? sanitizeDocId(user.uid) : 'local')
      );
    },
    [caseworkMap, user]
  );

  const saveCasework = useCallback(
    async (cw: AccountCasework) => {
      const safeId = sanitizeDocId(cw.caseId || `${cw.portfolioType}_${cw.accountNo}`);
      const cleanCw: AccountCasework = {
        ...cw,
        caseId: safeId,
        accountNo: sanitizeDocId(cw.accountNo),
        borrowerName: clampStr(cw.borrowerName, 160) || 'Borrower',
        presentStatus: sanitizePresentStatus(cw.presentStatus),
        presentStatusNotes: clampStr(cw.presentStatusNotes ?? '', 400),
        repaymentDetails: sanitizeRepaymentDetails(cw.repaymentDetails),
        commitmentSummary: clampStr(cw.commitmentSummary, 1000),
        ptpDate: clampStr(cw.ptpDate, 32),
        ptpAmount: clampNonNeg(cw.ptpAmount),
        nextFollowUpDate: clampStr(cw.nextFollowUpDate, 32),
        contactPhoneOverride: clampStr(cw.contactPhoneOverride, 32),
        contactEmailOverride: clampStr(cw.contactEmailOverride, 160),
        autoChannels: (cw.autoChannels ?? []).slice(0, 4),
        suitFile: {
          ...cw.suitFile,
          caseNumber: clampStr(cw.suitFile.caseNumber, 80),
          filingCourt: clampStr(cw.suitFile.filingCourt, 120),
          advocateId: clampStr(cw.suitFile.advocateId, 128),
          advocateName: clampStr(cw.suitFile.advocateName, 140),
          suitStatus: clampStr(cw.suitFile.suitStatus, 60),
          courtFeePrescribed: clampNonNeg(cw.suitFile.courtFeePrescribed),
          courtFeePaid: clampNonNeg(cw.suitFile.courtFeePaid),
          advocateFeePrescribed: clampNonNeg(cw.suitFile.advocateFeePrescribed),
          advocateFeePaid: clampNonNeg(cw.suitFile.advocateFeePaid),
          otherSuitCharges: clampNonNeg(cw.suitFile.otherSuitCharges),
          suitFilingDate: clampStr(cw.suitFile.suitFilingDate, 32),
          nextHearingDate: clampStr(cw.suitFile.nextHearingDate, 32),
          remarks: clampStr(cw.suitFile.remarks, 600),
        },
        cgtmse: {
          ...cw.cgtmse,
          guaranteeNumber: clampStr(cw.cgtmse.guaranteeNumber, 80),
          claimIntimationDate: clampStr(cw.cgtmse.claimIntimationDate, 32),
          claimStatus: clampStr(cw.cgtmse.claimStatus, 60),
          claimAmount: clampNonNeg(cw.cgtmse.claimAmount),
          claimDetails: clampStr(cw.cgtmse.claimDetails, 600),
          claimReceiptAmount: clampNonNeg(cw.cgtmse.claimReceiptAmount),
          claimReceiptDate: clampStr(cw.cgtmse.claimReceiptDate, 32),
          refundAmount: clampNonNeg(cw.cgtmse.refundAmount),
        },
        seizureTracking: {
          ...cw.seizureTracking,
          seizureStatus: clampStr(cw.seizureTracking.seizureStatus, 60),
          assignedAgentId: clampStr(cw.seizureTracking.assignedAgentId, 128),
          assignedAgentName: clampStr(cw.seizureTracking.assignedAgentName, 140),
          seizureNoticeId: clampStr(cw.seizureTracking.seizureNoticeId, 128),
          seizureDate: clampStr(cw.seizureTracking.seizureDate, 32),
          assetDetails: clampStr(cw.seizureTracking.assetDetails, 400),
          agentFeePrescribed: clampNonNeg(cw.seizureTracking.agentFeePrescribed),
          agentFeePaid: clampNonNeg(cw.seizureTracking.agentFeePaid),
          seizureRemarks: clampStr(cw.seizureTracking.seizureRemarks, 600),
        },
      };

      setCaseworkMap((prev) => ({ ...prev, [safeId]: cleanCw }));

      if (user && user.emailVerified) {
        const uid = sanitizeDocId(user.uid);
        const docRef = doc(db, 'account_casework', safeId);
        const aiPayload = cleanCw.aiRecommendation
          ? {
              recommendedAction: clampStr(cleanCw.aiRecommendation.recommendedAction, 140),
              legalForum: clampStr(cleanCw.aiRecommendation.legalForum, 120),
              priorityTier: clampStr(cleanCw.aiRecommendation.priorityTier, 40),
              priorityScore: Number(cleanCw.aiRecommendation.priorityScore ?? 50),
              rationale: clampStr(cleanCw.aiRecommendation.rationale, 1500),
              actionSteps: (cleanCw.aiRecommendation.actionSteps ?? []).slice(0, 8),
              generatedAt: clampStr(cleanCw.aiRecommendation.generatedAt, 40),
            }
          : undefined;

        try {
          if (cloudCaseIds.has(safeId)) {
            await updateDoc(docRef, {
              followUpStatus: cleanCw.followUpStatus,
              presentStatus: cleanCw.presentStatus,
              presentStatusNotes: cleanCw.presentStatusNotes,
              repaymentDetails: cleanCw.repaymentDetails,
              commitmentSummary: cleanCw.commitmentSummary,
              ptpDate: cleanCw.ptpDate,
              ptpAmount: cleanCw.ptpAmount,
              nextFollowUpDate: cleanCw.nextFollowUpDate,
              contactPhoneOverride: cleanCw.contactPhoneOverride,
              contactEmailOverride: cleanCw.contactEmailOverride,
              autoCadence: cleanCw.autoCadence,
              autoChannels: cleanCw.autoChannels,
              suitFile: cleanCw.suitFile,
              cgtmse: cleanCw.cgtmse,
              seizureTracking: cleanCw.seizureTracking,
              ...(aiPayload ? { aiRecommendation: aiPayload } : {}),
              updatedAt: serverTimestamp(),
            });
          } else {
            await setDoc(docRef, {
              accountNo: cleanCw.accountNo,
              portfolioType: cleanCw.portfolioType,
              borrowerName: cleanCw.borrowerName,
              followUpStatus: cleanCw.followUpStatus,
              presentStatus: cleanCw.presentStatus,
              presentStatusNotes: cleanCw.presentStatusNotes,
              repaymentDetails: cleanCw.repaymentDetails,
              commitmentSummary: cleanCw.commitmentSummary,
              ptpDate: cleanCw.ptpDate,
              ptpAmount: cleanCw.ptpAmount,
              nextFollowUpDate: cleanCw.nextFollowUpDate,
              contactPhoneOverride: cleanCw.contactPhoneOverride,
              contactEmailOverride: cleanCw.contactEmailOverride,
              autoCadence: cleanCw.autoCadence,
              autoChannels: cleanCw.autoChannels,
              suitFile: cleanCw.suitFile,
              cgtmse: cleanCw.cgtmse,
              seizureTracking: cleanCw.seizureTracking,
              ...(aiPayload ? { aiRecommendation: aiPayload } : {}),
              ownerUid: uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `account_casework/${safeId}`);
        }
      }
      notify(`Saved casework for ${cleanCw.borrowerName}`, 'success');
    },
    [user, cloudCaseIds, notify]
  );

  const logOutreach = useCallback(
    async (entry: Omit<OutreachLog, 'id' | 'ownerUid'>): Promise<OutreachLog> => {
      const id = sanitizeDocId(`log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
      const uid = user ? sanitizeDocId(user.uid) : 'local';
      const newLog: OutreachLog = {
        ...entry,
        id,
        accountNo: sanitizeDocId(entry.accountNo),
        borrowerName: clampStr(entry.borrowerName, 160) || 'Borrower',
        recipientContact: clampStr(entry.recipientContact, 160),
        subject: clampStr(entry.subject, 240) || 'Recovery Communication',
        messageBody: clampStr(entry.messageBody, 8000) || '-',
        assignedAgentId: clampStr(entry.assignedAgentId, 128),
        assignedAgentName: clampStr(entry.assignedAgentName, 160),
        sentAtIso: clampStr(entry.sentAtIso || new Date().toISOString(), 40),
        deliveryNote: clampStr(entry.deliveryNote, 500),
        ownerUid: uid,
      };

      setOutreachLogs((prev) => deduplicateOutreachLogs([newLog, ...prev]).items);

      if (user && user.emailVerified) {
        try {
          await setDoc(doc(db, 'outreach_logs', id), {
            accountNo: newLog.accountNo,
            portfolioType: newLog.portfolioType,
            borrowerName: newLog.borrowerName,
            channel: newLog.channel,
            noticeType: newLog.noticeType,
            recipientContact: newLog.recipientContact,
            subject: newLog.subject,
            messageBody: newLog.messageBody,
            deliveryStatus: newLog.deliveryStatus,
            noticeStatus: newLog.noticeStatus,
            assignedAgentId: newLog.assignedAgentId,
            assignedAgentName: newLog.assignedAgentName,
            isAutoFollowUp: newLog.isAutoFollowUp,
            cadenceFrequency: newLog.cadenceFrequency,
            sentAtIso: newLog.sentAtIso,
            deliveryNote: newLog.deliveryNote,
            ownerUid: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `outreach_logs/${id}`);
        }
      }
      return newLog;
    },
    [user]
  );

  const updateOutreachLog = useCallback(
    async (
      logId: string,
      updates: Partial<Pick<OutreachLog, 'deliveryStatus' | 'noticeStatus' | 'assignedAgentId' | 'assignedAgentName' | 'deliveryNote'>>
    ) => {
      const safeId = sanitizeDocId(logId);
      setOutreachLogs((prev) => prev.map((l) => (l.id === safeId ? { ...l, ...updates } : l)));
      if (user && user.emailVerified && cloudLogIds.has(safeId)) {
        try {
          await updateDoc(doc(db, 'outreach_logs', safeId), {
            ...updates,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `outreach_logs/${safeId}`);
        }
      }
      notify('Updated delivery & notice status in registry.', 'success');
    },
    [user, cloudLogIds, notify]
  );

  const runAutoFollowUpSweep = useCallback(
    async (frequencyFilter?: AutoCadence): Promise<number> => {
      const todayIso = new Date().toISOString().slice(0, 10);
      const alreadyDispatchedToday = new Set<string>(
        outreachLogs
          .filter((l) => l.isAutoFollowUp && (l.sentAtIso || '').slice(0, 10) === todayIso)
          .map((l) => `${l.accountNo}::${l.channel}`)
      );

      const scheduled = Object.values(caseworkMap).filter(
        (cw) =>
          cw.autoCadence !== 'None' &&
          cw.autoChannels.length > 0 &&
          cw.followUpStatus !== 'Settled' &&
          cw.followUpStatus !== 'Closed' &&
          (!frequencyFilter || frequencyFilter === 'None' || cw.autoCadence === frequencyFilter)
      );
      let count = 0;
      let skipped = 0;
      for (const cw of scheduled) {
        const smaMatch = smaAccounts.find((s) => s.accountNo === cw.accountNo);
        const npaMatch = npaAccounts.find((n) => n.accountNo === cw.accountNo);
        const contact =
          cw.contactPhoneOverride ||
          smaMatch?.phoneNo ||
          npaMatch?.contactNumber ||
          'Branch Registered Contact';

        for (const ch of cw.autoChannels) {
          const dedupKey = `${cw.accountNo}::${ch}`;
          if (alreadyDispatchedToday.has(dedupKey)) {
            skipped++;
            continue;
          }
          alreadyDispatchedToday.add(dedupKey);
          await logOutreach({
            accountNo: cw.accountNo,
            portfolioType: cw.portfolioType,
            borrowerName: cw.borrowerName,
            channel: ch,
            noticeType: 'None',
            recipientContact:
              ch === 'Email' ? cw.contactEmailOverride || smaMatch?.email || 'No email on file' : contact,
            subject: `Automated ${cw.autoCadence} ${ch} Reminder - A/c ${cw.accountNo}`,
            messageBody: `Automated ${cw.autoCadence} recovery reminder for ${cw.borrowerName} (A/c ${cw.accountNo}). Kindly clear overdue arrears or contact Saundatti Branch [00691].`,
            deliveryStatus: contact.includes('XXX') ? 'Failed' : 'Delivered',
            noticeStatus: 'Not_Applicable',
            assignedAgentId: '',
            assignedAgentName: '',
            isAutoFollowUp: true,
            cadenceFrequency: cw.autoCadence,
            sentAtIso: new Date().toISOString(),
            deliveryNote: contact.includes('XXX')
              ? 'Masked contact in CSV; update phone override in Case Drawer'
              : `Auto ${cw.autoCadence} ${ch} dispatch delivered`,
          });
          count++;
        }
      }
      notify(
        count > 0
          ? `Executed auto follow-up sweep: ${count} outreach logs recorded${skipped > 0 ? ` (${skipped} same-day duplicates skipped)` : ''}.`
          : skipped > 0
          ? `All ${skipped} scheduled reminders for today were already dispatched (duplicate prevention active).`
          : 'No active auto-followup schedules matched.',
        count > 0 ? 'success' : 'info'
      );
      return count;
    },
    [outreachLogs, caseworkMap, smaAccounts, npaAccounts, logOutreach, notify]
  );

  const upsertEmpanelledPerson = useCallback(
    async (person: EmpanelledPerson) => {
      const safeId = sanitizeDocId(person.id || `emp_${Date.now()}`);
      const normalizedCode = normalizeUserId(person.empanelmentCode);
      const codeCollision = empanelledPersons.find(
        (p) => p.id !== safeId && normalizeUserId(p.empanelmentCode) === normalizedCode
      );
      if (codeCollision) {
        notify(
          `Blocked: User ID ${normalizedCode} is already assigned to ${codeCollision.name}. Use Reset User ID if reallocating.`,
          'error'
        );
        return;
      }
      const uid = user ? sanitizeDocId(user.uid) : 'local';
      const cleanPerson: EmpanelledPerson = {
        ...person,
        id: safeId,
        name: clampStr(person.name, 140),
        empanelmentCode: clampStr(normalizedCode, 64),
        phone: clampStr(person.phone, 32),
        email: clampStr(person.email, 160),
        jurisdiction: clampStr(person.jurisdiction, 160),
        prescribedBaseFee: clampNonNeg(person.prescribedBaseFee),
        suitOrSeizureCharge: clampNonNeg(person.suitOrSeizureCharge),
        incentiveRatePct: Math.min(100, clampNonNeg(person.incentiveRatePct)),
        incentiveFlatBonus: clampNonNeg(person.incentiveFlatBonus),
        incentiveNotes: clampStr(person.incentiveNotes, 400),
        ownerUid: uid,
      };

      setEmpanelledPersons((prev) => {
        const exists = prev.some((p) => p.id === safeId);
        const next = exists ? prev.map((p) => (p.id === safeId ? cleanPerson : p)) : [cleanPerson, ...prev];
        return deduplicateEmpanelledPersons(next).items;
      });

      if (user && user.emailVerified) {
        const docRef = doc(db, 'empanelled_persons', safeId);
        try {
          if (cloudPersonIds.has(safeId)) {
            await updateDoc(docRef, {
              name: cleanPerson.name,
              category: cleanPerson.category,
              empanelmentCode: cleanPerson.empanelmentCode,
              phone: cleanPerson.phone,
              email: cleanPerson.email,
              jurisdiction: cleanPerson.jurisdiction,
              prescribedBaseFee: cleanPerson.prescribedBaseFee,
              suitOrSeizureCharge: cleanPerson.suitOrSeizureCharge,
              incentiveRatePct: cleanPerson.incentiveRatePct,
              incentiveFlatBonus: cleanPerson.incentiveFlatBonus,
              incentiveNotes: cleanPerson.incentiveNotes,
              isActive: cleanPerson.isActive,
              updatedAt: serverTimestamp(),
            });
          } else {
            await setDoc(docRef, {
              name: cleanPerson.name,
              category: cleanPerson.category,
              empanelmentCode: cleanPerson.empanelmentCode,
              phone: cleanPerson.phone,
              email: cleanPerson.email,
              jurisdiction: cleanPerson.jurisdiction,
              prescribedBaseFee: cleanPerson.prescribedBaseFee,
              suitOrSeizureCharge: cleanPerson.suitOrSeizureCharge,
              incentiveRatePct: cleanPerson.incentiveRatePct,
              incentiveFlatBonus: cleanPerson.incentiveFlatBonus,
              incentiveNotes: cleanPerson.incentiveNotes,
              isActive: cleanPerson.isActive,
              ownerUid: uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `empanelled_persons/${safeId}`);
        }
      }
      notify(`Saved empanelled record: ${cleanPerson.name}`, 'success');
    },
    [empanelledPersons, user, cloudPersonIds, notify]
  );

  const deleteEmpanelledPerson = useCallback(
    async (personId: string) => {
      if (branchRole !== 'branch_admin') {
        notify('Branch Admin access required to delete empanelled profiles.', 'error');
        return;
      }
      const safeId = sanitizeDocId(personId);
      setEmpanelledPersons((prev) => prev.filter((p) => p.id !== safeId));
      if (user && user.emailVerified && cloudPersonIds.has(safeId)) {
        try {
          await deleteDoc(doc(db, 'empanelled_persons', safeId));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `empanelled_persons/${safeId}`);
        }
      }
      notify('Removed empanelled professional from directory.', 'info');
    },
    [branchRole, user, cloudPersonIds, notify]
  );

  const upsertAssignmentCharge = useCallback(
    async (charge: AssignmentCharge) => {
      const safeAcct = sanitizeDocId(charge.accountNo);
      const safePersonId = sanitizeDocId(charge.personId);
      const uid = user ? sanitizeDocId(user.uid) : 'local';

      // Prevent assigning the same account to multiple persons for the same purpose (taskType)
      const activeSamePurpose = assignmentCharges.find(
        (c) =>
          c.accountNo === safeAcct &&
          c.taskType === charge.taskType &&
          c.workStatus !== 'Closed'
      );
      if (activeSamePurpose && activeSamePurpose.personId !== safePersonId) {
        notify(
          `Blocked: A/c ${safeAcct} is already assigned to ${activeSamePurpose.personName} for ${charge.taskType.replace(/_/g, ' ')}.`,
          'error'
        );
        return;
      }

      const safeId = sanitizeDocId(
        activeSamePurpose?.id || charge.id || `chg_${safeAcct}_${charge.taskType.toLowerCase()}`
      );
      const totalDue = clampNonNeg(charge.prescribedFee) + clampNonNeg(charge.additionalCharges);
      const paid = clampNonNeg(charge.paidAmount);
      const paymentStatus: AssignmentCharge['paymentStatus'] =
        paid <= 0 ? 'Unpaid' : paid >= totalDue ? 'Paid' : 'Partially_Paid';

      const cleanCharge: AssignmentCharge = {
        ...charge,
        id: safeId,
        personId: safePersonId,
        personName: clampStr(charge.personName, 140),
        accountNo: safeAcct,
        borrowerName: clampStr(charge.borrowerName, 160),
        prescribedFee: clampNonNeg(charge.prescribedFee),
        additionalCharges: clampNonNeg(charge.additionalCharges),
        paidAmount: paid,
        incentiveAmount: clampNonNeg(charge.incentiveAmount),
        paymentStatus,
        assignedDateIso: clampStr(charge.assignedDateIso || new Date().toISOString().slice(0, 10), 40),
        notes: clampStr(charge.notes, 600),
        ownerUid: uid,
      };

      setAssignmentCharges((prev) => {
        // Also collapse any stale duplicate entries for the same account+taskType belonging to this person
        const deduped = prev.filter(
          (c) =>
            c.id === safeId ||
            !(c.accountNo === safeAcct && c.taskType === cleanCharge.taskType && c.personId === safePersonId)
        );
        const exists = deduped.some((c) => c.id === safeId);
        return exists ? deduped.map((c) => (c.id === safeId ? cleanCharge : c)) : [cleanCharge, ...deduped];
      });

      if (user && user.emailVerified) {
        const docRef = doc(db, 'assignment_charges', safeId);
        try {
          // Ensure referenced person exists in Firestore first
          const personMatch = empanelledPersons.find((p) => p.id === cleanCharge.personId);
          if (personMatch && !cloudPersonIds.has(cleanCharge.personId)) {
            await upsertEmpanelledPerson(personMatch);
          }

          if (cloudChargeIds.has(safeId)) {
            await updateDoc(docRef, {
              prescribedFee: cleanCharge.prescribedFee,
              additionalCharges: cleanCharge.additionalCharges,
              paidAmount: cleanCharge.paidAmount,
              incentiveAmount: cleanCharge.incentiveAmount,
              paymentStatus: cleanCharge.paymentStatus,
              workStatus: cleanCharge.workStatus,
              notes: cleanCharge.notes,
              updatedAt: serverTimestamp(),
            });
          } else {
            await setDoc(docRef, {
              personId: cleanCharge.personId,
              personName: cleanCharge.personName,
              personCategory: cleanCharge.personCategory,
              accountNo: cleanCharge.accountNo,
              borrowerName: cleanCharge.borrowerName,
              taskType: cleanCharge.taskType,
              prescribedFee: cleanCharge.prescribedFee,
              additionalCharges: cleanCharge.additionalCharges,
              paidAmount: cleanCharge.paidAmount,
              incentiveAmount: cleanCharge.incentiveAmount,
              paymentStatus: cleanCharge.paymentStatus,
              workStatus: cleanCharge.workStatus,
              assignedDateIso: cleanCharge.assignedDateIso,
              notes: cleanCharge.notes,
              ownerUid: uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `assignment_charges/${safeId}`);
        }
      }
      notify(`Updated charge ledger for ${cleanCharge.personName}`, 'success');
    },
    [user, assignmentCharges, cloudChargeIds, cloudPersonIds, empanelledPersons, upsertEmpanelledPerson, notify]
  );

  const deleteAssignmentCharge = useCallback(
    async (chargeId: string) => {
      if (branchRole !== 'branch_admin') {
        notify('Branch Admin access required to delete assignment charge records.', 'error');
        return;
      }
      const safeId = sanitizeDocId(chargeId);
      setAssignmentCharges((prev) => prev.filter((c) => c.id !== safeId));
      if (user && user.emailVerified && cloudChargeIds.has(safeId)) {
        try {
          await deleteDoc(doc(db, 'assignment_charges', safeId));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `assignment_charges/${safeId}`);
        }
      }
      notify('Deleted assignment charge record.', 'info');
    },
    [branchRole, user, cloudChargeIds, notify]
  );

  const bulkAssignAccounts = useCallback(
    async (input: BulkAssignInput): Promise<number> => {
      const person = empanelledPersons.find((p) => p.id === input.personId);
      if (!person || input.accounts.length === 0) return 0;

      const dateIso = new Date().toISOString().slice(0, 10);
      let count = 0;
      let skippedConflict = 0;

      for (const acct of input.accounts) {
        const safeAcct = sanitizeDocId(acct.accountNo);
        const existingOther = assignmentCharges.find(
          (c) =>
            c.accountNo === safeAcct &&
            c.taskType === input.taskType &&
            c.workStatus !== 'Closed' &&
            c.personId !== person.id
        );
        if (existingOther) {
          skippedConflict++;
          continue;
        }

        const existingOwn = assignmentCharges.find(
          (c) =>
            c.accountNo === safeAcct &&
            c.taskType === input.taskType &&
            c.personId === person.id
        );
        const chargeId = existingOwn?.id || `chg_${safeAcct}_${input.taskType.toLowerCase()}`;
        await upsertAssignmentCharge({
          id: chargeId,
          personId: person.id,
          personName: person.name,
          personCategory: person.category,
          accountNo: safeAcct,
          borrowerName: acct.borrowerName,
          taskType: input.taskType,
          prescribedFee: input.prescribedFee,
          additionalCharges: input.additionalCharges,
          paidAmount: input.paidAmount,
          incentiveAmount: input.incentiveAmount,
          paymentStatus: 'Unpaid',
          workStatus: 'Assigned',
          assignedDateIso: dateIso,
          notes: input.notes || `Assigned ${input.taskType.replace(/_/g, ' ')} to ${person.name}`,
          ownerUid: user ? sanitizeDocId(user.uid) : 'local',
        });

        // Dynamically sync into account casework so NPA/SMA/Overview reflect assignments immediately
        const existingCw = getCasework(acct.portfolioType, safeAcct, acct.borrowerName);
        const updatedCw: AccountCasework = { ...existingCw };

        if (input.nextFollowUpDate) {
          updatedCw.nextFollowUpDate = input.nextFollowUpDate;
        }
        if (input.autoCadence) {
          updatedCw.autoCadence = input.autoCadence;
          if (updatedCw.autoChannels.length === 0 && input.autoCadence !== 'None') {
            updatedCw.autoChannels = ['IVR', 'SMS', 'WhatsApp'];
          }
        }

        if (input.taskType === 'Seizure_Execution') {
          updatedCw.followUpStatus = 'Seizure_Assigned';
          updatedCw.seizureTracking = {
            ...existingCw.seizureTracking,
            seizureStatus:
              existingCw.seizureTracking.seizureStatus === 'None'
                ? 'Agent Deputed'
                : existingCw.seizureTracking.seizureStatus,
            assignedAgentId: person.id,
            assignedAgentName: person.name,
            agentFeePrescribed: input.prescribedFee,
            agentFeePaid: input.paidAmount,
          };
        } else if (input.taskType === 'Suit_Filing' || input.taskType === 'Legal_Notice') {
          updatedCw.followUpStatus =
            existingCw.followUpStatus === 'Pending' ? 'Legal_Initiated' : existingCw.followUpStatus;
          updatedCw.suitFile = {
            ...existingCw.suitFile,
            ...(input.filingCourt ? { filingCourt: input.filingCourt } : {}),
            advocateId: person.id,
            advocateName: person.name,
            advocateFeePrescribed: input.prescribedFee,
            advocateFeePaid: input.paidAmount,
          };
        } else {
          updatedCw.commitmentSummary = existingCw.commitmentSummary
            ? existingCw.commitmentSummary
            : `Assigned ${input.taskType.replace(/_/g, ' ')} to ${person.name} on ${dateIso}`;
        }

        await saveCasework(updatedCw);
        count++;
      }

      if (skippedConflict > 0 && count === 0) {
        notify(
          `All ${skippedConflict} selected account(s) are already assigned to another member for ${input.taskType.replace(/_/g, ' ')}.`,
          'error'
        );
      } else if (skippedConflict > 0) {
        notify(
          `Assigned ${count} accounts to ${person.name}; skipped ${skippedConflict} already assigned to another member for ${input.taskType.replace(/_/g, ' ')}.`,
          'info'
        );
      } else {
        notify(`Assigned ${count} accounts to ${person.name} and synced casework.`, 'success');
      }
      return count;
    },
    [empanelledPersons, assignmentCharges, upsertAssignmentCharge, getCasework, saveCasework, user, notify]
  );

  const loginAssociate = useCallback(
    async (person: EmpanelledPerson, passcode: string) => {
      const res = await fetch('/api/associate/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          empanelmentCode: person.empanelmentCode,
          personId: person.id,
          name: person.name,
          category: person.category,
          passcode,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Portal sign-in failed.');
      setAssociateSession(data);
      setAssociateLoginModalOpen(false);
      setAssociateWorkspaceOpen(true);
      notify(`Signed into ${person.category.replace(/_/g, ' ')} Portal as ${person.name}`, 'success');
    },
    [notify]
  );

  const claimAssociatePasscode = useCallback(
    async (person: EmpanelledPerson, passcode: string) => {
      const res = await fetch('/api/associate/claim-passcode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          empanelmentCode: person.empanelmentCode,
          personId: person.id,
          name: person.name,
          category: person.category,
          passcode,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Passcode setup failed.');
      setAssociateSession(data);
      setAssociateLoginModalOpen(false);
      setAssociateWorkspaceOpen(true);
      notify(`Passcode claimed and signed in as ${person.name}`, 'success');
    },
    [notify]
  );

  const logoutAssociate = useCallback(async () => {
    const token = associateSession?.token;
    setAssociateSession(null);
    setAssociateWorkspaceOpen(false);
    if (token) {
      try {
        await fetch('/api/associate/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // Token cleared from memory even if network fails
      }
    }
    notify('Signed out of Associate Portal.', 'info');
  }, [associateSession, notify]);

  const adminLogin = useCallback(
    async (passcode: string) => {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Branch Admin login failed.');
      setAdminToken(data.token);
      notify('Branch Admin governance session unlocked.', 'success');
    },
    [notify]
  );

  const adminClaimPasscode = useCallback(
    async (passcode: string) => {
      const res = await fetch('/api/admin/claim-passcode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to initialize Branch Admin passcode.');
      setAdminToken(data.token);
      notify('Branch Admin passcode configured & governance unlocked.', 'success');
    },
    [notify]
  );

  const adminLogout = useCallback(async () => {
    const token = adminToken;
    setAdminToken(null);
    if (token) {
      try {
        await fetch('/api/admin/logout', {
          method: 'POST',
          headers: { 'x-admin-token': `Bearer ${token}` },
        });
      } catch {
        // Token cleared from memory even if network fails
      }
    }
    notify('Branch Admin governance session signed out.', 'info');
  }, [adminToken, notify]);

  const sendOtp = useCallback(
    async (params: {
      purpose: OtpPurpose;
      channel: OtpChannel;
      person?: EmpanelledPerson | null;
      customDestination?: string;
    }): Promise<OtpSendResult> => {
      const res = await fetch('/api/auth/otp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          purpose: params.purpose,
          channel: params.channel,
          ...(params.person
            ? {
                empanelmentCode: params.person.empanelmentCode,
                personId: params.person.id,
                name: params.person.name,
                category: params.person.category,
                registeredEmail: params.person.email,
                registeredPhone: params.person.phone,
              }
            : {}),
          ...(params.customDestination ? { customDestination: params.customDestination } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to dispatch OTP.');
      return data as OtpSendResult;
    },
    []
  );

  const verifyOtp = useCallback(
    async (params: {
      challengeId: string;
      otp: string;
      newPasscode?: string;
      purpose: OtpPurpose;
    }) => {
      const res = await fetch('/api/auth/otp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeId: params.challengeId,
          otp: params.otp,
          ...(params.newPasscode ? { newPasscode: params.newPasscode } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'OTP verification failed.');

      if (data.role === 'branch_admin') {
        setAdminToken(data.token);
        setAssociateLoginModalOpen(false);
        notify(
          params.purpose === 'admin_reset'
            ? 'Branch Admin passcode updated via OTP and session unlocked.'
            : 'Branch Admin verified via OTP.',
          'success'
        );
        return;
      }

      setAssociateSession(data);
      setAssociateLoginModalOpen(false);
      setAssociateWorkspaceOpen(true);
      notify(
        params.purpose === 'associate_reset'
          ? `Passcode reset via OTP and signed in as ${data.name}.`
          : `Verified via OTP and signed in as ${data.name}.`,
        'success'
      );
    },
    [notify]
  );

  const getAdminAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (adminToken) {
      headers['x-admin-token'] = `Bearer ${adminToken}`;
    } else if (user && user.emailVerified) {
      const idToken = await user.getIdToken();
      headers.Authorization = `Bearer ${idToken}`;
    }
    return headers;
  }, [adminToken, user]);

  const resetAssociatePasscode = useCallback(
    async (params: {
      empanelmentCode: string;
      category: EmpanelledPerson['category'];
      newPasscode?: string;
      resetToUnclaimed?: boolean;
    }) => {
      if (branchRole !== 'branch_admin') {
        throw new Error('Branch Admin authentication required.');
      }
      const headers = await getAdminAuthHeaders();
      const res = await fetch('/api/admin/reset-passcode', {
        method: 'POST',
        headers,
        body: JSON.stringify(params),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update portal credentials.');
      notify(
        params.resetToUnclaimed
          ? `Cleared passcode for ${params.empanelmentCode}; ready for first-time claim.`
          : `Updated portal passcode for ${params.empanelmentCode}.`,
        'success'
      );
    },
    [branchRole, getAdminAuthHeaders, notify]
  );

  const resetEmpanelledUserId = useCallback(
    async (params: {
      personId: string;
      newEmpanelmentCode?: string;
      clearCredentials?: boolean;
    }): Promise<string> => {
      if (branchRole !== 'branch_admin') {
        throw new Error('Branch Admin access required to reset User IDs.');
      }
      const target = empanelledPersons.find((p) => p.id === params.personId);
      if (!target) throw new Error('Selected member profile not found.');

      const otherCodes = empanelledPersons
        .filter((p) => p.id !== target.id)
        .map((p) => normalizeUserId(p.empanelmentCode));

      const nextCode = params.newEmpanelmentCode
        ? normalizeUserId(params.newEmpanelmentCode)
        : generateStandardUserId(target.category, [...otherCodes, target.empanelmentCode], 101);

      if (!isValidUserIdFormat(nextCode)) {
        throw new Error('User ID must be 3-40 uppercase letters, digits, hyphens, or underscores.');
      }
      if (otherCodes.includes(nextCode)) {
        throw new Error(`User ID ${nextCode} is already assigned to another member.`);
      }

      const headers = await getAdminAuthHeaders();
      const clearCredentials = params.clearCredentials !== false;
      const res = await fetch('/api/admin/reset-user-id', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mode: 'single',
          personId: target.id,
          oldEmpanelmentCode: target.empanelmentCode,
          newEmpanelmentCode: nextCode,
          clearCredentials,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to reset User ID on server.');

      setEmpanelledPersons((prev) =>
        prev.map((p) => (p.id === target.id ? { ...p, empanelmentCode: nextCode } : p))
      );

      if (user && user.emailVerified && cloudPersonIds.has(target.id)) {
        try {
          await updateDoc(doc(db, 'empanelled_persons', target.id), {
            empanelmentCode: nextCode,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `empanelled_persons/${target.id}`);
        }
      }

      if (
        associateSession &&
        (associateSession.personId === target.id ||
          associateSession.empanelmentCode === target.empanelmentCode)
      ) {
        setAssociateSession(null);
        setAssociateWorkspaceOpen(false);
      }

      notify(
        `Reset User ID for ${target.name} to ${nextCode}${clearCredentials ? ' (portal passcode cleared for re-claim)' : ''}.`,
        'success'
      );
      return nextCode;
    },
    [
      branchRole,
      empanelledPersons,
      getAdminAuthHeaders,
      user,
      cloudPersonIds,
      associateSession,
      notify,
    ]
  );

  const bulkResetEmpanelledUserIds = useCallback(
    async (params?: { clearCredentials?: boolean }): Promise<number> => {
      if (branchRole !== 'branch_admin') {
        throw new Error('Branch Admin access required to bulk-reset User IDs.');
      }
      if (empanelledPersons.length === 0) return 0;

      const clearCredentials = params?.clearCredentials !== false;
      const usedCodes = new Set<string>(empanelledPersons.map((p) => normalizeUserId(p.empanelmentCode)));
      const items: { personId: string; oldEmpanelmentCode: string; newEmpanelmentCode: string }[] = [];
      const nextMap = new Map<string, string>();

      empanelledPersons.forEach((p, idx) => {
        const nextCode = generateStandardUserId(p.category, usedCodes, 200 + idx);
        usedCodes.add(nextCode);
        nextMap.set(p.id, nextCode);
        items.push({
          personId: p.id,
          oldEmpanelmentCode: p.empanelmentCode,
          newEmpanelmentCode: nextCode,
        });
      });

      const headers = await getAdminAuthHeaders();
      const res = await fetch('/api/admin/reset-user-id', {
        method: 'POST',
        headers,
        body: JSON.stringify({ mode: 'bulk', items, clearCredentials }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Bulk User ID reset failed.');

      setEmpanelledPersons((prev) =>
        prev.map((p) => ({
          ...p,
          empanelmentCode: nextMap.get(p.id) ?? p.empanelmentCode,
        }))
      );

      if (user && user.emailVerified) {
        for (const item of items) {
          if (cloudPersonIds.has(item.personId)) {
            try {
              await updateDoc(doc(db, 'empanelled_persons', item.personId), {
                empanelmentCode: item.newEmpanelmentCode,
                updatedAt: serverTimestamp(),
              });
            } catch (err) {
              handleFirestoreError(err, OperationType.UPDATE, `empanelled_persons/${item.personId}`);
            }
          }
        }
      }

      if (associateSession) {
        setAssociateSession(null);
        setAssociateWorkspaceOpen(false);
      }

      notify(
        `Reset all ${items.length} member User IDs and revoked prior portal sessions.`,
        'success'
      );
      return items.length;
    },
    [branchRole, empanelledPersons, getAdminAuthHeaders, user, cloudPersonIds, associateSession, notify]
  );

  const deduplicateWorkspaceData = useCallback(async () => {
    if (branchRole !== 'branch_admin') {
      throw new Error('Branch Admin access required to deduplicate workspace records.');
    }

    const dedupPersons = deduplicateEmpanelledPersons(empanelledPersons);
    const dedupCharges = deduplicateAssignmentCharges(assignmentCharges);
    const dedupLogs = deduplicateOutreachLogs(outreachLogs);

    setEmpanelledPersons(dedupPersons.items);
    setAssignmentCharges(dedupCharges.items);
    setOutreachLogs(dedupLogs.items);

    setNpaAccounts((prev) => {
      const m = new Map<string, NPAAccount>();
      prev.forEach((a) => m.set(a.accountNo, a));
      return Array.from(m.values());
    });
    setSmaAccounts((prev) => {
      const m = new Map<string, SMAAccount>();
      prev.forEach((a) => m.set(a.accountNo, a));
      return Array.from(m.values());
    });

    if (user && user.emailVerified) {
      for (const pid of dedupPersons.removedIds) {
        if (cloudPersonIds.has(pid)) {
          try {
            await deleteDoc(doc(db, 'empanelled_persons', pid));
          } catch (err) {
            handleFirestoreError(err, OperationType.DELETE, `empanelled_persons/${pid}`);
          }
        }
      }
      for (const cid of dedupCharges.removedIds) {
        if (cloudChargeIds.has(cid)) {
          try {
            await deleteDoc(doc(db, 'assignment_charges', cid));
          } catch (err) {
            handleFirestoreError(err, OperationType.DELETE, `assignment_charges/${cid}`);
          }
        }
      }
      for (const lid of dedupLogs.removedIds) {
        if (cloudLogIds.has(lid)) {
          try {
            await deleteDoc(doc(db, 'outreach_logs', lid));
          } catch (err) {
            handleFirestoreError(err, OperationType.DELETE, `outreach_logs/${lid}`);
          }
        }
      }
    }

    const summary = {
      personsRemoved: dedupPersons.removedIds.length,
      chargesRemoved: dedupCharges.removedIds.length,
      logsRemoved: dedupLogs.removedIds.length,
    };
    const totalRemoved = summary.personsRemoved + summary.chargesRemoved + summary.logsRemoved;
    notify(
      totalRemoved > 0
        ? `Deduplicated workspace: removed ${summary.personsRemoved} panel, ${summary.chargesRemoved} charge, and ${summary.logsRemoved} follow-up log duplicates.`
        : 'Workspace verified clean — zero duplicate records or follow-up logs found.',
      'success'
    );
    return summary;
  }, [
    branchRole,
    empanelledPersons,
    assignmentCharges,
    outreachLogs,
    user,
    cloudPersonIds,
    cloudChargeIds,
    cloudLogIds,
    notify,
  ]);

  const updateAssociateTask = useCallback(
    async (params: {
      chargeId: string;
      accountNo: string;
      taskType?: AssignmentCharge['taskType'];
      workStatus: 'Assigned' | 'In_Progress' | 'Completed' | 'Closed';
      additionalCharges?: number;
      notes?: string;
      seizureStatus?: string;
      noticeId?: string;
      noticeStatus?: OutreachLog['noticeStatus'];
      deliveryStatus?: OutreachLog['deliveryStatus'];
    }) => {
      if (!associateSession) throw new Error('Associate session not active.');
      const res = await fetch('/api/associate/update-task', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${associateSession.token}`,
        },
        body: JSON.stringify(params),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update assigned task.');

      const targetCharge = assignmentCharges.find((c) => c.id === params.chargeId);
      if (targetCharge) {
        await upsertAssignmentCharge({
          ...targetCharge,
          workStatus: params.workStatus,
          additionalCharges:
            params.additionalCharges !== undefined ? params.additionalCharges : targetCharge.additionalCharges,
          notes: params.notes !== undefined ? params.notes : targetCharge.notes,
        });
      }

      if (params.seizureStatus) {
        const isNpa = npaAccounts.some((a) => a.accountNo === params.accountNo);
        const pType: PortfolioType = isNpa ? 'NPA' : 'SMA';
        const borrower =
          npaAccounts.find((a) => a.accountNo === params.accountNo)?.borrowerName ??
          smaAccounts.find((a) => a.accountNo === params.accountNo)?.borrowerName ??
          'Borrower';
        const cw = getCasework(pType, params.accountNo, borrower);
        await saveCasework({
          ...cw,
          seizureTracking: {
            ...cw.seizureTracking,
            seizureStatus: params.seizureStatus,
            seizureRemarks: params.notes || cw.seizureTracking.seizureRemarks,
          },
        });
      }

      if (params.noticeId && (params.noticeStatus || params.deliveryStatus)) {
        await updateOutreachLog(params.noticeId, {
          ...(params.noticeStatus ? { noticeStatus: params.noticeStatus } : {}),
          ...(params.deliveryStatus ? { deliveryStatus: params.deliveryStatus } : {}),
        });
      }

      notify(`Updated task status to ${params.workStatus.replace(/_/g, ' ')}`, 'success');
    },
    [
      associateSession,
      assignmentCharges,
      upsertAssignmentCharge,
      npaAccounts,
      smaAccounts,
      getCasework,
      saveCasework,
      updateOutreachLog,
      notify,
    ]
  );

  const importParsedAccounts = useCallback(
    (
      type: PortfolioType,
      accounts: NPAAccount[] | SMAAccount[],
      mode: 'replace' | 'merge',
      dataDateIso?: string
    ) => {
      if (branchRole !== 'branch_admin') {
        notify('Branch Admin access required to upload or modify portfolio sheets.', 'error');
        return;
      }
      if (accounts.length === 0) {
        notify(`No valid ${type} accounts found to import.`, 'error');
        return;
      }
      if (type === 'NPA') {
        const incomingMap = new Map<string, NPAAccount>();
        (accounts as NPAAccount[]).forEach((a) => {
          const key = a.accountNo.trim();
          if (key) incomingMap.set(key, { ...a, accountNo: key });
        });
        const uniqueIncoming = Array.from(incomingMap.values());
        let updatedCount = 0;
        let addedCount = 0;

        setNpaAccounts((prev) => {
          let next: NPAAccount[];
          if (mode === 'replace') {
            next = uniqueIncoming;
            addedCount = uniqueIncoming.length;
          } else {
            const map = new Map<string, NPAAccount>();
            prev.forEach((a) => {
              const key = a.accountNo.trim();
              if (key) map.set(key, { ...a, accountNo: key });
            });
            uniqueIncoming.forEach((a) => {
              if (map.has(a.accountNo)) updatedCount++;
              else addedCount++;
              map.set(a.accountNo, a);
            });
            next = Array.from(map.values());
          }
          try {
            localStorage.setItem(LOCAL_NPA_OVERRIDE_KEY, JSON.stringify(next));
          } catch {
            // Ignore storage quota errors
          }
          return next;
        });
        if (dataDateIso) {
          setNpaDataDate(dataDateIso);
          try {
            localStorage.setItem(LOCAL_NPA_DATE_KEY, dataDateIso);
          } catch {
            // Ignore quota
          }
        }
        setHasCustomUpload((prev) => ({ ...prev, NPA: true }));
        notify(
          mode === 'replace'
            ? `Imported ${uniqueIncoming.length} unique NPA accounts (duplicates removed).`
            : `Updated ${updatedCount} existing & added ${addedCount} new NPA records (zero duplicates).`,
          'success'
        );
      } else {
        const incomingMap = new Map<string, SMAAccount>();
        (accounts as SMAAccount[]).forEach((a) => {
          const key = a.accountNo.trim();
          if (key) incomingMap.set(key, { ...a, accountNo: key });
        });
        const uniqueIncoming = Array.from(incomingMap.values());
        let updatedCount = 0;
        let addedCount = 0;

        setSmaAccounts((prev) => {
          let next: SMAAccount[];
          if (mode === 'replace') {
            next = uniqueIncoming;
            addedCount = uniqueIncoming.length;
          } else {
            const map = new Map<string, SMAAccount>();
            prev.forEach((a) => {
              const key = a.accountNo.trim();
              if (key) map.set(key, { ...a, accountNo: key });
            });
            uniqueIncoming.forEach((a) => {
              if (map.has(a.accountNo)) updatedCount++;
              else addedCount++;
              map.set(a.accountNo, a);
            });
            next = Array.from(map.values());
          }
          try {
            localStorage.setItem(LOCAL_SMA_OVERRIDE_KEY, JSON.stringify(next));
          } catch {
            // Ignore storage quota errors
          }
          return next;
        });
        if (dataDateIso) {
          setSmaDataDate(dataDateIso);
          try {
            localStorage.setItem(LOCAL_SMA_DATE_KEY, dataDateIso);
          } catch {
            // Ignore quota
          }
        }
        setHasCustomUpload((prev) => ({ ...prev, SMA: true }));
        notify(
          mode === 'replace'
            ? `Imported ${uniqueIncoming.length} unique SMA accounts (duplicates removed).`
            : `Updated ${updatedCount} existing & added ${addedCount} new SMA records (zero duplicates).`,
          'success'
        );
      }
    },
    [branchRole, notify]
  );

  const resetPortfolioToBranchCsv = useCallback(
    async (type: PortfolioType) => {
      if (branchRole !== 'branch_admin') {
        notify('Branch Admin access required to restore or delete uploaded portfolio sheets.', 'error');
        return;
      }
      const url =
        type === 'NPA'
          ? '/assets/aistudio/291002_NPA_Details-Detailed__1__Sheet1__21e4a5d0.csv'
          : '/assets/aistudio/131001A_Acct_wise_SMA_Part_A__1__Sheet1__931b1585.csv';
      const res = await fetch(url);
      if (!res.ok) {
        notify(`Failed to restore branch default ${type} file.`, 'error');
        return;
      }
      const text = await res.text();
      const rows = parseCsvRows(text);
      if (type === 'NPA') {
        localStorage.removeItem(LOCAL_NPA_OVERRIDE_KEY);
        localStorage.removeItem(LOCAL_NPA_DATE_KEY);
        setNpaAccounts(parseNPACsv(text));
        setNpaDataDate(extractDatasetAsOnDate(rows, '2026-12-01'));
        setHasCustomUpload((prev) => ({ ...prev, NPA: false }));
      } else {
        localStorage.removeItem(LOCAL_SMA_OVERRIDE_KEY);
        localStorage.removeItem(LOCAL_SMA_DATE_KEY);
        setSmaAccounts(parseSMACsv(text));
        setSmaDataDate(extractDatasetAsOnDate(rows, '2026-12-03'));
        setHasCustomUpload((prev) => ({ ...prev, SMA: false }));
      }
      notify(`Restored default branch ${type} dataset.`, 'info');
    },
    [branchRole, notify]
  );

  const persistNormsList = useCallback(
    async (nextNorms: RecoveryNorm[]) => {
      setRecoveryNorms(nextNorms);
      try {
        localStorage.setItem(LOCAL_NORMS_KEY, JSON.stringify(nextNorms));
      } catch {
        // Ignore quota
      }
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (adminToken) {
          headers['x-admin-token'] = `Bearer ${adminToken}`;
        } else if (user && user.emailVerified) {
          const idToken = await user.getIdToken();
          headers.Authorization = `Bearer ${idToken}`;
        }
        await fetch('/api/recovery-norms', {
          method: 'PUT',
          headers,
          body: JSON.stringify({ norms: nextNorms }),
        });
      } catch {
        // Keep local persistence if server unreachable or not yet signed in
      }
    },
    [adminToken, user]
  );

  const upsertRecoveryNorm = useCallback(
    async (norm: RecoveryNorm) => {
      const safeId = norm.id || `norm_${Date.now().toString(36)}`;
      const cleanNorm: RecoveryNorm = { ...norm, id: safeId };
      const exists = recoveryNorms.some((n) => n.id === safeId);
      const next = exists
        ? recoveryNorms.map((n) => (n.id === safeId ? cleanNorm : n))
        : [cleanNorm, ...recoveryNorms];
      await persistNormsList(next);
      notify(`Saved recovery norm: ${cleanNorm.name}`, 'success');
    },
    [recoveryNorms, persistNormsList, notify]
  );

  const deleteRecoveryNorm = useCallback(
    async (normId: string) => {
      if (branchRole !== 'branch_admin') {
        notify('Branch Admin access required to delete recovery norm rules.', 'error');
        return;
      }
      const next = recoveryNorms.filter((n) => n.id !== normId);
      await persistNormsList(next);
      notify('Deleted recovery norm rule.', 'info');
    },
    [branchRole, recoveryNorms, persistNormsList, notify]
  );

  const resetDefaultNorms = useCallback(async () => {
    await persistNormsList(DEFAULT_RECOVERY_NORMS);
    notify('Restored default PSB recovery norms & SLA timelines.', 'info');
  }, [persistNormsList, notify]);

  const applyNormsToAccounts = useCallback(
    async (
      targets: { portfolioType: PortfolioType; accountNo: string; borrowerName: string }[]
    ): Promise<number> => {
      if (targets.length === 0) return 0;
      const updates: Record<string, AccountCasework> = {};
      let count = 0;

      for (const t of targets) {
        const acct =
          t.portfolioType === 'NPA'
            ? npaAccounts.find((a) => a.accountNo === t.accountNo)
            : smaAccounts.find((a) => a.accountNo === t.accountNo);
        if (!acct) continue;
        const existing = getCasework(t.portfolioType, t.accountNo, t.borrowerName);
        const evalRes = evaluateAccountNorm(
          t.portfolioType,
          acct,
          existing,
          assignmentCharges,
          recoveryNorms
        );
        const nextChannels =
          existing.autoChannels.length > 0
            ? existing.autoChannels
            : (['IVR', 'SMS', 'WhatsApp'] as AccountCasework['autoChannels']);

        const updated: AccountCasework = {
          ...existing,
          nextFollowUpDate: existing.nextFollowUpDate || evalRes.targetFollowUpDate,
          autoCadence:
            evalRes.norm.recurringCadence !== 'None'
              ? evalRes.norm.recurringCadence
              : existing.autoCadence,
          autoChannels: nextChannels,
          commitmentSummary: existing.commitmentSummary
            ? existing.commitmentSummary
            : `[Norm: ${evalRes.norm.name}] Follow-up due ${evalRes.targetFollowUpDate}; Notice due ${evalRes.noticeDueDate}; Escalation assignment due ${evalRes.assignmentDueDate}`,
        };
        updates[updated.caseId] = updated;
        count++;
      }

      if (count > 0) {
        setCaseworkMap((prev) => ({ ...prev, ...updates }));
        // If batch is small (<= 15) and user is signed in to Firestore, sync individually
        if (user && user.emailVerified && count <= 15) {
          for (const cw of Object.values(updates)) {
            await saveCasework(cw);
          }
        }
        notify(`Applied recovery norms & follow-up timelines to ${count} accounts.`, 'success');
      }
      return count;
    },
    [npaAccounts, smaAccounts, getCasework, assignmentCharges, recoveryNorms, user, saveCasework, notify]
  );

  const exportFullJsonBackup = useCallback(() => {
    const payload: LocalBackupState & { exportedAt: string; branch: string } = {
      exportedAt: new Date().toISOString(),
      branch: 'Saundatti [00691]',
      caseworkMap,
      outreachLogs,
      empanelledPersons,
      assignmentCharges,
    };
    triggerDownload(
      `Aegis_Recovery_Backup_${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(payload, null, 2),
      'application/json'
    );
    notify('Exported complete JSON workspace backup.', 'success');
  }, [caseworkMap, outreachLogs, empanelledPersons, assignmentCharges, notify]);

  const importFullJsonBackup = useCallback(
    async (jsonText: string) => {
      if (branchRole !== 'branch_admin') {
        notify('Branch Admin access required to restore workspace backups.', 'error');
        return;
      }
      try {
        const parsed = JSON.parse(jsonText) as Partial<LocalBackupState>;
        if (parsed.empanelledPersons) {
          const cleanPersons = deduplicateEmpanelledPersons(parsed.empanelledPersons).items;
          setEmpanelledPersons(cleanPersons);
          if (user && user.emailVerified) {
            for (const p of cleanPersons) {
              await upsertEmpanelledPerson(p);
            }
          }
        }
        if (parsed.caseworkMap) {
          setCaseworkMap(parsed.caseworkMap);
          if (user && user.emailVerified) {
            for (const cw of Object.values(parsed.caseworkMap)) {
              await saveCasework(cw);
            }
          }
        }
        if (parsed.outreachLogs) {
          setOutreachLogs(deduplicateOutreachLogs(parsed.outreachLogs).items);
        }
        if (parsed.assignmentCharges) {
          setAssignmentCharges(deduplicateAssignmentCharges(parsed.assignmentCharges).items);
        }
        notify('Restored and deduplicated workspace state from JSON backup.', 'success');
      } catch {
        notify('Invalid JSON backup file.', 'error');
      }
    },
    [branchRole, user, upsertEmpanelledPerson, saveCasework, notify]
  );

  const value = useMemo<RecoveryContextValue>(
    () => ({
      user,
      branchRole,
      authLoading,
      firestoreOnline,
      storageMode: user ? 'cloud_and_local' : 'local_only',
      loadingData,
      dataError,
      toastMessage,
      notify,
      npaAccounts,
      smaAccounts,
      npaDataDate,
      smaDataDate,
      caseworkMap,
      outreachLogs,
      empanelledPersons,
      assignmentCharges,
      getCasework,
      signInWithGoogle,
      signOutUser,
      saveCasework,
      logOutreach,
      updateOutreachLog,
      runAutoFollowUpSweep,
      upsertEmpanelledPerson,
      deleteEmpanelledPerson,
      upsertAssignmentCharge,
      bulkAssignAccounts,
      deleteAssignmentCharge,
      associateSession,
      associateLoginModalOpen,
      loginHubTab,
      openLoginHub: (tab: LoginHubTab = 'associate') => {
        setAuthModalError(null);
        setLoginHubTab(tab);
        setAssociateLoginModalOpen(true);
      },
      closeAssociateLoginModal: () => {
        setAuthModalError(null);
        setAssociateLoginModalOpen(false);
      },
      authModalError,
      clearAuthModalError: () => setAuthModalError(null),
      associateWorkspaceOpen,
      openAssociateWorkspace: () => {
        if (associateSession) setAssociateWorkspaceOpen(true);
        else {
          setLoginHubTab('associate');
          setAssociateLoginModalOpen(true);
        }
      },
      closeAssociateWorkspace: () => setAssociateWorkspaceOpen(false),
      loginAssociate,
      claimAssociatePasscode,
      logoutAssociate,
      updateAssociateTask,
      adminToken,
      adminLogin,
      adminClaimPasscode,
      adminLogout,
      sendOtp,
      verifyOtp,
      resetAssociatePasscode,
      resetEmpanelledUserId,
      bulkResetEmpanelledUserIds,
      deduplicateWorkspaceData,
      importParsedAccounts,
      resetPortfolioToBranchCsv,
      hasCustomUpload,
      uploadModalPortfolio,
      openUploadModal: (t) => {
        if (branchRole !== 'branch_admin') {
          notify('Only Branch Admin can upload or replace portfolio data. Unlock Branch Admin access.', 'error');
          setAuthModalError(null);
          setLoginHubTab('admin');
          setAssociateLoginModalOpen(true);
          return;
        }
        setUploadModalPortfolio(t);
      },
      closeUploadModal: () => setUploadModalPortfolio(null),
      recoveryNorms,
      upsertRecoveryNorm,
      deleteRecoveryNorm,
      resetDefaultNorms,
      applyNormsToAccounts,
      exportFullJsonBackup,
      importFullJsonBackup,
      selectedAccountRef,
      openAccountDrawer: (portfolioType, accountNo) => setSelectedAccountRef({ portfolioType, accountNo }),
      closeAccountDrawer: () => setSelectedAccountRef(null),
    }),
    [
      user,
      branchRole,
      authLoading,
      firestoreOnline,
      loadingData,
      dataError,
      toastMessage,
      notify,
      npaAccounts,
      smaAccounts,
      npaDataDate,
      smaDataDate,
      caseworkMap,
      outreachLogs,
      empanelledPersons,
      assignmentCharges,
      getCasework,
      signInWithGoogle,
      signOutUser,
      saveCasework,
      logOutreach,
      updateOutreachLog,
      runAutoFollowUpSweep,
      upsertEmpanelledPerson,
      deleteEmpanelledPerson,
      upsertAssignmentCharge,
      bulkAssignAccounts,
      deleteAssignmentCharge,
      associateSession,
      associateLoginModalOpen,
      loginHubTab,
      authModalError,
      associateWorkspaceOpen,
      loginAssociate,
      claimAssociatePasscode,
      logoutAssociate,
      updateAssociateTask,
      adminToken,
      adminLogin,
      adminClaimPasscode,
      adminLogout,
      sendOtp,
      verifyOtp,
      resetAssociatePasscode,
      resetEmpanelledUserId,
      bulkResetEmpanelledUserIds,
      deduplicateWorkspaceData,
      importParsedAccounts,
      resetPortfolioToBranchCsv,
      hasCustomUpload,
      uploadModalPortfolio,
      recoveryNorms,
      upsertRecoveryNorm,
      deleteRecoveryNorm,
      resetDefaultNorms,
      applyNormsToAccounts,
      exportFullJsonBackup,
      importFullJsonBackup,
      selectedAccountRef,
    ]
  );

  return <RecoveryContext.Provider value={value}>{children}</RecoveryContext.Provider>;
}

export function useRecovery() {
  const ctx = useContext(RecoveryContext);
  if (!ctx) throw new Error('useRecovery must be used inside RecoveryProvider');
  return ctx;
}
