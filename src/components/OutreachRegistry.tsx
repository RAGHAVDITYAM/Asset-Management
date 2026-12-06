import React, { useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Mail,
  MessageSquare,
  PhoneCall,
  Play,
  Plus,
  Printer,
  ScrollText,
  Search,
  Send,
  X,
} from 'lucide-react';
import { useRecovery } from '../context/RecoveryContext';
import {
  exportRegistryCsv,
  extractVillageArea,
  formatDateDdMmYyyy,
  formatINR,
} from '../lib/csvParser';
import {
  addDaysIso,
  BRANCH_REFERENCE_DATE_ISO,
  diffDaysIso,
  evaluateAccountNorm,
  PRIORITY_LABELS,
} from '../lib/recoveryNorms';
import {
  DELIVERY_STATUS_OPTIONS,
  FOLLOWUP_STATUS_OPTIONS,
  NOTICE_TYPE_OPTIONS,
  PRESENT_STATUS_LABELS,
  PRESENT_STATUS_OPTIONS,
} from '../lib/statusLabels';
import {
  AccountPresentStatus,
  AutoCadence,
  DeliveryStatus,
  FollowUpStatus,
  NoticeLifecycleStatus,
  NoticeType,
  OutreachChannel,
  OutreachLog,
  PortfolioType,
} from '../types/recovery';
import { PrintableNoticeModal } from './PrintableNoticeModal';

const CHANNELS: OutreachChannel[] = ['IVR', 'SMS', 'WhatsApp', 'Email', 'Notice'];
const PAGE_SIZE = 30;
const CADENCE_OPTIONS: AutoCadence[] = ['None', 'Daily', 'Weekly', 'Fortnightly'];
const NOTICE_CATEGORY_OPTIONS = NOTICE_TYPE_OPTIONS.filter((o) => o.value !== 'None');

type MatrixSortKey = 'priority' | 'stale' | 'village' | 'amount' | 'ptp';

interface AccountChannelSummary {
  latest?: OutreachLog;
  count: number;
}

interface MatrixAccountRow {
  key: string;
  portfolioType: PortfolioType;
  accountNo: string;
  customerId: string;
  borrowerName: string;
  sector: string;
  villageArea: string;
  subLabel: string;
  classificationAmount: number;
  amount: number;
  phone: string;
  email: string;
  presentStatus?: AccountPresentStatus;
  otsBalanceAmount: number;
  assignedOwnerLabel: string;
  lastTouchpointIso: string;
  daysSinceLastTouch: number | null;
  casework: ReturnType<ReturnType<typeof useRecovery>['getCasework']>;
  evalRes: ReturnType<typeof evaluateAccountNorm>;
  byChannel: Record<OutreachChannel, AccountChannelSummary>;
  totalTouchpoints: number;
}

function statusTextColor(status: DeliveryStatus): string {
  if (status === 'Failed') return 'border-red-300 text-red-700';
  if (['Delivered', 'Read', 'Served', 'Responded'].includes(status)) {
    return 'border-emerald-300 text-emerald-700';
  }
  return 'border-slate-200 text-slate-700';
}

export function OutreachRegistry() {
  const {
    npaAccounts,
    smaAccounts,
    getCasework,
    saveCasework,
    assignmentCharges,
    recoveryNorms,
    applyNormsToAccounts,
    outreachLogs,
    logOutreach,
    updateOutreachLog,
    runAutoFollowUpSweep,
    openAccountDrawer,
    empanelledPersons,
    npaDataDate,
    smaDataDate,
    notify,
  } = useRecovery();

  const [viewTab, setViewTab] = useState<'matrix' | 'logs' | 'sla_queue'>('matrix');
  const [channelFilter, setChannelFilter] = useState<string>('ALL');
  const [noticeFilter, setNoticeFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [printTarget, setPrintTarget] = useState<OutreachLog | null>(null);

  // Matrix Filters, Sort, Pagination & Batch Dispatch State
  const [matrixPortfolio, setMatrixPortfolio] = useState<'ALL' | PortfolioType>('ALL');
  const [matrixStatusFilter, setMatrixStatusFilter] = useState<'ALL' | FollowUpStatus>('ALL');
  const [villageFilter, setVillageFilter] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<MatrixSortKey>('priority');
  const [matrixPage, setMatrixPage] = useState(1);
  const [slaPage, setSlaPage] = useState(1);
  const [matrixCoverageFilter, setMatrixCoverageFilter] = useState<
    | 'ALL'
    | 'UNCONTACTED'
    | 'HAS_PTP'
    | 'MISSING_IVR'
    | 'MISSING_SMS'
    | 'MISSING_WHATSAPP'
    | 'MISSING_EMAIL'
    | 'MISSING_NOTICE'
  >('ALL');
  const [selectedRowKeys, setSelectedRowKeys] = useState<Set<string>>(new Set());
  const [batchChannels, setBatchChannels] = useState<Set<OutreachChannel>>(
    new Set(['IVR', 'SMS', 'WhatsApp'])
  );
  const [batchDeliveryStatus, setBatchDeliveryStatus] = useState<DeliveryStatus>('Delivered');
  const [batchNote, setBatchNote] = useState('');
  const [batchSending, setBatchSending] = useState(false);

  // Multi-Channel Follow-Up Capture Modal State
  const [captureTarget, setCaptureTarget] = useState<MatrixAccountRow | null>(null);
  const [capChannels, setCapChannels] = useState<Set<OutreachChannel>>(new Set(['IVR', 'SMS']));
  const [capDeliveryStatus, setCapDeliveryStatus] = useState<DeliveryStatus>('Delivered');
  const [capNoticeType, setCapNoticeType] = useState<NoticeType>('Recall_Notice');
  const [capAgentId, setCapAgentId] = useState('');
  const [capPhone, setCapPhone] = useState('');
  const [capEmail, setCapEmail] = useState('');
  const [capFollowUpStatus, setCapFollowUpStatus] = useState<FollowUpStatus>('Contacted');
  const [capAutoCadence, setCapAutoCadence] = useState<AutoCadence>('None');
  const [capPresentStatus, setCapPresentStatus] = useState<AccountPresentStatus>('Active_Recoverable');
  const [capNextFollowUpDate, setCapNextFollowUpDate] = useState(
    addDaysIso(BRANCH_REFERENCE_DATE_ISO, 5)
  );
  const [capPtpDate, setCapPtpDate] = useState('');
  const [capPtpAmount, setCapPtpAmount] = useState(0);
  const [capNotes, setCapNotes] = useState('');
  const [capSubmitting, setCapSubmitting] = useState(false);

  const metrics = useMemo(() => {
    const total = outreachLogs.length;
    const delivered = outreachLogs.filter((l) =>
      ['Delivered', 'Read', 'Served', 'Responded'].includes(l.deliveryStatus)
    ).length;
    const channelStats: Record<OutreachChannel, { total: number; success: number }> = {
      IVR: { total: 0, success: 0 },
      SMS: { total: 0, success: 0 },
      WhatsApp: { total: 0, success: 0 },
      Email: { total: 0, success: 0 },
      Notice: { total: 0, success: 0 },
    };
    outreachLogs.forEach((l) => {
      const bucket = channelStats[l.channel];
      if (!bucket) return;
      bucket.total += 1;
      if (['Delivered', 'Read', 'Served', 'Responded'].includes(l.deliveryStatus)) {
        bucket.success += 1;
      }
    });
    return { total, delivered, channelStats };
  }, [outreachLogs]);

  // Index logs by accountNo + channel cleanly (logs are newest-first, fallback sorted if needed)
  const accountLogsByAccount = useMemo(() => {
    const map = new Map<
      string,
      {
        channels: Record<OutreachChannel, AccountChannelSummary>;
        lastTouchpointIso: string;
      }
    >();
    const sorted = [...outreachLogs].sort((a, b) => b.sentAtIso.localeCompare(a.sentAtIso));
    sorted.forEach((log) => {
      let entry = map.get(log.accountNo);
      if (!entry) {
        entry = {
          channels: {
            IVR: { count: 0 },
            SMS: { count: 0 },
            WhatsApp: { count: 0 },
            Email: { count: 0 },
            Notice: { count: 0 },
          },
          lastTouchpointIso: log.sentAtIso,
        };
        map.set(log.accountNo, entry);
      }
      const slot = entry.channels[log.channel];
      if (slot) {
        slot.count += 1;
        if (!slot.latest) slot.latest = log;
      }
    });
    return map;
  }, [outreachLogs]);

  const ownerByAccount = useMemo(() => {
    const map = new Map<string, string>();
    assignmentCharges.forEach((c) => {
      if (map.has(c.accountNo)) return;
      map.set(c.accountNo, `${c.personName} (${c.taskType.replace(/_/g, ' ')})`);
    });
    return map;
  }, [assignmentCharges]);

  const allMatrixRows = useMemo<MatrixAccountRow[]>(() => {
    const emptySummary = (): Record<OutreachChannel, AccountChannelSummary> => ({
      IVR: { count: 0 },
      SMS: { count: 0 },
      WhatsApp: { count: 0 },
      Email: { count: 0 },
      Notice: { count: 0 },
    });

    const buildRow = (
      portfolioType: PortfolioType,
      accountNo: string,
      customerId: string,
      borrowerName: string,
      sector: string,
      address: string,
      subLabel: string,
      classificationAmount: number,
      amount: number,
      rawPhone: string,
      rawEmail: string,
      acctObj: (typeof npaAccounts)[number] | (typeof smaAccounts)[number]
    ): MatrixAccountRow => {
      const cw = getCasework(portfolioType, accountNo, borrowerName);
      const evalRes = evaluateAccountNorm(
        portfolioType,
        acctObj,
        cw,
        assignmentCharges,
        recoveryNorms
      );
      const indexed = accountLogsByAccount.get(accountNo);
      const byChannel = indexed?.channels ?? emptySummary();
      const totalTouchpoints = CHANNELS.reduce((s, ch) => s + byChannel[ch].count, 0);
      const lastTouchpointIso = indexed?.lastTouchpointIso ?? '';
      const daysSinceLastTouch = lastTouchpointIso
        ? Math.max(0, diffDaysIso(lastTouchpointIso.slice(0, 10), BRANCH_REFERENCE_DATE_ISO))
        : null;
      const assignedOwnerLabel =
        ownerByAccount.get(accountNo) ||
        (cw.suitFile.advocateName ? `${cw.suitFile.advocateName} (Suit Counsel)` : '') ||
        (cw.seizureTracking.assignedAgentName
          ? `${cw.seizureTracking.assignedAgentName} (Seizure)`
          : '');

      return {
        key: `${portfolioType}_${accountNo}`,
        portfolioType,
        accountNo,
        customerId: customerId || '',
        borrowerName,
        sector: sector || 'OTHERS',
        villageArea: extractVillageArea(address),
        subLabel,
        classificationAmount,
        amount,
        phone: cw.contactPhoneOverride || rawPhone || '',
        email: cw.contactEmailOverride || rawEmail || '',
        presentStatus: portfolioType === 'NPA' ? cw.presentStatus : undefined,
        otsBalanceAmount: cw.repaymentDetails?.otsBalanceAmount ?? 0,
        assignedOwnerLabel,
        lastTouchpointIso,
        daysSinceLastTouch,
        casework: cw,
        evalRes,
        byChannel,
        totalTouchpoints,
      };
    };

    const npaRows = npaAccounts.map((acct) =>
      buildRow(
        'NPA',
        acct.accountNo,
        acct.customerId,
        acct.borrowerName,
        acct.sector,
        acct.address,
        `${acct.assetClass}${acct.doubtfulType ? ` · ${acct.doubtfulType}` : ''}`,
        acct.bookLiability,
        acct.contractualLiability,
        acct.contactNumber,
        acct.email,
        acct
      )
    );

    const smaRows = smaAccounts.map((acct) =>
      buildRow(
        'SMA',
        acct.accountNo,
        acct.customerId,
        acct.borrowerName,
        acct.sector,
        acct.address,
        `${acct.revisedCategory} · ${acct.revisedOverdueDays}d`,
        acct.overdueAmount,
        acct.overdueAmount,
        acct.phoneNo,
        acct.email,
        acct
      )
    );

    return [...npaRows, ...smaRows].sort((a, b) => {
      if (b.evalRes.priorityScore !== a.evalRes.priorityScore) {
        return b.evalRes.priorityScore - a.evalRes.priorityScore;
      }
      return b.amount - a.amount;
    });
  }, [
    npaAccounts,
    smaAccounts,
    getCasework,
    assignmentCharges,
    recoveryNorms,
    accountLogsByAccount,
    ownerByAccount,
  ]);

  const availableVillages = useMemo(() => {
    const set = new Set<string>();
    allMatrixRows.forEach((r) => {
      if (r.villageArea) set.add(r.villageArea);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allMatrixRows]);

  const filteredMatrixRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = allMatrixRows.filter((row) => {
      if (matrixPortfolio !== 'ALL' && row.portfolioType !== matrixPortfolio) return false;
      if (matrixStatusFilter !== 'ALL' && row.casework.followUpStatus !== matrixStatusFilter) {
        return false;
      }
      if (villageFilter !== 'ALL' && row.villageArea !== villageFilter) return false;
      if (matrixCoverageFilter === 'UNCONTACTED' && row.totalTouchpoints > 0) return false;
      if (matrixCoverageFilter === 'HAS_PTP' && row.casework.ptpAmount <= 0) return false;
      if (matrixCoverageFilter === 'MISSING_IVR' && row.byChannel.IVR.count > 0) return false;
      if (matrixCoverageFilter === 'MISSING_SMS' && row.byChannel.SMS.count > 0) return false;
      if (matrixCoverageFilter === 'MISSING_WHATSAPP' && row.byChannel.WhatsApp.count > 0) return false;
      if (matrixCoverageFilter === 'MISSING_EMAIL' && row.byChannel.Email.count > 0) return false;
      if (matrixCoverageFilter === 'MISSING_NOTICE' && row.byChannel.Notice.count > 0) return false;
      if (q) {
        const presentText = row.presentStatus ? PRESENT_STATUS_LABELS[row.presentStatus] : '';
        const hay = `${row.accountNo} ${row.customerId} ${row.borrowerName} ${row.sector} ${row.villageArea} ${row.phone} ${row.email} ${row.assignedOwnerLabel} ${presentText} ${row.casework.commitmentSummary}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortBy === 'priority') return list;
    return [...list].sort((a, b) => {
      if (sortBy === 'stale') {
        const da = a.daysSinceLastTouch ?? 99999;
        const db = b.daysSinceLastTouch ?? 99999;
        if (db !== da) return db - da;
        return b.amount - a.amount;
      }
      if (sortBy === 'village') {
        const vDiff = a.villageArea.localeCompare(b.villageArea);
        return vDiff !== 0 ? vDiff : a.borrowerName.localeCompare(b.borrowerName);
      }
      if (sortBy === 'amount') {
        return b.classificationAmount - a.classificationAmount;
      }
      if (sortBy === 'ptp') {
        const pDiff = (b.casework.ptpAmount || 0) - (a.casework.ptpAmount || 0);
        return pDiff !== 0 ? pDiff : b.amount - a.amount;
      }
      return 0;
    });
  }, [
    allMatrixRows,
    matrixPortfolio,
    matrixStatusFilter,
    villageFilter,
    matrixCoverageFilter,
    search,
    sortBy,
  ]);

  const totalMatrixPages = Math.max(1, Math.ceil(filteredMatrixRows.length / PAGE_SIZE));
  const safeMatrixPage = Math.min(matrixPage, totalMatrixPages);
  const pagedMatrixRows = useMemo(
    () => filteredMatrixRows.slice((safeMatrixPage - 1) * PAGE_SIZE, safeMatrixPage * PAGE_SIZE),
    [filteredMatrixRows, safeMatrixPage]
  );

  const slaQueue = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allMatrixRows
      .filter((item) => {
        if (item.evalRes.slaStatus === 'Completed') return false;
        if (villageFilter !== 'ALL' && item.villageArea !== villageFilter) return false;
        if (q) {
          const hay = `${item.accountNo} ${item.customerId} ${item.borrowerName} ${item.sector} ${item.villageArea} ${item.assignedOwnerLabel} ${item.evalRes.norm.name}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (b.evalRes.priorityScore !== a.evalRes.priorityScore) {
          return b.evalRes.priorityScore - a.evalRes.priorityScore;
        }
        return a.evalRes.daysUntilFollowUpDue - b.evalRes.daysUntilFollowUpDue;
      });
  }, [allMatrixRows, search, villageFilter]);

  const totalSlaPages = Math.max(1, Math.ceil(slaQueue.length / PAGE_SIZE));
  const safeSlaPage = Math.min(slaPage, totalSlaPages);
  const pagedSlaQueue = useMemo(
    () => slaQueue.slice((safeSlaPage - 1) * PAGE_SIZE, safeSlaPage * PAGE_SIZE),
    [slaQueue, safeSlaPage]
  );

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return outreachLogs.filter((l) => {
      if (channelFilter !== 'ALL' && l.channel !== channelFilter) return false;
      if (noticeFilter !== 'ALL' && l.noticeType !== noticeFilter) return false;
      if (q) {
        const hay =
          `${l.accountNo} ${l.borrowerName} ${l.subject} ${l.assignedAgentName} ${l.recipientContact}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [outreachLogs, channelFilter, noticeFilter, search]);

  const dueCount = useMemo(
    () =>
      slaQueue.filter(
        (i) => i.evalRes.slaStatus === 'SLA_Overdue' || i.evalRes.slaStatus === 'Due_Soon'
      ).length,
    [slaQueue]
  );

  function openCaptureModal(row: MatrixAccountRow, preselectedChannel?: OutreachChannel) {
    setCaptureTarget(row);
    setCapChannels(
      preselectedChannel ? new Set([preselectedChannel]) : new Set(['IVR', 'SMS', 'WhatsApp'])
    );
    setCapDeliveryStatus(preselectedChannel === 'Notice' ? 'Sent' : 'Delivered');
    setCapNoticeType(
      row.evalRes.norm.recommendedNoticeType !== 'None'
        ? row.evalRes.norm.recommendedNoticeType
        : 'Recall_Notice'
    );
    setCapAgentId('');
    setCapPhone(row.phone);
    setCapEmail(row.email);
    setCapFollowUpStatus(
      row.casework.followUpStatus === 'Pending' ? 'Contacted' : row.casework.followUpStatus
    );
    setCapAutoCadence(row.casework.autoCadence || 'None');
    setCapPresentStatus(row.casework.presentStatus || 'Active_Recoverable');
    setCapNextFollowUpDate(
      row.casework.nextFollowUpDate ||
        addDaysIso(BRANCH_REFERENCE_DATE_ISO, row.evalRes.norm.firstFollowUpSlaDays)
    );
    setCapPtpDate(row.casework.ptpDate || '');
    setCapPtpAmount(row.casework.ptpAmount || 0);
    setCapNotes(row.casework.commitmentSummary || '');
  }

  function applyQuickDisposition(
    preset: 'PTP' | 'OTS_TIME' | 'RNR' | 'WRONG_NO' | 'PAID' | 'ESCALATE'
  ) {
    if (!captureTarget) return;
    if (preset === 'PTP') {
      setCapDeliveryStatus('Responded');
      setCapFollowUpStatus('PTP_Active');
      if (!capPtpDate) setCapPtpDate(addDaysIso(BRANCH_REFERENCE_DATE_ISO, 5));
      setCapNextFollowUpDate(addDaysIso(BRANCH_REFERENCE_DATE_ISO, 5));
      if (!capNotes.trim()) setCapNotes('Borrower contacted and committed Promise-to-Pay.');
    } else if (preset === 'OTS_TIME') {
      setCapDeliveryStatus('Responded');
      setCapFollowUpStatus('Contacted');
      if (captureTarget.portfolioType === 'NPA') setCapPresentStatus('OTS_In_Process');
      setCapNextFollowUpDate(addDaysIso(BRANCH_REFERENCE_DATE_ISO, 7));
      if (!capNotes.trim()) setCapNotes('Borrower requested OTS settlement / repayment time.');
    } else if (preset === 'RNR') {
      setCapDeliveryStatus('Sent');
      setCapFollowUpStatus('Contacted');
      setCapNextFollowUpDate(addDaysIso(BRANCH_REFERENCE_DATE_ISO, 2));
      if (!capNotes.trim()) setCapNotes('Call ringing no response / switched off; SMS & WhatsApp dispatched.');
    } else if (preset === 'WRONG_NO') {
      setCapDeliveryStatus('Failed');
      setCapFollowUpStatus('Contacted');
      setCapNextFollowUpDate(addDaysIso(BRANCH_REFERENCE_DATE_ISO, 3));
      if (!capNotes.trim()) setCapNotes('Contact number unreachable / wrong number; field tracing required.');
    } else if (preset === 'PAID') {
      setCapDeliveryStatus('Responded');
      setCapFollowUpStatus('Settled');
      setCapAutoCadence('None');
      if (!capNotes.trim()) setCapNotes('Overdue / settlement amount paid and verified in CBS.');
    } else if (preset === 'ESCALATE') {
      setCapDeliveryStatus('Served');
      setCapFollowUpStatus('Legal_Initiated');
      setCapChannels((prev) => new Set(prev).add('Notice'));
      setCapNextFollowUpDate(addDaysIso(BRANCH_REFERENCE_DATE_ISO, 7));
      if (!capNotes.trim()) setCapNotes('Escalated for statutory demand notice / advocate & seizure action.');
    }
  }

  function toggleCaptureChannel(ch: OutreachChannel) {
    setCapChannels((prev) => {
      const next = new Set(prev);
      if (next.has(ch)) next.delete(ch);
      else next.add(ch);
      return next;
    });
  }

  function toggleBatchChannel(ch: OutreachChannel) {
    setBatchChannels((prev) => {
      const next = new Set(prev);
      if (next.has(ch)) next.delete(ch);
      else next.add(ch);
      return next;
    });
  }

  function toggleMatrixRow(key: string) {
    setSelectedRowKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function handleQuickChannelLog(row: MatrixAccountRow, channel: OutreachChannel) {
    const contact =
      channel === 'Email'
        ? row.email || 'Email not on file'
        : row.phone || 'Branch Registered Contact';
    const isMaskedOrMissing =
      channel === 'Email'
        ? !row.email
        : !row.phone || row.phone.includes('XXX');
    const noticeType: NoticeType =
      channel === 'Notice'
        ? row.evalRes.norm.recommendedNoticeType !== 'None'
          ? row.evalRes.norm.recommendedNoticeType
          : 'Recall_Notice'
        : 'None';

    const dataAsOn = formatDateDdMmYyyy(row.portfolioType === 'NPA' ? npaDataDate : smaDataDate);
    const basisNote =
      row.portfolioType === 'NPA'
        ? `Contractual Liability (Notice Basis) ${formatINR(row.amount)} · Book Liability ${formatINR(row.classificationAmount)}`
        : `Overdue Claim Dues ${formatINR(row.amount)}`;

    await logOutreach({
      accountNo: row.accountNo,
      portfolioType: row.portfolioType,
      borrowerName: row.borrowerName,
      channel,
      noticeType,
      recipientContact: contact,
      subject:
        channel === 'Notice'
          ? `${noticeType.replace(/_/g, ' ')} — w.r.t. Loan A/c ${row.accountNo}`
          : `${channel} Recovery Follow-Up — w.r.t. Loan A/c ${row.accountNo}`,
      messageBody: `w.r.t. ${row.portfolioType} Loan A/c ${row.accountNo} (${row.borrowerName}) as on ${dataAsOn}: ${basisNote}. Branch follow-up dispatched via ${channel}.`,
      deliveryStatus: isMaskedOrMissing ? 'Queued' : channel === 'Notice' ? 'Sent' : 'Delivered',
      noticeStatus: channel === 'Notice' ? 'Dispatched' : 'Not_Applicable',
      assignedAgentId: '',
      assignedAgentName: '',
      isAutoFollowUp: false,
      cadenceFrequency: 'None',
      sentAtIso: new Date().toISOString(),
      deliveryNote: `Logged from Multi-Channel Registry (${channel})`,
    });

    if (row.casework.followUpStatus === 'Pending') {
      await saveCasework({
        ...row.casework,
        followUpStatus: 'Contacted',
        nextFollowUpDate:
          row.casework.nextFollowUpDate ||
          addDaysIso(BRANCH_REFERENCE_DATE_ISO, row.evalRes.norm.firstFollowUpSlaDays),
      });
    }
    notify(`Logged ${channel} follow-up for ${row.borrowerName} (${row.accountNo}).`, 'success');
  }

  async function handleSubmitCapture(e: React.FormEvent) {
    e.preventDefault();
    if (!captureTarget) return;
    if (capChannels.size === 0) {
      notify('Select at least one follow-up channel (IVR, SMS, WhatsApp, Email, or Notice).', 'error');
      return;
    }

    setCapSubmitting(true);
    try {
      const assignedAgent = empanelledPersons.find((p) => p.id === capAgentId);
      const channelsArr = Array.from(capChannels) as OutreachChannel[];
      const nowIso = new Date().toISOString();

      const dataAsOn = formatDateDdMmYyyy(
        captureTarget.portfolioType === 'NPA' ? npaDataDate : smaDataDate
      );
      const claimLabel =
        captureTarget.portfolioType === 'NPA'
          ? `Contractual Liability ${formatINR(captureTarget.amount)} (Book ${formatINR(captureTarget.classificationAmount)})`
          : `Overdue Dues ${formatINR(captureTarget.amount)}`;

      for (const ch of channelsArr) {
        const contact =
          ch === 'Email'
            ? capEmail || captureTarget.email || 'Email not on file'
            : capPhone || captureTarget.phone || 'Branch Registered Contact';
        const isNotice = ch === 'Notice';
        await logOutreach({
          accountNo: captureTarget.accountNo,
          portfolioType: captureTarget.portfolioType,
          borrowerName: captureTarget.borrowerName,
          channel: ch,
          noticeType: isNotice ? capNoticeType : 'None',
          recipientContact: contact,
          subject: isNotice
            ? `${capNoticeType.replace(/_/g, ' ')} — w.r.t. Loan A/c ${captureTarget.accountNo}`
            : `${ch} Follow-Up — w.r.t. Loan A/c ${captureTarget.accountNo}`,
          messageBody:
            capNotes ||
            `w.r.t. ${captureTarget.portfolioType} Loan A/c ${captureTarget.accountNo} (${captureTarget.borrowerName}) as on ${dataAsOn}: ${claimLabel}. Follow-up logged via ${ch}.`,
          deliveryStatus: capDeliveryStatus,
          noticeStatus: isNotice ? 'Dispatched' : 'Not_Applicable',
          assignedAgentId: isNotice ? assignedAgent?.id ?? '' : '',
          assignedAgentName: isNotice ? assignedAgent?.name ?? '' : '',
          isAutoFollowUp: false,
          cadenceFrequency: capAutoCadence,
          sentAtIso: nowIso,
          deliveryNote: capNotes || `Captured via Registry (${channelsArr.join(' + ')})`,
        });
      }

      await saveCasework({
        ...captureTarget.casework,
        followUpStatus: capFollowUpStatus,
        autoCadence: capAutoCadence,
        ...(captureTarget.portfolioType === 'NPA' ? { presentStatus: capPresentStatus } : {}),
        nextFollowUpDate: capNextFollowUpDate,
        ptpDate: capPtpDate,
        ptpAmount: Math.max(0, Number(capPtpAmount) || 0),
        commitmentSummary: capNotes,
        contactPhoneOverride:
          capPhone !== captureTarget.phone ? capPhone : captureTarget.casework.contactPhoneOverride,
        contactEmailOverride:
          capEmail !== captureTarget.email ? capEmail : captureTarget.casework.contactEmailOverride,
      });

      notify(
        `Saved ${channelsArr.join(', ')} follow-up & updated commitment for ${captureTarget.borrowerName}.`,
        'success'
      );
      setCaptureTarget(null);
    } finally {
      setCapSubmitting(false);
    }
  }

  async function handleBatchDispatch() {
    if (selectedRowKeys.size === 0 || batchChannels.size === 0) {
      notify('Select at least one account and one communication channel.', 'error');
      return;
    }
    setBatchSending(true);
    try {
      const targets = allMatrixRows.filter((r) => selectedRowKeys.has(r.key));
      const channels = Array.from(batchChannels) as OutreachChannel[];
      const nowIso = new Date().toISOString();
      let logsCreated = 0;

      for (const row of targets) {
        const dataAsOn = formatDateDdMmYyyy(row.portfolioType === 'NPA' ? npaDataDate : smaDataDate);
        const claimLabel =
          row.portfolioType === 'NPA'
            ? `Contractual Liability ${formatINR(row.amount)} (Book ${formatINR(row.classificationAmount)})`
            : `Overdue Dues ${formatINR(row.amount)}`;
        for (const ch of channels) {
          const contact =
            ch === 'Email'
              ? row.email || 'Email not on file'
              : row.phone || 'Branch Registered Contact';
          const isNotice = ch === 'Notice';
          const nt: NoticeType = isNotice
            ? row.evalRes.norm.recommendedNoticeType !== 'None'
              ? row.evalRes.norm.recommendedNoticeType
              : 'Recall_Notice'
            : 'None';
          await logOutreach({
            accountNo: row.accountNo,
            portfolioType: row.portfolioType,
            borrowerName: row.borrowerName,
            channel: ch,
            noticeType: nt,
            recipientContact: contact,
            subject: isNotice
              ? `${nt.replace(/_/g, ' ')} — w.r.t. Loan A/c ${row.accountNo}`
              : `Batch ${ch} Reminder — w.r.t. Loan A/c ${row.accountNo}`,
            messageBody:
              batchNote ||
              `w.r.t. ${row.portfolioType} Loan A/c ${row.accountNo} (${row.borrowerName}) as on ${dataAsOn}: ${claimLabel}. Scheduled ${ch} recovery notice/reminder dispatched.`,
            deliveryStatus: batchDeliveryStatus,
            noticeStatus: isNotice ? 'Dispatched' : 'Not_Applicable',
            assignedAgentId: '',
            assignedAgentName: '',
            isAutoFollowUp: false,
            cadenceFrequency: 'None',
            sentAtIso: nowIso,
            deliveryNote: batchNote || `Batch dispatch (${channels.join(', ')})`,
          });
          logsCreated++;
        }

        if (row.casework.followUpStatus === 'Pending') {
          await saveCasework({
            ...row.casework,
            followUpStatus: 'Contacted',
          });
        }
      }

      setSelectedRowKeys(new Set());
      setBatchNote('');
      notify(
        `Dispatched ${logsCreated} follow-up logs across ${targets.length} accounts (${channels.join(', ')}).`,
        'success'
      );
    } finally {
      setBatchSending(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <div className="text-xs font-medium text-slate-500">
            Account-Wise Multi-Channel Follow-Up Matrix, Delivery Logs & Notice Tracking
          </div>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">
            Follow-Up, Delivery & Notice Registry
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setViewTab('matrix')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                viewTab === 'matrix' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Account Follow-Up Matrix ({allMatrixRows.length})
            </button>
            <button
              type="button"
              onClick={() => setViewTab('logs')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                viewTab === 'logs' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Dispatch Logs ({metrics.total})
            </button>
            <button
              type="button"
              onClick={() => setViewTab('sla_queue')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                viewTab === 'sla_queue' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Norm SLA Queue ({dueCount} urgent)
            </button>
          </div>
          <button
            type="button"
            onClick={() => runAutoFollowUpSweep('Weekly')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            Run Weekly Auto-Sweep
          </button>
          <button
            type="button"
            onClick={() => exportRegistryCsv(filteredLogs)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Interactive Channel Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <button
          type="button"
          onClick={() => {
            if (viewTab === 'logs') setChannelFilter('ALL');
            else setMatrixCoverageFilter('ALL');
          }}
          className="text-left bg-white border border-slate-200 rounded-xl p-3.5 hover:border-slate-300 transition-colors"
        >
          <div className="text-[11px] font-medium text-slate-500">All Follow-Up Logs</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {metrics.total}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-emerald-700 mt-0.5">
            {metrics.delivered} delivered / served
          </div>
        </button>

        {(
          [
            ['IVR', 'IVR Calls', PhoneCall, 'MISSING_IVR'],
            ['SMS', 'SMS Alerts', MessageSquare, 'MISSING_SMS'],
            ['WhatsApp', 'WhatsApp', MessageSquare, 'MISSING_WHATSAPP'],
            ['Email', 'Emails', Mail, 'MISSING_EMAIL'],
            ['Notice', 'Formal Notices', ScrollText, 'MISSING_NOTICE'],
          ] as const
        ).map(([ch, label, Icon, missingFilter]) => {
          const stat = metrics.channelStats[ch];
          const isActive =
            (viewTab === 'logs' && channelFilter === ch) ||
            (viewTab === 'matrix' && matrixCoverageFilter === missingFilter);
          return (
            <button
              key={ch}
              type="button"
              onClick={() => {
                if (viewTab === 'logs') {
                  setChannelFilter(channelFilter === ch ? 'ALL' : ch);
                } else {
                  setViewTab('matrix');
                  setMatrixCoverageFilter(
                    matrixCoverageFilter === missingFilter ? 'ALL' : missingFilter
                  );
                }
              }}
              className={`text-left bg-white border rounded-xl p-3.5 transition-colors ${
                isActive ? 'border-blue-700 ring-1 ring-blue-700' : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                <span>{label}</span>
                <Icon className="w-3.5 h-3.5 text-slate-400" />
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                {stat.total}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                {viewTab === 'matrix'
                  ? isActive
                    ? 'Filtering missing'
                    : `${stat.success} delivered · filter gaps`
                  : `${stat.success} delivered`}
              </div>
            </button>
          );
        })}
      </div>

      {/* View 1: Account Multi-Channel Follow-Up Matrix */}
      {viewTab === 'matrix' && (
        <div className="space-y-4">
          {/* Dynamic Filters */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
                {(['ALL', 'NPA', 'SMA'] as const).map((pt) => (
                  <button
                    key={pt}
                    type="button"
                    onClick={() => {
                      setMatrixPortfolio(pt);
                      setMatrixPage(1);
                    }}
                    className={`px-3 py-1 rounded-md font-medium ${
                      matrixPortfolio === pt ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    {pt === 'ALL' ? 'All Portfolios' : pt}
                  </button>
                ))}
              </div>

              <select
                value={matrixStatusFilter}
                onChange={(e) => {
                  setMatrixStatusFilter(e.target.value as 'ALL' | FollowUpStatus);
                  setMatrixPage(1);
                }}
                aria-label="Filter follow-up status"
                className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
              >
                <option value="ALL">All Follow-Up Statuses</option>
                {FOLLOWUP_STATUS_OPTIONS.map((st) => (
                  <option key={st} value={st}>
                    {st.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>

              <select
                value={villageFilter}
                onChange={(e) => {
                  setVillageFilter(e.target.value);
                  setMatrixPage(1);
                  setSlaPage(1);
                }}
                aria-label="Filter village or area"
                className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg max-w-[175px]"
              >
                <option value="ALL">All Villages / Areas</option>
                {availableVillages.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>

              <select
                value={matrixCoverageFilter}
                onChange={(e) => {
                  setMatrixCoverageFilter(e.target.value as typeof matrixCoverageFilter);
                  setMatrixPage(1);
                }}
                aria-label="Filter channel coverage"
                className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
              >
                <option value="ALL">All Channel Coverage</option>
                <option value="UNCONTACTED">Zero Follow-Ups Logged</option>
                <option value="HAS_PTP">Active PTP Commitment</option>
                <option value="MISSING_IVR">No IVR Call Logged</option>
                <option value="MISSING_SMS">No SMS Logged</option>
                <option value="MISSING_WHATSAPP">No WhatsApp Logged</option>
                <option value="MISSING_EMAIL">No Email Logged</option>
                <option value="MISSING_NOTICE">No Formal Notice Issued</option>
              </select>

              <select
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value as MatrixSortKey);
                  setMatrixPage(1);
                }}
                aria-label="Sort follow-up matrix"
                className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
              >
                <option value="priority">Sort: Norm Priority</option>
                <option value="stale">Sort: Stalest / Uncontacted First</option>
                <option value="village">Sort: Village / Area</option>
                <option value="amount">Sort: Liability / Overdue</option>
                <option value="ptp">Sort: Highest PTP</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setMatrixPage(1);
                    setSlaPage(1);
                  }}
                  placeholder="Search A/c, Cust ID, borrower, village, phone..."
                  className="pl-8 pr-3 py-1.5 bg-white border border-slate-200 rounded-lg w-64"
                />
              </div>
              <button
                type="button"
                onClick={() =>
                  setSelectedRowKeys(new Set(pagedMatrixRows.map((r) => r.key)))
                }
                className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 font-medium"
              >
                Select Page ({pagedMatrixRows.length})
              </button>
              {selectedRowKeys.size > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedRowKeys(new Set())}
                  className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 text-slate-600"
                >
                  Clear ({selectedRowKeys.size})
                </button>
              )}
            </div>
          </div>

          {/* Interactive Batch Multi-Channel Dispatch Bar */}
          {selectedRowKeys.size > 0 && (
            <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-semibold text-slate-900">
                  {selectedRowKeys.size} account{selectedRowKeys.size > 1 ? 's' : ''} selected for dispatch:
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {CHANNELS.map((ch) => (
                    <label
                      key={ch}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-slate-200 rounded-md cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={batchChannels.has(ch)}
                        onChange={() => toggleBatchChannel(ch)}
                      />
                      <span className="font-medium text-slate-800">{ch}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={batchDeliveryStatus}
                  onChange={(e) => setBatchDeliveryStatus(e.target.value as DeliveryStatus)}
                  className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                  aria-label="Batch delivery status"
                >
                  {DELIVERY_STATUS_OPTIONS.map((ds) => (
                    <option key={ds} value={ds}>
                      Status: {ds}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={batchNote}
                  onChange={(e) => setBatchNote(e.target.value)}
                  placeholder="Optional dispatch remark..."
                  className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg w-48"
                />
                <button
                  type="button"
                  disabled={batchSending || batchChannels.size === 0}
                  onClick={handleBatchDispatch}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-blue-700 text-white rounded-lg hover:bg-blue-800 disabled:opacity-50 font-medium whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  {batchSending ? 'Logging...' : 'Log Multi-Channel Follow-Up'}
                </button>
              </div>
            </div>
          )}

          {/* Account-Wise Multi-Channel Follow-Up Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
              <span>
                Showing{' '}
                {filteredMatrixRows.length === 0
                  ? 0
                  : (safeMatrixPage - 1) * PAGE_SIZE + 1}
                –{Math.min(safeMatrixPage * PAGE_SIZE, filteredMatrixRows.length)} of{' '}
                {filteredMatrixRows.length} matching accounts · Edit status, cadence, or delivery inline.
              </span>
              <span className="font-mono tabular-nums">
                Total Portfolio: {allMatrixRows.length} accounts · Page {safeMatrixPage}/{totalMatrixPages}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-3 w-8">Pick</th>
                    <th className="px-3 py-3 font-semibold whitespace-nowrap">Borrower, ID &amp; Area</th>
                    <th className="px-3 py-3 font-semibold whitespace-nowrap">Follow-Up, SLA &amp; Cadence</th>
                    <th className="px-3 py-3 font-semibold whitespace-nowrap">IVR Call</th>
                    <th className="px-3 py-3 font-semibold whitespace-nowrap">SMS</th>
                    <th className="px-3 py-3 font-semibold whitespace-nowrap">WhatsApp</th>
                    <th className="px-3 py-3 font-semibold whitespace-nowrap">Email</th>
                    <th className="px-3 py-3 font-semibold whitespace-nowrap">Notice / Seizure</th>
                    <th className="px-3 py-3 font-semibold whitespace-nowrap">Capture</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedMatrixRows.map((row) => {
                    const checked = selectedRowKeys.has(row.key);
                    const notice = row.byChannel.Notice;

                    return (
                      <tr
                        key={row.key}
                        className={`align-top transition-colors ${
                          checked ? 'bg-blue-50/50' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="px-3 py-3">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleMatrixRow(row.key)}
                            aria-label={`Select ${row.accountNo}`}
                          />
                        </td>

                        <td className="px-3 py-3 min-w-[235px]">
                          <button
                            type="button"
                            onClick={() => openAccountDrawer(row.portfolioType, row.accountNo)}
                            className="font-semibold text-blue-700 hover:underline text-left"
                          >
                            {row.borrowerName}
                          </button>
                          <div className="font-mono tabular-nums text-[11px] text-slate-700 mt-0.5">
                            {row.accountNo} · Cust ID {row.customerId || 'N/A'} · {row.portfolioType}
                          </div>
                          <div className="font-mono tabular-nums text-[11px] text-slate-600">
                            {row.portfolioType === 'NPA'
                              ? `Book ${formatINR(row.classificationAmount, true)} | Notice ${formatINR(row.amount, true)}`
                              : `Overdue ${formatINR(row.amount, true)}`}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5 truncate max-w-[230px]">
                            {row.villageArea} · {row.sector} · {row.phone || 'No Phone'}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] mt-1">
                            {row.lastTouchpointIso ? (
                              <span
                                className={`font-mono ${
                                  (row.daysSinceLastTouch ?? 0) > 14
                                    ? 'text-amber-700 font-medium'
                                    : 'text-slate-500'
                                }`}
                              >
                                Last: {formatDateDdMmYyyy(row.lastTouchpointIso.slice(0, 10))} ({row.daysSinceLastTouch}d ago)
                              </span>
                            ) : (
                              <span className="text-red-600 font-medium">No follow-up yet</span>
                            )}
                            {row.assignedOwnerLabel && (
                              <span className="text-blue-700 font-medium truncate max-w-[160px]">
                                · {row.assignedOwnerLabel}
                              </span>
                            )}
                          </div>
                          {(row.presentStatus && row.presentStatus !== 'Active_Recoverable') ||
                          row.otsBalanceAmount > 0 ? (
                            <div className="text-[10px] text-slate-700 mt-0.5">
                              {row.presentStatus && row.presentStatus !== 'Active_Recoverable'
                                ? `Status: ${PRESENT_STATUS_LABELS[row.presentStatus]}`
                                : ''}
                              {row.otsBalanceAmount > 0
                                ? `${row.presentStatus && row.presentStatus !== 'Active_Recoverable' ? ' · ' : ''}OTS Bal: ${formatINR(row.otsBalanceAmount, true)}`
                                : ''}
                            </div>
                          ) : null}
                        </td>

                        <td className="px-3 py-3 min-w-[178px] space-y-1.5">
                          <select
                            value={row.casework.followUpStatus}
                            onChange={(e) =>
                              saveCasework({
                                ...row.casework,
                                followUpStatus: e.target.value as FollowUpStatus,
                              })
                            }
                            aria-label={`Follow-up status for ${row.accountNo}`}
                            className="w-full px-2 py-1 text-[11px] font-medium border border-slate-200 rounded bg-white text-slate-800"
                          >
                            {FOLLOWUP_STATUS_OPTIONS.map((st) => (
                              <option key={st} value={st}>
                                {st.replace(/_/g, ' ')}
                              </option>
                            ))}
                          </select>
                          <div className="grid grid-cols-2 gap-1">
                            <input
                              type="date"
                              value={row.casework.nextFollowUpDate}
                              onChange={(e) =>
                                saveCasework({
                                  ...row.casework,
                                  nextFollowUpDate: e.target.value,
                                })
                              }
                              aria-label={`Next follow-up date for ${row.accountNo}`}
                              className="w-full px-1.5 py-1 text-[10px] font-mono border border-slate-200 rounded bg-white text-slate-700"
                            />
                            <select
                              value={row.casework.autoCadence || 'None'}
                              onChange={(e) =>
                                saveCasework({
                                  ...row.casework,
                                  autoCadence: e.target.value as AutoCadence,
                                })
                              }
                              aria-label={`Auto cadence for ${row.accountNo}`}
                              className="w-full px-1.5 py-1 text-[10px] border border-slate-200 rounded bg-white text-slate-700"
                            >
                              {CADENCE_OPTIONS.map((cad) => (
                                <option key={cad} value={cad}>
                                  {cad === 'None' ? 'Manual' : cad}
                                </option>
                              ))}
                            </select>
                          </div>
                          {row.casework.ptpAmount > 0 && (
                            <div className="text-[10px] font-mono text-emerald-700">
                              PTP {formatINR(row.casework.ptpAmount, true)} · {row.casework.ptpDate || 'TBD'}
                            </div>
                          )}
                        </td>

                        {(['IVR', 'SMS', 'WhatsApp', 'Email'] as const).map((ch) => {
                          const slot = row.byChannel[ch];
                          const latest = slot.latest;
                          return (
                            <td key={ch} className="px-3 py-3 min-w-[132px]">
                              {latest ? (
                                <div className="space-y-1">
                                  <select
                                    value={latest.deliveryStatus}
                                    onChange={(e) =>
                                      updateOutreachLog(latest.id, {
                                        deliveryStatus: e.target.value as DeliveryStatus,
                                      })
                                    }
                                    aria-label={`${ch} status for ${row.accountNo}`}
                                    className={`w-full px-1.5 py-1 text-[11px] font-medium border rounded bg-white ${statusTextColor(
                                      latest.deliveryStatus
                                    )}`}
                                  >
                                    {DELIVERY_STATUS_OPTIONS.map((ds) => (
                                      <option key={ds} value={ds}>
                                        {ds}
                                      </option>
                                    ))}
                                  </select>
                                  <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-500">
                                    <span>
                                      {slot.count}x · {latest.sentAtIso.slice(5, 10)}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => openCaptureModal(row, ch)}
                                      className="text-blue-700 hover:underline font-sans font-medium"
                                    >
                                      + Add
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleQuickChannelLog(row, ch)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 border border-dashed border-slate-300 rounded hover:border-blue-400 hover:text-blue-700 hover:bg-blue-50/40 whitespace-nowrap"
                                >
                                  <Plus className="w-3 h-3" />
                                  Log {ch}
                                </button>
                              )}
                            </td>
                          );
                        })}

                        {/* Notice / Seizure Column */}
                        <td className="px-3 py-3 min-w-[160px]">
                          {notice.latest ? (
                            <div className="space-y-1">
                              <div className="text-[11px] font-semibold text-slate-800 truncate max-w-[155px]">
                                {notice.latest.noticeType !== 'None'
                                  ? notice.latest.noticeType.replace(/_/g, ' ')
                                  : 'Formal Notice'}
                              </div>
                              <div className="flex items-center gap-1">
                                <select
                                  value={notice.latest.noticeStatus}
                                  onChange={(e) =>
                                    updateOutreachLog(notice.latest!.id, {
                                      noticeStatus: e.target.value as NoticeLifecycleStatus,
                                    })
                                  }
                                  aria-label={`Notice status for ${row.accountNo}`}
                                  className="flex-1 min-w-0 px-1.5 py-1 text-[10px] border border-slate-200 rounded bg-white"
                                >
                                  <option value="Drafted">Drafted</option>
                                  <option value="Printed">Printed</option>
                                  <option value="Dispatched">Dispatched</option>
                                  <option value="Served">Served</option>
                                  <option value="Acknowledged">Acknowledged</option>
                                  <option value="Executed">Executed</option>
                                  <option value="Expired">Expired</option>
                                </select>
                                <button
                                  type="button"
                                  onClick={() => setPrintTarget(notice.latest!)}
                                  className="p-1 text-slate-700 border border-slate-200 rounded hover:bg-slate-100"
                                  title="Print Notice"
                                  aria-label={`Print notice for ${row.accountNo}`}
                                >
                                  <Printer className="w-3 h-3" />
                                </button>
                              </div>
                              <div className="flex items-center justify-between text-[10px] font-mono text-slate-500">
                                <span>
                                  {notice.count}x · {notice.latest.sentAtIso.slice(5, 10)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => openCaptureModal(row, 'Notice')}
                                  className="text-blue-700 hover:underline font-sans font-medium"
                                >
                                  + Notice
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openCaptureModal(row, 'Notice')}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 border border-dashed border-slate-300 rounded hover:border-blue-400 hover:text-blue-700 hover:bg-blue-50/40 whitespace-nowrap"
                            >
                              <Plus className="w-3 h-3" />
                              Issue Notice
                            </button>
                          )}
                        </td>

                        <td className="px-3 py-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openCaptureModal(row)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            Capture
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {totalMatrixPages > 1 && (
              <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                <span>
                  Page {safeMatrixPage} of {totalMatrixPages} ({filteredMatrixRows.length} accounts)
                </span>
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safeMatrixPage <= 1}
                    onClick={() => setMatrixPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={safeMatrixPage >= totalMatrixPages}
                    onClick={() => setMatrixPage((p) => Math.min(totalMatrixPages, p + 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-40"
                  >
                    Next
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* View 2: Norm SLA Priority Queue */}
      {viewTab === 'sla_queue' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-slate-600">
              {slaQueue.length} active accounts ordered by Recovery Action Norm Priority &amp; Follow-Up SLA Deadline.
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={villageFilter}
                onChange={(e) => {
                  setVillageFilter(e.target.value);
                  setSlaPage(1);
                }}
                aria-label="Filter SLA queue by village or area"
                className="px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-lg max-w-[180px]"
              >
                <option value="ALL">All Villages / Areas</option>
                {availableVillages.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setSlaPage(1);
                  }}
                  placeholder="Search account, Cust ID, village, norm..."
                  className="pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                />
              </div>
              <button
                type="button"
                onClick={() =>
                  applyNormsToAccounts(
                    slaQueue.slice(0, 50).map((item) => ({
                      portfolioType: item.portfolioType,
                      accountNo: item.accountNo,
                      borrowerName: item.borrowerName,
                    }))
                  )
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap"
              >
                <CalendarClock className="w-3.5 h-3.5" />
                Sync Top 50 Follow-Up Schedules
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Priority &amp; Norm</th>
                    <th className="px-4 py-3 font-semibold">Borrower, ID &amp; Area</th>
                    <th className="px-4 py-3 font-semibold text-right">Exposure / Overdue</th>
                    <th className="px-4 py-3 font-semibold">Follow-Up &amp; Notice SLA</th>
                    <th className="px-4 py-3 font-semibold">Assignment Escalation</th>
                    <th className="px-4 py-3 font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedSlaQueue.map((item) => {
                    const { evalRes } = item;
                    return (
                      <tr
                        key={`${item.portfolioType}_${item.accountNo}`}
                        onClick={() => openAccountDrawer(item.portfolioType, item.accountNo)}
                        className="hover:bg-slate-50 cursor-pointer align-top"
                      >
                        <td className="px-4 py-3 min-w-[210px]">
                          <div
                            className={`font-semibold ${
                              evalRes.norm.priorityLevel === 'P1_Critical'
                                ? 'text-red-700'
                                : evalRes.norm.priorityLevel === 'P2_High'
                                ? 'text-amber-700'
                                : 'text-slate-900'
                            }`}
                          >
                            {PRIORITY_LABELS[evalRes.norm.priorityLevel]} · {evalRes.norm.legalForum}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">{evalRes.norm.name}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">{item.borrowerName}</div>
                          <div className="font-mono text-slate-500">
                            {item.accountNo} · Cust {item.customerId || 'N/A'} · {item.portfolioType}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {item.villageArea} · {item.sector}
                            {item.lastTouchpointIso
                              ? ` · Last: ${item.daysSinceLastTouch}d ago`
                              : ' · Uncontacted'}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                          <div className="font-semibold text-slate-900">
                            {formatINR(item.classificationAmount)}
                          </div>
                          {item.portfolioType === 'NPA' && (
                            <div className="text-[11px] text-slate-500">
                              Notice: {formatINR(item.amount, true)}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums whitespace-nowrap">
                          <div
                            className={
                              evalRes.slaStatus === 'SLA_Overdue'
                                ? 'text-red-700 font-semibold'
                                : evalRes.slaStatus === 'Due_Soon'
                                ? 'text-amber-700 font-semibold'
                                : 'text-slate-700'
                            }
                          >
                            Follow-Up: {evalRes.targetFollowUpDate}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Notice ({evalRes.norm.recommendedNoticeType.replace(/_/g, ' ')}):{' '}
                            {evalRes.noticeDueDate}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums whitespace-nowrap">
                          <div
                            className={
                              evalRes.isAssigned ? 'text-emerald-700 font-medium' : 'text-slate-700'
                            }
                          >
                            {item.assignedOwnerLabel ||
                              (evalRes.isAssigned
                                ? 'Assigned'
                                : `Escalate by ${evalRes.assignmentDueDate}`)}
                          </div>
                          <div className="text-[11px] font-sans text-slate-500">
                            Role: {evalRes.norm.defaultAssigneeCategory.replace(/_/g, ' ')}
                          </div>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openCaptureModal(item);
                            }}
                            className="px-2.5 py-1 text-[11px] font-medium text-blue-700 border border-blue-200 rounded hover:bg-blue-50"
                          >
                            Capture Follow-Up
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {totalSlaPages > 1 && (
              <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                <span>
                  Page {safeSlaPage} of {totalSlaPages} ({slaQueue.length} accounts)
                </span>
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safeSlaPage <= 1}
                    onClick={() => setSlaPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={safeSlaPage >= totalSlaPages}
                    onClick={() => setSlaPage((p) => Math.min(totalSlaPages, p + 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-40"
                  >
                    Next
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* View 3: Chronological Outreach & Delivery Logs */}
      {viewTab === 'logs' && (
        <>
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg w-fit">
              {['ALL', 'Notice', 'Email', 'IVR', 'SMS', 'WhatsApp'].map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setChannelFilter(ch)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    channelFilter === ch
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {ch === 'ALL' ? 'All Channels' : ch}
                </button>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1 justify-end">
              <select
                value={noticeFilter}
                onChange={(e) => setNoticeFilter(e.target.value)}
                aria-label="Filter by Notice Category"
                className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
              >
                <option value="ALL">All Notice Categories</option>
                {NOTICE_CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <div className="relative max-w-xs w-full">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search borrower, account, agent..."
                  className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                />
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-semibold whitespace-nowrap">Sent Date &amp; Channel</th>
                    <th className="px-4 py-3 font-semibold whitespace-nowrap">Borrower &amp; Account</th>
                    <th className="px-4 py-3 font-semibold whitespace-nowrap">Subject / Notice Type</th>
                    <th className="px-4 py-3 font-semibold whitespace-nowrap">Assigned Seizure / Legal Agent</th>
                    <th className="px-4 py-3 font-semibold whitespace-nowrap">Delivery Status</th>
                    <th className="px-4 py-3 font-semibold whitespace-nowrap">Notice Lifecycle</th>
                    <th className="px-4 py-3 font-semibold whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredLogs.map((l) => (
                    <tr key={l.id} className="hover:bg-slate-50 align-top">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-semibold text-slate-900">
                          {l.channel} {l.isAutoFollowUp ? `· Auto (${l.cadenceFrequency})` : ''}
                        </div>
                        <div className="font-mono tabular-nums text-[11px] text-slate-500 mt-0.5">
                          {l.sentAtIso.slice(0, 16).replace('T', ' ')}
                        </div>
                      </td>

                      <td className="px-4 py-3 min-w-[180px]">
                        <button
                          type="button"
                          onClick={() => openAccountDrawer(l.portfolioType, l.accountNo)}
                          className="text-left font-semibold text-blue-700 hover:underline"
                        >
                          {l.borrowerName}
                        </button>
                        <div className="font-mono tabular-nums text-slate-500 mt-0.5">
                          {l.accountNo} · {l.portfolioType}
                        </div>
                      </td>

                      <td className="px-4 py-3 min-w-[220px]">
                        <div className="font-medium text-slate-900">{l.subject}</div>
                        {l.noticeType !== 'None' && (
                          <div className="text-[11px] font-semibold text-slate-600 mt-0.5">
                            {l.noticeType.replace(/_/g, ' ')}
                          </div>
                        )}
                        <div className="text-[11px] text-slate-500 mt-0.5 truncate max-w-[240px]">
                          {l.recipientContact}
                        </div>
                      </td>

                      <td className="px-4 py-3 min-w-[180px]">
                        {l.channel === 'Notice' ? (
                          <select
                            value={l.assignedAgentId}
                            onChange={(e) => {
                              const ag = empanelledPersons.find((p) => p.id === e.target.value);
                              updateOutreachLog(l.id, {
                                assignedAgentId: ag?.id ?? '',
                                assignedAgentName: ag?.name ?? '',
                              });
                            }}
                            className="w-full px-2 py-1 text-[11px] border border-slate-200 rounded bg-white"
                          >
                            <option value="">Branch Self</option>
                            {empanelledPersons.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>

                      <td className="px-4 py-3 whitespace-nowrap">
                        <select
                          value={l.deliveryStatus}
                          onChange={(e) =>
                            updateOutreachLog(l.id, {
                              deliveryStatus: e.target.value as DeliveryStatus,
                            })
                          }
                          className={`px-2 py-1 text-[11px] font-medium border rounded bg-white ${statusTextColor(
                            l.deliveryStatus
                          )}`}
                        >
                          {DELIVERY_STATUS_OPTIONS.map((ds) => (
                            <option key={ds} value={ds}>
                              {ds}
                            </option>
                          ))}
                        </select>
                      </td>

                      <td className="px-4 py-3 whitespace-nowrap">
                        {l.channel === 'Notice' || l.noticeType !== 'None' ? (
                          <select
                            value={l.noticeStatus}
                            onChange={(e) =>
                              updateOutreachLog(l.id, {
                                noticeStatus: e.target.value as NoticeLifecycleStatus,
                              })
                            }
                            className="px-2 py-1 text-[11px] border border-slate-200 rounded bg-white"
                          >
                            <option value="Drafted">Drafted</option>
                            <option value="Printed">Printed</option>
                            <option value="Dispatched">Dispatched</option>
                            <option value="Served">Served</option>
                            <option value="Acknowledged">Acknowledged</option>
                            <option value="Executed">Executed</option>
                            <option value="Expired">Expired</option>
                          </select>
                        ) : (
                          <span className="text-slate-400">N/A</span>
                        )}
                      </td>

                      <td className="px-4 py-3 whitespace-nowrap">
                        {(l.channel === 'Notice' || l.noticeType !== 'None') && (
                          <button
                            type="button"
                            onClick={() => setPrintTarget(l)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-800 border border-slate-200 rounded hover:bg-slate-100"
                          >
                            <Printer className="w-3 h-3" />
                            Print
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Multi-Channel Follow-Up Capture Modal */}
      {captureTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 no-print"
          role="dialog"
          aria-modal="true"
          aria-label="Capture Multi-Channel Follow-Up"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-2xl max-h-[92vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 sticky top-0 bg-white z-10">
              <div>
                <div className="text-[11px] font-medium text-slate-500">
                  w.r.t. {captureTarget.portfolioType} Loan A/c {captureTarget.accountNo} · Cust ID{' '}
                  {captureTarget.customerId || 'N/A'} · {captureTarget.villageArea}
                </div>
                <h2 className="text-base font-bold text-slate-900 mt-0.5">
                  Capture Multi-Channel Follow-Up · {captureTarget.borrowerName}
                </h2>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {captureTarget.portfolioType === 'NPA'
                    ? `Contractual Claim ${formatINR(captureTarget.amount)} (Book ${formatINR(captureTarget.classificationAmount)})`
                    : `Overdue ${formatINR(captureTarget.amount)}`}
                  {captureTarget.assignedOwnerLabel ? ` · Owner: ${captureTarget.assignedOwnerLabel}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCaptureTarget(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100"
                aria-label="Close capture modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitCapture} className="p-6 space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-2">
                  Quick Disposition Presets
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ['PTP', 'PTP Obtained'],
                      ['OTS_TIME', 'Requested Time / OTS'],
                      ['RNR', 'RNR / Switched Off'],
                      ['WRONG_NO', 'Wrong No. / Trace Needed'],
                      ['PAID', 'Paid / Regularized'],
                      ['ESCALATE', 'Escalate Legal / Seizure'],
                    ] as const
                  ).map(([presetKey, label]) => (
                    <button
                      key={presetKey}
                      type="button"
                      onClick={() => applyQuickDisposition(presetKey)}
                      className="px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-medium transition-colors"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-2">
                  Channels Used in Follow-Up
                </label>
                <div className="flex flex-wrap gap-2">
                  {CHANNELS.map((ch) => {
                    const active = capChannels.has(ch);
                    return (
                      <button
                        key={ch}
                        type="button"
                        onClick={() => toggleCaptureChannel(ch)}
                        className={`px-3 py-1.5 rounded-lg border font-medium transition-colors ${
                          active
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {ch}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Delivery Outcome</label>
                  <select
                    value={capDeliveryStatus}
                    onChange={(e) => setCapDeliveryStatus(e.target.value as DeliveryStatus)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {DELIVERY_STATUS_OPTIONS.map((ds) => (
                      <option key={ds} value={ds}>
                        {ds}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Follow-Up Status</label>
                  <select
                    value={capFollowUpStatus}
                    onChange={(e) => setCapFollowUpStatus(e.target.value as FollowUpStatus)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {FOLLOWUP_STATUS_OPTIONS.map((st) => (
                      <option key={st} value={st}>
                        {st.replace(/_/g, ' ')}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Auto-Followup Cadence
                  </label>
                  <select
                    value={capAutoCadence}
                    onChange={(e) => setCapAutoCadence(e.target.value as AutoCadence)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {CADENCE_OPTIONS.map((cad) => (
                      <option key={cad} value={cad}>
                        {cad === 'None' ? 'Manual Only (No Auto-Sweep)' : `${cad} Auto-Followup`}
                      </option>
                    ))}
                  </select>
                </div>

                {captureTarget.portfolioType === 'NPA' && (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      NPA Present Status
                    </label>
                    <select
                      value={capPresentStatus}
                      onChange={(e) => setCapPresentStatus(e.target.value as AccountPresentStatus)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                    >
                      {PRESENT_STATUS_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Phone / WhatsApp Contact</label>
                  <input
                    type="text"
                    value={capPhone}
                    onChange={(e) => setCapPhone(e.target.value)}
                    placeholder="Borrower mobile number"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Email Address</label>
                  <input
                    type="email"
                    value={capEmail}
                    onChange={(e) => setCapEmail(e.target.value)}
                    placeholder="Borrower email"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Next Follow-Up SLA Date</label>
                  <input
                    type="date"
                    value={capNextFollowUpDate}
                    onChange={(e) => setCapNextFollowUpDate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">PTP Date</label>
                    <input
                      type="date"
                      value={capPtpDate}
                      onChange={(e) => setCapPtpDate(e.target.value)}
                      className="w-full px-2.5 py-2 border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">PTP Amount (INR)</label>
                    <input
                      type="number"
                      min={0}
                      value={capPtpAmount}
                      onChange={(e) => setCapPtpAmount(Number(e.target.value))}
                      className="w-full px-2.5 py-2 border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                </div>

                {capChannels.has('Notice') && (
                  <>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Notice Category</label>
                      <select
                        value={capNoticeType}
                        onChange={(e) => setCapNoticeType(e.target.value as NoticeType)}
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                      >
                        {NOTICE_CATEGORY_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Notice Serving Agent / Advocate
                      </label>
                      <select
                        value={capAgentId}
                        onChange={(e) => setCapAgentId(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                      >
                        <option value="">Branch Recovery Cell (Self)</option>
                        {empanelledPersons.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.category.replace(/_/g, ' ')})
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Borrower Response / Commitment Summary
                </label>
                <textarea
                  rows={3}
                  value={capNotes}
                  onChange={(e) => setCapNotes(e.target.value)}
                  placeholder="Record IVR/call outcome, WhatsApp confirmation, borrower commitment, or recovery remarks..."
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setCaptureTarget(null)}
                  className="px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={capSubmitting || capChannels.size === 0}
                  className="px-5 py-2 bg-blue-700 text-white rounded-lg hover:bg-blue-800 disabled:opacity-50 font-medium"
                >
                  {capSubmitting ? 'Saving...' : 'Save Follow-Up & Channel Logs'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {printTarget && (
        <PrintableNoticeModal
          notice={printTarget}
          onClose={() => setPrintTarget(null)}
          onMarkPrinted={(id) =>
            updateOutreachLog(id, { noticeStatus: 'Printed', deliveryStatus: 'Sent' })
          }
        />
      )}
    </div>
  );
}
