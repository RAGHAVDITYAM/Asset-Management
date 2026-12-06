import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Award,
  CheckCircle2,
  ClipboardList,
  IndianRupee,
  LogOut,
  Printer,
  Save,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useRecovery } from '../context/RecoveryContext';
import { formatDateDdMmYyyy, formatINR } from '../lib/csvParser';
import { evaluateAccountNorm } from '../lib/recoveryNorms';
import {
  AssignmentCharge,
  EmpanelledCategory,
  OutreachLog,
  TaskType,
} from '../types/recovery';
import { PrintableNoticeModal } from './PrintableNoticeModal';
import { BarComparisonChart, ChartDatum, InteractiveDonutChart } from './VisualCharts';

const ROLE_ALLOWED_TASKS: Record<EmpanelledCategory, TaskType[]> = {
  Advocate: ['Suit_Filing', 'Legal_Notice'],
  DRT_Advocate: ['Suit_Filing', 'Legal_Notice'],
  High_Court_Advocate: ['Suit_Filing', 'Legal_Notice'],
  Valuer: ['Asset_Valuation'],
  SARFAESI_Valuer: ['Asset_Valuation'],
  Recovery_Seizure_Agent: ['Seizure_Execution'],
  Employee: ['Recovery_FollowUp', 'Legal_Notice'],
};

const ROLE_SCOPE_DESCRIPTION: Record<EmpanelledCategory, string> = {
  Advocate: 'Suit Filing & Legal Notices Only',
  DRT_Advocate: 'DRT Suit Filing & Statutory Notices Only',
  High_Court_Advocate: 'High Court Litigation & Legal Notices Only',
  Valuer: 'Asset Valuation Assignments Only',
  SARFAESI_Valuer: 'SARFAESI Asset Valuation Assignments Only',
  Recovery_Seizure_Agent: 'Seizure & Possession Execution Only',
  Employee: 'Recovery Follow-Up & Borrower Notices',
};

interface TaskDraft {
  workStatus: AssignmentCharge['workStatus'];
  additionalCharges: number;
  notes: string;
  seizureStatus: string;
  noticeId: string;
  noticeStatus: OutreachLog['noticeStatus'];
  deliveryStatus: OutreachLog['deliveryStatus'];
}

export function AssociatePortal() {
  const {
    empanelledPersons,
    assignmentCharges,
    outreachLogs,
    npaAccounts,
    smaAccounts,
    caseworkMap,
    recoveryNorms,
    npaDataDate,
    smaDataDate,
    associateSession,
    associateWorkspaceOpen,
    closeAssociateWorkspace,
    logoutAssociate,
    updateAssociateTask,
    updateOutreachLog,
    notify,
  } = useRecovery();

  // Authenticated workspace state
  const [portalTab, setPortalTab] = useState<'tasks' | 'income' | 'performance'>('tasks');
  const [statusFilter, setStatusFilter] = useState<'ALL' | AssignmentCharge['workStatus']>('ALL');
  const [drafts, setDrafts] = useState<Record<string, TaskDraft>>({});
  const [savingChargeId, setSavingChargeId] = useState<string | null>(null);
  const [printNotice, setPrintNotice] = useState<OutreachLog | null>(null);

  const activePerson = useMemo(
    () =>
      associateSession
        ? empanelledPersons.find((p) => p.id === associateSession.personId) ?? null
        : null,
    [associateSession, empanelledPersons]
  );

  const allowedTaskSet = useMemo(() => {
    if (!activePerson) return new Set<TaskType>();
    return new Set(ROLE_ALLOWED_TASKS[activePerson.category] ?? []);
  }, [activePerson]);

  const myCharges = useMemo(() => {
    if (!associateSession) return [];
    return assignmentCharges.filter(
      (c) => c.personId === associateSession.personId && allowedTaskSet.has(c.taskType)
    );
  }, [assignmentCharges, associateSession, allowedTaskSet]);

  const myNotices = useMemo(() => {
    if (!associateSession) return [];
    return outreachLogs.filter((l) => l.assignedAgentId === associateSession.personId);
  }, [outreachLogs, associateSession]);

  const metrics = useMemo(() => {
    const totalBilled = myCharges.reduce((s, c) => s + c.prescribedFee + c.additionalCharges, 0);
    const paidIncome = myCharges.reduce((s, c) => s + c.paidAmount, 0);
    const pendingReceivables = Math.max(0, totalBilled - paidIncome);
    const incentivesEarned = myCharges.reduce((s, c) => s + c.incentiveAmount, 0);

    const assignedTasks = myCharges.filter((c) => c.workStatus === 'Assigned').length;
    const inProgressTasks = myCharges.filter((c) => c.workStatus === 'In_Progress').length;
    const completedTasks = myCharges.filter(
      (c) => c.workStatus === 'Completed' || c.workStatus === 'Closed'
    ).length;
    const completionRate =
      myCharges.length > 0 ? Math.round((completedTasks / myCharges.length) * 100) : 0;

    const noticesExecuted = myNotices.filter(
      (n) =>
        ['Served', 'Acknowledged', 'Executed'].includes(n.noticeStatus) ||
        ['Served', 'Responded'].includes(n.deliveryStatus)
    ).length;
    const noticeRate =
      myNotices.length > 0 ? Math.round((noticesExecuted / myNotices.length) * 100) : 0;

    let exposureHandled = 0;
    let exposureCompleted = 0;
    let slaOnTrackCount = 0;
    const seenAccts = new Set<string>();

    myCharges.forEach((chg) => {
      const npa = npaAccounts.find((a) => a.accountNo === chg.accountNo);
      const sma = smaAccounts.find((a) => a.accountNo === chg.accountNo);
      const val = npa ? npa.bookLiability : sma ? sma.overdueAmount : 0;
      if (!seenAccts.has(chg.accountNo)) {
        seenAccts.add(chg.accountNo);
        exposureHandled += val;
      }
      if (chg.workStatus === 'Completed' || chg.workStatus === 'Closed') {
        exposureCompleted += val;
      }
      if (npa || sma) {
        const pt = npa ? 'NPA' : 'SMA';
        const cw = caseworkMap[`${pt}_${chg.accountNo}`];
        const normRes = evaluateAccountNorm(
          pt,
          (npa ?? sma)!,
          cw,
          assignmentCharges,
          recoveryNorms
        );
        if (normRes.slaStatus !== 'SLA_Overdue') {
          slaOnTrackCount += 1;
        }
      } else {
        slaOnTrackCount += 1;
      }
    });

    const slaComplianceRate =
      myCharges.length > 0 ? Math.round((slaOnTrackCount / myCharges.length) * 100) : 100;

    const incomeByTaskMap = new Map<string, { count: number; billed: number; paid: number; incentive: number }>();
    myCharges.forEach((c) => {
      const cur = incomeByTaskMap.get(c.taskType) ?? { count: 0, billed: 0, paid: 0, incentive: 0 };
      cur.count += 1;
      cur.billed += c.prescribedFee + c.additionalCharges;
      cur.paid += c.paidAmount;
      cur.incentive += c.incentiveAmount;
      incomeByTaskMap.set(c.taskType, cur);
    });

    const ratingTier =
      myCharges.length === 0
        ? 'Awaiting Assignments'
        : completionRate >= 75 && slaComplianceRate >= 75
        ? 'Exemplary Execution'
        : completionRate >= 40
        ? 'On Track'
        : 'Active In-Progress';

    return {
      totalBilled,
      paidIncome,
      pendingReceivables,
      incentivesEarned,
      assignedTasks,
      completedTasks,
      inProgressTasks,
      completionRate,
      slaOnTrackCount,
      slaComplianceRate,
      noticesExecuted,
      noticeRate,
      exposureHandled,
      exposureCompleted,
      ratingTier,
      incomeByTask: Array.from(incomeByTaskMap.entries()),
    };
  }, [myCharges, myNotices, npaAccounts, smaAccounts, caseworkMap, assignmentCharges, recoveryNorms]);

  const filteredCharges = useMemo(() => {
    if (statusFilter === 'ALL') return myCharges;
    return myCharges.filter((c) => c.workStatus === statusFilter);
  }, [myCharges, statusFilter]);

  function getDraftForCharge(chg: AssignmentCharge): TaskDraft {
    if (drafts[chg.id]) return drafts[chg.id];
    const isNpa = npaAccounts.some((a) => a.accountNo === chg.accountNo);
    const cw = caseworkMap[`${isNpa ? 'NPA' : 'SMA'}_${chg.accountNo}`];
    const linkedNotice = myNotices.find((l) => l.accountNo === chg.accountNo);
    return {
      workStatus: chg.workStatus,
      additionalCharges: chg.additionalCharges,
      notes: chg.notes,
      seizureStatus: cw?.seizureTracking.seizureStatus || 'None',
      noticeId: linkedNotice?.id ?? '',
      noticeStatus: linkedNotice?.noticeStatus ?? 'Not_Applicable',
      deliveryStatus: linkedNotice?.deliveryStatus ?? 'Sent',
    };
  }

  function updateDraft(chargeId: string, base: AssignmentCharge, patch: Partial<TaskDraft>) {
    setDrafts((prev) => {
      const current = prev[chargeId] ?? getDraftForCharge(base);
      return { ...prev, [chargeId]: { ...current, ...patch } };
    });
  }

  async function handleSaveTask(chg: AssignmentCharge) {
    const draft = getDraftForCharge(chg);
    setSavingChargeId(chg.id);
    try {
      await updateAssociateTask({
        chargeId: chg.id,
        accountNo: chg.accountNo,
        taskType: chg.taskType,
        workStatus: draft.workStatus,
        additionalCharges: draft.additionalCharges,
        notes: draft.notes,
        ...(chg.taskType === 'Seizure_Execution' || draft.seizureStatus !== 'None'
          ? { seizureStatus: draft.seizureStatus }
          : {}),
        ...(draft.noticeId
          ? {
              noticeId: draft.noticeId,
              noticeStatus: draft.noticeStatus,
              deliveryStatus: draft.deliveryStatus,
            }
          : {}),
      });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save task update.', 'error');
    } finally {
      setSavingChargeId(null);
    }
  }

  if (!associateWorkspaceOpen || !associateSession || !activePerson) {
    return null;
  }

  // Authenticated Associate / Employee Self-Service Overlay
  return (
    <div className="fixed inset-0 z-40 bg-slate-50 overflow-y-auto no-print">
      <div className="max-w-[1320px] mx-auto p-6 space-y-6">
      {/* Portal Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 pb-4 bg-white border rounded-xl p-5">
        <div>
          <div className="text-xs font-medium text-slate-500">
            {activePerson.category.replace(/_/g, ' ')} · Code {activePerson.empanelmentCode} · {activePerson.jurisdiction}
          </div>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">
            Welcome, {activePerson.name}
          </h1>
          <div className="text-[11px] font-medium text-blue-700 mt-1">
            Role Access Scope: {ROLE_SCOPE_DESCRIPTION[activePerson.category]} · Data As On NPA{' '}
            {formatDateDdMmYyyy(npaDataDate)} / SMA {formatDateDdMmYyyy(smaDataDate)}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                ['tasks', 'Assigned Tasks', ClipboardList],
                ['income', 'Income Earned', IndianRupee],
                ['performance', 'Performance Review', Award],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => setPortalTab(key)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  portalTab === key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={closeAssociateWorkspace}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Branch View
          </button>
          <button
            type="button"
            onClick={() => logoutAssociate()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </div>

      {/* Top 4 Personal KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Assigned Tasks & Progress</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {metrics.completedTasks} / {myCharges.length} Done
          </div>
          <div className="text-xs text-slate-500 mt-1.5">
            {metrics.inProgressTasks} in progress · {metrics.completionRate}% completion rate
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Income Earned (Paid Fees)</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {formatINR(metrics.paidIncome)}
          </div>
          <div className="text-xs text-slate-500 mt-1.5 font-mono tabular-nums">
            + {formatINR(metrics.incentivesEarned)} accrued incentives
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Pending Fee Receivables</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1">
            {formatINR(metrics.pendingReceivables)}
          </div>
          <div className="text-xs text-slate-500 mt-1.5 font-mono tabular-nums">
            Total Billed {formatINR(metrics.totalBilled)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Performance Review Tier</div>
          <div className="text-lg font-bold text-blue-700 mt-1.5">{metrics.ratingTier}</div>
          <div className="text-xs text-slate-500 mt-1.5 font-mono tabular-nums">
            Exposure {formatINR(metrics.exposureHandled, true)} · {metrics.noticeRate}% notice rate
          </div>
        </div>
      </div>

      {/* Tab 1: Assigned Tasks & Live Field Updater */}
      {portalTab === 'tasks' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg">
              {(['ALL', 'Assigned', 'In_Progress', 'Completed', 'Closed'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    statusFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st === 'ALL' ? `All Tasks (${myCharges.length})` : st.replace(/_/g, ' ')}
                </button>
              ))}
            </div>
            <div className="text-xs text-slate-500">
              Updates sync dynamically with Branch NPA/SMA dashboards and Fee Settlement Ledger.
            </div>
          </div>

          {filteredCharges.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
              No assigned tasks match this status filter.
            </div>
          ) : (
            <div className="space-y-4">
              {filteredCharges.map((chg) => {
                const draft = getDraftForCharge(chg);
                const npa = npaAccounts.find((a) => a.accountNo === chg.accountNo);
                const sma = smaAccounts.find((a) => a.accountNo === chg.accountNo);
                const linkedNotice = myNotices.find((l) => l.accountNo === chg.accountNo);
                const totalDue = Math.max(0, chg.prescribedFee + chg.additionalCharges - chg.paidAmount);

                return (
                  <div
                    key={chg.id}
                    className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-slate-900">{chg.borrowerName}</span>
                          <span className="font-mono text-slate-500">A/c {chg.accountNo}</span>
                          <span className="text-slate-600 font-mono tabular-nums">
                            · {npa
                              ? `NPA (Book ${formatINR(npa.bookLiability, true)} | Notice ${formatINR(npa.contractualLiability, true)})`
                              : sma
                              ? `SMA (Overdue ${formatINR(sma.overdueAmount, true)})`
                              : 'Credit'}
                          </span>
                        </div>
                        <div className="text-slate-500 mt-0.5">
                          Task: <strong className="text-slate-800">{chg.taskType.replace(/_/g, ' ')}</strong> · Assigned{' '}
                          <span className="font-mono">{chg.assignedDateIso}</span>
                          {npa?.address || sma?.address ? ` · ${(npa?.address || sma?.address || '').slice(0, 80)}` : ''}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
                        <div>
                          <span className="text-slate-500 font-sans">Fee: </span>
                          <strong className="text-slate-900">{formatINR(chg.prescribedFee)}</strong>
                        </div>
                        <div>
                          <span className="text-slate-500 font-sans">Paid: </span>
                          <strong className="text-emerald-700">{formatINR(chg.paidAmount)}</strong>
                        </div>
                        <div>
                          <span className="text-slate-500 font-sans">Due: </span>
                          <strong className="text-amber-700">{formatINR(totalDue)}</strong>
                        </div>
                        <div>
                          <span className="text-slate-500 font-sans">Incentive: </span>
                          <strong className="text-blue-700">{formatINR(chg.incentiveAmount)}</strong>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">Task Execution Status</label>
                        <select
                          value={draft.workStatus}
                          onChange={(e) =>
                            updateDraft(chg.id, chg, {
                              workStatus: e.target.value as AssignmentCharge['workStatus'],
                            })
                          }
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                        >
                          <option value="Assigned">Assigned</option>
                          <option value="In_Progress">In Progress</option>
                          <option value="Completed">Completed</option>
                          <option value="Closed">Closed</option>
                        </select>
                      </div>

                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">
                          Claimed Expenses / Charges (INR)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={draft.additionalCharges}
                          onChange={(e) =>
                            updateDraft(chg.id, chg, { additionalCharges: Number(e.target.value) })
                          }
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                        />
                      </div>

                      {(chg.taskType === 'Seizure_Execution' ||
                        activePerson.category === 'Recovery_Seizure_Agent') && (
                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">Seizure Execution Status</label>
                          <select
                            value={draft.seizureStatus}
                            onChange={(e) =>
                              updateDraft(chg.id, chg, { seizureStatus: e.target.value })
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
                      )}

                      {linkedNotice && (
                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">Notice Service Status</label>
                          <select
                            value={draft.noticeStatus}
                            onChange={(e) =>
                              updateDraft(chg.id, chg, {
                                noticeStatus: e.target.value as OutreachLog['noticeStatus'],
                                deliveryStatus:
                                  e.target.value === 'Served' || e.target.value === 'Executed'
                                    ? 'Served'
                                    : draft.deliveryStatus,
                              })
                            }
                            className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                          >
                            <option value="Drafted">Drafted</option>
                            <option value="Printed">Printed</option>
                            <option value="Dispatched">Dispatched</option>
                            <option value="Served">Served to Borrower</option>
                            <option value="Acknowledged">Acknowledged</option>
                            <option value="Executed">Executed</option>
                          </select>
                        </div>
                      )}

                      <div className="sm:col-span-2 lg:col-span-4">
                        <label className="block font-semibold text-slate-700 mb-1">
                          Field Visit / Hearing / Execution Remarks
                        </label>
                        <input
                          type="text"
                          value={draft.notes}
                          onChange={(e) => updateDraft(chg.id, chg, { notes: e.target.value })}
                          placeholder="Enter court hearing date, borrower response, panchnama, or visit summary..."
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex items-center gap-2">
                        {linkedNotice && (
                          <button
                            type="button"
                            onClick={() => setPrintNotice(linkedNotice)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 font-medium"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            Print Assigned Notice
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={savingChargeId === chg.id}
                        onClick={() => handleSaveTask(chg)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 font-medium"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {savingChargeId === chg.id ? 'Syncing Update...' : 'Save & Sync Task Update'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Income Earned & Receivables Breakdown */}
      {portalTab === 'income' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900">Earnings Breakdown by Work Type</h2>
              <div className="space-y-3 text-xs">
                {metrics.incomeByTask.length === 0 ? (
                  <div className="text-slate-500">No fee assignments recorded yet.</div>
                ) : (
                  metrics.incomeByTask.map(([task, vals]) => (
                    <div key={task} className="pb-3 border-b border-slate-100 last:border-b-0 space-y-1">
                      <div className="flex items-center justify-between font-semibold text-slate-900">
                        <span>{task.replace(/_/g, ' ')} ({vals.count} cases)</span>
                        <span className="font-mono tabular-nums text-emerald-700">
                          Paid {formatINR(vals.paid)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-slate-500 font-mono tabular-nums">
                        <span>Billed {formatINR(vals.billed)}</span>
                        <span>Pending {formatINR(Math.max(0, vals.billed - vals.paid))}</span>
                        <span>Incentive {formatINR(vals.incentive)}</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>

            <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
              <h2 className="text-sm font-semibold text-slate-900">Prescribed Schedule & Incentive Terms</h2>
              <div className="grid grid-cols-2 gap-3 pt-1">
                <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                  <div className="text-slate-500">Base Empanelment Fee</div>
                  <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                    {formatINR(activePerson.prescribedBaseFee)}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                  <div className="text-slate-500">Suit / Seizure Rate</div>
                  <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                    {formatINR(activePerson.suitOrSeizureCharge)}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                  <div className="text-slate-500">Recovery Incentive Rate</div>
                  <div className="text-base font-bold font-mono tabular-nums text-blue-700 mt-0.5">
                    {activePerson.incentiveRatePct}%
                  </div>
                </div>
                <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                  <div className="text-slate-500">Flat Closure Bonus</div>
                  <div className="text-base font-bold font-mono tabular-nums text-blue-700 mt-0.5">
                    {formatINR(activePerson.incentiveFlatBonus)}
                  </div>
                </div>
              </div>
              {activePerson.incentiveNotes && (
                <div className="text-slate-600 pt-1">
                  <strong>Terms: </strong>
                  {activePerson.incentiveNotes}
                </div>
              )}
            </section>
          </div>

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 text-sm font-semibold text-slate-900">
              Account-Wise Fee & Incentive Settlement History
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Date</th>
                    <th className="px-4 py-2.5 font-semibold">Account & Borrower</th>
                    <th className="px-4 py-2.5 font-semibold">Task & Status</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Billed Total</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Income Received</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Receivable</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Incentive</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {myCharges.map((chg) => {
                    const billed = chg.prescribedFee + chg.additionalCharges;
                    const due = Math.max(0, billed - chg.paidAmount);
                    return (
                      <tr key={chg.id}>
                        <td className="px-4 py-2.5 font-mono text-slate-600">{chg.assignedDateIso}</td>
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-slate-900">{chg.borrowerName}</div>
                          <div className="font-mono text-slate-500">{chg.accountNo}</div>
                        </td>
                        <td className="px-4 py-2.5">
                          {chg.taskType.replace(/_/g, ' ')} · {chg.workStatus.replace(/_/g, ' ')}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(billed)}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700 font-semibold">
                          {formatINR(chg.paidAmount)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-amber-700">
                          {formatINR(due)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-blue-700">
                          {formatINR(chg.incentiveAmount)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* Tab 3: Performance Review Scorecard & Visual Analytics */}
      {portalTab === 'performance' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <InteractiveDonutChart
              title="Task Execution Status Mix"
              subtitle={`Scoped strictly to ${ROLE_SCOPE_DESCRIPTION[activePerson.category]}`}
              centerLabel="Tasks"
              centerValue={`${metrics.completedTasks}/${myCharges.length}`}
              data={[
                {
                  key: 'Completed',
                  label: 'Completed / Closed',
                  value: metrics.completedTasks,
                  count: metrics.completedTasks,
                  color: '#059669',
                },
                {
                  key: 'In_Progress',
                  label: 'In Progress',
                  value: metrics.inProgressTasks,
                  count: metrics.inProgressTasks,
                  color: '#2563eb',
                },
                {
                  key: 'Assigned',
                  label: 'Newly Assigned',
                  value: metrics.assignedTasks,
                  count: metrics.assignedTasks,
                  color: '#d97706',
                },
              ]}
            />

            <BarComparisonChart
              title="Billed vs Paid Fees & Incentives"
              subtitle="Personal earnings and pending receivables by authorized task category"
              primarySeriesLabel="Total Billed"
              primaryColor="#0f172a"
              secondarySeriesLabel="Paid Income"
              secondaryColor="#059669"
              data={
                metrics.incomeByTask.length > 0
                  ? metrics.incomeByTask.map(([task, vals]): ChartDatum => ({
                      key: task,
                      label: task.replace(/_/g, ' '),
                      value: vals.billed,
                      secondaryValue: vals.paid,
                      count: vals.count,
                      color: '#0f172a',
                    }))
                  : [
                      {
                        key: 'none',
                        label: 'No Tasks',
                        value: 0,
                        secondaryValue: 0,
                        count: 0,
                        color: '#cbd5e1',
                      },
                    ]
              }
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 text-xs">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <ShieldCheck className="w-4 h-4 text-blue-700" />
                  Branch Performance Review Scorecard
                </div>
                <span className="font-semibold text-blue-700">{metrics.ratingTier}</span>
              </div>

              <div className="space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-700 font-medium">Case Completion Rate</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {metrics.completedTasks} / {myCharges.length} ({metrics.completionRate}%)
                    </span>
                  </div>
                  <div className="h-2.5 bg-slate-100 rounded-xs overflow-hidden">
                    <div className="h-full bg-emerald-600" style={{ width: `${metrics.completionRate}%` }} />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-700 font-medium">Norm SLA Adherence Rate</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {metrics.slaOnTrackCount} / {myCharges.length} ({metrics.slaComplianceRate}%)
                    </span>
                  </div>
                  <div className="h-2.5 bg-slate-100 rounded-xs overflow-hidden">
                    <div className="h-full bg-slate-900" style={{ width: `${metrics.slaComplianceRate}%` }} />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-700 font-medium">Notice Service / Execution Rate</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {metrics.noticesExecuted} / {myNotices.length} ({metrics.noticeRate}%)
                    </span>
                  </div>
                  <div className="h-2.5 bg-slate-100 rounded-xs overflow-hidden">
                    <div className="h-full bg-blue-700" style={{ width: `${metrics.noticeRate}%` }} />
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 grid grid-cols-2 gap-4">
                  <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                    <div className="text-slate-500">Portfolio Exposure Handled</div>
                    <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                      {formatINR(metrics.exposureHandled)}
                    </div>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                    <div className="text-slate-500">Exposure Completed / Closed</div>
                    <div className="text-base font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
                      {formatINR(metrics.exposureCompleted)}
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 text-xs">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <UserCheck className="w-4 h-4 text-emerald-700" />
                Assigned Notices &amp; Enforcement Actions ({myNotices.length})
              </div>
              {myNotices.length === 0 ? (
                <div className="text-slate-500 py-6">
                  No legal or seizure notices currently assigned to your code.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {myNotices.map((n) => (
                    <div key={n.id} className="p-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">
                          {n.noticeType.replace(/_/g, ' ')} · {n.borrowerName}
                        </div>
                        <div className="text-slate-500 font-mono">
                          A/c {n.accountNo} · {n.noticeStatus.replace(/_/g, ' ')} · {formatDateDdMmYyyy(n.sentAtIso.slice(0, 10))}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {n.noticeStatus !== 'Served' && n.noticeStatus !== 'Executed' && (
                          <button
                            type="button"
                            onClick={() =>
                              updateOutreachLog(n.id, { noticeStatus: 'Served', deliveryStatus: 'Served' })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-emerald-700 border border-emerald-200 rounded hover:bg-emerald-50"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            Mark Served
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setPrintNotice(n)}
                          className="p-1.5 border border-slate-200 rounded text-slate-700 hover:bg-slate-50"
                          aria-label="Print notice"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {printNotice && (
        <PrintableNoticeModal
          notice={printNotice}
          onClose={() => setPrintNotice(null)}
          onMarkPrinted={(id) => updateOutreachLog(id, { noticeStatus: 'Printed', deliveryStatus: 'Sent' })}
        />
      )}
      </div>
    </div>
  );
}
