import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  CalendarClock,
  Download,
  FileSpreadsheet,
  LayoutGrid,
  Lock,
  Phone,
  Play,
  Search,
  User,
} from 'lucide-react';
import { useRecovery } from '../context/RecoveryContext';
import {
  AMOUNT_BUCKETS,
  exportSmaCsv,
  extractVillageArea,
  formatDateDdMmYyyy,
  formatINR,
  matchesAmountBucket,
  normalizePhoneKey,
} from '../lib/csvParser';
import { evaluateAccountNorm, PRIORITY_LABELS } from '../lib/recoveryNorms';
import { AmountBucketKey, EvaluatedNormResult, SMAAccount, SmaFilterPreset } from '../types/recovery';
import { BarComparisonChart, InteractiveDonutChart } from './VisualCharts';

interface SMADashboardProps {
  filterPreset?: SmaFilterPreset;
}

type SmaPriorityMode =
  | 'ALL'
  | 'P1_CRITICAL'
  | 'SLA_DUE'
  | 'IMMINENT_NPA'
  | 'SMA2_CRITICAL'
  | 'CASB_SETOFF'
  | 'AUTO_ACTIVE';

type SmaGroupView = 'account' | 'customer' | 'mobile';
type SmaSortBy =
  | 'days_to_npa'
  | 'overdue_desc'
  | 'village_asc'
  | 'village_desc'
  | 'name_asc'
  | 'overdue_days_desc';

interface SmaGroupRow {
  groupKey: string;
  displayKey: string;
  primaryName: string;
  secondaryNames: string[];
  villages: string[];
  primaryVillage: string;
  phones: string[];
  customerIds: string[];
  accounts: SMAAccount[];
  totalOverdue: number;
  totalLiability: number;
  totalCasb: number;
  minDaysToNpa: number | null;
}

export function SMADashboard({ filterPreset }: SMADashboardProps) {
  const {
    smaAccounts,
    smaDataDate,
    caseworkMap,
    assignmentCharges,
    recoveryNorms,
    applyNormsToAccounts,
    hasCustomUpload,
    openAccountDrawer,
    openUploadModal,
    branchRole,
    runAutoFollowUpSweep,
  } = useRecovery();

  const [search, setSearch] = useState('');
  const [bucket, setBucket] = useState<AmountBucketKey>(filterPreset?.bucket ?? 'ALL');
  const [catFilter, setCatFilter] = useState<string>(filterPreset?.category ?? 'ALL');
  const [sectorFilter, setSectorFilter] = useState<string>('ALL');
  const [subSectorFilter, setSubSectorFilter] = useState<string>('ALL');
  const [villageFilter, setVillageFilter] = useState<string>('ALL');
  const [priorityMode, setPriorityMode] = useState<SmaPriorityMode>(filterPreset?.priorityMode ?? 'ALL');
  const [viewMode, setViewMode] = useState<'charts' | 'cards'>('cards');
  const [groupView, setGroupView] = useState<SmaGroupView>('account');
  const [sortBy, setSortBy] = useState<SmaSortBy>('days_to_npa');

  useEffect(() => {
    if (!filterPreset) return;
    if (filterPreset.bucket !== undefined) setBucket(filterPreset.bucket);
    if (filterPreset.category !== undefined) setCatFilter(filterPreset.category);
    if (filterPreset.priorityMode !== undefined) setPriorityMode(filterPreset.priorityMode);
  }, [filterPreset]);

  const assignmentByAccount = useMemo(() => {
    const map = new Map<string, string>();
    assignmentCharges.forEach((c) => {
      map.set(c.accountNo, `${c.personName} (${c.workStatus.replace(/_/g, ' ')})`);
    });
    return map;
  }, [assignmentCharges]);

  const normEvalMap = useMemo(() => {
    const map = new Map<string, EvaluatedNormResult>();
    smaAccounts.forEach((acct) => {
      const cw = caseworkMap[`SMA_${acct.accountNo}`];
      map.set(
        acct.accountNo,
        evaluateAccountNorm('SMA', acct, cw, assignmentCharges, recoveryNorms)
      );
    });
    return map;
  }, [smaAccounts, caseworkMap, assignmentCharges, recoveryNorms]);

  const villageByAccount = useMemo(() => {
    const map = new Map<string, string>();
    smaAccounts.forEach((a) => map.set(a.accountNo, extractVillageArea(a.address)));
    return map;
  }, [smaAccounts]);

  const villageOptions = useMemo(() => {
    const counts = new Map<string, number>();
    smaAccounts.forEach((a) => {
      const v = villageByAccount.get(a.accountNo) || 'Unspecified';
      counts.set(v, (counts.get(v) ?? 0) + 1);
    });
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => {
        if (a.name === 'Unspecified') return 1;
        if (b.name === 'Unspecified') return -1;
        return a.name.localeCompare(b.name);
      });
  }, [smaAccounts, villageByAccount]);

  const catBreakdown = useMemo(() => {
    return ['SMA0', 'SMA1', 'SMA2'].map((cat) => {
      const matches = smaAccounts.filter((s) => s.revisedCategory === cat);
      return {
        key: cat,
        count: matches.length,
        overdue: matches.reduce((sum, s) => sum + s.overdueAmount, 0),
        exposure: matches.reduce((sum, s) => sum + s.liability, 0),
      };
    });
  }, [smaAccounts]);

  const segmentBreakdown = useMemo(() => {
    const totalOverdue = Math.max(1, smaAccounts.reduce((s, a) => s + a.overdueAmount, 0));
    const allSectors = Array.from(
      new Set(['RETAIL', 'MSME', 'AGRICULTURE', 'OTHERS', ...smaAccounts.map((a) => (a.sector || 'OTHERS').toUpperCase())])
    );

    const primary = allSectors
      .map((sec) => {
        const matches = smaAccounts.filter((a) => (a.sector || 'OTHERS').toUpperCase() === sec);
        const overdue = matches.reduce((s, a) => s + a.overdueAmount, 0);
        const liability = matches.reduce((s, a) => s + a.liability, 0);
        const casb = matches.reduce((s, a) => s + a.caSbBalance, 0);
        return {
          key: sec,
          label: sec.charAt(0) + sec.slice(1).toLowerCase(),
          count: matches.length,
          overdue,
          liability,
          casb,
          sharePct: Math.round((overdue / totalOverdue) * 100),
        };
      })
      .filter((s) => s.count > 0);

    const subMap = new Map<string, { count: number; overdue: number }>();
    smaAccounts
      .filter((a) => sectorFilter === 'ALL' || (a.sector || 'OTHERS').toUpperCase() === sectorFilter)
      .forEach((a) => {
        const sub = (a.subSector || 'OTHERS').toUpperCase();
        const cur = subMap.get(sub) ?? { count: 0, overdue: 0 };
        cur.count += 1;
        cur.overdue += a.overdueAmount;
        subMap.set(sub, cur);
      });

    const subSegments = Array.from(subMap.entries())
      .map(([key, val]) => ({ key, ...val }))
      .sort((a, b) => b.overdue - a.overdue);

    return { primary, subSegments };
  }, [smaAccounts, sectorFilter]);

  const bucketStats = useMemo(() => {
    return AMOUNT_BUCKETS.map((b) => {
      const matches = smaAccounts.filter((a) => matchesAmountBucket(a.overdueAmount, b.key));
      return {
        ...b,
        count: matches.length,
        total: matches.reduce((s, a) => s + a.overdueAmount, 0),
        casbTotal: matches.reduce((s, a) => s + (a.caSbBalance || 0), 0),
      };
    });
  }, [smaAccounts]);

  const filteredAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return smaAccounts
      .filter((acct) => {
        if (catFilter !== 'ALL' && acct.revisedCategory !== catFilter) return false;
        if (sectorFilter !== 'ALL' && (acct.sector || 'OTHERS').toUpperCase() !== sectorFilter) return false;
        if (subSectorFilter !== 'ALL' && (acct.subSector || 'OTHERS').toUpperCase() !== subSectorFilter) return false;
        if (!matchesAmountBucket(acct.overdueAmount, bucket)) return false;

        const village = villageByAccount.get(acct.accountNo) || 'Unspecified';
        if (villageFilter !== 'ALL' && village !== villageFilter) return false;

        const cw = caseworkMap[`SMA_${acct.accountNo}`];
        const normEval = normEvalMap.get(acct.accountNo);

        if (priorityMode === 'P1_CRITICAL' && normEval?.norm.priorityLevel !== 'P1_Critical') return false;
        if (
          priorityMode === 'SLA_DUE' &&
          normEval?.slaStatus !== 'SLA_Overdue' &&
          normEval?.slaStatus !== 'Due_Soon'
        ) {
          return false;
        }
        if (priorityMode === 'IMMINENT_NPA' && (acct.daysToNpa === null || acct.daysToNpa > 15)) return false;
        if (priorityMode === 'SMA2_CRITICAL' && acct.revisedCategory !== 'SMA2') return false;
        if (priorityMode === 'CASB_SETOFF' && acct.caSbBalance <= 0) return false;
        if (priorityMode === 'AUTO_ACTIVE' && (!cw || cw.autoCadence === 'None')) return false;

        if (q) {
          const hay = `${acct.accountNo} ${acct.customerId} ${acct.borrowerName} ${acct.product} ${acct.sector} ${acct.subSector} ${acct.phoneNo} ${cw?.contactPhoneOverride ?? ''} ${village} ${acct.address}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'overdue_desc') return b.overdueAmount - a.overdueAmount;
        if (sortBy === 'village_asc') {
          const va = villageByAccount.get(a.accountNo) || 'Unspecified';
          const vb = villageByAccount.get(b.accountNo) || 'Unspecified';
          const cmp = va.localeCompare(vb);
          return cmp !== 0 ? cmp : (a.daysToNpa ?? 999) - (b.daysToNpa ?? 999);
        }
        if (sortBy === 'village_desc') {
          const va = villageByAccount.get(a.accountNo) || 'Unspecified';
          const vb = villageByAccount.get(b.accountNo) || 'Unspecified';
          const cmp = vb.localeCompare(va);
          return cmp !== 0 ? cmp : (a.daysToNpa ?? 999) - (b.daysToNpa ?? 999);
        }
        if (sortBy === 'name_asc') return a.borrowerName.localeCompare(b.borrowerName);
        if (sortBy === 'overdue_days_desc') return b.revisedOverdueDays - a.revisedOverdueDays;
        return (a.daysToNpa ?? 999) - (b.daysToNpa ?? 999);
      });
  }, [
    smaAccounts,
    caseworkMap,
    normEvalMap,
    villageByAccount,
    catFilter,
    sectorFilter,
    subSectorFilter,
    villageFilter,
    bucket,
    priorityMode,
    search,
    sortBy,
  ]);

  const groupedRows = useMemo<SmaGroupRow[]>(() => {
    if (groupView === 'account') return [];
    const map = new Map<string, SMAAccount[]>();

    filteredAccounts.forEach((acct) => {
      const cw = caseworkMap[`SMA_${acct.accountNo}`];
      let key: string;
      if (groupView === 'customer') {
        key = acct.customerId?.trim() || 'UNLINKED';
      } else {
        const effPhone = cw?.contactPhoneOverride || acct.phoneNo;
        key = normalizePhoneKey(effPhone) || 'UNVERIFIED_MASKED';
      }
      const list = map.get(key) ?? [];
      list.push(acct);
      map.set(key, list);
    });

    const groups: SmaGroupRow[] = Array.from(map.entries()).map(([groupKey, accts]) => {
      const names = Array.from(new Set(accts.map((a) => a.borrowerName)));
      const villages = Array.from(
        new Set(accts.map((a) => villageByAccount.get(a.accountNo) || 'Unspecified'))
      );
      const phones = Array.from(
        new Set(
          accts
            .map((a) => {
              const cw = caseworkMap[`SMA_${a.accountNo}`];
              return cw?.contactPhoneOverride || a.phoneNo;
            })
            .filter(Boolean)
        )
      );
      const customerIds = Array.from(new Set(accts.map((a) => a.customerId).filter(Boolean)));
      const totalOverdue = accts.reduce((s, a) => s + a.overdueAmount, 0);
      const totalLiability = accts.reduce((s, a) => s + a.liability, 0);
      const totalCasb = accts.reduce((s, a) => s + (a.caSbBalance || 0), 0);
      const validDays = accts.map((a) => a.daysToNpa).filter((d): d is number => d !== null);
      const minDaysToNpa = validDays.length > 0 ? Math.min(...validDays) : null;

      const displayKey =
        groupView === 'customer'
          ? groupKey === 'UNLINKED'
            ? 'Unlinked Customer ID'
            : `Cust ID ${groupKey}`
          : groupKey === 'UNVERIFIED_MASKED'
          ? 'Masked / Missing Mobile No'
          : `+91 ${groupKey}`;

      return {
        groupKey,
        displayKey,
        primaryName: names[0] || 'Unknown Borrower',
        secondaryNames: names.slice(1),
        villages,
        primaryVillage: villages[0] || 'Unspecified',
        phones,
        customerIds,
        accounts: accts,
        totalOverdue,
        totalLiability,
        totalCasb,
        minDaysToNpa,
      };
    });

    return groups.sort((a, b) => {
      if (sortBy === 'overdue_desc') return b.totalOverdue - a.totalOverdue;
      if (sortBy === 'village_asc') return a.primaryVillage.localeCompare(b.primaryVillage);
      if (sortBy === 'village_desc') return b.primaryVillage.localeCompare(a.primaryVillage);
      if (sortBy === 'name_asc') return a.primaryName.localeCompare(b.primaryName);
      return (a.minDaysToNpa ?? 999) - (b.minDaysToNpa ?? 999);
    });
  }, [groupView, filteredAccounts, caseworkMap, villageByAccount, sortBy]);

  const filteredOverdueTotal = useMemo(
    () => filteredAccounts.reduce((s, a) => s + a.overdueAmount, 0),
    [filteredAccounts]
  );

  async function handleApplyNormsFiltered() {
    const targets = filteredAccounts.map((a) => ({
      portfolioType: 'SMA' as const,
      accountNo: a.accountNo,
      borrowerName: a.borrowerName,
    }));
    await applyNormsToAccounts(targets);
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <div className="text-xs font-medium text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>Branch SMA Part-A Portfolio · {hasCustomUpload.SMA ? 'Custom Uploaded Sheet' : 'Branch Master File'}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums font-semibold text-amber-800">
              Data As On: {formatDateDdMmYyyy(smaDataDate)}
            </span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">
            SMA Slippage Prevention & Auto-Cadence Desk
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="text-right text-xs text-slate-500 mr-2">
            <div>Filtered Overdue</div>
            <div className="text-base font-bold font-mono tabular-nums text-amber-700">
              {formatINR(filteredOverdueTotal)} ({filteredAccounts.length} accts)
            </div>
          </div>
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg text-xs">
            <button
              type="button"
              onClick={() => setViewMode('charts')}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md font-medium whitespace-nowrap ${
                viewMode === 'charts' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              Visual Charts
            </button>
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md font-medium whitespace-nowrap ${
                viewMode === 'cards' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              Filter Cards
            </button>
          </div>
          <button
            type="button"
            onClick={() => openUploadModal('SMA')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap"
            title={
              branchRole === 'branch_admin'
                ? 'Upload SMA Excel or CSV'
                : 'Branch Admin access required to upload portfolio data'
            }
          >
            {branchRole === 'branch_admin' ? (
              <FileSpreadsheet className="w-3.5 h-3.5" />
            ) : (
              <Lock className="w-3.5 h-3.5 text-amber-300" />
            )}
            {branchRole === 'branch_admin' ? 'Upload Excel / CSV' : 'Admin: Upload Sheet'}
          </button>
          <button
            type="button"
            onClick={handleApplyNormsFiltered}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 whitespace-nowrap"
          >
            <CalendarClock className="w-3.5 h-3.5" />
            Sync Norm Timelines
          </button>
          <button
            type="button"
            onClick={() => runAutoFollowUpSweep('Daily')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            Trigger Daily IVR/SMS
          </button>
          <button
            type="button"
            onClick={() => exportSmaCsv(filteredAccounts, caseworkMap)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export SMA CSV
          </button>
        </div>
      </div>

      {/* Segment-Wise SMA Portfolio Breakdown */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-semibold text-slate-800">
            Segment-Wise SMA Portfolio Breakdown (Click Sector or Sub-Segment to Filter)
          </h2>
          {(sectorFilter !== 'ALL' || subSectorFilter !== 'ALL') && (
            <button
              type="button"
              onClick={() => {
                setSectorFilter('ALL');
                setSubSectorFilter('ALL');
              }}
              className="text-xs text-blue-700 hover:underline"
            >
              Reset Segment Filter
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {segmentBreakdown.primary.map((seg) => {
            const active = sectorFilter === seg.key;
            return (
              <button
                key={seg.key}
                type="button"
                onClick={() => {
                  setSectorFilter(active ? 'ALL' : seg.key);
                  setSubSectorFilter('ALL');
                }}
                className={`text-left p-3 rounded-lg border transition-colors ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-900 border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold">{seg.label}</span>
                  <span className={`font-mono tabular-nums ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                    {seg.sharePct}% overdue share
                  </span>
                </div>
                <div className="text-base font-bold font-mono tabular-nums mt-1">
                  {formatINR(seg.overdue)}
                </div>
                <div className={`text-[11px] font-mono tabular-nums mt-0.5 ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                  {seg.count} accts · Liab {formatINR(seg.liability, true)} · CA/SB {formatINR(seg.casb, true)}
                </div>
              </button>
            );
          })}
        </div>

        {segmentBreakdown.subSegments.length > 0 && (
          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-slate-500 mr-1">Sub-Segments:</span>
            {segmentBreakdown.subSegments.map((sub) => {
              const active = subSectorFilter === sub.key;
              return (
                <button
                  key={sub.key}
                  type="button"
                  onClick={() => setSubSectorFilter(active ? 'ALL' : sub.key)}
                  className={`px-2.5 py-1 text-[11px] rounded-md border font-mono tabular-nums transition-colors ${
                    active
                      ? 'bg-amber-700 text-white border-amber-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {sub.key.replace(/_/g, ' ')} ({sub.count} · {formatINR(sub.overdue, true)})
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Visual Charts OR Category & Overdue Amount-Range Curtailment Bands */}
      {viewMode === 'charts' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5">
            <InteractiveDonutChart
              title="SMA Aging Buckets (Overdue Exposure)"
              subtitle="Click SMA0/SMA1/SMA2 slice to filter queue"
              centerLabel="Total Overdue"
              centerValue={formatINR(
                catBreakdown.reduce((s, c) => s + c.overdue, 0),
                true
              )}
              activeKey={catFilter}
              data={catBreakdown.map((c) => ({
                key: c.key,
                label: c.key,
                value: c.overdue,
                count: c.count,
                color: c.key === 'SMA2' ? '#dc2626' : c.key === 'SMA1' ? '#d97706' : '#334155',
              }))}
              onSelect={(k) => setCatFilter((prev) => (prev === k ? 'ALL' : k))}
            />
          </div>
          <div className="lg:col-span-7">
            <BarComparisonChart
              title="Overdue Amount Bands vs CA/SB Set-Off Liquidity"
              subtitle="Click any overdue range to isolate preventive follow-up accounts"
              primarySeriesLabel="Overdue Amount"
              primaryColor="#d97706"
              secondarySeriesLabel="CA/SB Set-Off Pool"
              secondaryColor="#059669"
              activeKey={bucket}
              data={bucketStats.map((b) => ({
                key: b.key,
                label: b.label,
                value: b.total,
                secondaryValue: b.casbTotal,
                count: b.count,
                color: '#d97706',
              }))}
              onSelect={(k) => setBucket((prev) => (prev === k ? 'ALL' : (k as AmountBucketKey)))}
            />
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-700">SMA Bucket Segmentation</h2>
              {catFilter !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setCatFilter('ALL')}
                  className="text-xs text-blue-700 hover:underline"
                >
                  Reset
                </button>
              )}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {catBreakdown.map((c) => {
                const active = catFilter === c.key;
                return (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => setCatFilter(active ? 'ALL' : c.key)}
                    className={`text-left p-2.5 rounded-lg border transition-colors ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <div className={`text-xs font-semibold ${active ? 'text-slate-200' : 'text-slate-700'}`}>
                      {c.key}
                    </div>
                    <div className="text-base font-bold font-mono tabular-nums mt-0.5">{c.count}</div>
                    <div className={`text-[11px] font-mono tabular-nums ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                      {formatINR(c.overdue, true)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-700">
                Overdue Amount-Range Curtailment Insights (Click to Filter)
              </h2>
              {bucket !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setBucket('ALL')}
                  className="text-xs text-blue-700 hover:underline"
                >
                  Show All Ranges
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {bucketStats.map((b) => {
                const active = bucket === b.key;
                return (
                  <button
                    key={b.key}
                    type="button"
                    onClick={() => setBucket(active ? 'ALL' : b.key)}
                    className={`text-left p-2.5 rounded-lg border transition-colors ${
                      active
                        ? 'bg-amber-700 text-white border-amber-700'
                        : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <div className={`text-[11px] font-medium truncate ${active ? 'text-amber-100' : 'text-slate-500'}`}>
                      {b.label}
                    </div>
                    <div className="text-base font-bold font-mono tabular-nums mt-0.5">{b.count}</div>
                    <div className={`text-[11px] font-mono tabular-nums ${active ? 'text-amber-100' : 'text-slate-600'}`}>
                      {formatINR(b.total, true)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Priority Tabs, View Mode (Account / Customer ID / Mobile), Village Filter & Sort */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg w-fit">
            {(
              [
                ['ALL', 'All SMA Accounts'],
                ['P1_CRITICAL', 'P1 Critical Norm'],
                ['SLA_DUE', 'SLA Due/Overdue'],
                ['IMMINENT_NPA', 'Slippage <= 15d'],
                ['SMA2_CRITICAL', 'SMA2 Critical'],
                ['CASB_SETOFF', 'CA/SB Set-Off'],
                ['AUTO_ACTIVE', 'Auto-Followup Active'],
              ] as [SmaPriorityMode, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setPriorityMode(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  priorityMode === key
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit text-xs">
            {(
              [
                ['account', 'Account-Wise', FileSpreadsheet],
                ['customer', 'Customer ID Based', User],
                ['mobile', 'Mobile No Based', Phone],
              ] as [SmaGroupView, string, React.ComponentType<{ className?: string }>][]
            ).map(([k, lbl, Icon]) => (
              <button
                key={k}
                type="button"
                onClick={() => setGroupView(k)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md font-medium whitespace-nowrap transition-colors ${
                  groupView === k ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search borrower, account no, customer ID, mobile no, village/area, or segment..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={villageFilter}
              onChange={(e) => setVillageFilter(e.target.value)}
              aria-label="Filter SMA accounts by Village or Area"
              className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="ALL">All Villages / Areas ({villageOptions.length})</option>
              {villageOptions.map((v) => (
                <option key={v.name} value={v.name}>
                  {v.name} ({v.count})
                </option>
              ))}
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SmaSortBy)}
              aria-label="Sort SMA accounts"
              className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 font-medium text-slate-800"
            >
              <option value="days_to_npa">Sort: Days to NPA (Urgent First)</option>
              <option value="overdue_desc">Sort: Overdue Amount (High → Low)</option>
              <option value="village_asc">Sort: Village / Area (A → Z)</option>
              <option value="village_desc">Sort: Village / Area (Z → A)</option>
              <option value="name_asc">Sort: Borrower Name (A → Z)</option>
              <option value="overdue_days_desc">Sort: Overdue Days (High → Low)</option>
            </select>
          </div>
        </div>
      </div>

      {/* SMA Interactive Grid: Account-Wise OR Customer ID / Mobile Grouped */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {groupView === 'account' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">Borrower, Village &amp; Contact</th>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">Category &amp; Aging</th>
                  <th className="px-4 py-3 font-semibold text-right whitespace-nowrap">Overdue / Liability</th>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">Rev NPA Countdown</th>
                  <th className="px-4 py-3 font-semibold text-right whitespace-nowrap">CA/SB Balance</th>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">Action Norm &amp; SLA Timeline</th>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">Assignment &amp; Cadence</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAccounts.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-10 text-center text-slate-500">
                      No SMA accounts match the selected filter criteria.
                    </td>
                  </tr>
                ) : (
                  filteredAccounts.map((acct) => {
                    const cw = caseworkMap[`SMA_${acct.accountNo}`];
                    const normEval = normEvalMap.get(acct.accountNo);
                    const urgentDays = acct.daysToNpa !== null && acct.daysToNpa <= 15;
                    const village = villageByAccount.get(acct.accountNo) || 'Unspecified';
                    const effectivePhone = cw?.contactPhoneOverride || acct.phoneNo;

                    return (
                      <tr
                        key={acct.accountNo}
                        onClick={() => openAccountDrawer('SMA', acct.accountNo)}
                        className="hover:bg-slate-50 cursor-pointer transition-colors align-top"
                      >
                        <td className="px-4 py-3 min-w-[215px]">
                          <div className="font-semibold text-slate-900">{acct.borrowerName}</div>
                          <div className="font-mono tabular-nums text-slate-500 mt-0.5">
                            {acct.accountNo} · Cust {acct.customerId || '-'}
                          </div>
                          <div className="text-[11px] text-slate-600 mt-0.5">
                            <span className="font-medium text-slate-800">{village}</span>
                            {' · '}
                            <span className="font-mono">{effectivePhone || 'No Phone'}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 truncate max-w-[225px]">
                            {acct.sector} · {acct.subSector} · {acct.product}
                          </div>
                        </td>

                        <td className="px-4 py-3 whitespace-nowrap">
                          <div
                            className={`font-semibold font-mono tabular-nums ${
                              acct.revisedCategory === 'SMA2'
                                ? 'text-red-700'
                                : acct.revisedCategory === 'SMA1'
                                ? 'text-amber-700'
                                : 'text-slate-800'
                            }`}
                          >
                            {acct.revisedCategory} · {acct.revisedOverdueDays} days
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {acct.reason} · Overdue {acct.revisedOverdueDate}
                          </div>
                        </td>

                        <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="font-semibold text-slate-900">{formatINR(acct.overdueAmount)}</div>
                          <div className="text-[11px] text-slate-500">Liab {formatINR(acct.liability)}</div>
                        </td>

                        <td className="px-4 py-3 whitespace-nowrap font-mono tabular-nums">
                          <div className={urgentDays ? 'font-semibold text-red-700' : 'text-slate-700'}>
                            {acct.revNpaDate || '-'}
                          </div>
                          {acct.daysToNpa !== null && (
                            <div className={`text-[11px] ${urgentDays ? 'text-red-600' : 'text-slate-500'}`}>
                              {acct.daysToNpa <= 0 ? 'Slippage Imminent' : `${acct.daysToNpa} days left`}
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {acct.caSbBalance > 0 ? (
                            <span className="font-semibold text-emerald-700">{formatINR(acct.caSbBalance)}</span>
                          ) : (
                            <span className="text-slate-400">₹0</span>
                          )}
                        </td>

                        <td className="px-4 py-3 min-w-[200px]">
                          {normEval && (
                            <div className="space-y-0.5">
                              <div
                                className={`font-semibold ${
                                  normEval.norm.priorityLevel === 'P1_Critical'
                                    ? 'text-red-700'
                                    : normEval.norm.priorityLevel === 'P2_High'
                                    ? 'text-amber-700'
                                    : 'text-slate-800'
                                }`}
                              >
                                {PRIORITY_LABELS[normEval.norm.priorityLevel]} · {normEval.norm.legalForum}
                              </div>
                              <div className="font-mono tabular-nums text-[11px] text-slate-600">
                                Follow-Up: {normEval.targetFollowUpDate} ({normEval.slaStatus.replace(/_/g, ' ')})
                              </div>
                              <div className="font-mono tabular-nums text-[11px] text-slate-500">
                                Notice: {normEval.noticeDueDate} · Assign: {normEval.assignmentDueDate}
                              </div>
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="space-y-1">
                            <div className="text-[11px] text-slate-700">
                              {cw?.autoCadence && cw.autoCadence !== 'None'
                                ? `Auto: ${cw.autoCadence} (${cw.autoChannels.join('/')})`
                                : assignmentByAccount.get(acct.accountNo) ||
                                  cw?.followUpStatus.replace(/_/g, ' ') ||
                                  'Manual'}
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openAccountDrawer('SMA', acct.accountNo);
                              }}
                              className="px-2.5 py-1 text-[11px] font-medium text-blue-700 border border-blue-200 rounded hover:bg-blue-50"
                            >
                              Follow Up
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">
                    {groupView === 'customer' ? 'Customer ID & Borrower' : 'Mobile Number & Linked Borrowers'}
                  </th>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">Village / Area</th>
                  <th className="px-4 py-3 font-semibold text-right whitespace-nowrap">Accounts</th>
                  <th className="px-4 py-3 font-semibold text-right whitespace-nowrap">Total Overdue / Liability</th>
                  <th className="px-4 py-3 font-semibold text-right whitespace-nowrap">CA/SB Set-Off</th>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">Linked SMA Accounts (Click to Open)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {groupedRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-10 text-center text-slate-500">
                      No grouped SMA records match the selected criteria.
                    </td>
                  </tr>
                ) : (
                  groupedRows.map((grp) => (
                    <tr key={grp.groupKey} className="hover:bg-slate-50 align-top">
                      <td className="px-4 py-3 min-w-[220px]">
                        <div className="font-mono font-semibold text-amber-800">{grp.displayKey}</div>
                        <div className="font-semibold text-slate-900 mt-0.5">{grp.primaryName}</div>
                        {grp.secondaryNames.length > 0 && (
                          <div className="text-[11px] text-slate-500">
                            +{grp.secondaryNames.length} co-linked: {grp.secondaryNames.slice(0, 2).join(', ')}
                          </div>
                        )}
                        <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                          {groupView === 'customer'
                            ? grp.phones.slice(0, 2).join(', ') || 'No phone on file'
                            : `Cust IDs: ${grp.customerIds.slice(0, 3).join(', ') || '-'}`}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-medium text-slate-800">{grp.villages.join(', ')}</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-slate-900">
                        {grp.accounts.length}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="font-semibold text-slate-900">{formatINR(grp.totalOverdue)}</div>
                        <div className="text-[11px] text-slate-500">Liab {formatINR(grp.totalLiability)}</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {grp.totalCasb > 0 ? (
                          <span className="font-semibold text-emerald-700">{formatINR(grp.totalCasb)}</span>
                        ) : (
                          <span className="text-slate-400">₹0</span>
                        )}
                      </td>
                      <td className="px-4 py-3 min-w-[280px]">
                        <div className="flex flex-wrap gap-1.5">
                          {grp.accounts.map((a) => (
                            <button
                              key={a.accountNo}
                              type="button"
                              onClick={() => openAccountDrawer('SMA', a.accountNo)}
                              className="px-2.5 py-1.5 text-left border border-slate-200 rounded-lg bg-white hover:border-blue-400 hover:bg-blue-50/40 transition-colors"
                            >
                              <div className="font-mono text-[11px] font-semibold text-slate-900">
                                {a.accountNo} · {a.revisedCategory} · {formatINR(a.overdueAmount)}
                              </div>
                              <div className="text-[10px] text-slate-500">
                                {a.product}
                                {a.daysToNpa !== null ? ` · ${a.daysToNpa}d to NPA` : ''}
                              </div>
                            </button>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
