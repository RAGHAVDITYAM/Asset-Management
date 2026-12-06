import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  Mail,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  UserCheck,
  X,
} from 'lucide-react';
import { useRecovery } from '../context/RecoveryContext';
import {
  LoginHubTab,
  OtpChannel,
  OtpGatewayStatus,
  OtpPurpose,
  OtpSendResult,
} from '../types/recovery';

function isSeedPlaceholderEmail(email: string): boolean {
  const lower = email.trim().toLowerCase();
  return !lower || /@example\.(in|com|org|net)$/i.test(lower);
}

function formatCountdown(sec: number): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem.toString().padStart(2, '0')}`;
}

export function UnifiedLoginModal() {
  const {
    user,
    branchRole,
    signInWithGoogle,
    signOutUser,
    adminToken,
    adminLogin,
    adminClaimPasscode,
    adminLogout,
    empanelledPersons,
    associateSession,
    associateLoginModalOpen,
    loginHubTab,
    openLoginHub,
    closeAssociateLoginModal,
    closeAssociateWorkspace,
    openAssociateWorkspace,
    logoutAssociate,
    loginAssociate,
    claimAssociatePasscode,
    sendOtp,
    verifyOtp,
    authModalError,
    clearAuthModalError,
  } = useRecovery();

  // Associate state
  const [selectedPersonId, setSelectedPersonId] = useState(empanelledPersons[0]?.id ?? '');
  const [manualCode, setManualCode] = useState(empanelledPersons[0]?.empanelmentCode ?? '');
  const [assocMode, setAssocMode] = useState<'passcode' | 'otp_login' | 'otp_reset'>('passcode');
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [hasAssocPasscode, setHasAssocPasscode] = useState<boolean | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);

  // Branch Admin state
  const [adminMode, setAdminMode] = useState<'passcode' | 'otp_login' | 'otp_reset'>('passcode');
  const [adminHasPasscode, setAdminHasPasscode] = useState<boolean | null>(null);
  const [adminEnvConfigured, setAdminEnvConfigured] = useState(false);
  const [adminPasscode, setAdminPasscode] = useState('');
  const [adminConfirmPasscode, setAdminConfirmPasscode] = useState('');

  // Shared OTP delivery state
  const [gateway, setGateway] = useState<OtpGatewayStatus | null>(null);
  const [otpChannel, setOtpChannel] = useState<OtpChannel>('email');
  const [customDestination, setCustomDestination] = useState('');
  const [otpChallenge, setOtpChallenge] = useState<OtpSendResult | null>(null);
  const [otpCodeInput, setOtpCodeInput] = useState('');
  const [newResetPasscode, setNewResetPasscode] = useState('');
  const [confirmResetPasscode, setConfirmResetPasscode] = useState('');
  const [resendCooldownSec, setResendCooldownSec] = useState(0);
  const [expirySec, setExpirySec] = useState(0);

  // Submission / Errors
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const matchedPerson = useMemo(() => {
    const codeUpper = manualCode.trim().toUpperCase();
    return (
      empanelledPersons.find((p) => p.empanelmentCode.toUpperCase() === codeUpper) ||
      empanelledPersons.find((p) => p.id === selectedPersonId) ||
      null
    );
  }, [empanelledPersons, manualCode, selectedPersonId]);

  // Keep selected profile synced when empanelledPersons hydrates or User ID is reset
  useEffect(() => {
    if (!associateLoginModalOpen) return;
    const selected = empanelledPersons.find((p) => p.id === selectedPersonId);
    if (selected) {
      setManualCode(selected.empanelmentCode);
    } else if (empanelledPersons.length > 0) {
      setSelectedPersonId(empanelledPersons[0].id);
      setManualCode(empanelledPersons[0].empanelmentCode);
    }
  }, [associateLoginModalOpen, empanelledPersons, selectedPersonId]);

  // Fetch admin auth status + OTP gateway capabilities whenever modal opens
  useEffect(() => {
    if (!associateLoginModalOpen) return;
    setLocalError(null);
    let active = true;
    fetch('/api/admin/auth-status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!active || !d) return;
        setAdminHasPasscode(Boolean(d.hasAdminPasscode));
        setAdminEnvConfigured(Boolean(d.envConfigured));
        if (d.gateway) setGateway(d.gateway);
      })
      .catch(() => {
        // Non-blocking
      });
    return () => {
      active = false;
    };
  }, [associateLoginModalOpen]);

  // Check associate passcode claim status
  useEffect(() => {
    if (!associateLoginModalOpen) return;
    const code = manualCode.trim().toUpperCase();
    if (!code) {
      setHasAssocPasscode(null);
      return;
    }
    let active = true;
    setStatusLoading(true);
    fetch(`/api/associate/status?code=${encodeURIComponent(code)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setHasAssocPasscode(Boolean(data.hasPasscode));
      })
      .catch(() => {
        if (active) setHasAssocPasscode(null);
      })
      .finally(() => {
        if (active) setStatusLoading(false);
      });
    return () => {
      active = false;
    };
  }, [manualCode, associateLoginModalOpen]);

  // Reset OTP challenge when switching tabs/modes
  useEffect(() => {
    setOtpChallenge(null);
    setOtpCodeInput('');
    setNewResetPasscode('');
    setConfirmResetPasscode('');
    setLocalError(null);
    clearAuthModalError();
  }, [loginHubTab, assocMode, adminMode, clearAuthModalError]);

  // Live cooldown and expiry countdown timers
  useEffect(() => {
    if (resendCooldownSec <= 0 && expirySec <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldownSec((prev) => (prev > 0 ? prev - 1 : 0));
      setExpirySec((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldownSec, expirySec]);

  if (!associateLoginModalOpen) return null;

  const activeError = localError || authModalError;

  async function handleAssociatePasscodeSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!matchedPerson) {
      setLocalError('Select a registered profile or enter a valid Empanelment Code.');
      return;
    }
    setLocalError(null);
    setBusy(true);
    try {
      if (hasAssocPasscode === false) {
        if (passcode.length < 6) {
          throw new Error('Passcode must be at least 6 characters.');
        }
        if (passcode !== confirmPasscode) {
          throw new Error('Passcodes do not match.');
        }
        await claimAssociatePasscode(matchedPerson, passcode);
      } else {
        await loginAssociate(matchedPerson, passcode);
      }
      setPasscode('');
      setConfirmPasscode('');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAdminPasscodeSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLocalError(null);
    setBusy(true);
    try {
      if (adminHasPasscode === false) {
        if (adminPasscode.length < 8) {
          throw new Error('Branch Admin passcode must be at least 8 characters.');
        }
        if (adminPasscode !== adminConfirmPasscode) {
          throw new Error('Admin passcodes do not match.');
        }
        await adminClaimPasscode(adminPasscode);
      } else {
        await adminLogin(adminPasscode);
      }
      setAdminPasscode('');
      setAdminConfirmPasscode('');
      setAdminHasPasscode(true);
      closeAssociateLoginModal();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Branch Admin sign-in failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRequestOtp(purpose: OtpPurpose) {
    if ((purpose === 'associate_login' || purpose === 'associate_reset') && !matchedPerson) {
      setLocalError('Select an empanelled profile or enter a valid Empanelment Code first.');
      return;
    }
    setLocalError(null);
    setBusy(true);
    try {
      const result = await sendOtp({
        purpose,
        channel: otpChannel,
        person: purpose.startsWith('associate_') ? matchedPerson : null,
        customDestination: customDestination.trim() || undefined,
      });
      setOtpChallenge(result);
      setOtpCodeInput('');
      setResendCooldownSec(result.retryAfterSec || 30);
      setExpirySec(Math.max(1, Math.floor((result.expiresAt - Date.now()) / 1000)));
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to send OTP.');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyOtpSubmit(e: React.FormEvent, purpose: OtpPurpose) {
    e.preventDefault();
    if (!otpChallenge) {
      setLocalError('Request an OTP verification code first.');
      return;
    }
    if (!/^\d{6}$/.test(otpCodeInput.trim())) {
      setLocalError('Enter the 6-digit numeric OTP code.');
      return;
    }
    if (purpose === 'associate_reset') {
      if (newResetPasscode.length < 6) {
        setLocalError('New associate passcode must be at least 6 characters.');
        return;
      }
      if (newResetPasscode !== confirmResetPasscode) {
        setLocalError('New passcodes do not match.');
        return;
      }
    }
    if (purpose === 'admin_reset') {
      if (newResetPasscode.length < 8) {
        setLocalError('New Branch Admin passcode must be at least 8 characters.');
        return;
      }
      if (newResetPasscode !== confirmResetPasscode) {
        setLocalError('New Branch Admin passcodes do not match.');
        return;
      }
    }

    setLocalError(null);
    setBusy(true);
    try {
      await verifyOtp({
        challengeId: otpChallenge.challengeId,
        otp: otpCodeInput.trim(),
        newPasscode:
          purpose === 'associate_reset' || purpose === 'admin_reset' ? newResetPasscode : undefined,
        purpose,
      });
      setOtpChallenge(null);
      setOtpCodeInput('');
      setNewResetPasscode('');
      setConfirmResetPasscode('');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'OTP verification failed.');
    } finally {
      setBusy(false);
    }
  }

  const currentAssocPurpose: OtpPurpose =
    assocMode === 'otp_reset' ? 'associate_reset' : 'associate_login';
  const currentAdminPurpose: OtpPurpose =
    adminMode === 'otp_reset' ? 'admin_reset' : 'admin_login';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4 no-print overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Unified Security and Login Hub"
    >
      <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-2xl overflow-hidden my-auto">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div>
            <div className="text-[11px] font-medium text-slate-500">
              Secured Role Access · Saundatti Branch [00691] · RO Belagavi
            </div>
            <h2 className="text-lg font-bold text-slate-900 mt-0.5">
              Login & Multi-Channel OTP Verification Hub
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              closeAssociateLoginModal();
              if (!associateSession) closeAssociateWorkspace();
            }}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100"
            aria-label="Close login modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 3 Role Tabs */}
        <div className="px-6 pt-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-1">
          {(
            [
              ['associate', 'Empanelled Associate / Staff', UserCheck],
              ['admin', 'Branch Admin Governance', ShieldCheck],
              ['officer', 'Branch Officer (Google Cloud)', LogIn],
            ] as [LoginHubTab, string, React.ComponentType<{ className?: string }>][]
          ).map(([tabKey, label, Icon]) => {
            const active = loginHubTab === tabKey;
            return (
              <button
                key={tabKey}
                type="button"
                onClick={() => openLoginHub(tabKey)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                  active
                    ? 'border-blue-700 text-blue-700 bg-white rounded-t-lg'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            );
          })}
        </div>

        <div className="p-6 space-y-4 text-xs">
          {/* TAB 1: ASSOCIATE / STAFF LOGIN & OTP */}
          {loginHubTab === 'associate' && (
            <div className="space-y-4">
              {associateSession && (
                <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-emerald-900">
                      Signed in as {associateSession.name}
                    </div>
                    <div className="text-emerald-700 font-mono text-[11px]">
                      {associateSession.category.replace(/_/g, ' ')} · Code {associateSession.empanelmentCode}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        closeAssociateLoginModal();
                        openAssociateWorkspace();
                      }}
                      className="px-3 py-1.5 bg-emerald-700 text-white rounded-lg hover:bg-emerald-600 font-medium"
                    >
                      Open My Workspace
                    </button>
                    <button
                      type="button"
                      onClick={() => logoutAssociate()}
                      className="px-3 py-1.5 bg-white border border-emerald-300 text-emerald-800 rounded-lg hover:bg-emerald-100 font-medium"
                    >
                      Sign Out
                    </button>
                  </div>
                </div>
              )}

              {/* Profile & Code Selection */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Registered Profile</label>
                  <select
                    value={matchedPerson?.id ?? selectedPersonId}
                    onChange={(e) => {
                      const p = empanelledPersons.find((x) => x.id === e.target.value);
                      setSelectedPersonId(e.target.value);
                      if (p) setManualCode(p.empanelmentCode);
                      setOtpChallenge(null);
                    }}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {empanelledPersons.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {p.category.replace(/_/g, ' ')}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Empanelment / Staff Code
                  </label>
                  <input
                    type="text"
                    required
                    value={manualCode}
                    onChange={(e) => setManualCode(e.target.value.toUpperCase())}
                    placeholder="e.g. REC-BLG-091"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono uppercase"
                  />
                </div>
              </div>

              {matchedPerson && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900">{matchedPerson.name}</div>
                    <div className="text-slate-500">
                      {matchedPerson.category.replace(/_/g, ' ')} · {matchedPerson.jurisdiction}
                    </div>
                  </div>
                  <div className="font-mono text-slate-700">
                    {statusLoading
                      ? 'Checking status...'
                      : hasAssocPasscode === false
                      ? 'Unclaimed Code · Set Passcode'
                      : 'Passcode & OTP Enabled'}
                  </div>
                </div>
              )}

              {/* Auth Method Selector */}
              <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg w-fit">
                <button
                  type="button"
                  onClick={() => setAssocMode('passcode')}
                  className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                    assocMode === 'passcode' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {hasAssocPasscode === false ? 'Claim First-Time Passcode' : 'Passcode Sign-In'}
                </button>
                <button
                  type="button"
                  onClick={() => setAssocMode('otp_login')}
                  className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                    assocMode === 'otp_login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  OTP Sign-In (Passwordless)
                </button>
                <button
                  type="button"
                  onClick={() => setAssocMode('otp_reset')}
                  className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                    assocMode === 'otp_reset' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Forgot / Reset Passcode via OTP
                </button>
              </div>

              {assocMode === 'passcode' ? (
                <form onSubmit={handleAssociatePasscodeSubmit} className="space-y-3.5">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {hasAssocPasscode === false
                        ? 'Create Portal Passcode (Min 6 chars)'
                        : 'Enter Portal Passcode'}
                    </label>
                    <input
                      type="password"
                      required
                      autoComplete={hasAssocPasscode === false ? 'new-password' : 'current-password'}
                      minLength={hasAssocPasscode === false ? 6 : 1}
                      value={passcode}
                      onChange={(e) => setPasscode(e.target.value)}
                      placeholder="Enter secure passcode"
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                    />
                  </div>

                  {hasAssocPasscode === false && (
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Confirm Portal Passcode
                      </label>
                      <input
                        type="password"
                        required
                        autoComplete="new-password"
                        minLength={6}
                        value={confirmPasscode}
                        onChange={(e) => setConfirmPasscode(e.target.value)}
                        placeholder="Re-enter passcode"
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                      />
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100">
                    <span className="text-[11px] text-slate-500">
                      Protected by scrypt hashing, login rate limiting, and signed session tokens.
                    </span>
                    <button
                      type="submit"
                      disabled={busy || !matchedPerson}
                      className="px-4 py-2 bg-slate-900 text-white font-medium rounded-lg hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                    >
                      {busy
                        ? 'Verifying...'
                        : hasAssocPasscode === false
                        ? 'Claim & Sign In'
                        : 'Sign In'}
                    </button>
                  </div>
                </form>
              ) : (
                <OtpVerificationBlock
                  purpose={currentAssocPurpose}
                  gateway={gateway}
                  otpChannel={otpChannel}
                  onChangeChannel={(ch) => {
                    setOtpChannel(ch);
                    setOtpChallenge(null);
                  }}
                  defaultContactHint={
                    otpChannel === 'email'
                      ? matchedPerson?.email || 'No email on profile'
                      : matchedPerson?.phone || 'No mobile on profile'
                  }
                  allowCustomDestination={
                    otpChannel !== 'email' || isSeedPlaceholderEmail(matchedPerson?.email || '')
                  }
                  customDestination={customDestination}
                  onChangeCustomDestination={setCustomDestination}
                  otpChallenge={otpChallenge}
                  otpCodeInput={otpCodeInput}
                  onChangeOtpCode={setOtpCodeInput}
                  resendCooldownSec={resendCooldownSec}
                  expirySec={expirySec}
                  busy={busy}
                  requireNewPasscode={assocMode === 'otp_reset'}
                  newPasscodeMinLen={6}
                  newPasscode={newResetPasscode}
                  confirmPasscode={confirmResetPasscode}
                  onChangeNewPasscode={setNewResetPasscode}
                  onChangeConfirmPasscode={setConfirmResetPasscode}
                  onSendOtp={() => handleRequestOtp(currentAssocPurpose)}
                  onVerifyOtp={(e) => handleVerifyOtpSubmit(e, currentAssocPurpose)}
                />
              )}
            </div>
          )}

          {/* TAB 2: BRANCH ADMIN GOVERNANCE */}
          {loginHubTab === 'admin' && (
            <div className="space-y-4">
              <div
                className={`p-3.5 border rounded-lg flex flex-wrap items-center justify-between gap-3 ${
                  branchRole === 'branch_admin'
                    ? 'bg-emerald-50 border-emerald-200'
                    : 'bg-amber-50 border-amber-200'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {branchRole === 'branch_admin' ? (
                    <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  ) : (
                    <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <div className="font-semibold text-slate-900">
                      {branchRole === 'branch_admin'
                        ? 'Branch Admin Governance Active'
                        : 'Standard Recovery Officer Mode'}
                    </div>
                    <div className="text-slate-600 mt-0.5">
                      {adminToken
                        ? 'Authorized via signed Branch Admin session token.'
                        : user?.emailVerified && user.email === 'manjuv.cb@gmail.com'
                        ? `Authorized via Bootstrap Google Admin (${user.email}).`
                        : 'Unlock with Branch Admin passcode (min 8 chars) or Bootstrap Admin OTP.'}
                    </div>
                  </div>
                </div>
                {adminToken && (
                  <button
                    type="button"
                    onClick={() => adminLogout()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-emerald-300 text-emerald-800 rounded-lg hover:bg-emerald-100 font-medium whitespace-nowrap"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out Admin
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg w-fit">
                <button
                  type="button"
                  onClick={() => setAdminMode('passcode')}
                  className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                    adminMode === 'passcode' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {adminHasPasscode === false ? 'Initialize Admin Passcode' : 'Admin Passcode Sign-In'}
                </button>
                <button
                  type="button"
                  onClick={() => setAdminMode('otp_login')}
                  className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                    adminMode === 'otp_login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Sign In via Admin OTP
                </button>
                {!adminEnvConfigured && (
                  <button
                    type="button"
                    onClick={() => setAdminMode('otp_reset')}
                    className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                      adminMode === 'otp_reset' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Reset Admin Passcode via OTP
                  </button>
                )}
              </div>

              {adminMode === 'passcode' ? (
                <form onSubmit={handleAdminPasscodeSubmit} className="space-y-3.5">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {adminHasPasscode === false
                        ? 'Set Branch Admin Passcode (Min 8 chars)'
                        : 'Enter Branch Admin Passcode'}
                    </label>
                    <input
                      type="password"
                      required
                      minLength={adminHasPasscode === false ? 8 : 1}
                      autoComplete={adminHasPasscode === false ? 'new-password' : 'current-password'}
                      value={adminPasscode}
                      onChange={(e) => setAdminPasscode(e.target.value)}
                      placeholder={
                        adminHasPasscode === false
                          ? 'Minimum 8 characters'
                          : 'Enter Branch Admin passcode'
                      }
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                    />
                  </div>
                  {adminHasPasscode === false && (
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Confirm Branch Admin Passcode
                      </label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        autoComplete="new-password"
                        value={adminConfirmPasscode}
                        onChange={(e) => setAdminConfirmPasscode(e.target.value)}
                        placeholder="Re-enter 8+ char passcode"
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                      />
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100">
                    <span className="text-[11px] text-slate-500">
                      Required for member removal, associate credential resets, and audit logs.
                    </span>
                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 text-white font-medium rounded-lg hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      {busy
                        ? 'Verifying...'
                        : adminHasPasscode === false
                        ? 'Claim Branch Admin'
                        : 'Unlock Branch Admin'}
                    </button>
                  </div>
                </form>
              ) : (
                <OtpVerificationBlock
                  purpose={currentAdminPurpose}
                  gateway={gateway}
                  otpChannel={otpChannel}
                  onChangeChannel={(ch) => {
                    setOtpChannel(ch);
                    setOtpChallenge(null);
                  }}
                  defaultContactHint={
                    otpChannel === 'email'
                      ? gateway?.bootstrapAdminEmailMasked || 'ma***@gmail.com'
                      : 'Branch Admin Registered Mobile'
                  }
                  allowCustomDestination={otpChannel !== 'email'}
                  customDestination={customDestination}
                  onChangeCustomDestination={setCustomDestination}
                  otpChallenge={otpChallenge}
                  otpCodeInput={otpCodeInput}
                  onChangeOtpCode={setOtpCodeInput}
                  resendCooldownSec={resendCooldownSec}
                  expirySec={expirySec}
                  busy={busy}
                  requireNewPasscode={adminMode === 'otp_reset'}
                  newPasscodeMinLen={8}
                  newPasscode={newResetPasscode}
                  confirmPasscode={confirmResetPasscode}
                  onChangeNewPasscode={setNewResetPasscode}
                  onChangeConfirmPasscode={setConfirmResetPasscode}
                  onSendOtp={() => handleRequestOtp(currentAdminPurpose)}
                  onVerifyOtp={(e) => handleVerifyOtpSubmit(e, currentAdminPurpose)}
                />
              )}
            </div>
          )}

          {/* TAB 3: BRANCH OFFICER (GOOGLE FIRESTORE CLOUD SYNC) */}
          {loginHubTab === 'officer' && (
            <div className="space-y-4">
              {user ? (
                <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="font-semibold text-emerald-950">
                        {user.displayName || 'Branch Officer'}
                      </div>
                      <div className="text-emerald-800 font-mono text-[11px] mt-0.5">
                        {user.email} · {user.emailVerified ? 'Verified Email' : 'Unverified Email'}
                      </div>
                    </div>
                    <span className="text-[11px] font-semibold text-emerald-800">
                      Cloud Sync Active
                    </span>
                  </div>
                  <div className="text-slate-700">
                    Effective Governance Role:{' '}
                    <strong>
                      {branchRole === 'branch_admin' ? 'Branch Admin' : 'Recovery Officer'}
                    </strong>
                  </div>
                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-emerald-200/70">
                    <button
                      type="button"
                      onClick={() => signOutUser()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-emerald-300 text-emerald-900 rounded-lg hover:bg-emerald-100 font-medium"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Sign Out Cloud Account
                    </button>
                  </div>
                </div>
              ) : (
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                  <div className="font-semibold text-slate-900">
                    Cloud Firestore Sync & Officer Identity
                  </div>
                  <p className="text-slate-600 leading-relaxed">
                    Sign in with a verified Google account to synchronize casework, outreach logs,
                    and empanelled records to Cloud Firestore across devices. Offline/local storage
                    continues automatically even without signing in.
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <span className="text-[11px] text-slate-500">
                      Bootstrap Branch Admin: {gateway?.bootstrapAdminEmailMasked || 'ma***@gmail.com'}
                    </span>
                    <button
                      type="button"
                      onClick={() => signInWithGoogle()}
                      className="inline-flex items-center gap-2 px-4 py-2 bg-blue-700 text-white rounded-lg hover:bg-blue-600 font-medium"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      Sign In with Google
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Error Banner */}
          {activeError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="flex-1">{activeError}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface OtpVerificationBlockProps {
  purpose: OtpPurpose;
  gateway: OtpGatewayStatus | null;
  otpChannel: OtpChannel;
  onChangeChannel: (ch: OtpChannel) => void;
  defaultContactHint: string;
  allowCustomDestination: boolean;
  customDestination: string;
  onChangeCustomDestination: (v: string) => void;
  otpChallenge: OtpSendResult | null;
  otpCodeInput: string;
  onChangeOtpCode: (v: string) => void;
  resendCooldownSec: number;
  expirySec: number;
  busy: boolean;
  requireNewPasscode: boolean;
  newPasscodeMinLen: number;
  newPasscode: string;
  confirmPasscode: string;
  onChangeNewPasscode: (v: string) => void;
  onChangeConfirmPasscode: (v: string) => void;
  onSendOtp: () => void;
  onVerifyOtp: (e: React.FormEvent) => void;
}

function OtpVerificationBlock({
  gateway,
  otpChannel,
  onChangeChannel,
  defaultContactHint,
  allowCustomDestination,
  customDestination,
  onChangeCustomDestination,
  otpChallenge,
  otpCodeInput,
  onChangeOtpCode,
  resendCooldownSec,
  expirySec,
  busy,
  requireNewPasscode,
  newPasscodeMinLen,
  newPasscode,
  confirmPasscode,
  onChangeNewPasscode,
  onChangeConfirmPasscode,
  onSendOtp,
  onVerifyOtp,
}: OtpVerificationBlockProps) {
  return (
    <div className="space-y-3.5 border border-slate-200 rounded-lg p-4 bg-slate-50/60">
      {/* Delivery Channel & Gateway Mode */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {(
            [
              ['email', 'Email OTP', Mail, gateway?.smtpConfigured],
              ['sms', 'SMS OTP', Smartphone, gateway?.smsWebhookConfigured],
              ['whatsapp', 'WhatsApp OTP', MessageSquare, gateway?.whatsappWebhookConfigured],
            ] as [OtpChannel, string, React.ComponentType<{ className?: string }>, boolean | undefined][]
          ).map(([ch, label, Icon, isLive]) => (
            <button
              key={ch}
              type="button"
              onClick={() => onChangeChannel(ch)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-medium transition-colors ${
                otpChannel === ch
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
              {isLive ? ' (Live)' : ''}
            </button>
          ))}
        </div>

        <span className="text-[11px] text-slate-500 font-mono">
          {gateway?.mode === 'live'
            ? 'Live Gateway Active'
            : gateway?.mode === 'hybrid'
            ? 'Hybrid Gateway'
            : 'Preview Relay Active'}
        </span>
      </div>

      {/* Target Destination & Send Action */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
        <div className="sm:col-span-2">
          <label className="block font-semibold text-slate-700 mb-1">
            {otpChannel === 'email' ? 'Delivery Email Address' : 'Delivery Mobile Number (10 digits / +91)'}
          </label>
          {allowCustomDestination ? (
            <input
              type={otpChannel === 'email' ? 'email' : 'tel'}
              value={customDestination}
              onChange={(e) => onChangeCustomDestination(e.target.value)}
              placeholder={`Default: ${defaultContactHint}`}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
            />
          ) : (
            <div className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-slate-100 text-slate-700 font-mono">
              {defaultContactHint}
            </div>
          )}
        </div>

        <button
          type="button"
          disabled={busy || resendCooldownSec > 0}
          onClick={onSendOtp}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-blue-700 text-white font-medium rounded-lg hover:bg-blue-600 disabled:opacity-50 whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${busy && !otpChallenge ? 'animate-spin' : ''}`} />
          {resendCooldownSec > 0
            ? `Resend (${resendCooldownSec}s)`
            : otpChallenge
            ? 'Resend OTP'
            : 'Send 6-Digit OTP'}
        </button>
      </div>

      {/* Delivery Status & Preview Relay Diagnostics */}
      {otpChallenge && (
        <div
          className={`p-3 rounded-lg border space-y-1.5 ${
            otpChallenge.deliveryStatus === 'Delivered'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              {otpChallenge.deliveryStatus === 'Delivered'
                ? `Delivered via ${otpChallenge.deliveryProvider}`
                : 'Preview Verification Relay'}
              {' · '}
              <span className="font-mono">{otpChallenge.maskedDestination}</span>
            </span>
            <span className="inline-flex items-center gap-1 font-mono text-[11px]">
              <Clock className="w-3 h-3" />
              {expirySec > 0 ? `Expires ${formatCountdown(expirySec)}` : 'Expired'}
            </span>
          </div>
          <div className="text-[11px] leading-relaxed">{otpChallenge.deliveryDiagnostic}</div>

          {otpChallenge.previewOtp && (
            <div className="pt-1 flex flex-wrap items-center justify-between gap-2 border-t border-amber-200/80">
              <div className="font-mono text-xs">
                Relay Verification Code:{' '}
                <strong className="text-sm tracking-widest text-slate-900">
                  {otpChallenge.previewOtp}
                </strong>
              </div>
              <button
                type="button"
                onClick={() => onChangeOtpCode(otpChallenge.previewOtp || '')}
                className="px-2.5 py-1 bg-white border border-amber-300 text-amber-900 rounded font-medium hover:bg-amber-100"
              >
                Use Relay Code
              </button>
            </div>
          )}
        </div>
      )}

      {/* Verify OTP Form */}
      {otpChallenge && (
        <form onSubmit={onVerifyOtp} className="space-y-3 pt-1">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Enter 6-Digit Verification OTP
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                value={otpCodeInput}
                onChange={(e) => onChangeOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="6-digit OTP"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono tracking-widest text-sm"
              />
            </div>

            {requireNewPasscode && (
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  New Passcode (Min {newPasscodeMinLen} chars)
                </label>
                <input
                  type="password"
                  required
                  minLength={newPasscodeMinLen}
                  autoComplete="new-password"
                  value={newPasscode}
                  onChange={(e) => onChangeNewPasscode(e.target.value)}
                  placeholder={`Min ${newPasscodeMinLen} chars`}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                />
              </div>
            )}
          </div>

          {requireNewPasscode && (
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Confirm New Passcode
              </label>
              <input
                type="password"
                required
                minLength={newPasscodeMinLen}
                autoComplete="new-password"
                value={confirmPasscode}
                onChange={(e) => onChangeConfirmPasscode(e.target.value)}
                placeholder="Re-enter new passcode"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              />
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="submit"
              disabled={busy || expirySec <= 0}
              className="px-4 py-2 bg-slate-900 text-white font-medium rounded-lg hover:bg-slate-800 disabled:opacity-50"
            >
              {busy
                ? 'Verifying OTP...'
                : requireNewPasscode
                ? 'Verify OTP & Update Passcode'
                : 'Verify OTP & Sign In'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
