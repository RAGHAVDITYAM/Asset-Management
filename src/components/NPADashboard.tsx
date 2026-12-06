import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  FileSpreadsheet,
  LayoutGrid,
  Lock,
  Phone,
  Save,
  Search,
  User,
  X,
} from 'lucide-react';
import { useRecovery } from '../context/RecoveryContext';
import {
  AMOUNT_BUCKETS,
  exportNpaCsv,
  extractVillageArea,
  formatDateDdMmYyyy,
  formatINR,
  matchesAmountBucket,
  normalizePhoneKey,
} from '../lib/csvParser';
import { evaluateAccountNorm, PRIORITY_LABELS } from '../lib/recoveryNorms';
import {
  createEmptyRepaymentDetails,
  isOtsRepaymentStatus,
  PRESENT_STATUS_LABELS,
  PRESENT_STATUS_OPTIONS,
  REPAYMENT_STATUS_LABELS,
  REPAYMENT_STATUS_OPTIONS,
} from '../lib/statusLabels';
import {
  AccountCasework,
  AccountPresentStatus,
  AmountBucketKey,
  EvaluatedNormResult,
  NPAAccount,
  NpaFilterPreset,
  RepaymentOtsDetails,
  RepaymentStatus,
} from '../types/recovery';
import { BarComparisonChart, InteractiveDonutChart } from './VisualCharts';

interface NPADashboardProps {
  filterPreset?: NpaFilterPreset;
}

type NpaPriorityMode = NonNullable<NpaFilterPreset['priorityMode']>;
type NpaGroupView = 'account' | 'customer' | 'mobile';
type NpaSortBy =
  | 'book_desc'
  | 'contractual_desc'
  | 'village_asc'
  | 'village_desc'
  | 'name_asc'
  | 'norm_sla'
  | 'npa_age_desc';

const PAGE_SIZE = 25;

interface NpaGroupRow {
  groupKey: string;
  displayKey: string;
  primaryName: string;
  secondaryNames: string[];
  villages: string[];
  primaryVillage: string;
  phones: string[];
  customerIds: string[];
  accounts: NPAAccount[];
  totalBook: number;
  totalContractual: number;
  totalRepaid: number;
  otsCount: number;
}

export function NPADashboard({ filterPreset }: NPADashboardProps) {
  const {
    npaAccounts,
    npaDataDate,
    caseworkMap,
    assignmentCharges,
    recoveryNorms,
    applyNormsToAccounts,
    hasCustomUpload,
    openAccountDrawer,
    openUploadModal,
    branchRole,
    getCasework,
    saveCasework,
  } = useRecovery();

  const [search, setSearch] = useState('');
  const [bucket, setBucket] = useState<AmountBucketKey>(filterPreset?.bucket ?? 'ALL');
  const [assetFilter, setAssetFilter] = useState<string>(filterPreset?.assetClass ?? 'ALL');
  const [sectorFilter, setSectorFilter] = useState<string>(filterPreset?.sector ?? 'ALL');
  const [subSectorFilter, setSubSectorFilter] = useState<string>('ALL');
  const [villageFilter, setVillageFilter] = useState<string>('ALL');
  const [presentStatusFilter, setPresentStatusFilter] = useState<AccountPresentStatus | 'ALL'>(
    filterPreset?.presentStatus ?? 'ALL'
  );
  const [priorityMode, setPriorityMode] = useState<NpaPriorityMode>(filterPreset?.priorityMode ?? 'ALL');
  const [viewMode, setViewMode] = useState<'charts' | 'cards'>('cards');
  const [groupView, setGroupView] = useState<NpaGroupView>('account');
  const [sortBy, setSortBy] = useState<NpaSortBy>('book_desc');
  const [page, setPage] = useState(1);

  // Quick Status & OTS Settlement modal state
  const [quickEditAcct, setQuickEditAcct] = useState<NPAAccount | null>(null);
  const [quickDraftCw, setQuickDraftCw] = useState<AccountCasework | null>(null);
  const [quickSaving, setQuickSaving] = useState(false);

  useEffect(() => {
    if (!filterPreset) return;
    if (filterPreset.bucket !== undefined) setBucket(filterPreset.bucket);
    if (filterPreset.assetClass !== undefined) setAssetFilter(filterPreset.assetClass);
    if (filterPreset.sector !== undefined) {
      setSectorFilter(filterPreset.sector);
      setSubSectorFilter('ALL');
    }
    if (filterPreset.presentStatus !== undefined) setPresentStatusFilter(filterPreset.presentStatus);
    if (filterPreset.priorityMode !== undefined) setPriorityMode(filterPreset.priorityMode);
    setPage(1);
  }, [filterPreset]);

  function openQuickStatusModal(acct: NPAAccount) {
    const base = getCasework('NPA', acct.accountNo, acct.borrowerName);
    const cloned: AccountCasework = JSON.parse(JSON.stringify(base));
    if (!cloned.presentStatus) cloned.presentStatus = 'Active_Recoverable';
    if (cloned.presentStatusNotes === undefined) cloned.presentStatusNotes = '';
    if (!cloned.repaymentDetails) cloned.repaymentDetails = createEmptyRepaymentDetails();
    setQuickEditAcct(acct);
    setQuickDraftCw(cloned);
  }

  async function handleSaveQuickModal() {
    if (!quickDraftCw) return;
    setQuickSaving(true);
    try {
      await saveCasework(quickDraftCw);
      setQuickEditAcct(null);
      setQuickDraftCw(null);
    } finally {
      setQuickSaving(false);
    }
  }

  const assignmentByAccount = useMemo(() => {
    const map = new Map<string, string>();
    assignmentCharges.forEach((c) => {
      map.set(c.accountNo, `${c.personName} (${c.workStatus.replace(/_/g, ' ')})`);
    });
    return map;
  }, [assignmentCharges]);

  const normEvalMap = useMemo(() => {
    const map = new Map<string, EvaluatedNormResult>();
    npaAccounts.forEach((acct) => {
      const cw = caseworkMap[`NPA_${acct.accountNo}`];
      map.set(
        acct.accountNo,
        evaluateAccountNorm('NPA', acct, cw, assignmentCharges, recoveryNorms)
      );
    });
    return map;
  }, [npaAccounts, caseworkMap, assignmentCharges, recoveryNorms]);

  const villageByAccount = useMemo(() => {
    const map = new Map<string, string>();
    npaAccounts.forEach((a) => map.set(a.accountNo, extractVillageArea(a.address)));
    return map;
  }, [npaAccounts]);

  const villageOptions = useMemo(() => {
    const counts = new Map<string, number>();
    npaAccounts.forEach((a) => {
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
  }, [npaAccounts, villageByAccount]);

  const bucketStats = useMemo(() => {
    return AMOUNT_BUCKETS.map((b) => {
      const matches = npaAccounts.filter((a) => matchesAmountBucket(a.bookLiability, b.key));
      return {
        ...b,
        count: matches.length,
        total: matches.reduce((s, a) => s + a.bookLiability, 0),
        contractualTotal: matches.reduce((s, a) => s + a.contractualLiability, 0),
      };
    });
  }, [npaAccounts]);

  const assetBreakdown = useMemo(() => {
    const groups = [
      { key: 'SUB-STANDARD', label: 'Sub-Standard' },
      { key: 'D1', label: 'Doubtful D1' },
      { key: 'D2', label: 'Doubtful D2' },
      { key: 'D3', label: 'Doubtful D3' },
      { key: 'LOSS', label: 'Loss Assets' },
    ];
    return groups.map((g) => {
      const matches = npaAccounts.filter((a) =>
        g.key === 'SUB-STANDARD' || g.key === 'LOSS'
          ? a.assetClass.toUpperCase() === g.key
          : a.doubtfulType.toUpperCase() === g.key
      );
      return {
        ...g,
        count: matches.length,
        total: matches.reduce((s, a) => s + a.bookLiability, 0),
        contractualTotal: matches.reduce((s, a) => s + a.contractualLiability, 0),
      };
    });
  }, [npaAccounts]);

  const segmentBreakdown = useMemo(() => {
    const totalBook = Math.max(
      1,
      npaAccounts.reduce((s, a) => s + a.bookLiability, 0)
    );
    const sectorOrder = ['AGRICULTURE', 'MSME', 'RETAIL', 'OTHERS'];
    const dynamicSectors = Array.from(new Set(npaAccounts.map((a) => (a.sector || 'OTHERS').toUpperCase())));
    const allSectors = Array.from(new Set([...sectorOrder, ...dynamicSectors]));

    const primary = allSectors
      .map((sec) => {
        const matches = npaAccounts.filter((a) => (a.sector || 'OTHERS').toUpperCase() === sec);
        const contractual = matches.reduce((s, a) => s + a.contractualLiability, 0);
        const book = matches.reduce((s, a) => s + a.bookLiability, 0);
        return {
          key: sec,
          label: sec.charAt(0) + sec.slice(1).toLowerCase(),
          count: matches.length,
          contractual,
          book,
          sharePct: Math.round((book / totalBook) * 100),
        };
      })
      .filter((s) => s.count > 0);

    const subMap = new Map<string, { count: number; book: number; contractual: number }>();
    npaAccounts
      .filter((a) => sectorFilter === 'ALL' || (a.sector || 'OTHERS').toUpperCase() === sectorFilter)
      .forEach((a) => {
        const sub = (a.subSector || 'OTHERS').toUpperCase();
        const cur = subMap.get(sub) ?? { count: 0, book: 0, contractual: 0 };
        cur.count += 1;
        cur.book += a.bookLiability;
        cur.contractual += a.contractualLiability;
        subMap.set(sub, cur);
      });

    const subSegments = Array.from(subMap.entries())
      .map(([key, val]) => ({ key, ...val }))
      .sort((a, b) => b.book - a.book)
      .slice(0, 10);

    return { primary, subSegments };
  }, [npaAccounts, sectorFilter]);

  const filteredAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return npaAccounts
      .filter((acct) => {
        if (!matchesAmountBucket(acct.bookLiability, bucket)) return false;

        if (assetFilter !== 'ALL') {
          if (assetFilter === 'SUB-STANDARD' || assetFilter === 'LOSS') {
            if (acct.assetClass.toUpperCase() !== assetFilter) return false;
          } else if (acct.doubtfulType.toUpperCase() !== assetFilter) {
            return false;
          }
        }

        if (sectorFilter !== 'ALL' && (acct.sector || 'OTHERS').toUpperCase() !== sectorFilter) {
          return false;
        }
        if (subSectorFilter !== 'ALL' && (acct.subSector || 'OTHERS').toUpperCase() !== subSectorFilter) {
          return false;
        }

        const village = villageByAccount.get(acct.accountNo) || 'Unspecified';
        if (villageFilter !== 'ALL' && village !== villageFilter) {
          return false;
        }

        const cw = caseworkMap[`NPA_${acct.accountNo}`];
        const presentStatus: AccountPresentStatus = cw?.presentStatus ?? 'Active_Recoverable';
        const rep = cw?.repaymentDetails;
        const normEval = normEvalMap.get(acct.accountNo);

        if (presentStatusFilter !== 'ALL' && presentStatus !== presentStatusFilter) {
          return false;
        }

        if (priorityMode === 'P1_CRITICAL' && normEval?.norm.priorityLevel !== 'P1_Critical') return false;
        if (
          priorityMode === 'SLA_DUE' &&
          normEval?.slaStatus !== 'SLA_Overdue' &&
          normEval?.slaStatus !== 'Due_Soon'
        ) {
          return false;
        }
        if (priorityMode === 'HIGH_VALUE' && acct.bookLiability < 1000000) return false;
        if (priorityMode === 'DEEP_AGING' && acct.doubtfulType !== 'D3' && acct.assetClass !== 'LOSS') return false;
        if (priorityMode === 'SUIT_FILED' && !cw?.suitFile.suitFiled) return false;
        if (
          priorityMode === 'SEIZURE_ACTIVE' &&
          (!cw?.seizureTracking.seizureStatus || cw.seizureTracking.seizureStatus === 'None')
        ) {
          return false;
        }
        if (
          priorityMode === 'CGTMSE_ELIGIBLE' &&
          !cw?.cgtmse.isCovered &&
          acct.sector.toUpperCase() !== 'MSME'
        ) {
          return false;
        }
        if (
          priorityMode === 'OTS_ACTIVE' &&
          !rep?.isOtsApplicable &&
          !isOtsRepaymentStatus(rep?.repaymentStatus) &&
          (rep?.totalRepaidAmount ?? 0) <= 0
        ) {
          return false;
        }
        if (
          priorityMode === 'SPECIAL_STATUS' &&
          presentStatus === 'Active_Recoverable'
        ) {
          return false;
        }

        if (q) {
          const hay = `${acct.accountNo} ${acct.borrowerName} ${acct.customerId} ${acct.contactNumber} ${cw?.contactPhoneOverride ?? ''} ${village} ${acct.address} ${acct.product} ${acct.sector} ${acct.subSector} ${cw?.suitFile.caseNumber ?? ''} ${cw?.presentStatusNotes ?? ''} ${rep?.otsApprovalRef ?? ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }

        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'contractual_desc') return b.contractualLiability - a.contractualLiability;
        if (sortBy === 'village_asc') {
          const va = villageByAccount.get(a.accountNo) || 'Unspecified';
          const vb = villageByAccount.get(b.accountNo) || 'Unspecified';
          const cmp = va.localeCompare(vb);
          return cmp !== 0 ? cmp : b.bookLiability - a.bookLiability;
        }
        if (sortBy === 'village_desc') {
          const va = villageByAccount.get(a.accountNo) || 'Unspecified';
          const vb = villageByAccount.get(b.accountNo) || 'Unspecified';
          const cmp = vb.localeCompare(va);
          return cmp !== 0 ? cmp : b.bookLiability - a.bookLiability;
        }
        if (sortBy === 'name_asc') return a.borrowerName.localeCompare(b.borrowerName);
        if (sortBy === 'npa_age_desc') return b.npaAgeYears - a.npaAgeYears;
        if (sortBy === 'norm_sla' || priorityMode === 'SLA_DUE') {
          const normA = normEvalMap.get(a.accountNo)?.priorityScore ?? 0;
          const normB = normEvalMap.get(b.accountNo)?.priorityScore ?? 0;
          if (normB !== normA) return normB - normA;
        }
        return b.bookLiability - a.bookLiability;
      });
  }, [
    npaAccounts,
    caseworkMap,
    normEvalMap,
    villageByAccount,
    search,
    bucket,
    assetFilter,
    sectorFilter,
    subSectorFilter,
    villageFilter,
    presentStatusFilter,
    priorityMode,
    sortBy,
  ]);

  const groupedRows = useMemo<NpaGroupRow[]>(() => {
    if (groupView === 'account') return [];
    const map = new Map<string, NPAAccount[]>();

    filteredAccounts.forEach((acct) => {
      const cw = caseworkMap[`NPA_${acct.accountNo}`];
      let key: string;
      if (groupView === 'customer') {
        key = acct.customerId?.trim() || 'UNLINKED';
      } else {
        const effPhone = cw?.contactPhoneOverride || acct.contactNumber;
        key = normalizePhoneKey(effPhone) || 'UNVERIFIED_MASKED';
      }
      const list = map.get(key) ?? [];
      list.push(acct);
      map.set(key, list);
    });

    const groups: NpaGroupRow[] = Array.from(map.entries()).map(([groupKey, accts]) => {
      const names = Array.from(new Set(accts.map((a) => a.borrowerName)));
      const villages = Array.from(
        new Set(accts.map((a) => villageByAccount.get(a.accountNo) || 'Unspecified'))
      );
      const phones = Array.from(
        new Set(
          accts
            .map((a) => {
              const cw = caseworkMap[`NPA_${a.accountNo}`];
              return cw?.contactPhoneOverride || a.contactNumber;
            })
            .filter(Boolean)
        )
      );
      const customerIds = Array.from(new Set(accts.map((a) => a.customerId).filter(Boolean)));
      const totalBook = accts.reduce((s, a) => s + a.bookLiability, 0);
      const totalContractual = accts.reduce((s, a) => s + a.contractualLiability, 0);
      const totalRepaid = accts.reduce(
        (s, a) => s + (caseworkMap[`NPA_${a.accountNo}`]?.repaymentDetails?.totalRepaidAmount ?? 0),
        0
      );
      const otsCount = accts.filter((a) => {
        const rep = caseworkMap[`NPA_${a.accountNo}`]?.repaymentDetails;
        return Boolean(rep?.isOtsApplicable || isOtsRepaymentStatus(rep?.repaymentStatus));
      }).length;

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
        totalBook,
        totalContractual,
        totalRepaid,
        otsCount,
      };
    });

    return groups.sort((a, b) => {
      if (sortBy === 'contractual_desc') return b.totalContractual - a.totalContractual;
      if (sortBy === 'village_asc') return a.primaryVillage.localeCompare(b.primaryVillage);
      if (sortBy === 'village_desc') return b.primaryVillage.localeCompare(a.primaryVillage);
      if (sortBy === 'name_asc') return a.primaryName.localeCompare(b.primaryName);
      return b.totalBook - a.totalBook;
    });
  }, [groupView, filteredAccounts, caseworkMap, villageByAccount, sortBy]);

  const activeTotalCount = groupView === 'account' ? filteredAccounts.length : groupedRows.length;
  const totalPages = Math.max(1, Math.ceil(activeTotalCount / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageRows = filteredAccounts.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const pageGroups = groupedRows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const filteredBookLiability = useMemo(
    () => filteredAccounts.reduce((s, a) => s + a.bookLiability, 0),
    [filteredAccounts]
  );
  const filteredContractualLiability = useMemo(
    () => filteredAccounts.reduce((s, a) => s + a.contractualLiability, 0),
    [filteredAccounts]
  );

  async function handleApplyNormsFiltered() {
    const targets = filteredAccounts.map((a) => ({
      portfolioType: 'NPA' as const,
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
            <span>Branch NPA Portfolio · {hasCustomUpload.NPA ? 'Custom Uploaded Sheet' : 'Branch Master File'}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums font-semibold text-slate-800">
              Data As On: {formatDateDdMmYyyy(npaDataDate)}
            </span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">
            NPA Recovery, Present Status, OTS &amp; Suit Ledger
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="text-right text-xs text-slate-500 mr-2">
            <div>Filtered Book Total (Class.) · Contractual (Notice)</div>
            <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
              {formatINR(filteredBookLiability, true)} Book · {formatINR(filteredContractualLiability, true)} Cont. ({filteredAccounts.length})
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
            onClick={() => openUploadModal('NPA')}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap"
            title={
              branchRole === 'branch_admin'
                ? 'Upload NPA Excel or CSV'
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
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 whitespace-nowrap"
          >
            <CalendarClock className="w-3.5 h-3.5" />
            Sync Norm Timelines
          </button>
          <button
            type="button"
            onClick={() => exportNpaCsv(filteredAccounts, caseworkMap)}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export NPA CSV
          </button>
        </div>
      </div>

      {/* Segment-Wise NPA Data Panel (Classified by Book Liability) */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-semibold text-slate-800">
              Segment-Wise NPA Breakdown (Classified by Book Liability · Click to Filter)
            </h2>
          </div>
          {(sectorFilter !== 'ALL' || subSectorFilter !== 'ALL') && (
            <button
              type="button"
              onClick={() => {
                setSectorFilter('ALL');
                setSubSectorFilter('ALL');
                setPage(1);
              }}
              className="text-xs text-blue-700 hover:underline"
            >
              Reset Segment Filter
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {segmentBreakdown.primary.map((seg) => {
            const active = sectorFilter === seg.key;
            return (
              <button
                key={seg.key}
                type="button"
                onClick={() => {
                  setSectorFilter(active ? 'ALL' : seg.key);
                  setSubSectorFilter('ALL');
                  setPage(1);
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
                    {seg.sharePct}% book share
                  </span>
                </div>
                <div className="text-base font-bold font-mono tabular-nums mt-1">
                  {formatINR(seg.book, true)}
                </div>
                <div className={`text-[11px] font-mono tabular-nums mt-0.5 ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                  {seg.count} accts · Cont. {formatINR(seg.contractual, true)}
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
                  onClick={() => {
                    setSubSectorFilter(active ? 'ALL' : sub.key);
                    setPage(1);
                  }}
                  className={`px-2.5 py-1 text-[11px] rounded-md border font-mono tabular-nums transition-colors ${
                    active
                      ? 'bg-blue-700 text-white border-blue-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {sub.key.replace(/_/g, ' ')} ({sub.count} · Book {formatINR(sub.book, true)})
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Visual Charts OR Asset Class & Book Liability Range Strip */}
      {viewMode === 'charts' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5">
            <InteractiveDonutChart
              title="Asset Class Distribution (Book Liability)"
              subtitle="Click slice to filter NPA ledger"
              centerLabel="Book Liability"
              centerValue={formatINR(
                assetBreakdown.reduce((s, a) => s + a.total, 0),
                true
              )}
              activeKey={assetFilter}
              data={assetBreakdown.map((g, i) => ({
                key: g.key,
                label: g.label,
                value: g.total,
                count: g.count,
                color: ['#0f172a', '#1d4ed8', '#0284c7', '#d97706', '#dc2626'][i % 5],
              }))}
              onSelect={(k) => {
                setAssetFilter((prev) => (prev === k ? 'ALL' : k));
                setPage(1);
              }}
            />
          </div>
          <div className="lg:col-span-7">
            <BarComparisonChart
              title="NPA Book Liability Bands vs Contractual Notice Dues"
              subtitle="Classification by Book Liability · Click bar group to filter range"
              primarySeriesLabel="Book Liability (Classification)"
              primaryColor="#0f172a"
              secondarySeriesLabel="Contractual Dues (Notice Claim)"
              secondaryColor="#1d4ed8"
              activeKey={bucket}
              data={bucketStats.map((b) => ({
                key: b.key,
                label: b.label,
                value: b.total,
                secondaryValue: b.contractualTotal,
                count: b.count,
                color: '#0f172a',
              }))}
              onSelect={(k) => {
                setBucket((prev) => (prev === k ? 'ALL' : (k as AmountBucketKey)));
                setPage(1);
              }}
            />
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-700">Asset Classification Filter (Book)</h2>
              {assetFilter !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => {
                    setAssetFilter('ALL');
                    setPage(1);
                  }}
                  className="text-xs text-blue-700 hover:underline"
                >
                  Reset
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {assetBreakdown.map((g) => {
                const active = assetFilter === g.key;
                return (
                  <button
                    key={g.key}
                    type="button"
                    onClick={() => {
                      setAssetFilter(active ? 'ALL' : g.key);
                      setPage(1);
                    }}
                    className={`text-left p-2.5 rounded-lg border transition-colors ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <div className={`text-xs font-medium ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                      {g.label}
                    </div>
                    <div className="text-sm font-bold font-mono tabular-nums mt-0.5">{g.count}</div>
                    <div className={`text-[11px] font-mono tabular-nums ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                      Book {formatINR(g.total, true)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-700">
                NPA Book Liability Curtailment Bands (Click to Filter)
              </h2>
              {bucket !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => {
                    setBucket('ALL');
                    setPage(1);
                  }}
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
                    onClick={() => {
                      setBucket(active ? 'ALL' : b.key);
                      setPage(1);
                    }}
                    className={`text-left p-2.5 rounded-lg border transition-colors ${
                      active
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <div className={`text-[11px] font-medium truncate ${active ? 'text-blue-100' : 'text-slate-500'}`}>
                      {b.label}
                    </div>
                    <div className="text-sm font-bold font-mono tabular-nums mt-0.5">{b.count}</div>
                    <div className={`text-[11px] font-mono tabular-nums ${active ? 'text-blue-100' : 'text-slate-600'}`}>
                      Book {formatINR(b.total, true)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Priority Tabs, Grouping View, Village/Area Filter & Sort Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg w-fit">
            {(
              [
                ['ALL', 'All Accounts'],
                ['P1_CRITICAL', 'P1 Critical'],
                ['SLA_DUE', 'SLA Due/Overdue'],
                ['HIGH_VALUE', '> ₹10L Book'],
                ['DEEP_AGING', 'D3 / Loss'],
                ['SUIT_FILED', 'Suit Filed'],
                ['SEIZURE_ACTIVE', 'Seizure'],
                ['CGTMSE_ELIGIBLE', 'CGTMSE / MSME'],
                ['OTS_ACTIVE', 'OTS / Repayment'],
                ['SPECIAL_STATUS', 'Special Status'],
              ] as [NpaPriorityMode, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setPriorityMode(key);
                  setPage(1);
                }}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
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
              ] as [NpaGroupView, string, React.ComponentType<{ className?: string }>][]
            ).map(([k, lbl, Icon]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setGroupView(k);
                  setPage(1);
                }}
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
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search borrower, account no, customer ID, mobile no, village/area, OTS ref, or suit case..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={sectorFilter}
              onChange={(e) => {
                setSectorFilter(e.target.value);
                setSubSectorFilter('ALL');
                setPage(1);
              }}
              aria-label="Filter by Sector"
              className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="ALL">All Sectors</option>
              <option value="AGRICULTURE">Agriculture</option>
              <option value="MSME">MSME</option>
              <option value="RETAIL">Retail</option>
              <option value="OTHERS">Others</option>
            </select>

            <select
              value={villageFilter}
              onChange={(e) => {
                setVillageFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by Village or Area"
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
              value={presentStatusFilter}
              onChange={(e) => {
                setPresentStatusFilter(e.target.value as AccountPresentStatus | 'ALL');
                setPage(1);
              }}
              aria-label="Filter by Present Status"
              className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="ALL">All Present Statuses</option>
              {PRESENT_STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <select
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value as NpaSortBy);
                setPage(1);
              }}
              aria-label="Sort NPA accounts"
              className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 font-medium text-slate-800"
            >
              <option value="book_desc">Sort: Book Liability (High → Low)</option>
              <option value="contractual_desc">Sort: Contractual Dues (High → Low)</option>
              <option value="village_asc">Sort: Village / Area (A → Z)</option>
              <option value="village_desc">Sort: Village / Area (Z → A)</option>
              <option value="name_asc">Sort: Borrower Name (A → Z)</option>
              <option value="norm_sla">Sort: Norm Priority SLA</option>
              <option value="npa_age_desc">Sort: NPA Age (Oldest First)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Main NPA Data Grid: Account-Wise OR Grouped (Customer ID / Mobile No) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {groupView === 'account' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">Borrower, Village &amp; Contact</th>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">Asset Class</th>
                  <th className="px-4 py-3 font-semibold text-right whitespace-nowrap">Liability (Book / Cont.)</th>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">Present Status &amp; Repayment / OTS</th>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">Action Norm &amp; SLA Timeline</th>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">Suit File / CGTMSE</th>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">Actions &amp; Seizure</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pageRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-10 text-center text-slate-500">
                      No NPA accounts match the selected filters.
                    </td>
                  </tr>
                ) : (
                  pageRows.map((acct) => {
                    const cw = caseworkMap[`NPA_${acct.accountNo}`];
                    const sf = cw?.suitFile;
                    const cg = cw?.cgtmse;
                    const sz = cw?.seizureTracking;
                    const rep = cw?.repaymentDetails;
                    const presentStatus: AccountPresentStatus = cw?.presentStatus ?? 'Active_Recoverable';
                    const isSpecialStatus = presentStatus !== 'Active_Recoverable';
                    const hasOts = Boolean(rep?.isOtsApplicable || isOtsRepaymentStatus(rep?.repaymentStatus));
                    const village = villageByAccount.get(acct.accountNo) || 'Unspecified';
                    const effectivePhone = cw?.contactPhoneOverride || acct.contactNumber;
                    const normEval = normEvalMap.get(acct.accountNo);
                    const totalSuitPaid = (sf?.courtFeePaid ?? 0) + (sf?.advocateFeePaid ?? 0);
                    const totalSuitPrescribed =
                      (sf?.courtFeePrescribed ?? 0) + (sf?.advocateFeePrescribed ?? 0) + (sf?.otherSuitCharges ?? 0);
                    const suitPayable = Math.max(0, totalSuitPrescribed - totalSuitPaid);

                    return (
                      <tr
                        key={acct.accountNo}
                        onClick={() => openAccountDrawer('NPA', acct.accountNo)}
                        className="hover:bg-slate-50 cursor-pointer transition-colors align-top"
                      >
                        <td className="px-4 py-3 min-w-[220px]">
                          <div className="font-semibold text-slate-900">{acct.borrowerName}</div>
                          <div className="font-mono tabular-nums text-slate-500 mt-0.5">
                            {acct.accountNo} · Cust {acct.customerId || '-'}
                          </div>
                          <div className="text-[11px] text-slate-600 mt-0.5">
                            <span className="font-medium text-slate-800">{village}</span>
                            {' · '}
                            <span className="font-mono">{effectivePhone || 'No Phone'}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 truncate max-w-[230px]">
                            {acct.sector} · {acct.subSector} · {acct.product}
                          </div>
                        </td>

                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="font-semibold text-slate-800">
                            {acct.assetClass} {acct.doubtfulType ? `· ${acct.doubtfulType}` : ''}
                          </div>
                          <div className="font-mono tabular-nums text-[11px] text-slate-500 mt-0.5">
                            NPA {acct.npaDate} ({acct.npaAgeYears}y)
                          </div>
                        </td>

                        <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="font-semibold text-slate-900">Book {formatINR(acct.bookLiability)}</div>
                          <div className="text-[11px] text-blue-700">Cont. {formatINR(acct.contractualLiability)}</div>
                        </td>

                        <td className="px-4 py-3 min-w-[230px]">
                          <div className="space-y-1">
                            <div
                              className={`font-semibold ${
                                presentStatus === 'Wilful_Defaulter' || presentStatus === 'Absconding_Untraceable'
                                  ? 'text-red-700'
                                  : isSpecialStatus
                                  ? 'text-amber-700'
                                  : 'text-slate-800'
                              }`}
                            >
                              {PRESENT_STATUS_LABELS[presentStatus]}
                            </div>
                            {cw?.presentStatusNotes && (
                              <div className="text-[11px] text-slate-600 truncate max-w-[230px]">
                                {cw.presentStatusNotes}
                              </div>
                            )}
                            <div className="text-[11px] font-mono tabular-nums text-slate-700">
                              {REPAYMENT_STATUS_LABELS[rep?.repaymentStatus ?? 'No_Recovery']}
                              {(rep?.totalRepaidAmount ?? 0) > 0
                                ? ` · Repaid ${formatINR(rep?.totalRepaidAmount ?? 0)}`
                                : ''}
                            </div>
                            {hasOts && rep && (
                              <div className="text-[11px] font-mono tabular-nums text-blue-800 bg-blue-50/70 border border-blue-100 rounded px-2 py-1">
                                <div>
                                  OTS {formatINR(rep.otsSanctionAmount)} · Spot {formatINR(rep.otsSpotPayment)}
                                </div>
                                <div>
                                  Bal {formatINR(rep.otsBalanceAmount)}
                                  {rep.otsBalanceDueDate ? ` by ${formatDateDdMmYyyy(rep.otsBalanceDueDate)}` : ''}
                                </div>
                              </div>
                            )}
                          </div>
                        </td>

                        <td className="px-4 py-3 min-w-[210px]">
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
                                Assign SLA: {normEval.assignmentDueDate} · {cw?.followUpStatus.replace(/_/g, ' ') || 'Pending'}
                              </div>
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3 min-w-[185px]">
                          {sf?.suitFiled ? (
                            <div className="space-y-0.5">
                              <div className="font-semibold text-slate-900">
                                {sf.caseNumber || 'Suit Filed'} · {sf.filingCourt || 'Court'}
                              </div>
                              <div className="text-[11px] text-slate-600">{sf.advocateName || 'Advocate Unassigned'}</div>
                              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                                Paid {formatINR(totalSuitPaid)} · Due {formatINR(suitPayable)}
                              </div>
                            </div>
                          ) : (
                            <div className="text-slate-400">No Suit Filed</div>
                          )}
                          <div className="mt-1 text-[11px]">
                            {cg?.isCovered ? (
                              <span className="text-emerald-700 font-medium">
                                CGTMSE: {cg.claimStatus || 'Covered'} ({formatINR((cg.claimReceiptAmount ?? 0) + (cg.refundAmount ?? 0))})
                              </span>
                            ) : acct.sector === 'MSME' ? (
                              <span className="text-amber-700">Verify MSME CGTMSE</span>
                            ) : null}
                          </div>
                        </td>

                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="space-y-1.5">
                            {sz?.seizureStatus && sz.seizureStatus !== 'None' ? (
                              <div className="text-[11px]">
                                <div className="font-semibold text-red-700">{sz.seizureStatus}</div>
                                <div className="text-slate-600 truncate max-w-[150px]">{sz.assignedAgentName}</div>
                              </div>
                            ) : (
                              <div className="text-[11px] text-slate-500 truncate max-w-[155px]">
                                {assignmentByAccount.get(acct.accountNo) ||
                                  normEval?.norm.defaultAssigneeCategory.replace(/_/g, ' ') ||
                                  'Review Action'}
                              </div>
                            )}
                            <div className="flex flex-col gap-1">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openQuickStatusModal(acct);
                                }}
                                className="inline-flex items-center justify-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-800 bg-slate-100 border border-slate-200 rounded hover:bg-slate-200"
                              >
                                <Edit3 className="w-3 h-3" />
                                Status / OTS
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openAccountDrawer('NPA', acct.accountNo);
                                }}
                                className="px-2.5 py-1 text-[11px] font-medium text-blue-700 border border-blue-200 rounded hover:bg-blue-50"
                              >
                                Manage Case
                              </button>
                            </div>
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
                  <th className="px-4 py-3 font-semibold text-right whitespace-nowrap">Total Book / Contractual</th>
                  <th className="px-4 py-3 font-semibold text-right whitespace-nowrap">Repaid / OTS</th>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">Linked Loan Accounts (Click to Open)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pageGroups.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-10 text-center text-slate-500">
                      No grouped NPA records match the selected filters.
                    </td>
                  </tr>
                ) : (
                  pageGroups.map((grp) => (
                    <tr key={grp.groupKey} className="hover:bg-slate-50 align-top">
                      <td className="px-4 py-3 min-w-[220px]">
                        <div className="font-mono font-semibold text-blue-800">{grp.displayKey}</div>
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
                        <div className="font-semibold text-slate-900">Book {formatINR(grp.totalBook)}</div>
                        <div className="text-[11px] text-blue-700">Cont. {formatINR(grp.totalContractual)}</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="font-semibold text-emerald-700">{formatINR(grp.totalRepaid)}</div>
                        {grp.otsCount > 0 && (
                          <div className="text-[11px] text-blue-700">{grp.otsCount} OTS Active</div>
                        )}
                      </td>
                      <td className="px-4 py-3 min-w-[280px]">
                        <div className="flex flex-wrap gap-1.5">
                          {grp.accounts.map((a) => {
                            const cw = caseworkMap[`NPA_${a.accountNo}`];
                            const st = cw?.presentStatus ?? 'Active_Recoverable';
                            return (
                              <button
                                key={a.accountNo}
                                type="button"
                                onClick={() => openAccountDrawer('NPA', a.accountNo)}
                                className="px-2.5 py-1.5 text-left border border-slate-200 rounded-lg bg-white hover:border-blue-400 hover:bg-blue-50/40 transition-colors"
                              >
                                <div className="font-mono text-[11px] font-semibold text-slate-900">
                                  {a.accountNo} · {formatINR(a.bookLiability, true)}
                                </div>
                                <div className="text-[10px] text-slate-500">
                                  {a.product}
                                  {st !== 'Active_Recoverable' ? ` · ${PRESENT_STATUS_LABELS[st]}` : ''}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer */}
        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
          <span className="font-mono tabular-nums">
            Showing {activeTotalCount === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1}–
            {Math.min(currentPage * PAGE_SIZE, activeTotalCount)} of {activeTotalCount}{' '}
            {groupView === 'account' ? 'accounts' : groupView === 'customer' ? 'customer groups' : 'mobile groups'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="p-1.5 rounded border border-slate-200 bg-white disabled:opacity-40 hover:bg-slate-100"
              aria-label="Previous page"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="font-mono tabular-nums">
              Page {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="p-1.5 rounded border border-slate-200 bg-white disabled:opacity-40 hover:bg-slate-100"
              aria-label="Next page"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Inline Quick Present Status & OTS Settlement Modal */}
      {quickEditAcct && quickDraftCw && (() => {
        const rep: RepaymentOtsDetails = quickDraftCw.repaymentDetails ?? createEmptyRepaymentDetails();
        const updateRep = (patch: Partial<RepaymentOtsDetails>) => {
          setQuickDraftCw((prev) =>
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
        const showOts = rep.isOtsApplicable || isOtsRepaymentStatus(rep.repaymentStatus);

        return (
          <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
            <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
              <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-[11px] font-mono text-slate-300">
                    NPA A/c {quickEditAcct.accountNo} · Book {formatINR(quickEditAcct.bookLiability)}
                  </div>
                  <h2 className="text-base font-bold truncate">{quickEditAcct.borrowerName}</h2>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setQuickEditAcct(null);
                    setQuickDraftCw(null);
                  }}
                  className="p-1.5 text-slate-300 hover:text-white rounded-lg"
                  aria-label="Close status and OTS modal"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
                <div className="space-y-3">
                  <div className="font-semibold text-slate-900 text-sm">
                    Present Borrower / Account Status
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Present Status</label>
                      <select
                        value={quickDraftCw.presentStatus ?? 'Active_Recoverable'}
                        onChange={(e) =>
                          setQuickDraftCw({
                            ...quickDraftCw,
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
                        Status Remarks (Heirs / Asset / Wilful Defaulter Notes)
                      </label>
                      <input
                        type="text"
                        maxLength={400}
                        value={quickDraftCw.presentStatusNotes ?? ''}
                        onChange={(e) =>
                          setQuickDraftCw({ ...quickDraftCw, presentStatusNotes: e.target.value })
                        }
                        placeholder="Legal heir name, asset buyer, or status details..."
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                      />
                    </div>
                  </div>
                </div>

                <div className="p-4 border border-slate-200 rounded-xl bg-slate-50/70 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-slate-900 text-sm">
                      Repayment &amp; OTS Settlement Terms
                    </div>
                    <label className="inline-flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showOts}
                        onChange={(e) => updateRep({ isOtsApplicable: e.target.checked })}
                        className="rounded border-slate-300"
                      />
                      Settlement Under OTS
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Repayment Status</label>
                      <select
                        value={rep.repaymentStatus}
                        onChange={(e) => {
                          const nextStatus = e.target.value as RepaymentStatus;
                          updateRep({
                            repaymentStatus: nextStatus,
                            isOtsApplicable: isOtsRepaymentStatus(nextStatus) ? true : rep.isOtsApplicable,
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
                      <label className="block font-semibold text-slate-700 mb-1">Total Repaid Till Date (INR)</label>
                      <input
                        type="number"
                        min={0}
                        value={rep.totalRepaidAmount}
                        onChange={(e) => updateRep({ totalRepaidAmount: Number(e.target.value) })}
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Last Payment Amount (INR)</label>
                      <input
                        type="number"
                        min={0}
                        value={rep.lastPaymentAmount}
                        onChange={(e) => updateRep({ lastPaymentAmount: Number(e.target.value) })}
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Last Payment Date</label>
                      <input
                        type="date"
                        value={rep.lastPaymentDate}
                        onChange={(e) => updateRep({ lastPaymentDate: e.target.value })}
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                      />
                    </div>
                  </div>

                  {showOts && (
                    <div className="pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">OTS Approval / Ref No.</label>
                        <input
                          type="text"
                          maxLength={80}
                          value={rep.otsApprovalRef}
                          onChange={(e) => updateRep({ otsApprovalRef: e.target.value })}
                          placeholder="e.g. RO/BLG/OTS/2026/08"
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">OTS Sanction Date</label>
                        <input
                          type="date"
                          value={rep.otsSanctionDate}
                          onChange={(e) => updateRep({ otsSanctionDate: e.target.value })}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">OTS Sanction Amount (INR)</label>
                        <input
                          type="number"
                          min={0}
                          value={rep.otsSanctionAmount}
                          onChange={(e) => {
                            const sanc = Math.max(0, Number(e.target.value) || 0);
                            updateRep({
                              otsSanctionAmount: sanc,
                              otsBalanceAmount: Math.max(0, sanc - rep.otsSpotPayment),
                            });
                          }}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">OTS Spot Payment (INR)</label>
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
                        <label className="block font-semibold text-slate-700 mb-1">Spot Payment Date</label>
                        <input
                          type="date"
                          value={rep.otsSpotPaidDate}
                          onChange={(e) => updateRep({ otsSpotPaidDate: e.target.value })}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">OTS Balance Payable (INR)</label>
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
                        <label className="block font-semibold text-slate-700 mb-1">Balance To Be Paid By (Date)</label>
                        <input
                          type="date"
                          value={rep.otsBalanceDueDate}
                          onChange={(e) => updateRep({ otsBalanceDueDate: e.target.value })}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Repayment / OTS Remarks</label>
                    <textarea
                      rows={2}
                      maxLength={500}
                      value={rep.repaymentRemarks}
                      onChange={(e) => updateRep({ repaymentRemarks: e.target.value })}
                      placeholder="Installment schedule, compromise terms, or payment confirmation details..."
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                    />
                  </div>
                </div>
              </div>

              <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => {
                    setQuickEditAcct(null);
                    setQuickDraftCw(null);
                  }}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={quickSaving}
                  onClick={handleSaveQuickModal}
                  className="inline-flex items-center gap-2 px-5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {quickSaving ? 'Saving...' : 'Save Status & OTS Details'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
