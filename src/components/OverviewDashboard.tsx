import React, { useMemo, useState } from 'react';
import { ArrowRight, BarChart3, Bot, FileSpreadsheet, LayoutGrid, Loader2, Lock, Play, UserCheck } from 'lucide-react';
import { useRecovery } from '../context/RecoveryContext';
import { AMOUNT_BUCKETS, formatDateDdMmYyyy, formatINR, matchesAmountBucket } from '../lib/csvParser';
import {
  ActiveView,
  NpaFilterPreset,
  PortfolioBrief,
  SmaFilterPreset,
} from '../types/recovery';
import { BarComparisonChart, InteractiveDonutChart } from './VisualCharts';

interface OverviewDashboardProps {
  onNavigate: (view: ActiveView, preset?: NpaFilterPreset | SmaFilterPreset) => void;
}

export function OverviewDashboard({ onNavigate }: OverviewDashboardProps) {
  const {
    npaAccounts,
    smaAccounts,
    npaDataDate,
    smaDataDate,
    caseworkMap,
    outreachLogs,
    empanelledPersons,
    assignmentCharges,
    loadingData,
    dataError,
    runAutoFollowUpSweep,
    openAccountDrawer,
    openUploadModal,
    branchRole,
    associateSession,
    openLoginHub,
    openAssociateWorkspace,
    notify,
  } = useRecovery();

  const [analyticsMode, setAnalyticsMode] = useState<'charts' | 'matrix'>('charts');
  const [aiBrief, setAiBrief] = useState<PortfolioBrief | null>(null);
  const [briefLoading, setBriefLoading] = useState(false);
  const [briefError, setBriefError] = useState<string | null>(null);

  const stats = useMemo(() => {
    const npaContractual = npaAccounts.reduce((acc, a) => acc + a.contractualLiability, 0);
    const npaBook = npaAccounts.reduce((acc, a) => acc + a.bookLiability, 0);
    const smaOverdue = smaAccounts.reduce((acc, a) => acc + a.overdueAmount, 0);
    const smaLiability = smaAccounts.reduce((acc, a) => acc + a.liability, 0);
    const smaCaSbPool = smaAccounts.reduce((acc, a) => acc + (a.caSbBalance || 0), 0);
    const smaCaSbCount = smaAccounts.filter((a) => a.caSbBalance > 0).length;

    const caseList = Object.values(caseworkMap);
    const suitsFiled = caseList.filter((c) => c.suitFile.suitFiled).length;
    const cgtmseCovered = caseList.filter((c) => c.cgtmse.isCovered).length;
    const cgtmseRecovered = caseList.reduce(
      (sum, c) => sum + (c.cgtmse.claimReceiptAmount || 0) + (c.cgtmse.refundAmount || 0),
      0
    );
    const activeSeizures = caseList.filter(
      (c) => c.seizureTracking.seizureStatus && c.seizureTracking.seizureStatus !== 'None'
    ).length;

    const deliveredLogs = outreachLogs.filter((l) =>
      ['Delivered', 'Read', 'Served', 'Responded'].includes(l.deliveryStatus)
    ).length;

    const totalChargesPrescribed = assignmentCharges.reduce(
      (sum, c) => sum + c.prescribedFee + c.additionalCharges,
      0
    );
    const totalChargesPaid = assignmentCharges.reduce((sum, c) => sum + c.paidAmount, 0);
    const pendingCharges = Math.max(0, totalChargesPrescribed - totalChargesPaid);
    const completedAssignments = assignmentCharges.filter(
      (c) => c.workStatus === 'Completed' || c.workStatus === 'Closed'
    ).length;

    const sma2Count = smaAccounts.filter((s) => s.revisedCategory === 'SMA2').length;
    const imminentSlippage = smaAccounts.filter((s) => s.daysToNpa !== null && s.daysToNpa <= 15).length;
    const autoCadenceActive = caseList.filter(
      (c) => c.portfolioType === 'SMA' && c.autoCadence !== 'None'
    ).length;

    const buckets = AMOUNT_BUCKETS.map((b) => {
      const npaMatch = npaAccounts.filter((a) => matchesAmountBucket(a.bookLiability, b.key));
      const smaMatch = smaAccounts.filter((a) => matchesAmountBucket(a.overdueAmount, b.key));
      return {
        ...b,
        npaCount: npaMatch.length,
        npaAmount: npaMatch.reduce((s, a) => s + a.bookLiability, 0),
        npaContractual: npaMatch.reduce((s, a) => s + a.contractualLiability, 0),
        smaCount: smaMatch.length,
        smaAmount: smaMatch.reduce((s, a) => s + a.overdueAmount, 0),
      };
    });

    // NPA Asset Class breakdown (Classified by Book Liability)
    const assetClasses = [
      { key: 'SUB-STANDARD', label: 'Sub-Standard' },
      { key: 'D1', label: 'Doubtful D1' },
      { key: 'D2', label: 'Doubtful D2' },
      { key: 'D3', label: 'Doubtful D3' },
      { key: 'LOSS', label: 'Loss Assets' },
    ].map((g) => {
      const matches = npaAccounts.filter((a) =>
        g.key === 'SUB-STANDARD' || g.key === 'LOSS'
          ? a.assetClass.toUpperCase() === g.key
          : a.doubtfulType.toUpperCase() === g.key
      );
      return {
        ...g,
        count: matches.length,
        amount: matches.reduce((s, a) => s + a.bookLiability, 0),
        contractual: matches.reduce((s, a) => s + a.contractualLiability, 0),
      };
    });

    // NPA Sector breakdown (Classified by Book Liability)
    const npaSectors = ['AGRICULTURE', 'MSME', 'RETAIL', 'OTHERS'].map((sec) => {
      const matches = npaAccounts.filter((a) => a.sector.toUpperCase() === sec);
      return {
        key: sec,
        label: sec.charAt(0) + sec.slice(1).toLowerCase(),
        count: matches.length,
        amount: matches.reduce((s, a) => s + a.bookLiability, 0),
        contractual: matches.reduce((s, a) => s + a.contractualLiability, 0),
      };
    });

    // SMA Categories breakdown
    const smaCategories = ['SMA0', 'SMA1', 'SMA2'].map((cat) => {
      const matches = smaAccounts.filter((s) => s.revisedCategory === cat);
      return {
        key: cat,
        count: matches.length,
        overdue: matches.reduce((s, a) => s + a.overdueAmount, 0),
        liability: matches.reduce((s, a) => s + a.liability, 0),
      };
    });

    // Follow-up stage funnel
    const ptpCommitmentTotal = caseList
      .filter((c) => c.ptpAmount > 0)
      .reduce((s, c) => s + c.ptpAmount, 0);

    const statusCounts = {
      Contacted: caseList.filter((c) => c.followUpStatus === 'Contacted').length,
      PTP_Active: caseList.filter((c) => c.followUpStatus === 'PTP_Active').length,
      Legal_Initiated: caseList.filter((c) => c.followUpStatus === 'Legal_Initiated').length,
      Seizure_Assigned: caseList.filter((c) => c.followUpStatus === 'Seizure_Assigned').length,
      Settled_Closed: caseList.filter(
        (c) => c.followUpStatus === 'Settled' || c.followUpStatus === 'Closed'
      ).length,
    };

    // Channel Outreach Performance
    const channels = (['IVR', 'SMS', 'WhatsApp', 'Email', 'Notice'] as const).map((ch) => {
      const logs = outreachLogs.filter((l) => l.channel === ch);
      const success = logs.filter((l) =>
        ['Delivered', 'Read', 'Served', 'Responded'].includes(l.deliveryStatus)
      ).length;
      return {
        channel: ch,
        total: logs.length,
        success,
        rate: logs.length > 0 ? Math.round((success / logs.length) * 100) : 0,
      };
    });

    // Empanelled Team Execution Leaderboard
    const teamPerformance = empanelledPersons
      .map((p) => {
        const tasks = assignmentCharges.filter((c) => c.personId === p.id);
        const done = tasks.filter(
          (c) => c.workStatus === 'Completed' || c.workStatus === 'Closed'
        ).length;
        const paid = tasks.reduce((s, c) => s + c.paidAmount, 0);
        const billed = tasks.reduce((s, c) => s + c.prescribedFee + c.additionalCharges, 0);
        return {
          person: p,
          assigned: tasks.length,
          done,
          rate: tasks.length > 0 ? Math.round((done / tasks.length) * 100) : 0,
          paid,
          pending: Math.max(0, billed - paid),
        };
      })
      .sort((a, b) => b.assigned - a.assigned || b.done - a.done)
      .slice(0, 5);

    return {
      npaContractual,
      npaBook,
      smaOverdue,
      smaLiability,
      smaCaSbPool,
      smaCaSbCount,
      suitsFiled,
      cgtmseCovered,
      cgtmseRecovered,
      activeSeizures,
      deliveredLogs,
      pendingCharges,
      completedAssignments,
      sma2Count,
      imminentSlippage,
      autoCadenceActive,
      buckets,
      assetClasses,
      npaSectors,
      smaCategories,
      ptpCommitmentTotal,
      statusCounts,
      channels,
      teamPerformance,
    };
  }, [npaAccounts, smaAccounts, caseworkMap, outreachLogs, empanelledPersons, assignmentCharges]);

  const maxBucketAmount = useMemo(
    () => Math.max(1, ...stats.buckets.map((b) => Math.max(b.npaAmount, b.smaAmount))),
    [stats.buckets]
  );

  const urgentSmaQueue = useMemo(
    () =>
      [...smaAccounts]
        .sort((a, b) => (a.daysToNpa ?? 999) - (b.daysToNpa ?? 999))
        .slice(0, 6),
    [smaAccounts]
  );

  const highValueNpaQueue = useMemo(
    () =>
      [...npaAccounts]
        .sort((a, b) => b.bookLiability - a.bookLiability)
        .slice(0, 6),
    [npaAccounts]
  );

  async function handleGenerateAiBrief() {
    setBriefLoading(true);
    setBriefError(null);
    try {
      const res = await fetch('/api/ai/portfolio-brief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          summaryStats: {
            npaCount: npaAccounts.length,
            npaContractual: stats.npaContractual,
            npaBook: stats.npaBook,
            smaCount: smaAccounts.length,
            smaOverdue: stats.smaOverdue,
            sma2Count: stats.sma2Count,
            imminentSlippage15Days: stats.imminentSlippage,
            suitsFiled: stats.suitsFiled,
            activeSeizures: stats.activeSeizures,
            buckets: stats.buckets.map((b) => ({
              band: b.label,
              npaCount: b.npaCount,
              npaAmount: b.npaAmount,
              smaCount: b.smaCount,
              smaOverdue: b.smaAmount,
            })),
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'AI brief generation failed.');
      setAiBrief(data);
      notify('AI Portfolio Curtailment Brief updated.', 'success');
    } catch (err) {
      setBriefError(err instanceof Error ? err.message : 'Unable to reach Gemini AI service.');
    } finally {
      setBriefLoading(false);
    }
  }

  if (loadingData) {
    return (
      <div className="space-y-4">
        <div className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (dataError) {
    return (
      <div className="bg-white border border-red-200 rounded-xl p-6 text-sm text-red-700">
        {dataError}
      </div>
    );
  }

  const ts = Date.now();

  return (
    <div className="space-y-6">
      {/* Executive Header Strip */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="text-xs font-medium text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>Saundatti Branch [00691] · Regional Office Belagavi · Circle Office Hubballi</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-slate-700 font-semibold">
              NPA Data As On: {formatDateDdMmYyyy(npaDataDate)}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-amber-800 font-semibold">
              SMA Data As On: {formatDateDdMmYyyy(smaDataDate)}
            </span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">
            Branch Credit Recovery & Legal Command
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg text-xs">
            <button
              type="button"
              onClick={() => setAnalyticsMode('charts')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md font-medium whitespace-nowrap ${
                analyticsMode === 'charts' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              Visual Charts
            </button>
            <button
              type="button"
              onClick={() => setAnalyticsMode('matrix')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md font-medium whitespace-nowrap ${
                analyticsMode === 'matrix' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              Matrix Bars
            </button>
          </div>
          <button
            type="button"
            onClick={() => openUploadModal('NPA')}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
            title={branchRole === 'branch_admin' ? 'Import NPA or SMA Excel / CSV' : 'Branch Admin required for Excel / CSV upload'}
          >
            {branchRole === 'branch_admin' ? (
              <FileSpreadsheet className="w-3.5 h-3.5 text-slate-500" />
            ) : (
              <Lock className="w-3.5 h-3.5 text-slate-400" />
            )}
            {branchRole === 'branch_admin' ? 'Import Excel / CSV' : 'Admin: Import Excel'}
          </button>
          <button
            type="button"
            onClick={() =>
              associateSession ? openAssociateWorkspace() : openLoginHub('associate')
            }
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <UserCheck className="w-3.5 h-3.5 text-blue-700" />
            {associateSession
              ? `My Portal (${associateSession.empanelmentCode})`
              : 'Associate / Staff Login'}
          </button>
          <button
            type="button"
            onClick={() => runAutoFollowUpSweep()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            Run Scheduled Auto-Followup
          </button>
        </div>
      </div>

      {/* 4-Column Executive KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('npa', { bucket: 'ALL', assetClass: 'ALL', sector: 'ALL', priorityMode: 'ALL', timestamp: ts })}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-blue-400 transition-colors"
        >
          <div className="text-xs font-medium text-slate-500">NPA Book Liability (Classification)</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {formatINR(stats.npaBook, true)}
          </div>
          <div className="text-xs text-slate-500 mt-2 flex items-center gap-1.5">
            <span className="font-mono tabular-nums text-slate-700">{npaAccounts.length} accounts</span>
            <span aria-hidden="true">·</span>
            <span>Contractual Notice Basis {formatINR(stats.npaContractual, true)}</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('sma', { bucket: 'ALL', category: 'ALL', priorityMode: 'IMMINENT_NPA', timestamp: ts })}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-amber-400 transition-colors"
        >
          <div className="text-xs font-medium text-slate-500">SMA Overdue & Slippage Risk</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1.5">
            {formatINR(stats.smaOverdue, true)}
          </div>
          <div className="text-xs text-slate-500 mt-2 flex items-center gap-1.5">
            <span className="font-mono tabular-nums text-red-700">{stats.imminentSlippage} due &le;15d</span>
            <span aria-hidden="true">·</span>
            <span>{stats.sma2Count} SMA2</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('npa', { priorityMode: 'SUIT_FILED', timestamp: ts })}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-slate-400 transition-colors"
        >
          <div className="text-xs font-medium text-slate-500">Suits, Seizures & CGTMSE</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {stats.suitsFiled} Suits · {stats.activeSeizures} Seizures
          </div>
          <div className="text-xs text-slate-500 mt-2 flex items-center gap-1.5">
            <span>{stats.cgtmseCovered} CGTMSE active</span>
            <span aria-hidden="true">·</span>
            <span>{formatINR(stats.cgtmseRecovered, true)} realized</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('empanelled')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-slate-400 transition-colors"
        >
          <div className="text-xs font-medium text-slate-500">Outreach & Agent Execution</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {stats.deliveredLogs}/{outreachLogs.length} Delivered
          </div>
          <div className="text-xs text-slate-500 mt-2 flex items-center gap-1.5">
            <span className="font-mono tabular-nums text-emerald-700">
              {stats.completedAssignments}/{assignmentCharges.length} tasks done
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-slate-700">Due {formatINR(stats.pendingCharges)}</span>
          </div>
        </button>
      </div>

      {/* Interactive Visual Charts OR Portfolio Matrix Breakdown */}
      {analyticsMode === 'charts' ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <InteractiveDonutChart
              title="NPA Classification by IRAC Asset Class (Book Liability)"
              subtitle={`NPA As On ${formatDateDdMmYyyy(npaDataDate)} · Click any slice to open filtered NPA Desk`}
              centerLabel="NPA Book"
              centerValue={formatINR(stats.npaBook, true)}
              data={stats.assetClasses.map((ac, i) => ({
                key: ac.key,
                label: ac.label,
                value: ac.amount,
                count: ac.count,
                color: ['#0f172a', '#1d4ed8', '#0284c7', '#d97706', '#dc2626'][i % 5],
              }))}
              onSelect={(key) =>
                onNavigate('npa', { assetClass: key, bucket: 'ALL', sector: 'ALL', priorityMode: 'ALL', timestamp: ts })
              }
            />

            <InteractiveDonutChart
              title="SMA Aging Mix by Overdue Exposure"
              subtitle={`SMA As On ${formatDateDdMmYyyy(smaDataDate)} · Click any aging bucket to isolate prevention queue`}
              centerLabel="SMA Overdue"
              centerValue={formatINR(stats.smaOverdue, true)}
              data={stats.smaCategories.map((cat) => ({
                key: cat.key,
                label: cat.key,
                value: cat.overdue,
                count: cat.count,
                color: cat.key === 'SMA2' ? '#dc2626' : cat.key === 'SMA1' ? '#d97706' : '#334155',
              }))}
              onSelect={(key) =>
                onNavigate('sma', { category: key, bucket: 'ALL', priorityMode: 'ALL', timestamp: ts })
              }
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <div className="lg:col-span-7">
              <BarComparisonChart
                title="Amount-Range Classification (NPA Book Liability vs SMA Overdue)"
                subtitle="NPA grouped strictly by Book Liability; Notices claim Contractual Dues · Click any band to open NPA Desk"
                primarySeriesLabel="NPA Book Liability"
                primaryColor="#0f172a"
                secondarySeriesLabel="SMA Overdue"
                secondaryColor="#d97706"
                data={stats.buckets.map((b) => ({
                  key: b.key,
                  label: b.label,
                  value: b.npaAmount,
                  count: b.npaCount + b.smaCount,
                  secondaryValue: b.smaAmount,
                  color: '#0f172a',
                }))}
                onSelect={(key) => onNavigate('npa', { bucket: key as any, timestamp: ts })}
              />
            </div>

            <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Bot className="w-4 h-4 text-blue-700 shrink-0" />
                    <h2 className="text-base font-semibold text-slate-900">AI Curtailment Strategist</h2>
                  </div>
                  <button
                    type="button"
                    disabled={briefLoading}
                    onClick={handleGenerateAiBrief}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    {briefLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                    {aiBrief ? 'Refresh Brief' : 'Analyze Portfolio'}
                  </button>
                </div>

                {briefError && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                    {briefError}
                  </div>
                )}

                {aiBrief ? (
                  <div className="space-y-3 text-sm">
                    <div className="font-semibold text-slate-900">{aiBrief.headline}</div>
                    <div className="space-y-1.5">
                      <div className="text-xs font-semibold text-slate-500">Curtailment Insights</div>
                      <ul className="space-y-1 text-xs text-slate-700 list-disc pl-4">
                        {aiBrief.curtailmentInsights.map((ins, i) => (
                          <li key={i}>{ins}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="space-y-1.5">
                      <div className="text-xs font-semibold text-slate-500">Immediate Branch Priorities</div>
                      <ul className="space-y-1 text-xs text-slate-700 list-disc pl-4">
                        {aiBrief.topPriorities.map((p, i) => (
                          <li key={i}>{p}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="pt-2 border-t border-slate-100 text-xs text-slate-600">
                      <span className="font-semibold text-slate-800">Recommended Campaign: </span>
                      {aiBrief.recommendedCampaign}
                    </div>
                  </div>
                ) : (
                  <div className="py-4 text-xs text-slate-500 space-y-2 leading-relaxed">
                    <p>
                      Run AI Portfolio Analysis to synthesize SMA slippage windows, Book Liability classification bands,
                      Contractual claim recovery potential, CGTMSE MSME eligibility, and DRT / Lok Adalat actions.
                    </p>
                    <p className="text-slate-700 font-medium">
                      Live Snapshot: {stats.imminentSlippage} SMA accounts face NPA slippage within 15 days;{' '}
                      {stats.buckets.find((b) => b.key === 'ABOVE_25L')?.npaCount ?? 0} NPA accounts exceed Rs 25 Lakh Book Liability.
                    </p>
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() => onNavigate('npa', { priorityMode: 'HIGH_VALUE', timestamp: ts })}
                  className="inline-flex items-center gap-1 font-medium text-blue-700 hover:text-blue-900"
                >
                  High-Value NPA Queue <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('sma', { priorityMode: 'SMA2_CRITICAL', timestamp: ts })}
                  className="inline-flex items-center gap-1 font-medium text-blue-700 hover:text-blue-900"
                >
                  SMA2 Critical Queue <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </section>
          </div>
        </div>
      ) : (
      <>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* NPA Classification & Sector Drill-Down */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">NPA Asset & Sector Analytics (Book Liability)</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Classified by Book Liability · Click any bar to open filtered NPA accounts.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('npa', { bucket: 'ALL', assetClass: 'ALL', sector: 'ALL', priorityMode: 'ALL', timestamp: ts })}
              className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
            >
              Open NPA Desk
            </button>
          </div>

          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-slate-700">By IRAC Asset Classification (Book Liability)</div>
            {stats.assetClasses.map((ac) => {
              const pct = Math.max(ac.count > 0 ? 3 : 0, Math.round((ac.amount / Math.max(1, stats.npaBook)) * 100));
              return (
                <button
                  key={ac.key}
                  type="button"
                  onClick={() => onNavigate('npa', { assetClass: ac.key, bucket: 'ALL', sector: 'ALL', priorityMode: 'ALL', timestamp: ts })}
                  className="w-full text-left group space-y-1"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-800 group-hover:text-blue-700">{ac.label}</span>
                    <span className="font-mono tabular-nums text-slate-600">
                      {ac.count} accts · Book {formatINR(ac.amount, true)} ({pct}%)
                    </span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded-xs overflow-hidden">
                    <div className="h-full bg-slate-900 group-hover:bg-blue-700 transition-colors" style={{ width: `${pct}%` }} />
                  </div>
                </button>
              );
            })}
          </div>

          <div className="pt-3 border-t border-slate-100 space-y-2">
            <div className="text-xs font-semibold text-slate-700">By Credit Sector (Click to Filter)</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {stats.npaSectors.map((sec) => (
                <button
                  key={sec.key}
                  type="button"
                  onClick={() => onNavigate('npa', { sector: sec.key, bucket: 'ALL', assetClass: 'ALL', priorityMode: 'ALL', timestamp: ts })}
                  className="text-left p-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:border-blue-400 hover:bg-white transition-colors"
                >
                  <div className="text-[11px] text-slate-500 font-medium">{sec.label}</div>
                  <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">{sec.count}</div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-600">Book {formatINR(sec.amount, true)}</div>
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* SMA Aging, Slippage Countdown & Liquidity Set-Off Analytics */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">SMA Slippage & Set-Off Analytics</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Click any SMA bucket or risk trigger to isolate prevention queues.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('sma', { bucket: 'ALL', category: 'ALL', priorityMode: 'ALL', timestamp: ts })}
              className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
            >
              Open SMA Desk
            </button>
          </div>

          <div className="space-y-3">
            <div className="text-xs font-semibold text-slate-700">By Revised SMA Aging Bucket</div>
            {stats.smaCategories.map((cat) => {
              const pct = Math.max(cat.count > 0 ? 4 : 0, Math.round((cat.overdue / Math.max(1, stats.smaOverdue)) * 100));
              const barColor =
                cat.key === 'SMA2' ? 'bg-red-700' : cat.key === 'SMA1' ? 'bg-amber-600' : 'bg-slate-700';
              return (
                <button
                  key={cat.key}
                  type="button"
                  onClick={() => onNavigate('sma', { category: cat.key, bucket: 'ALL', priorityMode: 'ALL', timestamp: ts })}
                  className="w-full text-left group space-y-1"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800 group-hover:text-amber-700">
                      {cat.key} ({cat.count} accounts)
                    </span>
                    <span className="font-mono tabular-nums text-slate-600">
                      Overdue {formatINR(cat.overdue)} · Liab {formatINR(cat.liability, true)}
                    </span>
                  </div>
                  <div className="h-2.5 bg-slate-100 rounded-xs overflow-hidden">
                    <div className={`h-full ${barColor} transition-all`} style={{ width: `${pct}%` }} />
                  </div>
                </button>
              );
            })}
          </div>

          <div className="pt-3 border-t border-slate-100 space-y-2">
            <div className="text-xs font-semibold text-slate-700">Preventive Action Triggers</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => onNavigate('sma', { priorityMode: 'IMMINENT_NPA', category: 'ALL', bucket: 'ALL', timestamp: ts })}
                className="text-left p-3 rounded-lg border border-slate-200 bg-slate-50 hover:border-red-400 hover:bg-white transition-colors"
              >
                <div className="text-[11px] text-slate-500">NPA Slippage &le; 15d</div>
                <div className="text-base font-bold font-mono tabular-nums text-red-700 mt-0.5">
                  {stats.imminentSlippage} accts
                </div>
                <div className="text-[11px] text-slate-600">Immediate call queue</div>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('sma', { priorityMode: 'CASB_SETOFF', category: 'ALL', bucket: 'ALL', timestamp: ts })}
                className="text-left p-3 rounded-lg border border-slate-200 bg-slate-50 hover:border-emerald-500 hover:bg-white transition-colors"
              >
                <div className="text-[11px] text-slate-500">CA/SB Set-Off Pool</div>
                <div className="text-base font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
                  {formatINR(stats.smaCaSbPool)}
                </div>
                <div className="text-[11px] text-slate-600 font-mono">{stats.smaCaSbCount} funded accounts</div>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('sma', { priorityMode: 'AUTO_ACTIVE', category: 'ALL', bucket: 'ALL', timestamp: ts })}
                className="text-left p-3 rounded-lg border border-slate-200 bg-slate-50 hover:border-blue-500 hover:bg-white transition-colors"
              >
                <div className="text-[11px] text-slate-500">Auto-Cadence Active</div>
                <div className="text-base font-bold font-mono tabular-nums text-blue-700 mt-0.5">
                  {stats.autoCadenceActive} accts
                </div>
                <div className="text-[11px] text-slate-600">Scheduled IVR / SMS</div>
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* Amount-Range Insights + AI Strategist Brief */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Amount-Range Recovery & Curtailment Matrix (Book Liability)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Click any exposure band to drill directly into filtered NPA or SMA action queues.
                </p>
              </div>
              <div className="flex items-center gap-4 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 bg-slate-900 inline-block rounded-xs" />
                  NPA Book Liability
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 bg-amber-600 inline-block rounded-xs" />
                  SMA Overdue
                </span>
              </div>
            </div>

            <div className="mt-6 space-y-4">
              {stats.buckets.map((bucket) => {
                const npaPct = Math.max(2, Math.round((bucket.npaAmount / maxBucketAmount) * 100));
                const smaPct = Math.max(
                  bucket.smaAmount > 0 ? 2 : 0,
                  Math.round((bucket.smaAmount / maxBucketAmount) * 100)
                );
                return (
                  <div key={bucket.key} className="space-y-1.5 pb-3 border-b border-slate-100 last:border-b-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-800">{bucket.label}</span>
                      <div className="flex items-center gap-3 font-mono tabular-nums text-slate-600">
                        <button
                          type="button"
                          onClick={() => onNavigate('npa', { bucket: bucket.key, timestamp: ts })}
                          className="hover:text-blue-700 underline-offset-2 hover:underline"
                        >
                          {bucket.npaCount} NPA Book ({formatINR(bucket.npaAmount, true)})
                        </button>
                        <span aria-hidden="true">·</span>
                        <button
                          type="button"
                          onClick={() => onNavigate('sma', { bucket: bucket.key, timestamp: ts })}
                          className="hover:text-amber-700 underline-offset-2 hover:underline"
                        >
                          {bucket.smaCount} SMA ({formatINR(bucket.smaAmount, true)})
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="h-2.5 bg-slate-100 rounded-xs overflow-hidden">
                        <div className="h-full bg-slate-900 transition-all" style={{ width: `${npaPct}%` }} />
                      </div>
                      <div className="h-2 bg-slate-100 rounded-xs overflow-hidden">
                        <div className="h-full bg-amber-600 transition-all" style={{ width: `${smaPct}%` }} />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Bot className="w-4 h-4 text-blue-700 shrink-0" />
                <h2 className="text-base font-semibold text-slate-900">AI Curtailment Strategist</h2>
              </div>
              <button
                type="button"
                disabled={briefLoading}
                onClick={handleGenerateAiBrief}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              >
                {briefLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                {aiBrief ? 'Refresh Brief' : 'Analyze Portfolio'}
              </button>
            </div>

            {briefError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                {briefError}
              </div>
            )}

            {aiBrief ? (
              <div className="space-y-3 text-sm">
                <div className="font-semibold text-slate-900">{aiBrief.headline}</div>
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-500">Curtailment Insights</div>
                  <ul className="space-y-1 text-xs text-slate-700 list-disc pl-4">
                    {aiBrief.curtailmentInsights.map((ins, i) => (
                      <li key={i}>{ins}</li>
                    ))}
                  </ul>
                </div>
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-500">Immediate Branch Priorities</div>
                  <ul className="space-y-1 text-xs text-slate-700 list-disc pl-4">
                    {aiBrief.topPriorities.map((p, i) => (
                      <li key={i}>{p}</li>
                    ))}
                  </ul>
                </div>
                <div className="pt-2 border-t border-slate-100 text-xs text-slate-600">
                  <span className="font-semibold text-slate-800">Recommended Campaign: </span>
                  {aiBrief.recommendedCampaign}
                </div>
              </div>
            ) : (
              <div className="py-6 text-xs text-slate-500 space-y-2 leading-relaxed">
                <p>
                  Run AI Portfolio Analysis to synthesize SMA slippage windows, Book Liability classification bands,
                  CGTMSE MSME eligibility, and DRT / Lok Adalat / Revenue Recovery suit recommendations.
                </p>
                <p className="text-slate-700 font-medium">
                  Live Snapshot: {stats.imminentSlippage} SMA accounts face NPA slippage within 15 days;{' '}
                  {stats.buckets.find((b) => b.key === 'ABOVE_25L')?.npaCount ?? 0} NPA accounts exceed Rs 25 Lakh Book Liability.
                </p>
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
            <button
              type="button"
              onClick={() => onNavigate('npa', { priorityMode: 'HIGH_VALUE', timestamp: ts })}
              className="inline-flex items-center gap-1 font-medium text-blue-700 hover:text-blue-900"
            >
              High-Value NPA Queue <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('sma', { priorityMode: 'SMA2_CRITICAL', timestamp: ts })}
              className="inline-flex items-center gap-1 font-medium text-blue-700 hover:text-blue-900"
            >
              SMA2 Critical Queue <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </section>
      </div>
      </>
      )}

      {/* Recovery Performance Analytics Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Follow-Up Conversion Funnel */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Casework Stage Funnel</h2>
            <span className="text-xs font-mono tabular-nums text-emerald-700 font-semibold">
              PTP {formatINR(stats.ptpCommitmentTotal, true)}
            </span>
          </div>
          <div className="space-y-2.5 text-xs">
            {[
              { label: 'Contacted Borrowers', val: stats.statusCounts.Contacted, onClick: () => onNavigate('registry') },
              {
                label: 'Active PTP Commitments',
                val: stats.statusCounts.PTP_Active,
                onClick: () => onNavigate('registry'),
              },
              {
                label: 'Legal / Suit Initiated',
                val: stats.statusCounts.Legal_Initiated,
                onClick: () => onNavigate('npa', { priorityMode: 'SUIT_FILED', timestamp: ts }),
              },
              {
                label: 'Seizure Agent Assigned',
                val: stats.statusCounts.Seizure_Assigned,
                onClick: () => onNavigate('npa', { priorityMode: 'SEIZURE_ACTIVE', timestamp: ts }),
              },
              {
                label: 'Settled / Closed',
                val: stats.statusCounts.Settled_Closed,
                onClick: () => onNavigate('npa'),
              },
            ].map((row) => {
              const totalActive = Math.max(1, Object.keys(caseworkMap).length);
              const pct = Math.min(100, Math.max(row.val > 0 ? 6 : 0, Math.round((row.val / totalActive) * 100)));
              return (
                <button
                  key={row.label}
                  type="button"
                  onClick={row.onClick}
                  className="w-full text-left space-y-1 group"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-slate-700 group-hover:text-blue-700">{row.label}</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900">{row.val}</span>
                  </div>
                  <div className="h-1.5 bg-slate-100 rounded-xs overflow-hidden">
                    <div className="h-full bg-blue-700" style={{ width: `${pct}%` }} />
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Channel Delivery Analytics */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Outreach Channel Performance</h2>
            <button
              type="button"
              onClick={() => onNavigate('registry')}
              className="text-xs text-blue-700 hover:underline"
            >
              Registry
            </button>
          </div>
          <div className="space-y-2.5 text-xs">
            {stats.channels.map((ch) => (
              <button
                key={ch.channel}
                type="button"
                onClick={() => onNavigate('registry')}
                className="w-full text-left space-y-1 group"
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium text-slate-800 group-hover:text-blue-700">{ch.channel}</span>
                  <span className="font-mono tabular-nums text-slate-600">
                    {ch.success}/{ch.total} ({ch.rate}%)
                  </span>
                </div>
                <div className="h-1.5 bg-slate-100 rounded-xs overflow-hidden">
                  <div className="h-full bg-emerald-600" style={{ width: `${ch.rate}%` }} />
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* Empanelled Execution Performance */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Empanelled Execution & Staff</h2>
            <button
              type="button"
              onClick={() => onNavigate('empanelled')}
              className="text-xs text-blue-700 hover:underline"
            >
              Bulk Assign
            </button>
          </div>
          <div className="space-y-2.5 text-xs">
            {stats.teamPerformance.map((tp) => (
              <button
                key={tp.person.id}
                type="button"
                onClick={() => onNavigate('empanelled')}
                className="w-full text-left space-y-1 group"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-800 truncate group-hover:text-blue-700">
                    {tp.person.name}
                  </span>
                  <span className="font-mono tabular-nums text-slate-600 whitespace-nowrap">
                    {tp.done}/{tp.assigned} done · Paid {formatINR(tp.paid, true)}
                  </span>
                </div>
                <div className="h-1.5 bg-slate-100 rounded-xs overflow-hidden">
                  <div className="h-full bg-slate-900" style={{ width: `${tp.rate}%` }} />
                </div>
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* Dual Priority Queues */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Priority Queue · Imminent SMA Slippage</h2>
              <p className="text-xs text-slate-500">Ordered by nearest Revised NPA Date</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('sma', { priorityMode: 'IMMINENT_NPA', timestamp: ts })}
              className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
            >
              View All {smaAccounts.length}
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Borrower / Account</th>
                  <th className="px-4 py-2.5 font-medium">Category</th>
                  <th className="px-4 py-2.5 font-medium text-right">Overdue</th>
                  <th className="px-4 py-2.5 font-medium text-right">Rev NPA</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {urgentSmaQueue.map((acct) => (
                  <tr
                    key={acct.accountNo}
                    onClick={() => openAccountDrawer('SMA', acct.accountNo)}
                    className="hover:bg-slate-50 cursor-pointer transition-colors"
                  >
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900 truncate max-w-[200px]">{acct.borrowerName}</div>
                      <div className="font-mono tabular-nums text-slate-500">{acct.accountNo} · {acct.sector}</div>
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums">
                      <span className={acct.revisedCategory === 'SMA2' ? 'text-red-700 font-semibold' : 'text-amber-700 font-medium'}>
                        {acct.revisedCategory} ({acct.revisedOverdueDays}d)
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900">
                      {formatINR(acct.overdueAmount)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                      {acct.revNpaDate}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Priority Queue · Top NPA Book Liabilities</h2>
              <p className="text-xs text-slate-500">Classified by Book Liability · Notices claim Contractual Dues</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('npa', { priorityMode: 'HIGH_VALUE', timestamp: ts })}
              className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
            >
              View All {npaAccounts.length}
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Borrower / Account</th>
                  <th className="px-4 py-2.5 font-medium">Asset Class</th>
                  <th className="px-4 py-2.5 font-medium text-right">Book / Contractual</th>
                  <th className="px-4 py-2.5 font-medium text-right">Case Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {highValueNpaQueue.map((acct) => {
                  const cw = caseworkMap[`NPA_${acct.accountNo}`];
                  return (
                    <tr
                      key={acct.accountNo}
                      onClick={() => openAccountDrawer('NPA', acct.accountNo)}
                      className="hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-900 truncate max-w-[200px]">{acct.borrowerName}</div>
                        <div className="font-mono tabular-nums text-slate-500">{acct.accountNo} · {acct.sector}</div>
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">
                        {acct.assetClass} {acct.doubtfulType ? `(${acct.doubtfulType})` : ''}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-medium text-slate-900">
                        <div>{formatINR(acct.bookLiability)}</div>
                        <div className="text-[11px] text-slate-500 font-normal">
                          Cont. {formatINR(acct.contractualLiability, true)}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right text-slate-600">
                        {cw?.suitFile.suitFiled
                          ? cw.suitFile.caseNumber || 'Suit Filed'
                          : cw?.followUpStatus.replace(/_/g, ' ') || 'Pending'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
