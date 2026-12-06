import { EMPANELLED_ROLE_OPTIONS } from './statusLabels';
import {
  AssignmentCharge,
  DeliveryStatus,
  EmpanelledCategory,
  EmpanelledPerson,
  OutreachLog,
} from '../types/recovery';

export function normalizeUserId(code: string): string {
  return (code || '').trim().toUpperCase();
}

export function isValidUserIdFormat(code: string): boolean {
  return /^[A-Z0-9_-]{3,40}$/.test(normalizeUserId(code));
}

export function memberIdentityKey(p: Pick<EmpanelledPerson, 'name' | 'phone'>): string {
  const digits = (p.phone || '').replace(/\D/g, '');
  if (digits.length >= 8) return `ph:${digits.slice(-10)}`;
  return `nm:${(p.name || '').trim().toLowerCase()}`;
}

export function generateStandardUserId(
  category: EmpanelledCategory,
  existingCodes: Iterable<string>,
  seedNum?: number
): string {
  const used = new Set<string>();
  for (const c of existingCodes) {
    const norm = normalizeUserId(c);
    if (norm) used.add(norm);
  }
  const roleMeta = EMPANELLED_ROLE_OPTIONS.find((r) => r.value === category);
  const prefix = roleMeta?.prefix || 'AEG-00691';
  let seq = seedNum && seedNum > 0 ? seedNum : 101;
  while (seq < 9999) {
    const candidate = `${prefix}-${String(seq).padStart(3, '0')}`;
    if (!used.has(candidate)) return candidate;
    seq += 1;
  }
  return `${prefix}-${Date.now().toString(36).toUpperCase().slice(-4)}`;
}

function scoreEmpanelledCompleteness(p: EmpanelledPerson): number {
  let score = 0;
  if (p.ownerUid && p.ownerUid !== 'seed') score += 10;
  if (p.isActive) score += 5;
  if (p.email) score += 2;
  if (p.phone) score += 2;
  if (p.jurisdiction) score += 1;
  if (p.incentiveNotes) score += 1;
  return score;
}

export function deduplicateEmpanelledPersons(list: EmpanelledPerson[]): {
  items: EmpanelledPerson[];
  removedIds: string[];
} {
  const byId = new Map<string, EmpanelledPerson>();
  const removedIds: string[] = [];

  for (const raw of list) {
    const item: EmpanelledPerson = {
      ...raw,
      empanelmentCode: normalizeUserId(raw.empanelmentCode),
    };
    const existingById = byId.get(item.id);
    if (existingById) {
      if (scoreEmpanelledCompleteness(item) > scoreEmpanelledCompleteness(existingById)) {
        byId.set(item.id, item);
      }
      continue;
    }
    byId.set(item.id, item);
  }

  const seenCode = new Map<string, string>();
  const seenIdentityRole = new Map<string, string>();
  const finalMap = new Map<string, EmpanelledPerson>();

  for (const item of byId.values()) {
    const codeKey = normalizeUserId(item.empanelmentCode);
    const idRoleKey = `${memberIdentityKey(item)}::${item.category}`;

    const dupCodeOwnerId = codeKey ? seenCode.get(codeKey) : undefined;
    if (dupCodeOwnerId && dupCodeOwnerId !== item.id) {
      const currentOwner = finalMap.get(dupCodeOwnerId);
      if (
        currentOwner &&
        scoreEmpanelledCompleteness(item) > scoreEmpanelledCompleteness(currentOwner)
      ) {
        removedIds.push(currentOwner.id);
        finalMap.delete(currentOwner.id);
        finalMap.set(item.id, item);
        seenCode.set(codeKey, item.id);
        seenIdentityRole.set(idRoleKey, item.id);
      } else {
        removedIds.push(item.id);
      }
      continue;
    }

    const dupIdentityOwnerId = seenIdentityRole.get(idRoleKey);
    if (dupIdentityOwnerId && dupIdentityOwnerId !== item.id) {
      const currentOwner = finalMap.get(dupIdentityOwnerId);
      if (
        currentOwner &&
        scoreEmpanelledCompleteness(item) > scoreEmpanelledCompleteness(currentOwner)
      ) {
        removedIds.push(currentOwner.id);
        finalMap.delete(currentOwner.id);
        if (currentOwner.empanelmentCode) seenCode.delete(currentOwner.empanelmentCode);
        finalMap.set(item.id, item);
        if (codeKey) seenCode.set(codeKey, item.id);
        seenIdentityRole.set(idRoleKey, item.id);
      } else {
        removedIds.push(item.id);
      }
      continue;
    }

    finalMap.set(item.id, item);
    if (codeKey) seenCode.set(codeKey, item.id);
    seenIdentityRole.set(idRoleKey, item.id);
  }

  return { items: Array.from(finalMap.values()), removedIds };
}

function chargeScore(c: AssignmentCharge): number {
  let s = 0;
  if (c.ownerUid && c.ownerUid !== 'seed') s += 10;
  if (c.workStatus === 'Completed') s += 6;
  else if (c.workStatus === 'In_Progress') s += 4;
  else if (c.workStatus === 'Assigned') s += 2;
  if (c.paidAmount > 0) s += 3;
  return s;
}

export function deduplicateAssignmentCharges(list: AssignmentCharge[]): {
  items: AssignmentCharge[];
  removedIds: string[];
} {
  const byId = new Map<string, AssignmentCharge>();
  for (const chg of list) {
    const prev = byId.get(chg.id);
    if (!prev || chargeScore(chg) > chargeScore(prev)) {
      byId.set(chg.id, chg);
    }
  }

  const activeByPurpose = new Map<string, AssignmentCharge>();
  const finalItems: AssignmentCharge[] = [];
  const removedIds: string[] = [];

  for (const chg of byId.values()) {
    if (chg.workStatus === 'Closed') {
      finalItems.push(chg);
      continue;
    }
    const purposeKey = `${chg.accountNo}::${chg.taskType}`;
    const existing = activeByPurpose.get(purposeKey);
    if (!existing) {
      activeByPurpose.set(purposeKey, chg);
      continue;
    }
    const existingBetter =
      chargeScore(existing) > chargeScore(chg) ||
      (chargeScore(existing) === chargeScore(chg) &&
        existing.assignedDateIso >= chg.assignedDateIso);
    if (existingBetter) {
      removedIds.push(chg.id);
    } else {
      removedIds.push(existing.id);
      activeByPurpose.set(purposeKey, chg);
    }
  }

  return {
    items: [...activeByPurpose.values(), ...finalItems],
    removedIds,
  };
}

const DELIVERY_RANK: Record<DeliveryStatus, number> = {
  Queued: 1,
  Failed: 2,
  Sent: 3,
  Delivered: 4,
  Read: 5,
  Served: 6,
  Responded: 7,
};

export function deduplicateOutreachLogs(list: OutreachLog[]): {
  items: OutreachLog[];
  removedIds: string[];
} {
  const byId = new Map<string, OutreachLog>();
  for (const log of list) {
    const prev = byId.get(log.id);
    if (!prev || (DELIVERY_RANK[log.deliveryStatus] ?? 0) > (DELIVERY_RANK[prev.deliveryStatus] ?? 0)) {
      byId.set(log.id, log);
    }
  }

  const bySemanticKey = new Map<string, OutreachLog>();
  const removedIds: string[] = [];

  for (const log of byId.values()) {
    const dateKey = (log.sentAtIso || '').slice(0, 10);
    const subjKey = (log.subject || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const semanticKey = log.isAutoFollowUp
      ? `auto::${log.accountNo}::${log.channel}::${dateKey}`
      : `manual::${log.accountNo}::${log.channel}::${dateKey}::${log.noticeType}::${subjKey}`;

    const existing = bySemanticKey.get(semanticKey);
    if (!existing) {
      bySemanticKey.set(semanticKey, log);
      continue;
    }

    const existingRank =
      (existing.ownerUid !== 'seed' ? 20 : 0) + (DELIVERY_RANK[existing.deliveryStatus] ?? 0);
    const candidateRank =
      (log.ownerUid !== 'seed' ? 20 : 0) + (DELIVERY_RANK[log.deliveryStatus] ?? 0);

    const replace =
      candidateRank > existingRank ||
      (candidateRank === existingRank && log.sentAtIso > existing.sentAtIso);

    if (replace) {
      removedIds.push(existing.id);
      bySemanticKey.set(semanticKey, log);
    } else {
      removedIds.push(log.id);
    }
  }

  const items = Array.from(bySemanticKey.values()).sort((a, b) =>
    b.sentAtIso.localeCompare(a.sentAtIso)
  );
  return { items, removedIds };
}
