import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Download,
  Edit3,
  KeyRound,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
} from 'lucide-react';
import { useRecovery } from '../context/RecoveryContext';
import { formatDateDdMmYyyy, formatINR } from '../lib/csvParser';
import {
  generateStandardUserId,
  isValidUserIdFormat,
  memberIdentityKey,
  normalizeUserId,
} from '../lib/dedup';
import { PRIORITY_LABELS } from '../lib/recoveryNorms';
import { EMPANELLED_ROLE_OPTIONS, NOTICE_TYPE_OPTIONS } from '../lib/statusLabels';
import {
  AutoCadence,
  EmpanelledCategory,
  EmpanelledPerson,
  NormPriorityLevel,
  NoticeType,
  PortfolioType,
  RecoveryNorm,
} from '../types/recovery';

const ROLE_DEFAULTS: Record<
  EmpanelledCategory,
  { base: number; action: number; rate: number; bonus: number; suffix: string }
> = {
  Advocate: { base: 5000, action: 12000, rate: 2.0, bonus: 1500, suffix: 'CIV' },
  DRT_Advocate: { base: 10000, action: 25000, rate: 2.5, bonus: 3000, suffix: 'DRT' },
  High_Court_Advocate: { base: 15000, action: 35000, rate: 2.5, bonus: 5000, suffix: 'HC' },
  Valuer: { base: 3500, action: 6500, rate: 1.0, bonus: 1000, suffix: 'VAL' },
  SARFAESI_Valuer: { base: 5000, action: 10000, rate: 1.25, bonus: 1500, suffix: 'SVAL' },
  Recovery_Seizure_Agent: { base: 4000, action: 12000, rate: 3.0, bonus: 2500, suffix: 'SZ' },
  Employee: { base: 0, action: 0, rate: 0.5, bonus: 500, suffix: 'EMP' },
};

const EMPTY_PERSON: EmpanelledPerson = {
  id: '',
  name: '',
  category: 'Advocate',
  empanelmentCode: '',
  phone: '',
  email: '',
  jurisdiction: '',
  prescribedBaseFee: 5000,
  suitOrSeizureCharge: 12000,
  incentiveRatePct: 2.0,
  incentiveFlatBonus: 1500,
  incentiveNotes: '',
  isActive: true,
  ownerUid: 'local',
};

const EMPTY_NORM: RecoveryNorm = {
  id: '',
  name: '',
  portfolioType: 'NPA',
  segmentScope: 'ALL',
  minAmount: 0,
  maxAmount: null,
  minAgeOrDays: 0,
  priorityLevel: 'P2_High',
  prescribedAction: '',
  legalForum: 'Civil / Commercial Court',
  firstFollowUpSlaDays: 3,
  recurringCadence: 'Weekly',
  recommendedNoticeType: 'Recall_Notice',
  noticeIssueDeadlineDays: 7,
  assignmentEscalationDays: 10,
  defaultAssigneeCategory: 'Employee',
  isActive: true,
};

export function AdminControls() {
  const {
    empanelledPersons,
    upsertEmpanelledPerson,
    deleteEmpanelledPerson,
    recoveryNorms,
    upsertRecoveryNorm,
    deleteRecoveryNorm,
    resetDefaultNorms,
    applyNormsToAccounts,
    npaAccounts,
    smaAccounts,
    exportFullJsonBackup,
    importFullJsonBackup,
    openUploadModal,
    npaDataDate,
    smaDataDate,
    user,
    branchRole,
    adminToken,
    adminLogin,
    adminClaimPasscode,
    adminLogout,
    openLoginHub,
    resetAssociatePasscode,
    resetEmpanelledUserId,
    bulkResetEmpanelledUserIds,
    deduplicateWorkspaceData,
    signInWithGoogle,
    notify,
  } = useRecovery();

  const [adminTab, setAdminTab] = useState<'panel' | 'norms'>('panel');
  const [roleFilter, setRoleFilter] = useState<EmpanelledCategory | 'ALL'>('ALL');
  const [editing, setEditing] = useState<EmpanelledPerson | null>(null);
  const [empanelMode, setEmpanelMode] = useState<'new' | 'existing'>('new');
  const [sourceCloneId, setSourceCloneId] = useState<string>('');

  const [normPortfolioFilter, setNormPortfolioFilter] = useState<'ALL' | PortfolioType>('ALL');
  const [editingNorm, setEditingNorm] = useState<RecoveryNorm | null>(null);
  const [syncingPortfolio, setSyncingPortfolio] = useState(false);

  // Branch Admin Security & Associate Credential Status State
  const [adminHasPasscode, setAdminHasPasscode] = useState<boolean | null>(null);
  const [otpGatewayMode, setOtpGatewayMode] = useState<'live' | 'hybrid' | 'preview_relay'>('preview_relay');
  const [adminPassInput, setAdminPassInput] = useState('');
  const [adminConfirmInput, setAdminConfirmInput] = useState('');
  const [adminAuthBusy, setAdminAuthBusy] = useState(false);
  const [associateStatusMap, setAssociateStatusMap] = useState<
    Record<string, { hasPasscode: boolean; category?: string; claimedAt?: string }>
  >({});
  const [resetTarget, setResetTarget] = useState<EmpanelledPerson | null>(null);
  const [resetPassInput, setResetPassInput] = useState('');
  const [resetBusy, setResetBusy] = useState(false);

  // Branch Admin User ID Reset & Workspace Deduplication State
  const [userIdResetTarget, setUserIdResetTarget] = useState<EmpanelledPerson | null>(null);
  const [newUserIdInput, setNewUserIdInput] = useState('');
  const [clearCredsOnIdReset, setClearCredsOnIdReset] = useState(true);
  const [userIdResetBusy, setUserIdResetBusy] = useState(false);
  const [bulkResetConfirmOpen, setBulkResetConfirmOpen] = useState(false);
  const [bulkResetClearCreds, setBulkResetClearCreds] = useState(true);
  const [bulkResetBusy, setBulkResetBusy] = useState(false);
  const [dedupBusy, setDedupBusy] = useState(false);

  const loadCredentialStatuses = useCallback(async () => {
    try {
      const [adminRes, assocRes] = await Promise.all([
        fetch('/api/admin/auth-status'),
        fetch('/api/admin/associate-status'),
      ]);
      if (adminRes.ok) {
        const d = await adminRes.json();
        setAdminHasPasscode(Boolean(d.hasAdminPasscode));
        if (d.gateway?.mode) setOtpGatewayMode(d.gateway.mode);
      }
      if (assocRes.ok) {
        const d = await assocRes.json();
        if (d.statuses && typeof d.statuses === 'object') {
          setAssociateStatusMap(d.statuses);
        }
      }
    } catch {
      // ignore background status fetch errors
    }
  }, []);

  useEffect(() => {
    loadCredentialStatuses();
  }, [loadCredentialStatuses, branchRole]);

  const memberRolesMap = useMemo(() => {
    const map = new Map<string, EmpanelledPerson[]>();
    empanelledPersons.forEach((p) => {
      const k = memberIdentityKey(p);
      const list = map.get(k) ?? [];
      list.push(p);
      map.set(k, list);
    });
    return map;
  }, [empanelledPersons]);

  const uniqueMembersList = useMemo(() => {
    const seen = new Set<string>();
    return empanelledPersons.filter((p) => {
      const k = memberIdentityKey(p);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [empanelledPersons]);

  const visibleList = empanelledPersons.filter(
    (p) => roleFilter === 'ALL' || p.category === roleFilter
  );

  const visibleNorms = recoveryNorms.filter(
    (n) => normPortfolioFilter === 'ALL' || n.portfolioType === normPortfolioFilter
  );

  function buildRoleDraftFromMember(source: EmpanelledPerson, chosenRole?: EmpanelledCategory): EmpanelledPerson {
    const existingRoles = new Set(
      (memberRolesMap.get(memberIdentityKey(source)) ?? [source]).map((r) => r.category)
    );
    const nextRole =
      chosenRole ??
      EMPANELLED_ROLE_OPTIONS.find((r) => !existingRoles.has(r.value))?.value ??
      'DRT_Advocate';
    const def = ROLE_DEFAULTS[nextRole];
    const baseCode = source.empanelmentCode.replace(/-(CIV|DRT|HC|VAL|SVAL|SZ|EMP)$/i, '');
    return {
      ...source,
      id: '',
      category: nextRole,
      empanelmentCode: `${baseCode}-${def.suffix}`,
      prescribedBaseFee: def.base,
      suitOrSeizureCharge: def.action,
      incentiveRatePct: def.rate,
      incentiveFlatBonus: def.bonus,
      incentiveNotes: `${nextRole.replace(/_/g, ' ')} schedule for ${source.name}`,
      isActive: true,
    };
  }

  function handleStartEmpanelDifferentRole(source: EmpanelledPerson) {
    setEmpanelMode('existing');
    setSourceCloneId(source.id);
    setEditing(buildRoleDraftFromMember(source));
  }

  function handleSwitchEmpanelMode(mode: 'new' | 'existing') {
    setEmpanelMode(mode);
    if (mode === 'new') {
      setSourceCloneId('');
      setEditing({ ...EMPTY_PERSON });
      return;
    }
    const preferred =
      uniqueMembersList.find(
        (m) => (memberRolesMap.get(memberIdentityKey(m))?.length ?? 0) < EMPANELLED_ROLE_OPTIONS.length
      ) ?? uniqueMembersList[0];
    if (preferred) {
      setSourceCloneId(preferred.id);
      setEditing(buildRoleDraftFromMember(preferred));
    }
  }

  async function handleAdminAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAdminAuthBusy(true);
    try {
      if (adminHasPasscode === false) {
        if (adminPassInput.length < 8) {
          notify('Branch Admin passcode must be at least 8 characters.', 'error');
          return;
        }
        if (adminPassInput !== adminConfirmInput) {
          notify('Admin passcodes do not match.', 'error');
          return;
        }
        await adminClaimPasscode(adminPassInput);
      } else {
        await adminLogin(adminPassInput);
      }
      setAdminPassInput('');
      setAdminConfirmInput('');
      await loadCredentialStatuses();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Admin authentication failed.', 'error');
    } finally {
      setAdminAuthBusy(false);
    }
  }

  async function handleResetMemberCredential(resetToUnclaimed: boolean) {
    if (!resetTarget) return;
    if (!resetToUnclaimed && resetPassInput.trim().length < 6) {
      notify('New temporary passcode must be at least 6 characters.', 'error');
      return;
    }
    setResetBusy(true);
    try {
      await resetAssociatePasscode({
        empanelmentCode: resetTarget.empanelmentCode,
        category: resetTarget.category,
        ...(resetToUnclaimed ? { resetToUnclaimed: true } : { newPasscode: resetPassInput }),
      });
      setResetTarget(null);
      setResetPassInput('');
      await loadCredentialStatuses();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to reset passcode.', 'error');
    } finally {
      setResetBusy(false);
    }
  }

  function openUserIdResetBar(person: EmpanelledPerson) {
    const otherCodes = empanelledPersons
      .filter((p) => p.id !== person.id)
      .map((p) => p.empanelmentCode);
    setResetTarget(null);
    setUserIdResetTarget(person);
    setNewUserIdInput(
      generateStandardUserId(person.category, [...otherCodes, person.empanelmentCode], 101)
    );
    setClearCredsOnIdReset(true);
  }

  async function handleResetUserIdSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!userIdResetTarget) return;
    const candidate = normalizeUserId(newUserIdInput);
    if (!isValidUserIdFormat(candidate)) {
      notify('User ID must be 3-40 uppercase letters, digits, hyphens, or underscores.', 'error');
      return;
    }
    setUserIdResetBusy(true);
    try {
      await resetEmpanelledUserId({
        personId: userIdResetTarget.id,
        newEmpanelmentCode: candidate,
        clearCredentials: clearCredsOnIdReset,
      });
      setUserIdResetTarget(null);
      setNewUserIdInput('');
      await loadCredentialStatuses();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to reset User ID.', 'error');
    } finally {
      setUserIdResetBusy(false);
    }
  }

  async function handleBulkResetUserIds() {
    setBulkResetBusy(true);
    try {
      await bulkResetEmpanelledUserIds({ clearCredentials: bulkResetClearCreds });
      setBulkResetConfirmOpen(false);
      setUserIdResetTarget(null);
      setResetTarget(null);
      await loadCredentialStatuses();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to bulk-reset User IDs.', 'error');
    } finally {
      setBulkResetBusy(false);
    }
  }

  async function handleDeduplicateWorkspace() {
    setDedupBusy(true);
    try {
      await deduplicateWorkspaceData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Deduplication failed.', 'error');
    } finally {
      setDedupBusy(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!editing || !editing.name.trim()) return;

    const targetKey = memberIdentityKey(editing);
    const duplicateSameRole = empanelledPersons.find(
      (p) =>
        p.id !== editing.id &&
        memberIdentityKey(p) === targetKey &&
        p.category === editing.category
    );
    if (duplicateSameRole) {
      notify(
        `${editing.name} is already empanelled as ${editing.category.replace(/_/g, ' ')}. Pick a different role to add another empanelment.`,
        'error'
      );
      return;
    }

    const payload: EmpanelledPerson = {
      ...editing,
      id: editing.id || `emp_${Date.now().toString(36)}`,
    };
    await upsertEmpanelledPerson(payload);
    setEditing(null);
    setSourceCloneId('');
  }

  async function handleSaveNorm(e: React.FormEvent) {
    e.preventDefault();
    if (!editingNorm || !editingNorm.name.trim()) return;
    const payload: RecoveryNorm = {
      ...editingNorm,
      id: editingNorm.id || `norm_${Date.now().toString(36)}`,
      minAmount: Math.max(0, Number(editingNorm.minAmount) || 0),
      maxAmount:
        editingNorm.maxAmount === null || Number.isNaN(Number(editingNorm.maxAmount))
          ? null
          : Math.max(0, Number(editingNorm.maxAmount)),
      minAgeOrDays: Math.max(0, Number(editingNorm.minAgeOrDays) || 0),
      firstFollowUpSlaDays: Math.max(1, Number(editingNorm.firstFollowUpSlaDays) || 1),
      noticeIssueDeadlineDays: Math.max(1, Number(editingNorm.noticeIssueDeadlineDays) || 1),
      assignmentEscalationDays: Math.max(1, Number(editingNorm.assignmentEscalationDays) || 1),
    };
    await upsertRecoveryNorm(payload);
    setEditingNorm(null);
  }

  async function handleSyncNormsAll() {
    setSyncingPortfolio(true);
    try {
      const targets = [
        ...npaAccounts.map((a) => ({
          portfolioType: 'NPA' as const,
          accountNo: a.accountNo,
          borrowerName: a.borrowerName,
        })),
        ...smaAccounts.map((a) => ({
          portfolioType: 'SMA' as const,
          accountNo: a.accountNo,
          borrowerName: a.borrowerName,
        })),
      ];
      await applyNormsToAccounts(targets);
      notify(`Synchronized follow-up & assignment SLAs across ${targets.length} accounts.`, 'success');
    } finally {
      setSyncingPortfolio(false);
    }
  }

  function handleImportJson(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        importFullJsonBackup(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <div className="text-xs font-medium text-slate-500">
            Empanelment Master, Recovery Action Norms & Dual Storage Controls
          </div>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">
            Admin Controls & Recovery Governance
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg text-xs">
            <button
              type="button"
              onClick={() => setAdminTab('panel')}
              className={`px-3 py-1.5 rounded-md font-medium whitespace-nowrap ${
                adminTab === 'panel' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Empanelled Panel ({empanelledPersons.length})
            </button>
            <button
              type="button"
              onClick={() => setAdminTab('norms')}
              className={`px-3 py-1.5 rounded-md font-medium whitespace-nowrap ${
                adminTab === 'norms' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Recovery Action Norms ({recoveryNorms.length})
            </button>
          </div>

          {adminTab === 'panel' ? (
            <div className="flex flex-wrap items-center gap-2">
              {branchRole === 'branch_admin' && empanelledPersons.length > 0 && (
                <button
                  type="button"
                  onClick={() => setBulkResetConfirmOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Reset All User IDs
                </button>
              )}
              {uniqueMembersList[0] && (
                <button
                  type="button"
                  onClick={() => handleStartEmpanelDifferentRole(uniqueMembersList[0])}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 whitespace-nowrap"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Empanel Member in Another Role
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setEmpanelMode('new');
                  setSourceCloneId('');
                  setEditing({ ...EMPTY_PERSON });
                }}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Empanelled Member
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setEditingNorm({ ...EMPTY_NORM })}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Recovery Norm
            </button>
          )}
        </div>
      </div>

      {/* Role-Based Branch Admin Authorization & Credential Governance Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs">
        <div className="flex items-start gap-2.5">
          {branchRole === 'branch_admin' ? (
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
          ) : (
            <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          )}
          <div>
            <div className="font-semibold text-slate-900">
              Governance Access:{' '}
              {branchRole === 'branch_admin'
                ? 'Branch Admin Authorized'
                : 'Recovery Officer (Standard Mode)'}
              {' · '}
              <span className="font-mono text-[11px] text-slate-600">
                OTP Gateway:{' '}
                {otpGatewayMode === 'live'
                  ? 'Live SMTP/Webhook'
                  : otpGatewayMode === 'hybrid'
                  ? 'Hybrid + Preview Relay'
                  : 'Preview Verification Relay'}
              </span>
            </div>
            <div className="text-slate-500 mt-0.5">
              {branchRole === 'branch_admin'
                ? 'Full privileges active: member removal, associate passcode resets, norm updates, and OTP governance.'
                : 'Sign in with Branch Admin passcode (8+ chars), Admin OTP, or Bootstrap Google Admin account to unlock full governance.'}
            </div>
          </div>
        </div>

        {branchRole === 'branch_admin' ? (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => openLoginHub('admin')}
              className="px-3 py-1.5 bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 font-medium whitespace-nowrap"
            >
              Login & OTP Hub
            </button>
            {adminToken && (
              <button
                type="button"
                onClick={() => adminLogout()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 text-white rounded-lg hover:bg-slate-800 font-medium whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out Admin
              </button>
            )}
          </div>
        ) : (
          <form onSubmit={handleAdminAuthSubmit} className="flex flex-wrap items-center gap-2">
            <input
              type="password"
              required
              minLength={adminHasPasscode === false ? 8 : 1}
              value={adminPassInput}
              onChange={(e) => setAdminPassInput(e.target.value)}
              placeholder={
                adminHasPasscode === false ? 'Set Admin Passcode (8+ chars)' : 'Branch Admin Passcode'
              }
              className="px-3 py-1.5 border border-slate-200 rounded-lg bg-slate-50 w-48"
            />
            {adminHasPasscode === false && (
              <input
                type="password"
                required
                minLength={8}
                value={adminConfirmInput}
                onChange={(e) => setAdminConfirmInput(e.target.value)}
                placeholder="Confirm Admin Passcode"
                className="px-3 py-1.5 border border-slate-200 rounded-lg bg-slate-50 w-44"
              />
            )}
            <button
              type="submit"
              disabled={adminAuthBusy}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 font-medium whitespace-nowrap"
            >
              <KeyRound className="w-3.5 h-3.5" />
              {adminAuthBusy
                ? 'Verifying...'
                : adminHasPasscode === false
                ? 'Claim Branch Admin'
                : 'Unlock Branch Admin'}
            </button>
            <button
              type="button"
              onClick={() => openLoginHub('admin')}
              className="px-3 py-1.5 bg-blue-50 text-blue-700 border border-blue-200 rounded-lg hover:bg-blue-100 font-medium whitespace-nowrap"
            >
              OTP / Google Admin
            </button>
          </form>
        )}
      </div>

      {adminTab === 'panel' && (
        <>
          {/* Inline Bulk User ID Reset Confirmation Panel */}
          {bulkResetConfirmOpen && branchRole === 'branch_admin' && (
            <div className="bg-amber-50/80 border border-amber-300 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
              <div className="space-y-1">
                <div className="font-semibold text-slate-900">
                  Bulk Reset All Empanelled &amp; Staff User IDs ({empanelledPersons.length} profiles)
                </div>
                <div className="text-slate-600">
                  Assigns fresh standardized branch User IDs across all panel profiles and immediately revokes active associate portal tokens.
                </div>
                <label className="inline-flex items-center gap-2 pt-1 font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bulkResetClearCreds}
                    onChange={(e) => setBulkResetClearCreds(e.target.checked)}
                  />
                  Also clear portal passcodes (require members to re-claim new User IDs)
                </label>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setBulkResetConfirmOpen(false)}
                  className="px-3.5 py-1.5 bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={bulkResetBusy}
                  onClick={handleBulkResetUserIds}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-amber-700 text-white rounded-lg hover:bg-amber-800 disabled:opacity-50 font-medium whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  {bulkResetBusy ? 'Resetting IDs...' : 'Confirm Bulk User ID Reset'}
                </button>
              </div>
            </div>
          )}

          {/* Add / Edit Form */}
          {editing && (
            <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 text-xs">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    {editing.id
                      ? `Edit Profile · ${editing.name}`
                      : empanelMode === 'existing'
                      ? `Empanel Existing Person Under New Category · ${editing.name}`
                      : 'Empanel New Professional / Branch Employee'}
                  </div>
                  {!editing.id && empanelMode === 'existing' && (
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Held categories are locked below to prevent duplicate empanelment under the same role.
                    </div>
                  )}
                </div>

                {!editing.id && (
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg">
                      <button
                        type="button"
                        onClick={() => handleSwitchEmpanelMode('new')}
                        className={`px-3 py-1 rounded-md font-medium whitespace-nowrap ${
                          empanelMode === 'new' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                        }`}
                      >
                        Empanel New Person
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSwitchEmpanelMode('existing')}
                        className={`px-3 py-1 rounded-md font-medium whitespace-nowrap ${
                          empanelMode === 'existing' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                        }`}
                      >
                        Existing Person Under New Category
                      </button>
                    </div>

                    {empanelMode === 'existing' && (
                      <select
                        value={sourceCloneId}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSourceCloneId(val);
                          const src = empanelledPersons.find((p) => p.id === val);
                          if (src) setEditing(buildRoleDraftFromMember(src));
                        }}
                        aria-label="Select existing person"
                        className="px-3 py-1.5 border border-slate-200 rounded-lg bg-white text-xs"
                      >
                        {uniqueMembersList.map((m) => {
                          const heldList = memberRolesMap.get(memberIdentityKey(m)) ?? [];
                          return (
                            <option key={m.id} value={m.id}>
                              {m.name} ({heldList.length} held)
                            </option>
                          );
                        })}
                      </select>
                    )}
                  </div>
                )}
              </div>

              {!editing.id && empanelMode === 'existing' && sourceCloneId && (
                <div className="px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-700">
                  <strong>Already Empanelled Categories: </strong>
                  {(memberRolesMap.get(memberIdentityKey(editing)) ?? [])
                    .map((r) => `${r.category.replace(/_/g, ' ')} (${r.empanelmentCode})`)
                    .join(', ')}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Full Name / Firm</label>
                  <input
                    type="text"
                    required
                    readOnly={!editing.id && empanelMode === 'existing'}
                    value={editing.name}
                    onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                    className={`w-full px-3 py-2 border border-slate-200 rounded-lg ${
                      !editing.id && empanelMode === 'existing' ? 'bg-slate-50 text-slate-700' : ''
                    }`}
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Empanelled Role / Category</label>
                  <select
                    value={editing.category}
                    onChange={(e) => {
                      const nextCat = e.target.value as EmpanelledCategory;
                      if (!editing.id && sourceCloneId) {
                        const src = empanelledPersons.find((p) => p.id === sourceCloneId);
                        if (src) {
                          setEditing(buildRoleDraftFromMember(src, nextCat));
                          return;
                        }
                      }
                      const def = ROLE_DEFAULTS[nextCat];
                      setEditing({
                        ...editing,
                        category: nextCat,
                        ...(!editing.id
                          ? {
                              prescribedBaseFee: def.base,
                              suitOrSeizureCharge: def.action,
                              incentiveRatePct: def.rate,
                              incentiveFlatBonus: def.bonus,
                            }
                          : {}),
                      });
                    }}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {EMPANELLED_ROLE_OPTIONS.map((r) => {
                      const alreadyHeld =
                        !editing.id &&
                        empanelledPersons.some(
                          (p) =>
                            memberIdentityKey(p) === memberIdentityKey(editing) &&
                            p.category === r.value
                        );
                      return (
                        <option key={r.value} value={r.value} disabled={alreadyHeld}>
                          {r.label}
                          {alreadyHeld ? ' (Already Held)' : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Bar / IBBI / Empanelment Code</label>
                  <input
                    type="text"
                    required
                    value={editing.empanelmentCode}
                    onChange={(e) => setEditing({ ...editing, empanelmentCode: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Phone</label>
                  <input
                    type="text"
                    required
                    value={editing.phone}
                    onChange={(e) => setEditing({ ...editing, phone: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Email</label>
                  <input
                    type="email"
                    value={editing.email}
                    onChange={(e) => setEditing({ ...editing, email: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Jurisdiction / Court / Zone</label>
                  <input
                    type="text"
                    value={editing.jurisdiction}
                    onChange={(e) => setEditing({ ...editing, jurisdiction: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Prescribed Base Fee (INR)</label>
                  <input
                    type="number"
                    min={0}
                    value={editing.prescribedBaseFee}
                    onChange={(e) => setEditing({ ...editing, prescribedBaseFee: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Suit / Seizure / Valuation Charge (INR)</label>
                  <input
                    type="number"
                    min={0}
                    value={editing.suitOrSeizureCharge}
                    onChange={(e) => setEditing({ ...editing, suitOrSeizureCharge: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Incentive Rate (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="0.25"
                    value={editing.incentiveRatePct}
                    onChange={(e) => setEditing({ ...editing, incentiveRatePct: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Flat Incentive Bonus (INR)</label>
                  <input
                    type="number"
                    min={0}
                    value={editing.incentiveFlatBonus}
                    onChange={(e) => setEditing({ ...editing, incentiveFlatBonus: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>

                <div className="lg:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Prescribed Fee & Incentive Terms</label>
                  <input
                    type="text"
                    value={editing.incentiveNotes}
                    onChange={(e) => setEditing({ ...editing, incentiveNotes: e.target.value })}
                    placeholder="e.g. 2.5% incentive on cash realization within 90 days"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-2">
                <label className="inline-flex items-center gap-2 font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={editing.isActive}
                    onChange={(e) => setEditing({ ...editing, isActive: e.target.checked })}
                  />
                  Active on Branch Panel
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditing(null)}
                    className="px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 bg-slate-900 text-white rounded-lg hover:bg-slate-800 font-medium"
                  >
                    Save Record
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Role Filter */}
          <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg w-fit">
            <button
              type="button"
              onClick={() => setRoleFilter('ALL')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                roleFilter === 'ALL' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              All Roles ({empanelledPersons.length})
            </button>
            {EMPANELLED_ROLE_OPTIONS.map((r) => (
              <button
                key={r.value}
                type="button"
                onClick={() => setRoleFilter(r.value)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                  roleFilter === r.value ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>

          {/* Admin Empanelled Master Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Name & Code</th>
                    <th className="px-4 py-3 font-semibold">Role & Jurisdiction</th>
                    <th className="px-4 py-3 font-semibold">Contact</th>
                    <th className="px-4 py-3 font-semibold text-right">Base Fee</th>
                    <th className="px-4 py-3 font-semibold text-right">Suit / Seizure Chg</th>
                    <th className="px-4 py-3 font-semibold">Incentive Rule</th>
                    <th className="px-4 py-3 font-semibold">Portal Credential</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Manage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleList.map((p) => {
                    const otherRoles = (memberRolesMap.get(memberIdentityKey(p)) ?? []).filter(
                      (other) => other.id !== p.id
                    );
                    const allRolesTaken =
                      (memberRolesMap.get(memberIdentityKey(p))?.length ?? 0) >=
                      EMPANELLED_ROLE_OPTIONS.length;
                    const cred = associateStatusMap[p.empanelmentCode.toUpperCase()];
                    return (
                      <tr key={p.id} className="hover:bg-slate-50 align-top">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">{p.name}</div>
                          <div className="font-mono text-[11px] text-slate-500">{p.empanelmentCode}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-800">{p.category.replace(/_/g, ' ')}</div>
                          <div className="text-[11px] text-slate-500 max-w-[220px]">{p.jurisdiction}</div>
                          {otherRoles.length > 0 && (
                            <div className="text-[11px] text-blue-700 mt-0.5">
                              Also empanelled: {otherRoles.map((r) => r.category.replace(/_/g, ' ')).join(', ')}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-mono tabular-nums text-slate-800">{p.phone}</div>
                          <div className="text-[11px] text-slate-500">{p.email}</div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900">
                          {formatINR(p.prescribedBaseFee)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900">
                          {formatINR(p.suitOrSeizureCharge)}
                        </td>
                        <td className="px-4 py-3 max-w-[220px]">
                          <div className="font-mono tabular-nums font-medium text-blue-700">
                            {p.incentiveRatePct}% + {formatINR(p.incentiveFlatBonus)}
                          </div>
                          <div className="text-[11px] text-slate-500">{p.incentiveNotes}</div>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {(() => {
                            const isClaimed = Boolean(cred?.hasPasscode);
                            const dateStr = cred?.claimedAt;
                            return (
                              <>
                                <div className={isClaimed ? 'text-emerald-700 font-medium' : 'text-slate-500'}>
                                  {isClaimed ? 'Passcode Claimed' : 'Pending First Claim'}
                                </div>
                                {dateStr && (
                                  <div className="font-mono text-[11px] text-slate-400">
                                    {formatDateDdMmYyyy(dateStr.slice(0, 10))}
                                  </div>
                                )}
                              </>
                            );
                          })()}
                        </td>
                        <td className="px-4 py-3">
                          <span className={p.isActive ? 'text-emerald-700 font-medium' : 'text-slate-400'}>
                            {p.isActive ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={allRolesTaken}
                              onClick={() => handleStartEmpanelDifferentRole(p)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-700 border border-blue-200 rounded hover:bg-blue-50 disabled:opacity-40"
                              title={allRolesTaken ? 'All roles assigned' : 'Empanel this person in another role'}
                            >
                              <UserPlus className="w-3 h-3" />
                              + Role
                            </button>
                            <button
                              type="button"
                              disabled={branchRole !== 'branch_admin'}
                              onClick={() => openUserIdResetBar(p)}
                              className="p-1.5 text-slate-600 hover:text-amber-700 border border-slate-200 rounded hover:bg-amber-50 disabled:opacity-40"
                              title={
                                branchRole === 'branch_admin'
                                  ? 'Reset Member User ID'
                                  : 'Branch Admin required to reset User ID'
                              }
                              aria-label="Reset member User ID"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={branchRole !== 'branch_admin'}
                              onClick={() => {
                                setUserIdResetTarget(null);
                                setResetTarget(p);
                                setResetPassInput('');
                              }}
                              className="p-1.5 text-slate-600 hover:text-blue-700 border border-slate-200 rounded hover:bg-blue-50 disabled:opacity-40"
                              title={
                                branchRole === 'branch_admin'
                                  ? 'Set / Reset Associate Passcode'
                                  : 'Branch Admin required to reset passcode'
                              }
                              aria-label="Reset associate passcode"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSourceCloneId('');
                                setEditing({ ...p });
                              }}
                              className="p-1.5 text-slate-600 hover:text-slate-900 border border-slate-200 rounded hover:bg-slate-100"
                              aria-label="Edit empanelled member"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={branchRole !== 'branch_admin'}
                              onClick={() => deleteEmpanelledPerson(p.id)}
                              className="p-1.5 text-slate-500 hover:text-red-700 border border-slate-200 rounded hover:bg-red-50 disabled:opacity-40"
                              title={
                                branchRole === 'branch_admin'
                                  ? 'Remove empanelled member'
                                  : 'Branch Admin required to delete member'
                              }
                              aria-label="Delete empanelled member"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Inline Branch Admin User ID Reset Bar */}
          {userIdResetTarget && branchRole === 'branch_admin' && (
            <form
              onSubmit={handleResetUserIdSubmit}
              className="bg-white border border-amber-300 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
            >
              <div className="space-y-1">
                <div className="font-semibold text-slate-900">
                  Reset User ID · {userIdResetTarget.name} (Current: {userIdResetTarget.empanelmentCode})
                </div>
                <div className="text-slate-500">
                  Assign a new unique User ID (3-40 A-Z, 0-9, -, _) and immediately invalidate active sessions for this profile.
                </div>
                <label className="inline-flex items-center gap-2 pt-0.5 font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={clearCredsOnIdReset}
                    onChange={(e) => setClearCredsOnIdReset(e.target.checked)}
                  />
                  Clear portal passcode &amp; require fresh claim on new User ID
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  required
                  value={newUserIdInput}
                  onChange={(e) => setNewUserIdInput(e.target.value.toUpperCase())}
                  placeholder="NEW-USER-ID"
                  className="px-3 py-1.5 border border-slate-200 rounded-lg bg-slate-50 font-mono w-48"
                />
                <button
                  type="button"
                  onClick={() => {
                    const others = empanelledPersons
                      .filter((p) => p.id !== userIdResetTarget.id)
                      .map((p) => p.empanelmentCode);
                    setNewUserIdInput(
                      generateStandardUserId(
                        userIdResetTarget.category,
                        [...others, userIdResetTarget.empanelmentCode, newUserIdInput],
                        100 + Math.floor(Math.random() * 800)
                      )
                    );
                  }}
                  className="px-3 py-1.5 bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 font-medium"
                >
                  Auto-Generate
                </button>
                <button
                  type="submit"
                  disabled={userIdResetBusy}
                  className="px-3.5 py-1.5 bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 font-medium"
                >
                  {userIdResetBusy ? 'Resetting...' : 'Reset User ID'}
                </button>
                <button
                  type="button"
                  onClick={() => setUserIdResetTarget(null)}
                  className="px-3 py-1.5 bg-white border border-slate-200 text-slate-600 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Inline Branch Admin Passcode Reset Bar */}
          {resetTarget && branchRole === 'branch_admin' && (
            <div className="bg-white border border-blue-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
              <div>
                <div className="font-semibold text-slate-900">
                  Manage Portal Credential · {resetTarget.name} ({resetTarget.empanelmentCode})
                </div>
                <div className="text-slate-500">
                  Set a new temporary passcode (min 6 chars) or reset to Unclaimed so the member claims on next sign-in.
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="password"
                  minLength={6}
                  value={resetPassInput}
                  onChange={(e) => setResetPassInput(e.target.value)}
                  placeholder="New passcode (6+ chars)"
                  className="px-3 py-1.5 border border-slate-200 rounded-lg bg-slate-50 w-44"
                />
                <button
                  type="button"
                  disabled={resetBusy}
                  onClick={() => handleResetMemberCredential(false)}
                  className="px-3 py-1.5 bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 font-medium"
                >
                  Set Passcode
                </button>
                <button
                  type="button"
                  disabled={resetBusy}
                  onClick={() => handleResetMemberCredential(true)}
                  className="px-3 py-1.5 bg-amber-50 text-amber-800 border border-amber-200 rounded-lg hover:bg-amber-100 disabled:opacity-50 font-medium"
                >
                  Reset to Unclaimed
                </button>
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="px-3 py-1.5 bg-white border border-slate-200 text-slate-600 rounded-lg hover:bg-slate-50"
                >
                  Close
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {adminTab === 'norms' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
              {(['ALL', 'NPA', 'SMA'] as const).map((pt) => (
                <button
                  key={pt}
                  type="button"
                  onClick={() => setNormPortfolioFilter(pt)}
                  className={`px-3 py-1.5 rounded-md font-medium ${
                    normPortfolioFilter === pt ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {pt === 'ALL' ? `All Norms (${recoveryNorms.length})` : `${pt} Norms`}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                disabled={syncingPortfolio}
                onClick={handleSyncNormsAll}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-700 text-white rounded-lg hover:bg-blue-800 disabled:opacity-50 font-medium whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingPortfolio ? 'animate-spin' : ''}`} />
                Sync Norms Across All Accounts ({npaAccounts.length + smaAccounts.length})
              </button>
              <button
                type="button"
                onClick={() => resetDefaultNorms()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 font-medium whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Default Norms
              </button>
            </div>
          </div>

          {editingNorm && (
            <form onSubmit={handleSaveNorm} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 text-xs">
              <div className="text-sm font-semibold text-slate-900">
                {editingNorm.id ? `Edit Recovery Norm · ${editingNorm.name}` : 'Create Recovery Action Norm'}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="lg:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Norm Title</label>
                  <input
                    type="text"
                    required
                    value={editingNorm.name}
                    onChange={(e) => setEditingNorm({ ...editingNorm, name: e.target.value })}
                    placeholder="e.g. High-Value MSME NPA (>= Rs 10L) · SARFAESI Track"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Portfolio</label>
                  <select
                    value={editingNorm.portfolioType}
                    onChange={(e) =>
                      setEditingNorm({ ...editingNorm, portfolioType: e.target.value as PortfolioType })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="NPA">NPA</option>
                    <option value="SMA">SMA</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Segment Scope</label>
                  <select
                    value={editingNorm.segmentScope}
                    onChange={(e) =>
                      setEditingNorm({
                        ...editingNorm,
                        segmentScope: e.target.value as RecoveryNorm['segmentScope'],
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="ALL">All Segments</option>
                    <option value="AGRICULTURE">AGRICULTURE</option>
                    <option value="MSME">MSME</option>
                    <option value="RETAIL">RETAIL</option>
                    <option value="OTHERS">OTHERS</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Min Exposure / Overdue (INR)</label>
                  <input
                    type="number"
                    min={0}
                    value={editingNorm.minAmount}
                    onChange={(e) => setEditingNorm({ ...editingNorm, minAmount: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Max Exposure (Blank = No Cap)</label>
                  <input
                    type="number"
                    min={0}
                    value={editingNorm.maxAmount ?? ''}
                    placeholder="No Limit"
                    onChange={(e) =>
                      setEditingNorm({
                        ...editingNorm,
                        maxAmount: e.target.value === '' ? null : Number(e.target.value),
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Min {editingNorm.portfolioType === 'NPA' ? 'NPA Age (Years)' : 'Overdue Days'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={editingNorm.portfolioType === 'NPA' ? '0.5' : '1'}
                    value={editingNorm.minAgeOrDays}
                    onChange={(e) => setEditingNorm({ ...editingNorm, minAgeOrDays: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Priority Tier</label>
                  <select
                    value={editingNorm.priorityLevel}
                    onChange={(e) =>
                      setEditingNorm({ ...editingNorm, priorityLevel: e.target.value as NormPriorityLevel })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="P1_Critical">P1 Critical</option>
                    <option value="P2_High">P2 High</option>
                    <option value="P3_Standard">P3 Standard</option>
                    <option value="P4_Monitor">P4 Monitor</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Legal / Recovery Forum</label>
                  <input
                    type="text"
                    required
                    value={editingNorm.legalForum}
                    onChange={(e) => setEditingNorm({ ...editingNorm, legalForum: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Recommended Notice</label>
                  <select
                    value={editingNorm.recommendedNoticeType}
                    onChange={(e) =>
                      setEditingNorm({ ...editingNorm, recommendedNoticeType: e.target.value as NoticeType })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {NOTICE_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Auto-Followup Cadence</label>
                  <select
                    value={editingNorm.recurringCadence}
                    onChange={(e) =>
                      setEditingNorm({ ...editingNorm, recurringCadence: e.target.value as AutoCadence })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="Daily">Daily</option>
                    <option value="Weekly">Weekly</option>
                    <option value="Fortnightly">Fortnightly</option>
                    <option value="None">Manual Only</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Default Assignee Role</label>
                  <select
                    value={editingNorm.defaultAssigneeCategory}
                    onChange={(e) =>
                      setEditingNorm({
                        ...editingNorm,
                        defaultAssigneeCategory: e.target.value as EmpanelledCategory,
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {EMPANELLED_ROLE_OPTIONS.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">First Follow-Up SLA (Days)</label>
                  <input
                    type="number"
                    min={1}
                    value={editingNorm.firstFollowUpSlaDays}
                    onChange={(e) =>
                      setEditingNorm({ ...editingNorm, firstFollowUpSlaDays: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Notice Deadline (Days)</label>
                  <input
                    type="number"
                    min={1}
                    value={editingNorm.noticeIssueDeadlineDays}
                    onChange={(e) =>
                      setEditingNorm({ ...editingNorm, noticeIssueDeadlineDays: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Assignment SLA (Days)</label>
                  <input
                    type="number"
                    min={1}
                    value={editingNorm.assignmentEscalationDays}
                    onChange={(e) =>
                      setEditingNorm({ ...editingNorm, assignmentEscalationDays: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>

                <div className="lg:col-span-4">
                  <label className="block font-semibold text-slate-700 mb-1">Prescribed Recovery Action</label>
                  <input
                    type="text"
                    required
                    value={editingNorm.prescribedAction}
                    onChange={(e) => setEditingNorm({ ...editingNorm, prescribedAction: e.target.value })}
                    placeholder="Specific instructions for follow-up officers, advocates, or seizure agents..."
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-2">
                <label className="inline-flex items-center gap-2 font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={editingNorm.isActive}
                    onChange={(e) => setEditingNorm({ ...editingNorm, isActive: e.target.checked })}
                  />
                  Rule Active in Automated Evaluation
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingNorm(null)}
                    className="px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 bg-slate-900 text-white rounded-lg hover:bg-slate-800 font-medium"
                  >
                    Save Norm Rule
                  </button>
                </div>
              </div>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Norm & Priority</th>
                    <th className="px-4 py-3 font-semibold">Portfolio · Segment · Slab</th>
                    <th className="px-4 py-3 font-semibold">Legal Forum & Prescribed Action</th>
                    <th className="px-4 py-3 font-semibold">SLA Timelines</th>
                    <th className="px-4 py-3 font-semibold">Owner & Cadence</th>
                    <th className="px-4 py-3 font-semibold">Manage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleNorms.map((norm) => (
                    <tr key={norm.id} className="hover:bg-slate-50 align-top">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{norm.name}</div>
                        <div className="mt-0.5 flex items-center gap-2 text-[11px]">
                          <span
                            className={
                              norm.priorityLevel === 'P1_Critical'
                                ? 'font-semibold text-red-700'
                                : norm.priorityLevel === 'P2_High'
                                ? 'font-semibold text-amber-700'
                                : 'font-medium text-slate-700'
                            }
                          >
                            {PRIORITY_LABELS[norm.priorityLevel]}
                          </span>
                          <span className="text-slate-300" aria-hidden="true">·</span>
                          <span className={norm.isActive ? 'text-emerald-700' : 'text-slate-400'}>
                            {norm.isActive ? 'Active' : 'Paused'}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-800">
                          {norm.portfolioType} · {norm.segmentScope}
                        </div>
                        <div className="font-mono tabular-nums text-[11px] text-slate-500 mt-0.5">
                          {formatINR(norm.minAmount)} – {norm.maxAmount === null ? 'No Cap' : formatINR(norm.maxAmount)}
                          {norm.minAgeOrDays > 0
                            ? ` · >= ${norm.minAgeOrDays}${norm.portfolioType === 'NPA' ? 'y' : 'd'}`
                            : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 max-w-[260px]">
                        <div className="font-medium text-blue-700">{norm.legalForum}</div>
                        <div className="text-[11px] text-slate-600 mt-0.5">{norm.prescribedAction}</div>
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-[11px] text-slate-800 whitespace-nowrap">
                        <div>Follow-Up: {norm.firstFollowUpSlaDays}d</div>
                        <div>Notice: {norm.noticeIssueDeadlineDays}d</div>
                        <div>Assign: {norm.assignmentEscalationDays}d</div>
                      </td>
                      <td className="px-4 py-3 text-[11px]">
                        <div className="font-medium text-slate-900">
                          {norm.defaultAssigneeCategory.replace(/_/g, ' ')}
                        </div>
                        <div className="text-slate-500 mt-0.5">
                          {norm.recurringCadence} · {norm.recommendedNoticeType.replace(/_/g, ' ')}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingNorm({ ...norm })}
                            className="p-1.5 text-slate-600 hover:text-slate-900 border border-slate-200 rounded hover:bg-slate-100"
                            aria-label="Edit recovery norm"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              upsertRecoveryNorm({ ...norm, isActive: !norm.isActive })
                            }
                            className="px-2 py-1 text-[11px] font-medium border border-slate-200 rounded text-slate-700 hover:bg-slate-100"
                          >
                            {norm.isActive ? 'Pause' : 'Enable'}
                          </button>
                          <button
                            type="button"
                            disabled={branchRole !== 'branch_admin'}
                            onClick={() => deleteRecoveryNorm(norm.id)}
                            className="p-1.5 text-slate-500 hover:text-red-700 border border-slate-200 rounded hover:bg-red-50 disabled:opacity-40"
                            title={
                              branchRole === 'branch_admin'
                                ? 'Delete recovery norm'
                                : 'Branch Admin required to delete recovery norms'
                            }
                            aria-label="Delete recovery norm"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Dual Storage, Cloud Sync & CSV/JSON Backup Panel */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Data Security, Cloud Firestore Sync & Portable Backup Controls
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Casework, outreach registries, and admin rosters synchronize to Cloud Firestore when authenticated and maintain a local cache with JSON/CSV portability.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          {!user ? (
            <button
              type="button"
              onClick={signInWithGoogle}
              className="px-4 py-2 bg-blue-700 text-white rounded-lg hover:bg-blue-800 font-medium"
            >
              Sign In with Google to Enable Cloud Firestore Sync
            </button>
          ) : (
            <div className="px-3 py-2 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg font-medium">
              Cloud Firestore Synced as {user.email}
            </div>
          )}

          <button
            type="button"
            onClick={exportFullJsonBackup}
            className="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 font-medium"
          >
            <Download className="w-3.5 h-3.5" />
            Export Full JSON Backup
          </button>

          {branchRole === 'branch_admin' ? (
            <label className="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 font-medium cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              Restore JSON Backup
              <input type="file" accept=".json" className="hidden" onChange={handleImportJson} />
            </label>
          ) : (
            <button
              type="button"
              onClick={() => openLoginHub('admin')}
              className="inline-flex items-center gap-2 px-3.5 py-2 bg-slate-50 border border-slate-200 text-slate-500 rounded-lg hover:bg-slate-100 font-medium"
            >
              <Lock className="w-3.5 h-3.5" />
              Restore JSON Backup (Admin Only)
            </button>
          )}

          <button
            type="button"
            disabled={branchRole !== 'branch_admin'}
            onClick={() => openUploadModal('NPA')}
            className="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 font-medium disabled:opacity-50"
            title={branchRole === 'branch_admin' ? 'Import NPA spreadsheet' : 'Branch Admin required for data upload'}
          >
            {branchRole === 'branch_admin' ? <Upload className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            Import NPA Excel / CSV (As On {formatDateDdMmYyyy(npaDataDate)})
          </button>

          <button
            type="button"
            disabled={branchRole !== 'branch_admin' || dedupBusy}
            onClick={handleDeduplicateWorkspace}
            className="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 font-medium disabled:opacity-50"
            title={
              branchRole === 'branch_admin'
                ? 'Remove duplicate panel profiles, duplicate task charges, and duplicate follow-up logs'
                : 'Branch Admin required to deduplicate workspace'
            }
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {dedupBusy ? 'Deduplicating...' : 'Deduplicate Records & Follow-Ups'}
          </button>

          <button
            type="button"
            disabled={branchRole !== 'branch_admin'}
            onClick={() => openUploadModal('SMA')}
            className="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 font-medium disabled:opacity-50"
            title={branchRole === 'branch_admin' ? 'Import SMA spreadsheet' : 'Branch Admin required for data upload'}
          >
            {branchRole === 'branch_admin' ? <Upload className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            Import SMA Excel / CSV (As On {formatDateDdMmYyyy(smaDataDate)})
          </button>
        </div>
      </div>
    </div>
  );
}
