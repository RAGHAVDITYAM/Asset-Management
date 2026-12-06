import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Lock,
  RotateCcw,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { useRecovery } from '../context/RecoveryContext';
import {
  downloadExcelTemplate,
  extractDatasetAsOnDate,
  formatINR,
  parseCsvRows,
  parseNPASpreadsheetRows,
  parseSMASpreadsheetRows,
  parseSpreadsheetBuffer,
} from '../lib/csvParser';
import { NPAAccount, PortfolioType, SMAAccount } from '../types/recovery';

interface SpreadsheetUploadModalProps {
  portfolioType: PortfolioType;
  onClose: () => void;
}

export function SpreadsheetUploadModal({ portfolioType, onClose }: SpreadsheetUploadModalProps) {
  const {
    branchRole,
    openLoginHub,
    npaAccounts,
    smaAccounts,
    npaDataDate,
    smaDataDate,
    importParsedAccounts,
    resetPortfolioToBranchCsv,
    hasCustomUpload,
  } = useRecovery();

  const [activePortfolio, setActivePortfolio] = useState<PortfolioType>(portfolioType);
  const [fileName, setFileName] = useState<string>('');
  const [rawBuffer, setRawBuffer] = useState<ArrayBuffer | null>(null);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [selectedSheet, setSelectedSheet] = useState<string>('');
  const [dataAsOnDate, setDataAsOnDate] = useState<string>(
    portfolioType === 'NPA' ? npaDataDate : smaDataDate
  );
  const [parsedNpa, setParsedNpa] = useState<NPAAccount[]>([]);
  const [parsedSma, setParsedSma] = useState<SMAAccount[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [importMode, setImportMode] = useState<'replace' | 'merge'>('merge');
  const [reviewFilter, setReviewFilter] = useState<'ALL' | 'NEW' | 'WARNINGS'>('ALL');
  const [reviewSearch, setReviewSearch] = useState('');

  const existingSet = useMemo(() => {
    const list = activePortfolio === 'NPA' ? npaAccounts : smaAccounts;
    return new Set(list.map((a) => a.accountNo));
  }, [activePortfolio, npaAccounts, smaAccounts]);

  function parseFromBuffer(
    buffer: ArrayBuffer,
    name: string,
    preferredSheet?: string,
    targetType: PortfolioType = activePortfolio
  ) {
    setParseError(null);
    try {
      const lower = name.toLowerCase();
      let rows: string[][] = [];
      let sheets: string[] = [];
      let activeSheet = '';

      if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
        const text = new TextDecoder().decode(buffer);
        rows = parseCsvRows(text);
        sheets = ['CSV'];
        activeSheet = 'CSV';
      } else {
        const result = parseSpreadsheetBuffer(buffer, preferredSheet);
        rows = result.rows;
        sheets = result.sheetNames;
        activeSheet = result.selectedSheet;
      }

      setSheetNames(sheets);
      setSelectedSheet(activeSheet);
      const detected = extractDatasetAsOnDate(
        rows,
        targetType === 'NPA' ? npaDataDate : smaDataDate
      );
      setDataAsOnDate(detected);

      if (targetType === 'NPA') {
        const parsed = parseNPASpreadsheetRows(rows);
        if (parsed.length === 0) {
          setParsedNpa([]);
          setParseError(
            'Could not detect required NPA headers ("Account Number" and "Customer Name") in this sheet.'
          );
          return;
        }
        setParsedNpa(parsed);
      } else {
        const parsed = parseSMASpreadsheetRows(rows);
        if (parsed.length === 0) {
          setParsedSma([]);
          setParseError(
            'Could not detect required SMA headers ("Account No", "Customer Name", and "Revised Category" or "Overdue Amount") in this sheet.'
          );
          return;
        }
        setParsedSma(parsed);
      }
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Unable to read Excel/CSV workbook.');
    }
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        setRawBuffer(reader.result);
        parseFromBuffer(reader.result, file.name);
      }
    };
    reader.readAsArrayBuffer(file);
    e.target.value = '';
  }

  function handleSheetChange(sheet: string) {
    if (!rawBuffer) return;
    setSelectedSheet(sheet);
    parseFromBuffer(rawBuffer, fileName, sheet);
  }

  const reviewRows = useMemo(() => {
    const items =
      activePortfolio === 'NPA'
        ? parsedNpa.map((a) => ({
            accountNo: a.accountNo,
            borrowerName: a.borrowerName,
            sector: a.sector,
            subSector: a.subSector,
            classOrCat: `${a.assetClass}${a.doubtfulType ? ` · ${a.doubtfulType}` : ''}`,
            amount: a.bookLiability,
            secondaryAmount: a.contractualLiability,
            dateLabel: a.npaDate || '-',
            phone: a.contactNumber,
            isNew: !existingSet.has(a.accountNo),
            hasWarning: !a.contactNumber || a.contactNumber.includes('XXX') || a.bookLiability <= 0,
          }))
        : parsedSma.map((a) => ({
            accountNo: a.accountNo,
            borrowerName: a.borrowerName,
            sector: a.sector,
            subSector: a.subSector,
            classOrCat: `${a.revisedCategory} · ${a.revisedOverdueDays}d`,
            amount: a.overdueAmount,
            secondaryAmount: a.liability,
            dateLabel: a.revNpaDate || '-',
            phone: a.phoneNo,
            isNew: !existingSet.has(a.accountNo),
            hasWarning: !a.phoneNo || a.phoneNo.includes('XXX') || a.overdueAmount <= 0,
          }));

    const q = reviewSearch.trim().toLowerCase();
    return items.filter((r) => {
      if (reviewFilter === 'NEW' && !r.isNew) return false;
      if (reviewFilter === 'WARNINGS' && !r.hasWarning) return false;
      if (q) {
        const hay = `${r.accountNo} ${r.borrowerName} ${r.sector} ${r.subSector}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activePortfolio, parsedNpa, parsedSma, existingSet, reviewFilter, reviewSearch]);

  const summary = useMemo(() => {
    const totalCount = activePortfolio === 'NPA' ? parsedNpa.length : parsedSma.length;
    const allItems =
      activePortfolio === 'NPA'
        ? parsedNpa.map((a) => ({
            acct: a.accountNo,
            sector: a.sector || 'OTHERS',
            amt: a.bookLiability,
            secondaryAmt: a.contractualLiability,
            warn: !a.contactNumber || a.contactNumber.includes('XXX'),
          }))
        : parsedSma.map((a) => ({
            acct: a.accountNo,
            sector: a.sector || 'OTHERS',
            amt: a.overdueAmount,
            secondaryAmt: a.liability,
            warn: !a.phoneNo || a.phoneNo.includes('XXX'),
          }));

    const newCount = allItems.filter((i) => !existingSet.has(i.acct)).length;
    const updateCount = totalCount - newCount;
    const warnCount = allItems.filter((i) => i.warn).length;
    const totalExposure = allItems.reduce((s, i) => s + i.amt, 0);
    const totalSecondary = allItems.reduce((s, i) => s + i.secondaryAmt, 0);

    const sectorMap = new Map<string, number>();
    allItems.forEach((i) => sectorMap.set(i.sector, (sectorMap.get(i.sector) ?? 0) + 1));

    return {
      totalCount,
      newCount,
      updateCount,
      warnCount,
      totalExposure,
      totalSecondary,
      sectors: Array.from(sectorMap.entries()),
    };
  }, [activePortfolio, parsedNpa, parsedSma, existingSet]);

  function handleCommit() {
    if (branchRole !== 'branch_admin') {
      openLoginHub('admin');
      return;
    }
    if (activePortfolio === 'NPA') {
      importParsedAccounts('NPA', parsedNpa, importMode, dataAsOnDate);
    } else {
      importParsedAccounts('SMA', parsedSma, importMode, dataAsOnDate);
    }
    onClose();
  }

  if (branchRole !== 'branch_admin') {
    return (
      <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
        <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full shadow-2xl overflow-hidden">
          <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Lock className="w-4 h-4 text-amber-300" />
              <h2 className="text-sm font-bold">Branch Admin Access Required</h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-300 hover:text-white rounded-lg"
              aria-label="Close modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="p-6 space-y-4 text-xs text-slate-600">
            <p>
              Uploading, replacing, or deleting portfolio Excel/CSV datasets is strictly restricted to the{' '}
              <strong className="text-slate-900">Branch Admin</strong>.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 font-medium"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  openLoginHub('admin');
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 text-white rounded-lg hover:bg-slate-800 font-medium"
              >
                <Lock className="w-3.5 h-3.5" />
                Unlock Branch Admin
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-xl max-w-5xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <FileSpreadsheet className="w-5 h-5 text-blue-300 shrink-0" />
            <div>
              <h2 className="text-base font-bold">
                Upload & Review {activePortfolio} Excel / CSV Data
              </h2>
              <div className="text-xs text-slate-300">
                Supports .xlsx, .xls, and .csv · Auto-extracts data date &amp; deduplicates by Account No
              </div>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="inline-flex items-center p-1 bg-slate-800 rounded-lg text-xs">
              {(['NPA', 'SMA'] as const).map((pt) => (
                <button
                  key={pt}
                  type="button"
                  onClick={() => {
                    setActivePortfolio(pt);
                    setDataAsOnDate(pt === 'NPA' ? npaDataDate : smaDataDate);
                    setParsedNpa([]);
                    setParsedSma([]);
                    setParseError(null);
                    setFileName('');
                  }}
                  className={`px-3 py-1 rounded-md font-medium whitespace-nowrap ${
                    activePortfolio === pt ? 'bg-white text-slate-900' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {pt} Sheet
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-300 hover:text-white rounded-lg"
              aria-label="Close Excel upload modal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
          {/* File Upload & Sheet Selector Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-slate-50 border border-slate-200 rounded-xl">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg hover:bg-slate-800 cursor-pointer font-medium whitespace-nowrap">
                <Upload className="w-3.5 h-3.5" />
                {fileName ? 'Choose Another File' : `Select ${activePortfolio} Excel / CSV`}
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  className="hidden"
                  onChange={handleFileChange}
                />
              </label>

              <button
                type="button"
                onClick={() => downloadExcelTemplate(activePortfolio)}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-100 font-medium whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Download {activePortfolio} .xlsx Template
              </button>

              {hasCustomUpload[activePortfolio] && (
                <button
                  type="button"
                  onClick={async () => {
                    await resetPortfolioToBranchCsv(activePortfolio);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-amber-300 text-amber-800 rounded-lg hover:bg-amber-50 font-medium whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Restore Default Branch Data
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <label className="font-semibold text-slate-700 whitespace-nowrap">
                  Data As-On Date:
                </label>
                <input
                  type="date"
                  value={dataAsOnDate}
                  onChange={(e) => setDataAsOnDate(e.target.value)}
                  className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white font-mono text-xs"
                />
              </div>
              {sheetNames.length > 1 && (
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-slate-700">Worksheet:</span>
                  <select
                    value={selectedSheet}
                    onChange={(e) => handleSheetChange(e.target.value)}
                    className="px-3 py-1.5 border border-slate-200 rounded-lg bg-white"
                  >
                    {sheetNames.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>

          {fileName && (
            <div className="text-slate-600">
              Loaded File: <strong className="text-slate-900">{fileName}</strong>
              {selectedSheet ? ` · Sheet: ${selectedSheet}` : ''} · Data As On{' '}
              <span className="font-mono font-semibold text-slate-900">{dataAsOnDate}</span>
            </div>
          )}

          {parseError && (
            <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-red-700 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{parseError}</span>
            </div>
          )}

          {/* Review Summary Strip */}
          {summary.totalCount > 0 && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="p-3.5 bg-white border border-slate-200 rounded-xl">
                  <div className="text-slate-500">Parsed {activePortfolio} Accounts</div>
                  <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {summary.totalCount}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {summary.newCount} new · {summary.updateCount} matching existing
                  </div>
                </div>

                <div className="p-3.5 bg-white border border-slate-200 rounded-xl">
                  <div className="text-slate-500">
                    {activePortfolio === 'NPA' ? 'Total Book Liability (Class.)' : 'Total Overdue Amount'}
                  </div>
                  <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {formatINR(summary.totalExposure, true)}
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                    {activePortfolio === 'NPA'
                      ? `Contractual ${formatINR(summary.totalSecondary, true)}`
                      : formatINR(summary.totalExposure)}
                  </div>
                </div>

                <div className="p-3.5 bg-white border border-slate-200 rounded-xl">
                  <div className="text-slate-500">Segments Detected</div>
                  <div className="text-sm font-semibold text-slate-900 mt-1">
                    {summary.sectors.map(([sec, cnt]) => `${sec} (${cnt})`).join(' · ')}
                  </div>
                </div>

                <div className="p-3.5 bg-white border border-slate-200 rounded-xl">
                  <div className="text-slate-500">Contact / Data Alerts</div>
                  <div className="text-xl font-bold font-mono tabular-nums text-amber-700 mt-1">
                    {summary.warnCount}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Masked or missing phone/amount
                  </div>
                </div>
              </div>

              {/* Filter & Import Mode Bar */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                    {(
                      [
                        ['ALL', `All (${summary.totalCount})`],
                        ['NEW', `New (${summary.newCount})`],
                        ['WARNINGS', `Alerts (${summary.warnCount})`],
                      ] as const
                    ).map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setReviewFilter(k)}
                        className={`px-3 py-1 rounded-md font-medium ${
                          reviewFilter === k ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={reviewSearch}
                      onChange={(e) => setReviewSearch(e.target.value)}
                      placeholder="Filter preview rows..."
                      className="pl-8 pr-3 py-1.5 border border-slate-200 rounded-lg w-48"
                    />
                  </div>
                </div>

                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setImportMode('merge')}
                    className={`px-3 py-1 rounded-md font-medium ${
                      importMode === 'merge' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Update Existing &amp; Add New (No Duplicates)
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportMode('replace')}
                    className={`px-3 py-1 rounded-md font-medium ${
                      importMode === 'replace' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Replace Entire {activePortfolio} List
                  </button>
                </div>
              </div>

              {/* Preview Table */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="max-h-72 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
                      <tr>
                        <th className="px-3 py-2.5 font-semibold">Review</th>
                        <th className="px-3 py-2.5 font-semibold">Account & Borrower</th>
                        <th className="px-3 py-2.5 font-semibold">Segment / Sub-Segment</th>
                        <th className="px-3 py-2.5 font-semibold">Class / Category</th>
                        <th className="px-3 py-2.5 font-semibold text-right">
                          {activePortfolio === 'NPA' ? 'Book / Contractual' : 'Overdue / Liability'}
                        </th>
                        <th className="px-3 py-2.5 font-semibold">Phone & Date</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {reviewRows.slice(0, 100).map((r) => (
                        <tr key={r.accountNo} className="hover:bg-slate-50">
                          <td className="px-3 py-2 whitespace-nowrap">
                            {r.isNew ? (
                              <span className="text-blue-700 font-semibold">New</span>
                            ) : (
                              <span className="text-emerald-700 font-medium">Update</span>
                            )}
                            {r.hasWarning && (
                              <span className="text-amber-700 ml-1.5">· Alert</span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <div className="font-semibold text-slate-900">{r.borrowerName}</div>
                            <div className="font-mono text-slate-500">{r.accountNo}</div>
                          </td>
                          <td className="px-3 py-2">
                            <div className="font-medium text-slate-800">{r.sector}</div>
                            <div className="text-[11px] text-slate-500">{r.subSector}</div>
                          </td>
                          <td className="px-3 py-2 text-slate-700">{r.classOrCat}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            <div className="font-semibold text-slate-900">{formatINR(r.amount)}</div>
                            <div className="text-[11px] text-slate-500">{formatINR(r.secondaryAmount)}</div>
                          </td>
                          <td className="px-3 py-2 font-mono text-[11px] text-slate-600">
                            <div>{r.phone || 'Missing'}</div>
                            <div>{r.dateLabel}</div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {reviewRows.length > 100 && (
                  <div className="px-4 py-2 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-500">
                    Showing first 100 of {reviewRows.length} unique parsed rows in preview. All {summary.totalCount} unique accounts will be imported with zero duplicates.
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={summary.totalCount === 0}
            onClick={handleCommit}
            className="inline-flex items-center gap-2 px-5 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50"
          >
            <CheckCircle2 className="w-4 h-4" />
            {summary.totalCount > 0
              ? importMode === 'merge'
                ? `Update ${summary.updateCount} & Add ${summary.newCount} ${activePortfolio} Accounts`
                : `Replace with ${summary.totalCount} Unique ${activePortfolio} Accounts`
              : `Select a ${activePortfolio} Excel or CSV File`}
          </button>
        </div>
      </div>
    </div>
  );
}
