import * as XLSX from 'xlsx';
import { AmountBucketKey, NPAAccount, OutreachLog, SMAAccount, AccountCasework } from '../types/recovery';
import { PRESENT_STATUS_LABELS, REPAYMENT_STATUS_LABELS } from './statusLabels';

const REF_DATE = new Date('2026-12-04T00:00:00Z');

export function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const next = csvText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field.trim());
        field = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(field.trim());
        rows.push(row);
        row = [];
        field = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(field.trim());
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.length > 0));
}

export function parseSpreadsheetBuffer(
  buffer: ArrayBuffer,
  sheetName?: string
): { sheetNames: string[]; selectedSheet: string; rows: string[][] } {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
  const sheetNames = workbook.SheetNames;
  const selectedSheet =
    sheetName && sheetNames.includes(sheetName) ? sheetName : sheetNames[0] || '';
  if (!selectedSheet) {
    return { sheetNames: [], selectedSheet: '', rows: [] };
  }
  const sheet = workbook.Sheets[selectedSheet];
  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: false,
    defval: '',
  });
  const rows = rawRows
    .map((r) => (Array.isArray(r) ? r.map((cell) => String(cell ?? '').trim()) : []))
    .filter((r) => r.some((cell) => cell.length > 0));
  return { sheetNames, selectedSheet, rows };
}

export function parseIndianNumber(raw?: string): number {
  if (!raw) return 0;
  const cleaned = String(raw).replace(/,/g, '').replace(/[^\d.-]/g, '').trim();
  if (!cleaned || /^#+$/.test(cleaned)) return 0;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function parseNullableIndianNumber(raw?: string): number | null {
  if (!raw) return null;
  const rawStr = String(raw).trim();
  if (/^#+$/.test(rawStr)) return null;
  const cleaned = rawStr.replace(/,/g, '').trim();
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

export function sanitizeCsvText(raw?: string): string {
  if (!raw) return '';
  const trimmed = String(raw).trim();
  if (/^#+$/.test(trimmed)) return 'Unformatted (Overflow)';
  return trimmed.replace(/[^\x20-\x7E]/g, '-');
}

const KNOWN_VILLAGE_ALIASES: [RegExp, string][] = [
  [/\bBETS?A?SUR\b/, 'Betsur'],
  [/\bKAGAD[HA]*L\b/, 'Kagadal'],
  [/\bCHIK+UMB[IU]\b/, 'Chikkumbi'],
  [/\bMUN(?:A?VAL+I|OLI)\b/, 'Munavalli'],
  [/\bACH(?:A?MAT+I)\b/, 'Achamatti'],
  [/\bHAR(?:A?LAKAT+I)\b/, 'Haralakatti'],
  [/\bSUT(?:A?GAT+I)\b/, 'Sutagatti'],
  [/\bHIREKUMB[IU]\b/, 'Hirekumbi'],
  [/\bGURL(?:A?HOSUR)\b/, 'Gurlahosur'],
  [/\bHANCHINAL\b/, 'Hanchinal'],
  [/\bHO+LIKAT+I\b|\bHULIKAT+I\b/, 'Hoolikatti'],
  [/\bHO+LI\b|\bHULI\b/, 'Hooli'],
  [/\bUGARGOL\b/, 'Ugargol'],
  [/\bCHULAKI\b/, 'Chulaki'],
  [/\bKADABI\b/, 'Kadabi'],
  [/\bGORAVAN[A]?KOL+A\b/, 'Goravankolla'],
  [/\bKENCHALAR[A]?KOP+A\b/, 'Kenchalarakoppa'],
  [/\bYELLAM+AGUD+A(?:\s+TANDA)?\b/, 'Yellammagudda'],
  [/\bHIRE\s*UL+IGERI\b/, 'Hireulligeri'],
  [/\bCHIK+A?\s*UL+IGERI\b/, 'Chikkaulligeri'],
  [/\bINAM\s*HONGAL\b/, 'Inamhongal'],
  [/\bS?HINGAR[A]?KOP+A\b/, 'Shingarakoppa'],
  [/\bJIVAPUR\b/, 'Jivapur'],
  [/\bGUDAM[A]?KERI\b/, 'Gudamkeri'],
  [/\bASUNDI\b/, 'Asundi'],
  [/\bTAGGIHAL\b/, 'Taggihal'],
  [/\bBADLI\b/, 'Badli'],
  [/\bYADRAVI\b/, 'Yadravi'],
  [/\bBAILHONGAL\b/, 'Bailhongal'],
  [/\bGOKAK\b/, 'Gokak'],
  [/\bMANIKAT+I\b/, 'Manikatti'],
  [/\bSHIRASANGI\b/, 'Shirasangi'],
  [/\bMADLUR\b/, 'Madlur'],
  [/\bMURGOD\b/, 'Murgod'],
  [/\bKARIKAT+I\b/, 'Karikatti'],
  [/\bTALLUR\b/, 'Tallur'],
  [/\bSATTIGERI\b/, 'Sattigeri'],
  [/\bYARAGAT+I\b/, 'Yaragatti'],
  [/\bMATOL+I\b/, 'Matolli'],
  [/\bKALLOLI\b/, 'Kalloli'],
  [/\bRAM[A]?PUR\s+SITE\b/, 'Ramapur Site'],
  [/\bRAM[A]?PUR\b/, 'Rampur'],
];

function toTitleCase(input: string): string {
  return input
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function extractVillageArea(address?: string): string {
  if (!address) return 'Unspecified';
  const normalized = sanitizeCsvText(address)
    .toUpperCase()
    .replace(/[-_.,:/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized || normalized === 'UNFORMATTED (OVERFLOW)') return 'Unspecified';

  for (const [rx, canonical] of KNOWN_VILLAGE_ALIASES) {
    if (rx.test(normalized)) return canonical;
  }

  const localityMatch = /\b([A-Z]{3,18}\s+(?:ONI|SITE|PURAM|NAGAR|TANDA|COLONY|LAYOUT))\b/.exec(
    normalized
  );
  if (localityMatch) {
    const candidate = localityMatch[1].trim();
    if (!/^(?:AT|PO|POST|TQ|TLK|DIST|DT)\b/.test(candidate)) {
      return toTitleCase(candidate);
    }
  }

  const prefixMatch =
    /(?:\bAT\s+POST\b|\bAT\s+PO\b|\bA\s+P\b|\bR\s+O\b|\bAT\b|\bVILLAGE\b|\bPOST\b)\s+([A-Z]{3,20}(?:\s+[A-Z]{3,16})?)/.exec(
      normalized
    );
  if (prefixMatch) {
    const raw = prefixMatch[1]
      .replace(/\b(?:TQ|TLK|TALUK|TAL|DIST|DT|PIN|KARNATAKA|BELAGAVI|BELGAUM|INDIA|SAUNDATTI|SAVADATTI)\b.*$/, '')
      .trim();
    if (raw.length >= 3 && !/^\d+$/.test(raw)) {
      return toTitleCase(raw);
    }
  }

  if (/\b(?:SAUNDATT+I|SAVADATT?I|SAVADAT|PARASGAD)\b/.test(normalized)) {
    return 'Saundatti Town';
  }
  if (/\bBELAGAVI\b|\bBELGAUM\b/.test(normalized)) {
    return 'Belagavi';
  }
  return 'Unspecified';
}

export function normalizePhoneKey(phone?: string): string {
  if (!phone) return '';
  const trimmed = String(phone).trim();
  if (!trimmed || /X{2,}/i.test(trimmed)) return '';
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 8) return '';
  return digits.length > 10 ? digits.slice(-10) : digits;
}

export function normalizeExcelDateStr(raw?: string): string {
  const cleaned = sanitizeCsvText(raw);
  if (!cleaned) return '';
  if (/^\d{2}-\d{2}-\d{4}$/.test(cleaned)) return cleaned;
  // Handle ISO YYYY-MM-DD or MM/DD/YYYY from Excel formatted sheets
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cleaned);
  if (isoMatch) return `${isoMatch[3]}-${isoMatch[2]}-${isoMatch[1]}`;
  const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(cleaned);
  if (slashMatch) {
    const d = slashMatch[1].padStart(2, '0');
    const m = slashMatch[2].padStart(2, '0');
    const y = slashMatch[3].length === 2 ? `20${slashMatch[3]}` : slashMatch[3];
    return `${d}-${m}-${y}`;
  }
  return cleaned;
}

export function parseDdMmYyyy(raw?: string): Date | null {
  if (!raw) return null;
  const norm = normalizeExcelDateStr(raw);
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(norm.trim());
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]) - 1;
  const year = Number(m[3]);
  const dt = new Date(Date.UTC(year, month, day));
  return Number.isNaN(dt.getTime()) ? null : dt;
}

export function formatDateDdMmYyyy(raw?: string): string {
  if (!raw) return '-';
  const trimmed = raw.trim();
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (isoMatch) return `${isoMatch[3]}-${isoMatch[2]}-${isoMatch[1]}`;
  const ddMatch = /^(\d{2})[-/](\d{2})[-/](\d{4})/.exec(trimmed);
  if (ddMatch) return `${ddMatch[1]}-${ddMatch[2]}-${ddMatch[3]}`;
  return trimmed;
}

export function extractDatasetAsOnDate(rows: string[][], fallbackIso = '2026-12-04'): string {
  for (let i = 0; i < Math.min(rows.length, 6); i++) {
    const joined = rows[i].join(' ');
    const ddMm = /(\d{2})[-/](\d{2})[-/](\d{4})/.exec(joined);
    if (ddMm) {
      const day = Number(ddMm[1]);
      const month = Number(ddMm[2]);
      const year = Number(ddMm[3]);
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 2000 && year <= 2100) {
        return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
    }
    const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(joined);
    if (iso) {
      return `${iso[1]}-${iso[2]}-${iso[3]}`;
    }
  }
  return fallbackIso;
}

export function computeYearsSince(ddmmyyyy?: string): number {
  const dt = parseDdMmYyyy(ddmmyyyy);
  if (!dt) return 0;
  const diffDays = Math.max(0, (REF_DATE.getTime() - dt.getTime()) / (1000 * 60 * 60 * 24));
  return Math.round((diffDays / 365.25) * 10) / 10;
}

export function computeDaysUntil(ddmmyyyy?: string): number | null {
  const dt = parseDdMmYyyy(ddmmyyyy);
  if (!dt) return null;
  return Math.round((dt.getTime() - REF_DATE.getTime()) / (1000 * 60 * 60 * 24));
}

function buildHeaderFinder(headers: string[]) {
  const normMap = new Map<string, number>();
  headers.forEach((h, i) => {
    const key = h.trim().toLowerCase().replace(/\s+/g, ' ');
    if (key && !normMap.has(key)) normMap.set(key, i);
  });
  return (...aliases: string[]): number => {
    for (const a of aliases) {
      const idx = normMap.get(a.toLowerCase().replace(/\s+/g, ' '));
      if (idx !== undefined) return idx;
    }
    return -1;
  };
}

export function parseNPASpreadsheetRows(rows: string[][]): NPAAccount[] {
  const headerIdx = rows.findIndex((r) => {
    const lower = r.map((c) => c.trim().toLowerCase());
    return (
      (lower.includes('account number') || lower.includes('account no')) &&
      (lower.includes('customer name') || lower.includes('borrower name'))
    );
  });
  if (headerIdx === -1) return [];

  const findIdx = buildHeaderFinder(rows[headerIdx]);
  const acctCol = findIdx('Account Number', 'Account No', 'Acct No');
  const custIdCol = findIdx('Customer ID', 'Cust ID');
  const nameCol = findIdx('Customer Name', 'Borrower Name');
  const phoneCol = findIdx('Contact Number', 'Phone No', 'Mobile');
  const addrCol = findIdx('Customer Address', 'Address');
  const custTypeCol = findIdx('Customer Type Desc', 'Customer Type');
  const emailCol = findIdx('EMAIL ID', 'Email', 'Customer Email');
  const statusCol = findIdx('Account Status');
  const sancDateCol = findIdx('Sanction Date', 'Sanctioned Date');
  const npaDateCol = findIdx('NPA Date');
  const ovdDateCol = findIdx('Overdue Date');
  const secCodeCol = findIdx('Sector Code');
  const sectorCol = findIdx('Sector');
  const subSectorCol = findIdx('Sub Sector');
  const schemeCol = findIdx('Scheme');
  const indCol = findIdx('Industry Type Desc', 'Industry Desc');
  const prodCol = findIdx('Product', 'Product Name');
  const doubtTypeCol = findIdx('Doubtful Type');
  const assetCol = findIdx('Asset Class');
  const doubtDateCol = findIdx('Doubtful Date');
  const prioCol = findIdx('Priority/Nonpriority Code');
  const staffCol = findIdx('Staff Flag');
  const lpdCol = findIdx('LPD Status');
  const ovdIntCol = findIdx('Overdue Interest');
  const contLiabCol = findIdx('Contractual Liability', 'Contractual Dues');
  const bookLiabCol = findIdx('Book Liability', 'Liability');
  const sancAmtCol = findIdx('Sanction Amount', 'Limit');
  const ovdAmtCol = findIdx('Overdue Amount');
  const demandCol = findIdx('Demand Amount');
  const prodCodeCol = findIdx('Product Code');
  const reasonCol = findIdx('NPA Reason', 'Reason');
  const otherDebitsCol = findIdx('Other Debits');
  const penalCol = findIdx('Penal Interest Overdue');
  const feesCol = findIdx('Fees Overdue');

  const accountMap = new Map<string, NPAAccount>();
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    const get = (c: number) => (c >= 0 ? r[c] : undefined);
    const accountNo = get(acctCol)?.trim();
    if (!accountNo) continue;

    const npaDate = normalizeExcelDateStr(get(npaDateCol));
    accountMap.set(accountNo, {
      accountNo,
      customerId: sanitizeCsvText(get(custIdCol)),
      borrowerName: sanitizeCsvText(get(nameCol)) || 'Unknown Borrower',
      contactNumber: sanitizeCsvText(get(phoneCol)),
      address: sanitizeCsvText(get(addrCol)),
      customerType: sanitizeCsvText(get(custTypeCol)),
      email: sanitizeCsvText(get(emailCol)),
      accountStatus: sanitizeCsvText(get(statusCol)),
      sanctionDate: normalizeExcelDateStr(get(sancDateCol)),
      npaDate,
      overdueDate: normalizeExcelDateStr(get(ovdDateCol)),
      sectorCode: sanitizeCsvText(get(secCodeCol)),
      sector: (sanitizeCsvText(get(sectorCol)) || 'OTHERS').toUpperCase(),
      subSector: sanitizeCsvText(get(subSectorCol)) || 'OTHERS',
      scheme: sanitizeCsvText(get(schemeCol)),
      industryDesc: sanitizeCsvText(get(indCol)),
      product: sanitizeCsvText(get(prodCol)),
      doubtfulType: sanitizeCsvText(get(doubtTypeCol)),
      assetClass: sanitizeCsvText(get(assetCol)) || 'SUB-STANDARD',
      doubtfulDate: normalizeExcelDateStr(get(doubtDateCol)),
      priorityFlag: sanitizeCsvText(get(prioCol)),
      staffFlag: sanitizeCsvText(get(staffCol)),
      lpdStatus: sanitizeCsvText(get(lpdCol)),
      overdueInterest: parseIndianNumber(get(ovdIntCol)),
      contractualLiability: parseIndianNumber(get(contLiabCol)),
      bookLiability: parseIndianNumber(get(bookLiabCol)),
      sanctionAmount: parseIndianNumber(get(sancAmtCol)),
      overdueAmount: parseIndianNumber(get(ovdAmtCol)),
      demandAmount: parseIndianNumber(get(demandCol)),
      productCode: sanitizeCsvText(get(prodCodeCol)),
      npaReason: sanitizeCsvText(get(reasonCol)),
      otherDebits: parseIndianNumber(get(otherDebitsCol)),
      penalInterestOverdue: parseIndianNumber(get(penalCol)),
      feesOverdue: parseIndianNumber(get(feesCol)),
      npaAgeYears: computeYearsSince(npaDate),
    });
  }
  return Array.from(accountMap.values());
}

export function parseSMASpreadsheetRows(rows: string[][]): SMAAccount[] {
  const headerIdx = rows.findIndex((r) => {
    const lower = r.map((c) => c.trim().toLowerCase());
    return (
      (lower.includes('account no') || lower.includes('account number')) &&
      (lower.includes('customer name') || lower.includes('borrower name')) &&
      (lower.includes('revised category') || lower.includes('overdue amount'))
    );
  });
  if (headerIdx === -1) return [];

  const findIdx = buildHeaderFinder(rows[headerIdx]);
  const acctCol = findIdx('Account No', 'Account Number');
  const custIdCol = findIdx('Customer ID', 'Cust ID');
  const nameCol = findIdx('Customer Name', 'Borrower Name');
  const fbCol = findIdx('FB Exposure');
  const ovdAmtCol = findIdx('Overdue Amount');
  const revOvdDaysCol = findIdx('Revised Overdue Days', 'Overdue Days');
  const revCatCol = findIdx('Revised Category', 'Category');
  const casbAcctCol = findIdx('CA SB Account', 'CA/SB Account');
  const casbBalCol = findIdx('CA SB Balance', 'CA/SB Balance');
  const phoneCol = findIdx('Phone No', 'Contact Number');
  const addrCol = findIdx('Customer Address', 'Address');
  const partsCol = findIdx('Parts');
  const indCol = findIdx('Industry Desc');
  const sectorCol = findIdx('Sector');
  const reasonCol = findIdx('Reason');
  const exOvdDateCol = findIdx('Existing Overdue Date');
  const exOvdDaysCol = findIdx('Existing Overdue Days');
  const exCatCol = findIdx('Existing Category');
  const restrFlagCol = findIdx('Restructuring Flag');
  const staffCol = findIdx('Staff Status');
  const revOvdDateCol = findIdx('Revised Overdue Date');
  const restrDateCol = findIdx('Restructured Date');
  const liabCol = findIdx('Liability');
  const limitCol = findIdx('Limit', 'Sanction Amount');
  const sancDateCol = findIdx('Sanctioned Date', 'Sanction Date');
  const schemeCol = findIdx('Scheme Desc');
  const subSectorCol = findIdx('Sub Sector');
  const prodCodeCol = findIdx('Product Code');
  const prodNameCol = findIdx('Product Name', 'Product');
  const npaDateCol = findIdx('NPA Date');
  const revNpaDateCol = findIdx('Rev NPA Date');
  const emailCol = findIdx('Customer Email', 'EMAIL ID');
  const coobNameCol = findIdx('Coobligant Name');
  const coobPhoneCol = findIdx('Coobligant Phone');
  const guarNameCol = findIdx('Guarantor Name');
  const guarPhoneCol = findIdx('Guarantor Phone');
  const riskCol = findIdx('Internal Risk Rating');

  const accountMap = new Map<string, SMAAccount>();
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    const get = (c: number) => (c >= 0 ? r[c] : undefined);
    const accountNo = get(acctCol)?.trim();
    if (!accountNo) continue;

    const revNpaDate = normalizeExcelDateStr(get(revNpaDateCol));
    accountMap.set(accountNo, {
      accountNo,
      customerId: sanitizeCsvText(get(custIdCol)),
      borrowerName: sanitizeCsvText(get(nameCol)) || 'Unknown Borrower',
      fbExposure: parseIndianNumber(get(fbCol)),
      overdueAmount: parseIndianNumber(get(ovdAmtCol)),
      revisedOverdueDays: parseIndianNumber(get(revOvdDaysCol)),
      revisedCategory: sanitizeCsvText(get(revCatCol)) || 'SMA0',
      caSbAccount: sanitizeCsvText(get(casbAcctCol)),
      caSbBalance: parseIndianNumber(get(casbBalCol)),
      phoneNo: sanitizeCsvText(get(phoneCol)),
      address: sanitizeCsvText(get(addrCol)),
      parts: sanitizeCsvText(get(partsCol)),
      industryDesc: sanitizeCsvText(get(indCol)),
      sector: (sanitizeCsvText(get(sectorCol)) || 'OTHERS').toUpperCase(),
      reason: sanitizeCsvText(get(reasonCol)),
      existingOverdueDate: normalizeExcelDateStr(get(exOvdDateCol)),
      existingOverdueDays: parseIndianNumber(get(exOvdDaysCol)),
      existingCategory: sanitizeCsvText(get(exCatCol)),
      restructuringFlag: sanitizeCsvText(get(restrFlagCol)),
      staffStatus: sanitizeCsvText(get(staffCol)),
      revisedOverdueDate: normalizeExcelDateStr(get(revOvdDateCol)),
      restructuredDate: normalizeExcelDateStr(get(restrDateCol)),
      liability: parseIndianNumber(get(liabCol)),
      limit: parseNullableIndianNumber(get(limitCol)),
      sanctionDate: normalizeExcelDateStr(get(sancDateCol)),
      schemeDesc: sanitizeCsvText(get(schemeCol)),
      subSector: sanitizeCsvText(get(subSectorCol)) || 'OTHERS',
      productCode: sanitizeCsvText(get(prodCodeCol)),
      product: sanitizeCsvText(get(prodNameCol)),
      npaDate: normalizeExcelDateStr(get(npaDateCol)),
      revNpaDate,
      daysToNpa: computeDaysUntil(revNpaDate),
      email: sanitizeCsvText(get(emailCol)),
      coobligantName: sanitizeCsvText(get(coobNameCol)),
      coobligantPhone: sanitizeCsvText(get(coobPhoneCol)),
      guarantorName: sanitizeCsvText(get(guarNameCol)),
      guarantorPhone: sanitizeCsvText(get(guarPhoneCol)),
      internalRiskRating: sanitizeCsvText(get(riskCol)),
    });
  }
  return Array.from(accountMap.values());
}

export function parseNPACsv(csvText: string): NPAAccount[] {
  return parseNPASpreadsheetRows(parseCsvRows(csvText));
}

export function parseSMACsv(csvText: string): SMAAccount[] {
  return parseSMASpreadsheetRows(parseCsvRows(csvText));
}

export function formatINR(amount: number, compact = false): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  if (compact) {
    if (safe >= 10000000) return `₹${(safe / 10000000).toFixed(2)} Cr`;
    if (safe >= 100000) return `₹${(safe / 100000).toFixed(2)} L`;
    if (safe >= 1000) return `₹${(safe / 1000).toFixed(1)} K`;
  }
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(safe);
}

export const AMOUNT_BUCKETS: { key: AmountBucketKey; label: string; min: number; max: number }[] = [
  { key: 'UNDER_1L', label: 'Under ₹1 Lakh', min: 0, max: 100000 },
  { key: '1L_TO_5L', label: '₹1L – ₹5L', min: 100000, max: 500000 },
  { key: '5L_TO_10L', label: '₹5L – ₹10L', min: 500000, max: 1000000 },
  { key: '10L_TO_25L', label: '₹10L – ₹25L', min: 1000000, max: 2500000 },
  { key: 'ABOVE_25L', label: 'Above ₹25 Lakh', min: 2500000, max: Infinity },
];

export function matchesAmountBucket(amount: number, bucket: AmountBucketKey): boolean {
  if (bucket === 'ALL') return true;
  const found = AMOUNT_BUCKETS.find((b) => b.key === bucket);
  if (!found) return true;
  return amount >= found.min && amount < found.max;
}

function escapeCsvCell(val: unknown): string {
  const str = String(val ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadExcelTemplate(type: 'NPA' | 'SMA') {
  const headers =
    type === 'NPA'
      ? [
          'Account Number',
          'Customer ID',
          'Customer Name',
          'Contact Number',
          'Customer Address',
          'EMAIL ID',
          'Sanction Date',
          'NPA Date',
          'Sector',
          'Sub Sector',
          'Product',
          'Asset Class',
          'Doubtful Type',
          'Book Liability',
          'Contractual Liability',
          'Sanction Amount',
          'Overdue Amount',
        ]
      : [
          'Account No',
          'Customer ID',
          'Customer Name',
          'Overdue Amount',
          'Revised Overdue Days',
          'Revised Category',
          'CA SB Balance',
          'Phone No',
          'Customer Address',
          'Sector',
          'Sub Sector',
          'Liability',
          'Product Name',
          'Rev NPA Date',
          'Customer Email',
          'Guarantor Name',
        ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([headers]);
  XLSX.utils.book_append_sheet(wb, ws, `${type}_Upload_Template`);
  XLSX.writeFile(wb, `Aegis_${type}_Excel_Template.xlsx`);
}

export function exportNpaCsv(accounts: NPAAccount[], caseworkMap: Record<string, AccountCasework>) {
  const headers = [
    'Account Number', 'Customer ID', 'Borrower Name', 'Village / Area', 'Contact Number',
    'Sector', 'Sub Sector', 'Asset Class', 'Doubtful Type',
    'Book Liability', 'Contractual Liability', 'NPA Date',
    'Present Status', 'Present Status Notes',
    'Repayment / OTS Status', 'Total Repaid (INR)', 'OTS Applicable', 'OTS Sanction Amt',
    'OTS Spot Payment', 'OTS Balance Due', 'OTS Balance Due Date',
    'Follow-Up Status', 'PTP Date', 'PTP Amount',
    'Next Follow-Up', 'Suit Filed', 'Case Number', 'Filing Court', 'Advocate Assigned',
    'Court Fee Paid', 'Court Fee Payable', 'Advocate Fee Paid', 'Advocate Fee Payable',
    'CGTMSE Covered', 'Claim Intimation Date', 'Claim Details', 'Claim Receipts/Refunds',
    'Seizure Status', 'Seizure Agent', 'Recommended Legal Action',
  ];

  const rows = accounts.map((a) => {
    const cw = caseworkMap[`NPA_${a.accountNo}`];
    const rep = cw?.repaymentDetails;
    const courtPayable = Math.max(0, (cw?.suitFile.courtFeePrescribed ?? 0) - (cw?.suitFile.courtFeePaid ?? 0));
    const advPayable = Math.max(0, (cw?.suitFile.advocateFeePrescribed ?? 0) - (cw?.suitFile.advocateFeePaid ?? 0));
    const presentStatusLabel = PRESENT_STATUS_LABELS[cw?.presentStatus ?? 'Active_Recoverable'];
    const repaymentStatusLabel = REPAYMENT_STATUS_LABELS[rep?.repaymentStatus ?? 'No_Recovery'];
    return [
      a.accountNo, a.customerId, a.borrowerName, extractVillageArea(a.address),
      cw?.contactPhoneOverride || a.contactNumber,
      a.sector, a.subSector, a.assetClass, a.doubtfulType,
      a.bookLiability, a.contractualLiability, a.npaDate,
      presentStatusLabel, cw?.presentStatusNotes ?? '',
      repaymentStatusLabel, rep?.totalRepaidAmount ?? 0,
      rep?.isOtsApplicable ? 'Yes' : 'No', rep?.otsSanctionAmount ?? 0,
      rep?.otsSpotPayment ?? 0, rep?.otsBalanceAmount ?? 0, rep?.otsBalanceDueDate ?? '',
      cw?.followUpStatus ?? 'Pending', cw?.ptpDate ?? '', cw?.ptpAmount ?? 0,
      cw?.nextFollowUpDate ?? '',
      cw?.suitFile.suitFiled ? 'Yes' : 'No', cw?.suitFile.caseNumber ?? '', cw?.suitFile.filingCourt ?? '',
      cw?.suitFile.advocateName ?? '', cw?.suitFile.courtFeePaid ?? 0, courtPayable,
      cw?.suitFile.advocateFeePaid ?? 0, advPayable,
      cw?.cgtmse.isCovered ? 'Yes' : 'No', cw?.cgtmse.claimIntimationDate ?? '',
      cw?.cgtmse.claimDetails ?? '', (cw?.cgtmse.claimReceiptAmount ?? 0) + (cw?.cgtmse.refundAmount ?? 0),
      cw?.seizureTracking.seizureStatus ?? 'None', cw?.seizureTracking.assignedAgentName ?? '',
      cw?.aiRecommendation?.recommendedAction ?? '',
    ].map(escapeCsvCell).join(',');
  });

  triggerDownload(`Saundatti_NPA_Casework_${new Date().toISOString().slice(0, 10)}.csv`, [headers.join(','), ...rows].join('\n'), 'text/csv;charset=utf-8;');
}

export function exportSmaCsv(accounts: SMAAccount[], caseworkMap: Record<string, AccountCasework>) {
  const headers = [
    'Account No', 'Borrower Name', 'Sector', 'Sub Sector', 'Category', 'Overdue Days', 'Rev NPA Date', 'Days To NPA',
    'Overdue Amount', 'Liability', 'CA/SB Balance', 'Phone', 'Email', 'Follow-Up Status',
    'Auto Cadence', 'Next Follow-Up', 'Commitment Summary',
  ];

  const rows = accounts.map((a) => {
    const cw = caseworkMap[`SMA_${a.accountNo}`];
    return [
      a.accountNo, a.borrowerName, a.sector, a.subSector, a.revisedCategory, a.revisedOverdueDays, a.revNpaDate,
      a.daysToNpa ?? '', a.overdueAmount, a.liability, a.caSbBalance,
      cw?.contactPhoneOverride || a.phoneNo, cw?.contactEmailOverride || a.email,
      cw?.followUpStatus ?? 'Pending', cw?.autoCadence ?? 'None',
      cw?.nextFollowUpDate ?? '', cw?.commitmentSummary ?? '',
    ].map(escapeCsvCell).join(',');
  });

  triggerDownload(`Saundatti_SMA_Tracking_${new Date().toISOString().slice(0, 10)}.csv`, [headers.join(','), ...rows].join('\n'), 'text/csv;charset=utf-8;');
}

export function exportRegistryCsv(logs: OutreachLog[]) {
  const headers = [
    'Log ID', 'Account No', 'Portfolio', 'Borrower Name', 'Channel', 'Notice Type',
    'Assigned Agent/Advocate', 'Recipient', 'Subject', 'Sent At', 'Delivery Status', 'Notice Status', 'Auto Follow-Up',
  ];
  const rows = logs.map((l) =>
    [
      l.id, l.accountNo, l.portfolioType, l.borrowerName, l.channel, l.noticeType,
      l.assignedAgentName, l.recipientContact, l.subject, l.sentAtIso,
      l.deliveryStatus, l.noticeStatus, l.isAutoFollowUp ? l.cadenceFrequency : 'Manual',
    ].map(escapeCsvCell).join(',')
  );
  triggerDownload(`Outreach_Notice_Registry_${new Date().toISOString().slice(0, 10)}.csv`, [headers.join(','), ...rows].join('\n'), 'text/csv;charset=utf-8;');
}
