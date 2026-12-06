import React from 'react';
import { Printer, X } from 'lucide-react';
import { useRecovery } from '../context/RecoveryContext';
import { formatDateDdMmYyyy, formatINR } from '../lib/csvParser';
import { OutreachLog } from '../types/recovery';

interface PrintableNoticeModalProps {
  notice: OutreachLog;
  onClose: () => void;
  onMarkPrinted?: (logId: string) => void;
}

const NOTICE_TITLE_MAP: Record<string, string> = {
  Recall_Notice: 'RECALL & OVERDUE REGULARISATION NOTICE',
  Legal_Notice: 'STATUTORY ADVOCATE LEGAL DEMAND NOTICE',
  SARFAESI_13_2: 'DEMAND NOTICE UNDER SECTION 13(2) OF SARFAESI ACT, 2002',
  Seizure_Notice_13_4: 'POSSESSION & ASSET SEIZURE NOTICE (HYPOTHECATION / SEC 13(4))',
  Lok_Adalat: 'PRE-LITIGATION CONCILIATION NOTICE — PERMANENT LOK ADALAT',
  Revenue_Recovery: 'NOTICE OF REVENUE RECOVERY PROCEEDINGS',
  Civil_Suit_Intimation: 'PRE-SUIT INTIMATION — CIVIL / COMMERCIAL COURT RECOVERY',
};

export function PrintableNoticeModal({ notice, onClose, onMarkPrinted }: PrintableNoticeModalProps) {
  const { npaAccounts, smaAccounts, caseworkMap, npaDataDate, smaDataDate } = useRecovery();

  const npaAcct =
    notice.portfolioType === 'NPA'
      ? npaAccounts.find((a) => a.accountNo === notice.accountNo) ?? null
      : null;
  const smaAcct =
    notice.portfolioType === 'SMA'
      ? smaAccounts.find((a) => a.accountNo === notice.accountNo) ?? null
      : null;
  const activeAcct = npaAcct ?? smaAcct;
  const casework = caseworkMap[`${notice.portfolioType}_${notice.accountNo}`];
  const dataAsOnFormatted = formatDateDdMmYyyy(
    notice.portfolioType === 'NPA' ? npaDataDate : smaDataDate
  );

  const formattedSubject = notice.subject.toLowerCase().includes('w.r.t.')
    ? notice.subject
    : `${notice.subject} — w.r.t. Loan A/c ${notice.accountNo} (${notice.portfolioType})`;

  function handlePrint() {
    if (onMarkPrinted && notice.noticeStatus === 'Drafted') {
      onMarkPrinted(notice.id);
    }
    window.print();
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-xl border border-slate-200 max-w-3xl w-full shadow-xl overflow-hidden">
        {/* Toolbar (hidden when printing) */}
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-4 no-print">
          <div>
            <div className="text-sm font-semibold">Official Notice Print Preview (A4 Format)</div>
            <div className="text-xs text-slate-300">
              w.r.t. Loan A/c {notice.accountNo} · {notice.borrowerName}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded-lg"
            >
              <Printer className="w-4 h-4" />
              Print Notice
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-300 hover:text-white rounded-lg"
              aria-label="Close print preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Formal A4 Letterhead Body */}
        <div className="p-8 sm:p-12 bg-white text-slate-900 print-only-sheet space-y-5 text-sm leading-relaxed">
          <div className="border-b-2 border-slate-900 pb-4 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <div className="text-xs font-semibold tracking-wider text-slate-600">
                CIRCLE OFFICE HUBBALLI · REGIONAL OFFICE BELAGAVI
              </div>
              <div className="text-xl font-bold text-slate-900 mt-0.5">
                SAUNDATTI BRANCH [00691] — CREDIT RECOVERY & LEGAL CELL
              </div>
              <div className="text-xs text-slate-600 mt-0.5">
                Saundatti Taluk, Belagavi District, Karnataka - 591126
              </div>
            </div>
            <div className="text-xs font-mono tabular-nums text-right text-slate-700">
              <div>Ref: {notice.id.toUpperCase()}</div>
              <div>Notice Date: {formatDateDdMmYyyy(notice.sentAtIso.slice(0, 10))}</div>
              <div>Data As On: {dataAsOnFormatted}</div>
            </div>
          </div>

          <div className="text-center py-2 border-y border-slate-200 bg-slate-50">
            <div className="font-bold text-slate-900 tracking-wide">
              {NOTICE_TITLE_MAP[notice.noticeType] || 'OFFICIAL RECOVERY NOTICE'}
            </div>
          </div>

          <div className="space-y-1 text-xs">
            <div>
              <span className="font-semibold">To / Borrower: </span>
              {notice.borrowerName}
              {smaAcct && (smaAcct.coobligantName || smaAcct.guarantorName)
                ? ` (Co-obligant: ${smaAcct.coobligantName || '—'} · Guarantor: ${smaAcct.guarantorName || '—'})`
                : ''}
            </div>
            <div>
              <span className="font-semibold">Address / Delivery Target: </span>
              {notice.recipientContact || activeAcct?.address || 'As per Branch Credit Master'}
            </div>
            <div className="pt-1">
              <span className="font-semibold">Subject: </span>
              <span className="font-semibold text-slate-900">{formattedSubject}</span>
            </div>
          </div>

          {/* Structured W.R.T. Account Particulars Block */}
          <div className="border border-slate-300 rounded-lg bg-slate-50/70 p-3.5 text-xs space-y-2.5">
            <div className="font-bold text-slate-900 tracking-wide uppercase text-[11px] border-b border-slate-200 pb-1.5">
              W.R.T. (With Respect To) Account &amp; Demand Particulars · Data As On {dataAsOnFormatted}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5">
              <div className="flex justify-between gap-2">
                <span className="text-slate-600">Loan Account No:</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  {notice.accountNo} ({notice.portfolioType})
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-600">Customer ID &amp; Sector:</span>
                <span className="font-mono tabular-nums text-slate-900">
                  {activeAcct?.customerId || '—'} · {activeAcct?.sector || '—'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-600">Facility / Product:</span>
                <span className="font-medium text-slate-900 text-right truncate max-w-[200px]">
                  {activeAcct?.product || 'Credit Facility'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-600">Sanction &amp; Limit:</span>
                <span className="font-mono tabular-nums text-slate-900">
                  {npaAcct
                    ? `${npaAcct.sanctionDate || '—'} · ${formatINR(npaAcct.sanctionAmount)}`
                    : smaAcct
                    ? `${smaAcct.sanctionDate || '—'} · ${formatINR(smaAcct.limit ?? 0)}`
                    : '—'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-600">
                  {npaAcct ? 'Book Liability (Classification):' : 'Total Ledger Liability:'}
                </span>
                <span className="font-mono tabular-nums font-medium text-slate-900">
                  {npaAcct
                    ? formatINR(npaAcct.bookLiability)
                    : smaAcct
                    ? formatINR(smaAcct.liability)
                    : '—'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="font-semibold text-slate-800">
                  {npaAcct ? 'Contractual Liability (Notice Claim):' : 'Overdue Claim Dues:'}
                </span>
                <span className="font-mono tabular-nums font-bold text-red-700">
                  {npaAcct
                    ? formatINR(npaAcct.contractualLiability)
                    : smaAcct
                    ? formatINR(smaAcct.overdueAmount)
                    : '—'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-600">
                  {npaAcct ? 'Asset Class & NPA Date:' : 'SMA Status & Overdue Days:'}
                </span>
                <span className="font-mono tabular-nums text-slate-900">
                  {npaAcct
                    ? `${npaAcct.assetClass} · ${npaAcct.npaDate || '—'}`
                    : smaAcct
                    ? `${smaAcct.revisedCategory} · ${smaAcct.revisedOverdueDays} Days`
                    : '—'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-600">Forum / Case Ref:</span>
                <span className="font-medium text-slate-900 text-right truncate max-w-[200px]">
                  {casework?.suitFile.filingCourt ||
                    casework?.aiRecommendation?.legalForum ||
                    'Branch Recovery Proceedings'}
                  {casework?.suitFile.caseNumber ? ` (${casework.suitFile.caseNumber})` : ''}
                </span>
              </div>
            </div>
          </div>

          <div className="whitespace-pre-wrap text-sm text-slate-900 border-t border-slate-200 pt-4 min-h-[220px]">
            {notice.messageBody}
          </div>

          {(notice.assignedAgentName || casework?.suitFile.advocateName) && (
            <div className="p-4 border border-slate-300 rounded-lg bg-slate-50 text-xs space-y-1">
              <div className="font-bold text-slate-900">
                AUTHORISED ENFORCEMENT / LEGAL ASSIGNMENT
              </div>
              <div>
                <span className="font-semibold">Assigned Advocate / Seizure Agent: </span>
                {notice.assignedAgentName || casework?.suitFile.advocateName}
              </div>
              <div>
                <span className="font-semibold">Current Notice Status: </span>
                {notice.noticeStatus.replace(/_/g, ' ')} · Delivery: {notice.deliveryStatus}
              </div>
            </div>
          )}

          <div className="pt-8 flex items-end justify-between text-xs border-t border-slate-200">
            <div className="space-y-1 text-slate-600">
              <div>Issued via Registered Post AD / Hand Delivery / Electronic Dispatch</div>
              <div>Branch Recovery Tracking ID: {notice.id}</div>
            </div>
            <div className="text-right space-y-6">
              <div className="font-semibold text-slate-900">For Branch Credit Recovery Cell</div>
              <div className="border-t border-slate-400 pt-1 px-4 font-medium text-slate-800">
                Authorised Signatory / Branch Manager [00691]
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
