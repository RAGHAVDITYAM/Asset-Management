import React, { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  Loader2,
  Mail,
  MessageSquare,
  PhoneCall,
  Printer,
  Save,
  Send,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useRecovery } from '../context/RecoveryContext';
import { extractVillageArea, formatDateDdMmYyyy, formatINR } from '../lib/csvParser';
import {
  addDaysIso,
  BRANCH_REFERENCE_DATE_ISO,
  evaluateAccountNorm,
  PRIORITY_LABELS,
} from '../lib/recoveryNorms';
import {
  createEmptyRepaymentDetails,
  isOtsRepaymentStatus,
  PRESENT_STATUS_OPTIONS,
  REPAYMENT_STATUS_OPTIONS,
} from '../lib/statusLabels';
import {
  AccountCasework,
  AccountPresentStatus,
  AutoCadence,
  FollowUpStatus,
  NoticeType,
  OutreachChannel,
  OutreachLog,
  RepaymentOtsDetails,
  RepaymentStatus,
} from '../types/recovery';
import { PrintableNoticeModal } from './PrintableNoticeModal';

type DrawerTab = 'strategy' | 'status_ots' | 'outreach' | 'notices' | 'suit' | 'cgtmse';

const NOTICE_LABELS: Record<NoticeType, string> = {
  None: 'None',
  Recall_Notice: 'Recall / Overdue Demand Notice',
  Legal_Notice: 'Advocate Legal Demand Notice',
  SARFAESI_13_2: 'SARFAESI Sec 13(2) Statutory Notice',
  Seizure_Notice_13_4: 'Seizure & Possession Notice (Sec 13(4) / Hypothecation)',
  Lok_Adalat: 'Permanent Lok Adalat Conciliation Notice',
  Revenue_Recovery: 'Revenue Recovery Proceedings Notice',
  Civil_Suit_Intimation: 'Civil / Commercial Court Pre-Suit Notice',
};

export function CaseDrawerModal() {
  const {
    selectedAccountRef,
    closeAccountDrawer,
    npaAccounts,
    smaAccounts,
    getCasework,
    saveCasework,
    logOutreach,
    updateOutreachLog,
    outreachLogs,
    empanelledPersons,
    assignmentCharges,
    upsertAssignmentCharge,
    recoveryNorms,
    npaDataDate,
    smaDataDate,
    notify,
  } = useRecovery();

  const [tab, setTab] = useState<DrawerTab>('strategy');
  const [draftCw, setDraftCw] = useState<AccountCasework | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  // Quick Outreach tab state
  const [outChannel, setOutChannel] = useState<OutreachChannel>('SMS');
  const [outSubject, setOutSubject] = useState('');
  const [outBody, setOutBody] = useState('');
  const [outSending, setOutSending] = useState(false);

  // Notice & Seizure tab state
  const [noticeType, setNoticeType] = useState<NoticeType>('Seizure_Notice_13_4');
  const [noticeAgentId, setNoticeAgentId] = useState('');
  const [noticeSubject, setNoticeSubject] = useState('');
  const [noticeBody, setNoticeBody] = useState('');
  const [noticeDraftLoading, setNoticeDraftLoading] = useState(false);
  const [printNotice, setPrintNotice] = useState<OutreachLog | null>(null);

  const npaAcct = useMemo(
    () =>
      selectedAccountRef?.portfolioType === 'NPA'
        ? npaAccounts.find((a) => a.accountNo === selectedAccountRef.accountNo) ?? null
        : null,
    [selectedAccountRef, npaAccounts]
  );

  const smaAcct = useMemo(
    () =>
      selectedAccountRef?.portfolioType === 'SMA'
        ? smaAccounts.find((a) => a.accountNo === selectedAccountRef.accountNo) ?? null
        : null,
    [selectedAccountRef, smaAccounts]
  );

  const activeAccount = npaAcct ?? smaAcct;

  useEffect(() => {
    if (!selectedAccountRef || !activeAccount) {
      setDraftCw(null);
      return;
    }
    const base = getCasework(
      selectedAccountRef.portfolioType,
      selectedAccountRef.accountNo,
      activeAccount.borrowerName
    );
    const cloned: AccountCasework = JSON.parse(JSON.stringify(base));
    if (!cloned.presentStatus) cloned.presentStatus = 'Active_Recoverable';
    if (cloned.presentStatusNotes === undefined) cloned.presentStatusNotes = '';
    if (!cloned.repaymentDetails) cloned.repaymentDetails = createEmptyRepaymentDetails();
    setDraftCw(cloned);
    setTab('strategy');
    setAiError(null);

    const amount = npaAcct ? npaAcct.contractualLiability : smaAcct ? smaAcct.overdueAmount : 0;
    const dataAsOnLabel = formatDateDdMmYyyy(
      selectedAccountRef.portfolioType === 'NPA' ? npaDataDate : smaDataDate
    );
    const basisSummary = npaAcct
      ? `Book Liability ${formatINR(npaAcct.bookLiability)} | Contractual Liability (Notice Basis) ${formatINR(npaAcct.contractualLiability)}`
      : `Total Liability ${formatINR(smaAcct?.liability ?? 0)} | Overdue Claim Dues ${formatINR(amount)}`;

    setOutSubject(`Recovery Reminder w.r.t. Loan A/c ${activeAccount.accountNo} (${selectedAccountRef.portfolioType})`);
    setOutBody(
      `Dear ${activeAccount.borrowerName}, w.r.t. your ${selectedAccountRef.portfolioType} loan A/c ${activeAccount.accountNo} (Data As On ${dataAsOnLabel}), recoverable dues stand at ${formatINR(amount)}. Kindly remit payment or contact Saundatti Branch [00691] immediately.`
    );

    setNoticeSubject(`${NOTICE_LABELS['Seizure_Notice_13_4']} — w.r.t. Loan A/c ${activeAccount.accountNo}`);
    setNoticeBody(
      `To:\n${activeAccount.borrowerName}\n${activeAccount.address}\n\nSub: ${NOTICE_LABELS['Seizure_Notice_13_4']} w.r.t. Loan A/c ${activeAccount.accountNo} (${activeAccount.product})\nRef: Data As On ${dataAsOnLabel} · ${basisSummary}\n\nTake notice that w.r.t. your credit facility A/c ${activeAccount.accountNo}, the account remains overdue with ${npaAcct ? 'Contractual Liability' : 'Overdue Claim Dues'} of ${formatINR(amount)} as on ${dataAsOnLabel}. You are hereby directed to regularize or settle the dues within 10 days from receipt of this notice, failing which the authorised Seizure / Legal Representative shall proceed with possession and recovery proceedings in accordance with law.`
    );
    setNoticeAgentId(base.seizureTracking.assignedAgentId || '');
  }, [selectedAccountRef, activeAccount, getCasework, npaAcct, smaAcct, npaDataDate, smaDataDate]);

  const accountLogs = useMemo(() => {
    if (!selectedAccountRef) return [];
    return outreachLogs.filter((l) => l.accountNo === selectedAccountRef.accountNo);
  }, [outreachLogs, selectedAccountRef]);

  const advocatesList = useMemo(
    () =>
      empanelledPersons.filter((p) =>
        ['Advocate', 'DRT_Advocate', 'High_Court_Advocate'].includes(p.category)
      ),
    [empanelledPersons]
  );

  const seizureAgentsList = useMemo(
    () => empanelledPersons.filter((p) => p.category === 'Recovery_Seizure_Agent'),
    [empanelledPersons]
  );

  if (!selectedAccountRef || !activeAccount || !draftCw) return null;

  const normEval = evaluateAccountNorm(
    selectedAccountRef.portfolioType,
    activeAccount,
    draftCw,
    assignmentCharges,
    recoveryNorms
  );

  function handleApplyNormSchedule() {
    if (!draftCw) return;
    const freshFollowUpDate = addDaysIso(BRANCH_REFERENCE_DATE_ISO, normEval.norm.firstFollowUpSlaDays);
    setDraftCw({
      ...draftCw,
      nextFollowUpDate: freshFollowUpDate,
      autoCadence: normEval.norm.recurringCadence,
      autoChannels:
        draftCw.autoChannels.length > 0 ? draftCw.autoChannels : ['IVR', 'SMS', 'WhatsApp'],
    });
    if (normEval.norm.recommendedNoticeType !== 'None') {
      setNoticeType(normEval.norm.recommendedNoticeType);
    }
    notify(
      `Applied ${normEval.norm.name} · Next follow-up ${freshFollowUpDate} (${normEval.norm.recurringCadence})`,
      'success'
    );
  }

  const effectivePhone =
    draftCw.contactPhoneOverride ||
    (smaAcct ? smaAcct.phoneNo : npaAcct?.contactNumber || '');
  const effectiveEmail =
    draftCw.contactEmailOverride ||
    (smaAcct ? smaAcct.email : npaAcct?.email || '');

  const activeSuitCharge = assignmentCharges.find(
    (c) =>
      c.accountNo === activeAccount.accountNo &&
      c.taskType === 'Suit_Filing' &&
      c.workStatus !== 'Closed'
  );
  const activeSeizureCharge = assignmentCharges.find(
    (c) =>
      c.accountNo === activeAccount.accountNo &&
      c.taskType === 'Seizure_Execution' &&
      c.workStatus !== 'Closed'
  );

  async function handleSaveCasework() {
    if (!draftCw || !activeAccount) return;

    if (
      draftCw.suitFile.advocateId &&
      activeSuitCharge &&
      activeSuitCharge.personId !== draftCw.suitFile.advocateId
    ) {
      notify(
        `Suit Filing is already assigned to ${activeSuitCharge.personName}. Close that assignment first before reassigning.`,
        'error'
      );
      return;
    }

    if (
      draftCw.seizureTracking.assignedAgentId &&
      activeSeizureCharge &&
      activeSeizureCharge.personId !== draftCw.seizureTracking.assignedAgentId
    ) {
      notify(
        `Seizure Execution is already assigned to ${activeSeizureCharge.personName}. Close that assignment first before reassigning.`,
        'error'
      );
      return;
    }

    await saveCasework(draftCw);

    // Dynamically sync Suit Advocate assignment to Empanelled Charge Ledger
    if (draftCw.suitFile.advocateId) {
      const adv = empanelledPersons.find((p) => p.id === draftCw.suitFile.advocateId);
      if (adv) {
        const suitChgId = activeSuitCharge?.id || `chg_${activeAccount.accountNo}_suit`;
        const existingSuitChg = assignmentCharges.find((c) => c.id === suitChgId);
        await upsertAssignmentCharge({
          id: suitChgId,
          personId: adv.id,
          personName: adv.name,
          personCategory: adv.category,
          accountNo: activeAccount.accountNo,
          borrowerName: activeAccount.borrowerName,
          taskType: 'Suit_Filing',
          prescribedFee: draftCw.suitFile.advocateFeePrescribed || adv.suitOrSeizureCharge,
          additionalCharges:
            (draftCw.suitFile.courtFeePrescribed || 0) + (draftCw.suitFile.otherSuitCharges || 0),
          paidAmount: (draftCw.suitFile.advocateFeePaid || 0) + (draftCw.suitFile.courtFeePaid || 0),
          incentiveAmount: existingSuitChg?.incentiveAmount ?? adv.incentiveFlatBonus,
          paymentStatus: existingSuitChg?.paymentStatus ?? 'Unpaid',
          workStatus:
            existingSuitChg?.workStatus ?? (draftCw.suitFile.suitFiled ? 'In_Progress' : 'Assigned'),
          assignedDateIso:
            draftCw.suitFile.suitFilingDate ||
            existingSuitChg?.assignedDateIso ||
            new Date().toISOString().slice(0, 10),
          notes: `${draftCw.suitFile.filingCourt || 'Court'} · ${draftCw.suitFile.caseNumber || 'Suit Charges'}`,
          ownerUid: draftCw.ownerUid,
        });
      }
    }

    // Dynamically sync Seizure Agent assignment to Empanelled Charge Ledger
    if (draftCw.seizureTracking.assignedAgentId) {
      const ag = empanelledPersons.find((p) => p.id === draftCw.seizureTracking.assignedAgentId);
      if (ag) {
        const szChgId = activeSeizureCharge?.id || `chg_${activeAccount.accountNo}_seizure`;
        const existingSzChg = assignmentCharges.find((c) => c.id === szChgId);
        await upsertAssignmentCharge({
          id: szChgId,
          personId: ag.id,
          personName: ag.name,
          personCategory: ag.category,
          accountNo: activeAccount.accountNo,
          borrowerName: activeAccount.borrowerName,
          taskType: 'Seizure_Execution',
          prescribedFee:
            draftCw.seizureTracking.agentFeePrescribed || ag.suitOrSeizureCharge || ag.prescribedBaseFee,
          additionalCharges: existingSzChg?.additionalCharges ?? 0,
          paidAmount: draftCw.seizureTracking.agentFeePaid || 0,
          incentiveAmount: existingSzChg?.incentiveAmount ?? ag.incentiveFlatBonus,
          paymentStatus: existingSzChg?.paymentStatus ?? 'Unpaid',
          workStatus:
            existingSzChg?.workStatus ??
            (draftCw.seizureTracking.seizureStatus === 'Asset Seized' ? 'Completed' : 'In_Progress'),
          assignedDateIso:
            draftCw.seizureTracking.seizureDate ||
            existingSzChg?.assignedDateIso ||
            new Date().toISOString().slice(0, 10),
          notes: draftCw.seizureTracking.seizureRemarks || draftCw.seizureTracking.assetDetails || 'Seizure Execution',
          ownerUid: draftCw.ownerUid,
        });
      }
    }
  }

  async function handleRunAiStrategy() {
    if (!draftCw || !activeAccount || !selectedAccountRef) return;
    setAiLoading(true);
    setAiError(null);
    try {
      const res = await fetch('/api/ai/recommend-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          portfolioType: selectedAccountRef.portfolioType,
          account: activeAccount,
          casework: draftCw,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'AI recommendation failed.');

      const updated: AccountCasework = {
        ...draftCw,
        aiRecommendation: {
          recommendedAction: data.recommendedAction,
          legalForum: data.legalForum,
          priorityTier: data.priorityTier,
          priorityScore: Number(data.priorityScore ?? 75),
          rationale: data.rationale,
          actionSteps: Array.isArray(data.actionSteps) ? data.actionSteps : [],
          draftSms: data.draftSms,
          draftWhatsapp: data.draftWhatsapp,
          draftIvrScript: data.draftIvrScript,
          draftEmailSubject: data.draftEmailSubject,
          draftEmailBody: data.draftEmailBody,
          generatedAt: new Date().toISOString(),
        },
      };
      setDraftCw(updated);
      await saveCasework(updated);
      if (data.draftEmailSubject) setOutSubject(data.draftEmailSubject);
      if (data.draftSms) setOutBody(data.draftSms);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to reach Gemini AI service.');
    } finally {
      setAiLoading(false);
    }
  }

  async function handleDispatchOutreach(openMailClient = false) {
    if (!draftCw || !selectedAccountRef || !activeAccount) return;
    setOutSending(true);
    try {
      const recipient =
        outChannel === 'Email'
          ? effectiveEmail || 'No email recorded'
          : effectivePhone || 'No phone recorded';
      const isMasked = recipient.includes('XXX') || recipient.startsWith('No ');

      const entry = await logOutreach({
        accountNo: activeAccount.accountNo,
        portfolioType: selectedAccountRef.portfolioType,
        borrowerName: activeAccount.borrowerName,
        channel: outChannel,
        noticeType: 'None',
        recipientContact: recipient,
        subject: outSubject || `${outChannel} Follow-Up`,
        messageBody: outBody,
        deliveryStatus: isMasked ? 'Failed' : 'Delivered',
        noticeStatus: 'Not_Applicable',
        assignedAgentId: '',
        assignedAgentName: '',
        isAutoFollowUp: false,
        cadenceFrequency: 'None',
        sentAtIso: new Date().toISOString(),
        deliveryNote: isMasked
          ? 'Contact masked/missing; please update contact override above.'
          : `${outChannel} dispatched & delivery notification logged`,
      });

      if (openMailClient && outChannel === 'Email' && effectiveEmail && !effectiveEmail.includes('XXX')) {
        const mailto = `mailto:${encodeURIComponent(effectiveEmail)}?subject=${encodeURIComponent(
          outSubject
        )}&body=${encodeURIComponent(outBody)}`;
        window.location.href = mailto;
      }

      notify(`${outChannel} dispatch recorded (${entry.deliveryStatus}).`, 'success');
    } finally {
      setOutSending(false);
    }
  }

  async function handleAiDraftNotice() {
    if (!selectedAccountRef || !activeAccount) return;
    setNoticeDraftLoading(true);
    try {
      const assignedPerson = empanelledPersons.find((p) => p.id === noticeAgentId);
      const res = await fetch('/api/ai/draft-notice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          portfolioType: selectedAccountRef.portfolioType,
          account: activeAccount,
          noticeType,
          assignedAgentName: assignedPerson?.name ?? '',
          filingCourt: draftCw?.suitFile.filingCourt ?? '',
          dataAsOnDate: formatDateDdMmYyyy(
            selectedAccountRef.portfolioType === 'NPA' ? npaDataDate : smaDataDate
          ),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Notice drafting failed.');
      setNoticeSubject(data.subject || NOTICE_LABELS[noticeType]);
      setNoticeBody(data.body || '');
      notify('AI drafted formal notice ready for review & print.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to draft notice.', 'error');
    } finally {
      setNoticeDraftLoading(false);
    }
  }

  async function handleGenerateAndSaveNotice(openPrint: boolean) {
    if (!draftCw || !selectedAccountRef || !activeAccount) return;
    const assignedPerson = empanelledPersons.find((p) => p.id === noticeAgentId);
    if (
      noticeType === 'Seizure_Notice_13_4' &&
      assignedPerson &&
      activeSeizureCharge &&
      activeSeizureCharge.personId !== assignedPerson.id
    ) {
      notify(
        `Seizure Execution for A/c ${activeAccount.accountNo} is already assigned to ${activeSeizureCharge.personName}. Assign this notice to them or close the active assignment first.`,
        'error'
      );
      return;
    }

    const recipient = activeAccount.address || effectivePhone || 'Branch Registered Address';

    const createdLog = await logOutreach({
      accountNo: activeAccount.accountNo,
      portfolioType: selectedAccountRef.portfolioType,
      borrowerName: activeAccount.borrowerName,
      channel: 'Notice',
      noticeType,
      recipientContact: recipient,
      subject: noticeSubject || NOTICE_LABELS[noticeType],
      messageBody: noticeBody,
      deliveryStatus: openPrint ? 'Sent' : 'Queued',
      noticeStatus: openPrint ? 'Printed' : 'Drafted',
      assignedAgentId: assignedPerson?.id ?? '',
      assignedAgentName: assignedPerson?.name ?? '',
      isAutoFollowUp: false,
      cadenceFrequency: 'None',
      sentAtIso: new Date().toISOString(),
      deliveryNote: assignedPerson
        ? `Assigned to ${assignedPerson.name} (${assignedPerson.empanelmentCode})`
        : 'Issued by Branch Recovery Cell',
    });

    // Update seizure tracking & create charge ledger entry if Seizure Notice + Agent assigned
    if (noticeType === 'Seizure_Notice_13_4' && assignedPerson) {
      const updatedCw: AccountCasework = {
        ...draftCw,
        followUpStatus: 'Seizure_Assigned',
        seizureTracking: {
          ...draftCw.seizureTracking,
          seizureStatus: 'Seizure Notice Issued',
          assignedAgentId: assignedPerson.id,
          assignedAgentName: assignedPerson.name,
          seizureNoticeId: createdLog.id,
          agentFeePrescribed:
            draftCw.seizureTracking.agentFeePrescribed || assignedPerson.suitOrSeizureCharge,
        },
      };
      setDraftCw(updatedCw);
      await saveCasework(updatedCw);

      await upsertAssignmentCharge({
        id: activeSeizureCharge?.id || `chg_${activeAccount.accountNo}_seizure`,
        personId: assignedPerson.id,
        personName: assignedPerson.name,
        personCategory: assignedPerson.category,
        accountNo: activeAccount.accountNo,
        borrowerName: activeAccount.borrowerName,
        taskType: 'Seizure_Execution',
        prescribedFee: assignedPerson.suitOrSeizureCharge || assignedPerson.prescribedBaseFee,
        additionalCharges: 0,
        paidAmount: updatedCw.seizureTracking.agentFeePaid || 0,
        incentiveAmount: assignedPerson.incentiveFlatBonus,
        paymentStatus: 'Unpaid',
        workStatus: 'Assigned',
        assignedDateIso: new Date().toISOString().slice(0, 10),
        notes: `Seizure Notice ${createdLog.id} assigned for A/c ${activeAccount.accountNo}`,
        ownerUid: draftCw.ownerUid,
      });
    }

    if (openPrint) {
      setPrintNotice(createdLog);
    }
    notify('Notice saved to Delivery & Seizure Registry.', 'success');
  }

  async function handleSyncAdvocateLedger() {
    if (!draftCw || !activeAccount) return;
    const adv = empanelledPersons.find((p) => p.id === draftCw.suitFile.advocateId);
    if (!adv) {
      notify('Select an empanelled advocate in Suit File first.', 'error');
      return;
    }
    if (activeSuitCharge && activeSuitCharge.personId !== adv.id) {
      notify(
        `Suit Filing is already assigned to ${activeSuitCharge.personName}. Close that assignment first before reassigning.`,
        'error'
      );
      return;
    }
    await upsertAssignmentCharge({
      id: activeSuitCharge?.id || `chg_${activeAccount.accountNo}_suit`,
      personId: adv.id,
      personName: adv.name,
      personCategory: adv.category,
      accountNo: activeAccount.accountNo,
      borrowerName: activeAccount.borrowerName,
      taskType: 'Suit_Filing',
      prescribedFee: draftCw.suitFile.advocateFeePrescribed || adv.suitOrSeizureCharge,
      additionalCharges:
        (draftCw.suitFile.courtFeePrescribed || 0) + (draftCw.suitFile.otherSuitCharges || 0),
      paidAmount: (draftCw.suitFile.advocateFeePaid || 0) + (draftCw.suitFile.courtFeePaid || 0),
      incentiveAmount: adv.incentiveFlatBonus,
      paymentStatus: 'Partially_Paid',
      workStatus: draftCw.suitFile.suitFiled ? 'In_Progress' : 'Assigned',
      assignedDateIso: draftCw.suitFile.suitFilingDate || new Date().toISOString().slice(0, 10),
      notes: `${draftCw.suitFile.filingCourt || 'Court'} · ${draftCw.suitFile.caseNumber || 'Suit Charges'}`,
      ownerUid: draftCw.ownerUid,
    });
  }

  const toggleAutoChannel = (ch: 'IVR' | 'SMS' | 'WhatsApp' | 'Email') => {
    setDraftCw((prev) => {
      if (!prev) return prev;
      const exists = prev.autoChannels.includes(ch);
      return {
        ...prev,
        autoChannels: exists
          ? prev.autoChannels.filter((c) => c !== ch)
          : [...prev.autoChannels, ch],
      };
    });
  };

  return (
    <>
      <div className="fixed inset-0 z-40 bg-slate-900/50 flex justify-end no-print">
        <div className="w-full max-w-3xl bg-white h-full flex flex-col border-l border-slate-200 shadow-2xl overflow-hidden">
          {/* Drawer Header */}
          <div className="px-6 py-4 bg-slate-900 text-white flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="text-xs font-mono tabular-nums text-slate-300">
                {selectedAccountRef.portfolioType} ACCOUNT · {activeAccount.accountNo} · CUST {activeAccount.customerId}
              </div>
              <h2 className="text-lg font-bold text-white truncate mt-0.5">
                {activeAccount.borrowerName}
              </h2>
              <div className="text-xs text-slate-300 mt-1 flex flex-wrap items-center gap-2">
                <span>{activeAccount.product}</span>
                <span aria-hidden="true">·</span>
                <span>{extractVillageArea(activeAccount.address)}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  Data As On {formatDateDdMmYyyy(selectedAccountRef.portfolioType === 'NPA' ? npaDataDate : smaDataDate)}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {npaAcct
                    ? `Book ${formatINR(npaAcct.bookLiability)} · Contractual Notice ${formatINR(npaAcct.contractualLiability)}`
                    : `Overdue ${formatINR(smaAcct?.overdueAmount ?? 0)}`}
                </span>
                {smaAcct && smaAcct.caSbBalance > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-emerald-300 font-mono tabular-nums">
                      CA/SB {formatINR(smaAcct.caSbBalance)}
                    </span>
                  </>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={closeAccountDrawer}
              className="p-2 text-slate-300 hover:text-white rounded-lg"
              aria-label="Close case drawer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Drawer Tab Bar */}
          <div className="px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center gap-1 overflow-x-auto">
            {(
              [
                ['strategy', 'Follow-Up & AI'],
                ...(selectedAccountRef.portfolioType === 'NPA'
                  ? ([['status_ots', 'Status & OTS/Repayment']] as [DrawerTab, string][])
                  : []),
                ['outreach', 'IVR / SMS / Email'],
                ['notices', 'Notices & Seizure'],
                ['suit', 'Suit File & Fees'],
                ['cgtmse', 'CGTMSE Claim'],
              ] as [DrawerTab, string][]
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                  tab === k
                    ? 'bg-white text-slate-900 border border-slate-200 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto p-6 space-y-6 text-xs">
            {/* Tab 1: Follow-Up, Contact Overrides, Auto-Cadence & AI Strategy */}
            {tab === 'strategy' && (
              <div className="space-y-6">
                {/* Recovery Action Norm & Integrated SLA Timeline */}
                <div className="p-4 border border-slate-200 rounded-xl bg-slate-50/70 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                        <span
                          className={
                            normEval.norm.priorityLevel === 'P1_Critical'
                              ? 'text-red-700'
                              : normEval.norm.priorityLevel === 'P2_High'
                              ? 'text-amber-700'
                              : 'text-slate-700'
                          }
                        >
                          {PRIORITY_LABELS[normEval.norm.priorityLevel]}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span className="text-blue-700">{normEval.norm.legalForum}</span>
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span
                          className={
                            normEval.slaStatus === 'SLA_Overdue'
                              ? 'text-red-700'
                              : normEval.slaStatus === 'Due_Soon'
                              ? 'text-amber-700'
                              : normEval.slaStatus === 'Completed'
                              ? 'text-emerald-700'
                              : 'text-slate-600'
                          }
                        >
                          {normEval.slaStatus.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <div className="text-sm font-semibold text-slate-900 mt-0.5">
                        {normEval.norm.name}
                      </div>
                      <div className="text-xs text-slate-600 mt-0.5">
                        {normEval.norm.prescribedAction}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleApplyNormSchedule}
                      className="px-3 py-1.5 bg-slate-900 text-white rounded-lg hover:bg-slate-800 font-medium whitespace-nowrap shrink-0"
                    >
                      Apply Norm Timeline
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-200/80 text-[11px]">
                    <div>
                      <div className="text-slate-500">Follow-Up SLA ({normEval.norm.firstFollowUpSlaDays}d)</div>
                      <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                        {normEval.targetFollowUpDate}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Notice Deadline ({normEval.norm.noticeIssueDeadlineDays}d)</div>
                      <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                        {normEval.noticeDueDate}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Assign Escalation ({normEval.norm.assignmentEscalationDays}d)</div>
                      <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                        {normEval.assignmentDueDate} · {normEval.isAssigned ? 'Assigned' : 'Pending'}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Recommended Owner</div>
                      <div className="font-semibold text-slate-900 mt-0.5">
                        {normEval.norm.defaultAssigneeCategory.replace(/_/g, ' ')}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Follow-Up Status</label>
                    <select
                      value={draftCw.followUpStatus}
                      onChange={(e) =>
                        setDraftCw({ ...draftCw, followUpStatus: e.target.value as FollowUpStatus })
                      }
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="Pending">Pending</option>
                      <option value="Contacted">Contacted</option>
                      <option value="PTP_Active">PTP Active (Commitment)</option>
                      <option value="Legal_Initiated">Legal Initiated</option>
                      <option value="Seizure_Assigned">Seizure Assigned</option>
                      <option value="Settled">Settled / OTS</option>
                      <option value="Closed">Closed</option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Next Follow-Up Date</label>
                    <input
                      type="date"
                      value={draftCw.nextFollowUpDate}
                      onChange={(e) => setDraftCw({ ...draftCw, nextFollowUpDate: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Promise-To-Pay (PTP) Date</label>
                    <input
                      type="date"
                      value={draftCw.ptpDate}
                      onChange={(e) => setDraftCw({ ...draftCw, ptpDate: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">PTP Commitment Amount (INR)</label>
                    <input
                      type="number"
                      min={0}
                      value={draftCw.ptpAmount}
                      onChange={(e) => setDraftCw({ ...draftCw, ptpAmount: Number(e.target.value) })}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Verified Phone (Overrides Masked CSV)
                    </label>
                    <input
                      type="text"
                      value={draftCw.contactPhoneOverride}
                      placeholder={smaAcct?.phoneNo || npaAcct?.contactNumber || '+91 ...'}
                      onChange={(e) => setDraftCw({ ...draftCw, contactPhoneOverride: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Verified Email</label>
                    <input
                      type="email"
                      value={draftCw.contactEmailOverride}
                      placeholder={smaAcct?.email || npaAcct?.email || 'borrower@example.com'}
                      onChange={(e) => setDraftCw({ ...draftCw, contactEmailOverride: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Borrower Commitment & Recovery Remarks
                  </label>
                  <textarea
                    rows={3}
                    value={draftCw.commitmentSummary}
                    onChange={(e) => setDraftCw({ ...draftCw, commitmentSummary: e.target.value })}
                    placeholder="Record call response, collateral status, OTS discussion, or field visit notes..."
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>

                {/* Automated Periodic Cadence */}
                <div className="p-4 border border-slate-200 rounded-xl bg-slate-50 space-y-3">
                  <div className="font-semibold text-slate-900">
                    Automated Periodic Follow-Up Schedule (IVR / SMS / WhatsApp)
                  </div>
                  <div className="flex flex-wrap items-center gap-4">
                    <div>
                      <label className="block text-slate-500 mb-1">Frequency</label>
                      <select
                        value={draftCw.autoCadence}
                        onChange={(e) =>
                          setDraftCw({ ...draftCw, autoCadence: e.target.value as AutoCadence })
                        }
                        className="px-3 py-1.5 border border-slate-200 rounded-lg bg-white"
                      >
                        <option value="None">Manual Only</option>
                        <option value="Daily">Daily Auto-Followup</option>
                        <option value="Weekly">Weekly Auto-Followup</option>
                        <option value="Fortnightly">Fortnightly Auto-Followup</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-500 mb-1">Auto Channels</label>
                      <div className="flex items-center gap-2">
                        {(['IVR', 'SMS', 'WhatsApp', 'Email'] as const).map((ch) => {
                          const active = draftCw.autoChannels.includes(ch);
                          return (
                            <button
                              key={ch}
                              type="button"
                              onClick={() => toggleAutoChannel(ch)}
                              className={`px-2.5 py-1.5 rounded border text-xs font-medium ${
                                active
                                  ? 'bg-slate-900 text-white border-slate-900'
                                  : 'bg-white text-slate-700 border-slate-200'
                              }`}
                            >
                              {ch}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>

                {/* AI Recovery Strategist Box */}
                <div className="p-4 border border-slate-200 rounded-xl space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 font-semibold text-slate-900">
                      <Bot className="w-4 h-4 text-blue-700" />
                      AI Legal & Recovery Action Strategist
                    </div>
                    <button
                      type="button"
                      disabled={aiLoading}
                      onClick={handleRunAiStrategy}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-700 text-white rounded-lg hover:bg-blue-800 disabled:opacity-50 font-medium"
                    >
                      {aiLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                      {draftCw.aiRecommendation ? 'Re-Evaluate Strategy' : 'Recommend Legal Action'}
                    </button>
                  </div>

                  {aiError && (
                    <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-700">
                      {aiError}
                    </div>
                  )}

                  {draftCw.aiRecommendation ? (
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2 text-slate-900 font-semibold">
                        <span>Forum: {draftCw.aiRecommendation.legalForum}</span>
                        <span aria-hidden="true">·</span>
                        <span>Priority: {draftCw.aiRecommendation.priorityTier} ({draftCw.aiRecommendation.priorityScore}/100)</span>
                      </div>
                      <div className="font-medium text-blue-800">
                        {draftCw.aiRecommendation.recommendedAction}
                      </div>
                      <p className="text-slate-600 leading-relaxed">{draftCw.aiRecommendation.rationale}</p>
                      <ul className="list-disc pl-4 space-y-1 text-slate-700">
                        {draftCw.aiRecommendation.actionSteps.map((s, i) => (
                          <li key={i}>{s}</li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <p className="text-slate-500">
                      Click Recommend Legal Action to evaluate Civil Court, Commercial Court, DRT,
                      Permanent Lok Adalat, Revenue Recovery, SARFAESI, or ARC sale suitability and generate message scripts.
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Tab: Present Status, Repayment & OTS Settlement Terms (NPA) */}
            {tab === 'status_ots' && selectedAccountRef.portfolioType === 'NPA' && (() => {
              const rep: RepaymentOtsDetails = draftCw.repaymentDetails ?? createEmptyRepaymentDetails();
              const updateRep = (patch: Partial<RepaymentOtsDetails>) => {
                setDraftCw((prev) =>
                  prev
                    ? {
                        ...prev,
                        repaymentDetails: {
                          ...(prev.repaymentDetails ?? createEmptyRepaymentDetails()),
                          ...patch,
                        },
                      }
                    : prev
                );
              };
              const showOtsFields = rep.isOtsApplicable || isOtsRepaymentStatus(rep.repaymentStatus);

              return (
                <div className="space-y-5">
                  <div className="p-4 border border-slate-200 rounded-xl space-y-4">
                    <div>
                      <div className="font-semibold text-slate-900 text-sm">
                        Account &amp; Borrower Present Status
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Capture current borrower condition, legal heir succession, asset alienation, or wilful default classification.
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">
                          Present Account Status
                        </label>
                        <select
                          value={draftCw.presentStatus ?? 'Active_Recoverable'}
                          onChange={(e) =>
                            setDraftCw({
                              ...draftCw,
                              presentStatus: e.target.value as AccountPresentStatus,
                            })
                          }
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                        >
                          {PRESENT_STATUS_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">
                          Village / Area (Extracted Address)
                        </label>
                        <div className="px-3 py-2 border border-slate-200 rounded-lg bg-slate-50 text-slate-700 font-medium">
                          {extractVillageArea(activeAccount.address)}
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Present Status Remarks (Legal Heirs / Asset Alienation / Location Notes)
                      </label>
                      <textarea
                        rows={2}
                        maxLength={400}
                        value={draftCw.presentStatusNotes ?? ''}
                        onChange={(e) =>
                          setDraftCw({ ...draftCw, presentStatusNotes: e.target.value })
                        }
                        placeholder="Record death certificate / legal heir details, asset buyer details, wilful defaulter status, or last known whereabouts..."
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                      />
                    </div>
                  </div>

                  <div className="p-4 border border-slate-200 rounded-xl space-y-4 bg-slate-50/60">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-slate-900 text-sm">
                          Repayment &amp; One-Time Settlement (OTS) Ledger
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Track cumulative recoveries, last remittance, and sanctioned OTS spot payment &amp; balance schedule.
                        </div>
                      </div>
                      <label className="inline-flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showOtsFields}
                          onChange={(e) => updateRep({ isOtsApplicable: e.target.checked })}
                          className="rounded border-slate-300"
                        />
                        Settlement Under OTS
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">
                          Repayment / Settlement Status
                        </label>
                        <select
                          value={rep.repaymentStatus}
                          onChange={(e) => {
                            const nextStatus = e.target.value as RepaymentStatus;
                            const autoOts = isOtsRepaymentStatus(nextStatus);
                            updateRep({
                              repaymentStatus: nextStatus,
                              isOtsApplicable: autoOts ? true : rep.isOtsApplicable,
                            });
                          }}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                        >
                          {REPAYMENT_STATUS_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">
                          Total Repaid Till Date (INR)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={rep.totalRepaidAmount}
                          onChange={(e) => updateRep({ totalRepaidAmount: Number(e.target.value) })}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                        />
                      </div>

                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">
                          Last Payment Amount (INR)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={rep.lastPaymentAmount}
                          onChange={(e) => updateRep({ lastPaymentAmount: Number(e.target.value) })}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                        />
                      </div>

                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">
                          Last Payment Date
                        </label>
                        <input
                          type="date"
                          value={rep.lastPaymentDate}
                          onChange={(e) => updateRep({ lastPaymentDate: e.target.value })}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                        />
                      </div>
                    </div>

                    {showOtsFields && (
                      <div className="pt-3 border-t border-slate-200 space-y-4">
                        <div className="font-semibold text-blue-800">
                          OTS Terms · Spot Payment &amp; Balance Due Schedule
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label className="block font-semibold text-slate-700 mb-1">
                              OTS Sanction / Approval Ref
                            </label>
                            <input
                              type="text"
                              maxLength={80}
                              value={rep.otsApprovalRef}
                              onChange={(e) => updateRep({ otsApprovalRef: e.target.value })}
                              placeholder="e.g. RO/BLG/OTS/2026/114"
                              className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                            />
                          </div>

                          <div>
                            <label className="block font-semibold text-slate-700 mb-1">
                              OTS Sanction Date
                            </label>
                            <input
                              type="date"
                              value={rep.otsSanctionDate}
                              onChange={(e) => updateRep({ otsSanctionDate: e.target.value })}
                              className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                            />
                          </div>

                          <div>
                            <label className="block font-semibold text-slate-700 mb-1">
                              OTS Settlement / Sanction Amount (INR)
                            </label>
                            <input
                              type="number"
                              min={0}
                              value={rep.otsSanctionAmount}
                              onChange={(e) => {
                                const sanction = Math.max(0, Number(e.target.value) || 0);
                                updateRep({
                                  otsSanctionAmount: sanction,
                                  otsBalanceAmount: Math.max(0, sanction - rep.otsSpotPayment),
                                });
                              }}
                              className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                            />
                          </div>

                          <div>
                            <label className="block font-semibold text-slate-700 mb-1">
                              OTS Spot Payment (INR)
                            </label>
                            <input
                              type="number"
                              min={0}
                              value={rep.otsSpotPayment}
                              onChange={(e) => {
                                const spot = Math.max(0, Number(e.target.value) || 0);
                                updateRep({
                                  otsSpotPayment: spot,
                                  otsBalanceAmount: Math.max(0, rep.otsSanctionAmount - spot),
                                });
                              }}
                              className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                            />
                          </div>

                          <div>
                            <label className="block font-semibold text-slate-700 mb-1">
                              Spot Payment Date
                            </label>
                            <input
                              type="date"
                              value={rep.otsSpotPaidDate}
                              onChange={(e) => updateRep({ otsSpotPaidDate: e.target.value })}
                              className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                            />
                          </div>

                          <div>
                            <label className="block font-semibold text-slate-700 mb-1">
                              Balance OTS Amount Payable (INR)
                            </label>
                            <input
                              type="number"
                              min={0}
                              value={rep.otsBalanceAmount}
                              onChange={(e) =>
                                updateRep({ otsBalanceAmount: Math.max(0, Number(e.target.value) || 0) })
                              }
                              className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                            />
                          </div>

                          <div>
                            <label className="block font-semibold text-slate-700 mb-1">
                              Balance To Be Paid By (Due Date)
                            </label>
                            <input
                              type="date"
                              value={rep.otsBalanceDueDate}
                              onChange={(e) => updateRep({ otsBalanceDueDate: e.target.value })}
                              className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Repayment &amp; OTS Installment Remarks
                      </label>
                      <textarea
                        rows={2}
                        maxLength={500}
                        value={rep.repaymentRemarks}
                        onChange={(e) => updateRep({ repaymentRemarks: e.target.value })}
                        placeholder="Record installment schedule, spot receipt no, concession terms, or default follow-up note..."
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                      />
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Tab 2: Quick Multi-Channel Outreach & History */}
            {tab === 'outreach' && (
              <div className="space-y-5">
                <div className="p-4 border border-slate-200 rounded-xl space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-slate-900">Trigger Fresh Follow-Up Communication</div>
                    <div className="text-slate-500 font-mono">
                      Target: {outChannel === 'Email' ? effectiveEmail || 'Missing Email' : effectivePhone || 'Missing Phone'}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg w-fit">
                    {(
                      [
                        ['SMS', MessageSquare],
                        ['WhatsApp', MessageSquare],
                        ['IVR', PhoneCall],
                        ['Email', Mail],
                      ] as [OutreachChannel, React.ComponentType<{ className?: string }>][]
                    ).map(([ch, Icon]) => (
                      <button
                        key={ch}
                        type="button"
                        onClick={() => {
                          setOutChannel(ch);
                          const rec = draftCw.aiRecommendation;
                          if (ch === 'SMS' && rec?.draftSms) setOutBody(rec.draftSms);
                          if (ch === 'WhatsApp' && rec?.draftWhatsapp) setOutBody(rec.draftWhatsapp);
                          if (ch === 'IVR' && rec?.draftIvrScript) setOutBody(rec.draftIvrScript);
                          if (ch === 'Email' && rec?.draftEmailBody) {
                            setOutSubject(rec.draftEmailSubject || outSubject);
                            setOutBody(rec.draftEmailBody);
                          }
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium ${
                          outChannel === ch ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        {ch}
                      </button>
                    ))}
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Subject / Campaign Header</label>
                    <input
                      type="text"
                      value={outSubject}
                      onChange={(e) => setOutSubject(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Message / IVR Script / Email Body</label>
                    <textarea
                      rows={4}
                      value={outBody}
                      onChange={(e) => setOutBody(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={outSending}
                      onClick={() => handleDispatchOutreach(false)}
                      className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg hover:bg-slate-800 font-medium"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Send & Log {outChannel}
                    </button>
                    {outChannel === 'Email' && (
                      <button
                        type="button"
                        disabled={outSending}
                        onClick={() => handleDispatchOutreach(true)}
                        className="inline-flex items-center gap-2 px-4 py-2 bg-blue-700 text-white rounded-lg hover:bg-blue-800 font-medium"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        Log & Open Mail Client
                      </button>
                    )}
                  </div>
                </div>

                {/* Case-level Sent Messages & Delivery Notifications */}
                <div className="space-y-2">
                  <h3 className="font-semibold text-slate-900">
                    Case Communication & Delivery Log ({accountLogs.length})
                  </h3>
                  {accountLogs.length === 0 ? (
                    <div className="p-4 border border-slate-200 rounded-xl text-slate-500">
                      No messages, emails, or notices sent for this account yet.
                    </div>
                  ) : (
                    <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
                      {accountLogs.map((l) => (
                        <div key={l.id} className="p-3.5 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <div className="font-semibold text-slate-900">
                              {l.channel} {l.noticeType !== 'None' ? `(${l.noticeType.replace(/_/g, ' ')})` : ''} · {l.subject}
                            </div>
                            <span className="font-mono text-[11px] text-slate-500">
                              {l.sentAtIso.slice(0, 16).replace('T', ' ')}
                            </span>
                          </div>
                          <div className="text-slate-600 flex flex-wrap items-center gap-2">
                            <span>Delivery: <strong>{l.deliveryStatus}</strong></span>
                            {l.noticeStatus !== 'Not_Applicable' && (
                              <span>· Notice: <strong>{l.noticeStatus}</strong></span>
                            )}
                            {l.assignedAgentName && <span>· Assigned: {l.assignedAgentName}</span>}
                          </div>
                          {l.deliveryNote && <div className="text-[11px] text-slate-500">{l.deliveryNote}</div>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Tab 3: Printable Notices & Seizure Agent Assignment */}
            {tab === 'notices' && (
              <div className="space-y-5">
                <div className="p-4 border border-slate-200 rounded-xl space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold text-slate-900">
                      <ShieldAlert className="w-4 h-4 text-red-700" />
                      Generate Formal Notice & Assign Seizure / Legal Representative
                    </div>
                    <button
                      type="button"
                      disabled={noticeDraftLoading}
                      onClick={handleAiDraftNotice}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-700 text-white rounded-lg hover:bg-blue-800 disabled:opacity-50 font-medium"
                    >
                      {noticeDraftLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Bot className="w-3.5 h-3.5" />}
                      AI Draft Notice
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Notice Type</label>
                      <select
                        value={noticeType}
                        onChange={(e) => {
                          const nt = e.target.value as NoticeType;
                          setNoticeType(nt);
                          setNoticeSubject(`${NOTICE_LABELS[nt]} — w.r.t. Loan A/c ${activeAccount.accountNo}`);
                        }}
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                      >
                        {(Object.keys(NOTICE_LABELS) as NoticeType[])
                          .filter((k) => k !== 'None')
                          .map((k) => (
                            <option key={k} value={k}>
                              {NOTICE_LABELS[k]}
                            </option>
                          ))}
                      </select>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Assign Seizure Agent / Advocate
                      </label>
                      <select
                        value={noticeAgentId}
                        onChange={(e) => setNoticeAgentId(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                      >
                        <option value="">Branch Recovery Cell (Self)</option>
                        {empanelledPersons.map((p) => (
                          <option key={p.id} value={p.id}>
                            [{p.category.replace(/_/g, ' ')}] {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Notice Subject</label>
                    <input
                      type="text"
                      value={noticeSubject}
                      onChange={(e) => setNoticeSubject(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Notice Body (Editable Before Print)</label>
                    <textarea
                      rows={6}
                      value={noticeBody}
                      onChange={(e) => setNoticeBody(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg font-sans leading-relaxed"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => handleGenerateAndSaveNotice(true)}
                      className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg hover:bg-slate-800 font-medium"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Save & Print Official Notice
                    </button>
                    <button
                      type="button"
                      onClick={() => handleGenerateAndSaveNotice(false)}
                      className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-slate-200 text-slate-800 rounded-lg hover:bg-slate-50 font-medium"
                    >
                      Save Notice Draft to Registry
                    </button>
                  </div>
                </div>

                {/* Seizure Execution & Agent Assignment Section */}
                <div className="p-4 border border-slate-200 rounded-xl bg-slate-50 space-y-3">
                  <div className="font-semibold text-slate-900">Seizure & Possession Execution Tracking</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-600 mb-1">Seizure Status</label>
                      <select
                        value={draftCw.seizureTracking.seizureStatus}
                        onChange={(e) =>
                          setDraftCw({
                            ...draftCw,
                            seizureTracking: { ...draftCw.seizureTracking, seizureStatus: e.target.value },
                          })
                        }
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                      >
                        <option value="None">None</option>
                        <option value="Seizure Notice Issued">Seizure Notice Issued</option>
                        <option value="Agent Deputed">Agent Deputed for Possession</option>
                        <option value="Asset Seized">Asset Seized & Yard Custody</option>
                        <option value="Auction Scheduled">Auction / E-Auction Scheduled</option>
                        <option value="OTS Settled">Settled Prior to Seizure</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-600 mb-1">Assigned Seizure Agent</label>
                      <select
                        value={draftCw.seizureTracking.assignedAgentId}
                        onChange={(e) => {
                          const ag = seizureAgentsList.find((a) => a.id === e.target.value);
                          if (ag && activeSeizureCharge && activeSeizureCharge.personId !== ag.id) {
                            notify(
                              `Seizure Execution is already assigned to ${activeSeizureCharge.personName}. Close that assignment before changing.`,
                              'error'
                            );
                            return;
                          }
                          setDraftCw({
                            ...draftCw,
                            seizureTracking: {
                              ...draftCw.seizureTracking,
                              assignedAgentId: ag?.id ?? '',
                              assignedAgentName: ag?.name ?? '',
                              agentFeePrescribed:
                                draftCw.seizureTracking.agentFeePrescribed || ag?.suitOrSeizureCharge || 0,
                            },
                          });
                        }}
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                      >
                        <option value="">Unassigned</option>
                        {seizureAgentsList.map((ag) => {
                          const locked =
                            Boolean(activeSeizureCharge) && activeSeizureCharge?.personId !== ag.id;
                          return (
                            <option key={ag.id} value={ag.id} disabled={locked}>
                              {ag.name} ({ag.empanelmentCode}){locked ? ' — Locked (Active elsewhere)' : ''}
                            </option>
                          );
                        })}
                      </select>
                      {activeSeizureCharge && (
                        <div className="text-[11px] text-blue-700 mt-1">
                          Active Seizure Execution owner: {activeSeizureCharge.personName} ({activeSeizureCharge.workStatus.replace(/_/g, ' ')})
                        </div>
                      )}
                    </div>
                    <div>
                      <label className="block text-slate-600 mb-1">Scheduled / Executed Seizure Date</label>
                      <input
                        type="date"
                        value={draftCw.seizureTracking.seizureDate}
                        onChange={(e) =>
                          setDraftCw({
                            ...draftCw,
                            seizureTracking: { ...draftCw.seizureTracking, seizureDate: e.target.value },
                          })
                        }
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600 mb-1">Prescribed vs Paid Seizure Fee (INR)</label>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="number"
                          min={0}
                          placeholder="Prescribed"
                          value={draftCw.seizureTracking.agentFeePrescribed}
                          onChange={(e) =>
                            setDraftCw({
                              ...draftCw,
                              seizureTracking: {
                                ...draftCw.seizureTracking,
                                agentFeePrescribed: Number(e.target.value),
                              },
                            })
                          }
                          className="w-full px-2.5 py-2 border border-slate-200 rounded-lg font-mono bg-white"
                        />
                        <input
                          type="number"
                          min={0}
                          placeholder="Paid"
                          value={draftCw.seizureTracking.agentFeePaid}
                          onChange={(e) =>
                            setDraftCw({
                              ...draftCw,
                              seizureTracking: {
                                ...draftCw.seizureTracking,
                                agentFeePaid: Number(e.target.value),
                              },
                            })
                          }
                          className="w-full px-2.5 py-2 border border-slate-200 rounded-lg font-mono bg-white"
                        />
                      </div>
                    </div>
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">Hypothecated / Secured Asset Details</label>
                    <input
                      type="text"
                      value={draftCw.seizureTracking.assetDetails}
                      onChange={(e) =>
                        setDraftCw({
                          ...draftCw,
                          seizureTracking: { ...draftCw.seizureTracking, assetDetails: e.target.value },
                        })
                      }
                      placeholder="Vehicle registration, tractor serial, machinery, or property survey no..."
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Tab 4: Suit File & Court/Advocate Fees */}
            {tab === 'suit' && (
              <div className="space-y-4">
                <label className="inline-flex items-center gap-2 font-semibold text-slate-900">
                  <input
                    type="checkbox"
                    checked={draftCw.suitFile.suitFiled}
                    onChange={(e) =>
                      setDraftCw({
                        ...draftCw,
                        suitFile: { ...draftCw.suitFile, suitFiled: e.target.checked },
                      })
                    }
                    className="rounded border-slate-300"
                  />
                  Suit / Legal Case Filed for this Account
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Case Number / OA / OS No.</label>
                    <input
                      type="text"
                      value={draftCw.suitFile.caseNumber}
                      onChange={(e) =>
                        setDraftCw({
                          ...draftCw,
                          suitFile: { ...draftCw.suitFile, caseNumber: e.target.value },
                        })
                      }
                      placeholder="e.g. OA/412/2025 or OS/118/2026"
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Filing Court / Forum</label>
                    <input
                      type="text"
                      value={draftCw.suitFile.filingCourt}
                      onChange={(e) =>
                        setDraftCw({
                          ...draftCw,
                          suitFile: { ...draftCw.suitFile, filingCourt: e.target.value },
                        })
                      }
                      placeholder="Civil Court / Commercial Court / DRT / Lok Adalat"
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Assigned Advocate</label>
                    <select
                      value={draftCw.suitFile.advocateId}
                      onChange={(e) => {
                        const adv = advocatesList.find((a) => a.id === e.target.value);
                        if (adv && activeSuitCharge && activeSuitCharge.personId !== adv.id) {
                          notify(
                            `Suit Filing is already assigned to ${activeSuitCharge.personName}. Close that assignment before changing.`,
                            'error'
                          );
                          return;
                        }
                        setDraftCw({
                          ...draftCw,
                          suitFile: {
                            ...draftCw.suitFile,
                            advocateId: adv?.id ?? '',
                            advocateName: adv?.name ?? '',
                            advocateFeePrescribed:
                              draftCw.suitFile.advocateFeePrescribed || adv?.suitOrSeizureCharge || 0,
                          },
                        });
                      }}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="">Select Empanelled Advocate</option>
                      {advocatesList.map((a) => {
                        const locked =
                          Boolean(activeSuitCharge) && activeSuitCharge?.personId !== a.id;
                        return (
                          <option key={a.id} value={a.id} disabled={locked}>
                            {a.name} ({a.category.replace(/_/g, ' ')}){locked ? ' — Locked (Active elsewhere)' : ''}
                          </option>
                        );
                      })}
                    </select>
                    {activeSuitCharge && (
                      <div className="text-[11px] text-blue-700 mt-1">
                        Active Suit Filing owner: {activeSuitCharge.personName} ({activeSuitCharge.workStatus.replace(/_/g, ' ')})
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Suit Stage / Status</label>
                    <input
                      type="text"
                      value={draftCw.suitFile.suitStatus}
                      onChange={(e) =>
                        setDraftCw({
                          ...draftCw,
                          suitFile: { ...draftCw.suitFile, suitStatus: e.target.value },
                        })
                      }
                      placeholder="Summons / Evidence / Decreed / Execution Petition"
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Court Fee Prescribed (INR)</label>
                    <input
                      type="number"
                      min={0}
                      value={draftCw.suitFile.courtFeePrescribed}
                      onChange={(e) =>
                        setDraftCw({
                          ...draftCw,
                          suitFile: { ...draftCw.suitFile, courtFeePrescribed: Number(e.target.value) },
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Court Fee Paid (INR)</label>
                    <input
                      type="number"
                      min={0}
                      value={draftCw.suitFile.courtFeePaid}
                      onChange={(e) =>
                        setDraftCw({
                          ...draftCw,
                          suitFile: { ...draftCw.suitFile, courtFeePaid: Number(e.target.value) },
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Advocate Fee Prescribed (INR)</label>
                    <input
                      type="number"
                      min={0}
                      value={draftCw.suitFile.advocateFeePrescribed}
                      onChange={(e) =>
                        setDraftCw({
                          ...draftCw,
                          suitFile: { ...draftCw.suitFile, advocateFeePrescribed: Number(e.target.value) },
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Advocate Fee Paid (INR)</label>
                    <input
                      type="number"
                      min={0}
                      value={draftCw.suitFile.advocateFeePaid}
                      onChange={(e) =>
                        setDraftCw({
                          ...draftCw,
                          suitFile: { ...draftCw.suitFile, advocateFeePaid: Number(e.target.value) },
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Other Suit Filing Charges (INR)</label>
                    <input
                      type="number"
                      min={0}
                      value={draftCw.suitFile.otherSuitCharges}
                      onChange={(e) =>
                        setDraftCw({
                          ...draftCw,
                          suitFile: { ...draftCw.suitFile, otherSuitCharges: Number(e.target.value) },
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Next Hearing Date</label>
                    <input
                      type="date"
                      value={draftCw.suitFile.nextHearingDate}
                      onChange={(e) =>
                        setDraftCw({
                          ...draftCw,
                          suitFile: { ...draftCw.suitFile, nextHearingDate: e.target.value },
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                </div>

                <div className="pt-2 flex items-center justify-between border-t border-slate-200">
                  <div className="font-mono tabular-nums text-slate-700">
                    Yet to Pay:{' '}
                    <strong>
                      {formatINR(
                        Math.max(
                          0,
                          draftCw.suitFile.courtFeePrescribed +
                            draftCw.suitFile.advocateFeePrescribed +
                            draftCw.suitFile.otherSuitCharges -
                            (draftCw.suitFile.courtFeePaid + draftCw.suitFile.advocateFeePaid)
                        )
                      )}
                    </strong>
                  </div>
                  <button
                    type="button"
                    onClick={handleSyncAdvocateLedger}
                    className="px-3 py-1.5 bg-slate-900 text-white rounded-lg hover:bg-slate-800 font-medium"
                  >
                    Sync to Empanelled Charge Ledger
                  </button>
                </div>
              </div>
            )}

            {/* Tab 5: CGTMSE Coverage & Claims */}
            {tab === 'cgtmse' && (
              <div className="space-y-4">
                <label className="inline-flex items-center gap-2 font-semibold text-slate-900">
                  <input
                    type="checkbox"
                    checked={draftCw.cgtmse.isCovered}
                    onChange={(e) =>
                      setDraftCw({
                        ...draftCw,
                        cgtmse: { ...draftCw.cgtmse, isCovered: e.target.checked },
                      })
                    }
                    className="rounded border-slate-300"
                  />
                  Account Covered Under CGTMSE Guarantee
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">CGTMSE Guarantee No. (CGPAN)</label>
                    <input
                      type="text"
                      value={draftCw.cgtmse.guaranteeNumber}
                      onChange={(e) =>
                        setDraftCw({
                          ...draftCw,
                          cgtmse: { ...draftCw.cgtmse, guaranteeNumber: e.target.value },
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Claim Intimation Date</label>
                    <input
                      type="date"
                      value={draftCw.cgtmse.claimIntimationDate}
                      onChange={(e) =>
                        setDraftCw({
                          ...draftCw,
                          cgtmse: { ...draftCw.cgtmse, claimIntimationDate: e.target.value },
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Claim Status</label>
                    <input
                      type="text"
                      value={draftCw.cgtmse.claimStatus}
                      onChange={(e) =>
                        setDraftCw({
                          ...draftCw,
                          cgtmse: { ...draftCw.cgtmse, claimStatus: e.target.value },
                        })
                      }
                      placeholder="Intimated / 1st Installment Received / 2nd Installment"
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Total Claimed Amount (INR)</label>
                    <input
                      type="number"
                      min={0}
                      value={draftCw.cgtmse.claimAmount}
                      onChange={(e) =>
                        setDraftCw({
                          ...draftCw,
                          cgtmse: { ...draftCw.cgtmse, claimAmount: Number(e.target.value) },
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Claim Receipts Received (INR)</label>
                    <input
                      type="number"
                      min={0}
                      value={draftCw.cgtmse.claimReceiptAmount}
                      onChange={(e) =>
                        setDraftCw({
                          ...draftCw,
                          cgtmse: { ...draftCw.cgtmse, claimReceiptAmount: Number(e.target.value) },
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Refunds / Adjustments (INR)</label>
                    <input
                      type="number"
                      min={0}
                      value={draftCw.cgtmse.refundAmount}
                      onChange={(e) =>
                        setDraftCw({
                          ...draftCw,
                          cgtmse: { ...draftCw.cgtmse, refundAmount: Number(e.target.value) },
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Claim Details & Legal Lock-in Notes</label>
                  <textarea
                    rows={3}
                    value={draftCw.cgtmse.claimDetails}
                    onChange={(e) =>
                      setDraftCw({
                        ...draftCw,
                        cgtmse: { ...draftCw.cgtmse, claimDetails: e.target.value },
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Drawer Sticky Footer */}
          <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={closeAccountDrawer}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100"
            >
              Close
            </button>
            <button
              type="button"
              onClick={handleSaveCasework}
              className="inline-flex items-center gap-2 px-5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800"
            >
              <Save className="w-3.5 h-3.5" />
              Save Casework
            </button>
          </div>
        </div>
      </div>

      {printNotice && (
        <PrintableNoticeModal
          notice={printNotice}
          onClose={() => setPrintNotice(null)}
          onMarkPrinted={(id) => updateOutreachLog(id, { noticeStatus: 'Printed', deliveryStatus: 'Sent' })}
        />
      )}
    </>
  );
}
