import React from 'react';
import {
  LayoutDashboard,
  ShieldAlert,
  TrendingUp,
  Send,
  Briefcase,
  SlidersHorizontal,
  Download,
  LogIn,
  LogOut,
  CheckCircle2,
  AlertCircle,
  Info,
  Menu,
  X,
  UserCheck,
  ShieldCheck,
} from 'lucide-react';
import { ActiveView } from '../types/recovery';
import { useRecovery } from '../context/RecoveryContext';
import { formatDateDdMmYyyy } from '../lib/csvParser';
import { SpreadsheetUploadModal } from './SpreadsheetUploadModal';

interface ExecutiveLayoutProps {
  activeView: ActiveView;
  onSelectView: (view: ActiveView) => void;
  children: React.ReactNode;
}

const NAV_ITEMS: { id: ActiveView; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'npa', label: 'NPA Dashboard', icon: ShieldAlert },
  { id: 'sma', label: 'SMA Dashboard', icon: TrendingUp },
  { id: 'registry', label: 'Follow-Up & Notices', icon: Send },
  { id: 'empanelled', label: 'Empanelled Desk', icon: Briefcase },
  { id: 'admin', label: 'Admin Controls', icon: SlidersHorizontal },
];

export function ExecutiveLayout({ activeView, onSelectView, children }: ExecutiveLayoutProps) {
  const {
    user,
    branchRole,
    authLoading,
    storageMode,
    firestoreOnline,
    signInWithGoogle,
    signOutUser,
    adminToken,
    adminLogout,
    associateSession,
    openLoginHub,
    openAssociateWorkspace,
    logoutAssociate,
    exportFullJsonBackup,
    toastMessage,
    npaAccounts,
    smaAccounts,
    npaDataDate,
    smaDataDate,
    uploadModalPortfolio,
    closeUploadModal,
  } = useRecovery();
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Persistent Executive Sidebar (Desktop 256px) */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-slate-900 text-slate-100 border-r border-slate-800 no-print">
        <div className="px-6 py-5 border-b border-slate-800">
          <button
            type="button"
            onClick={() => onSelectView('overview')}
            className="text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 rounded"
          >
            <div className="text-base font-bold tracking-tight text-white">Aegis Recovery</div>
            <div className="text-xs text-slate-400 mt-1">Saundatti Branch [00691] · RO Belagavi</div>
          </button>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto" aria-label="Workspace Navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectView(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-blue-700 text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-3 text-xs">
          <div className="text-slate-400 space-y-1">
            <div className="flex items-center justify-between">
              <span>NPA Data Date</span>
              <span className="font-mono tabular-nums text-slate-200">
                {formatDateDdMmYyyy(npaDataDate)} ({npaAccounts.length})
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>SMA Data Date</span>
              <span className="font-mono tabular-nums text-slate-200">
                {formatDateDdMmYyyy(smaDataDate)} ({smaAccounts.length})
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>Access Role</span>
              <span className="text-slate-200">
                {branchRole === 'branch_admin' ? 'Branch Admin' : 'Recovery Officer'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>Storage Mode</span>
              <span className="text-slate-200">
                {storageMode === 'cloud_and_local'
                  ? firestoreOnline
                    ? 'Firestore + Local'
                    : 'Offline Cache'
                  : 'Local Cache'}
              </span>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-800 space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Login Controls
            </div>

            {!authLoading && (
              user ? (
                <div className="space-y-1.5">
                  <div className="text-slate-300 truncate">{user.email}</div>
                  <button
                    type="button"
                    onClick={signOutUser}
                    className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out Cloud
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => openLoginHub('officer')}
                  className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-600 rounded-lg transition-colors whitespace-nowrap"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  Branch Officer Sign In
                </button>
              )
            )}

            {branchRole === 'branch_admin' ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => openLoginHub('admin')}
                  className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-emerald-300 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors whitespace-nowrap"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Admin Active
                </button>
                {adminToken && (
                  <button
                    type="button"
                    onClick={() => adminLogout()}
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap"
                    aria-label="Sign out Branch Admin"
                    title="Sign out Branch Admin session"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => openLoginHub('admin')}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors whitespace-nowrap"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                Branch Admin Login / OTP
              </button>
            )}

            {associateSession ? (
              <div className="pt-1.5 border-t border-slate-800/80 space-y-1.5">
                <div className="text-slate-200 font-medium truncate">
                  {associateSession.name}
                </div>
                <div className="text-[11px] font-mono text-slate-400">
                  Portal · {associateSession.empanelmentCode}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={openAssociateWorkspace}
                    className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-600 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    My Workspace
                  </button>
                  <button
                    type="button"
                    onClick={() => logoutAssociate()}
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap"
                    aria-label="Sign out associate session"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => openLoginHub('associate')}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors whitespace-nowrap"
              >
                <UserCheck className="w-3.5 h-3.5 text-blue-400" />
                Associate / Staff Login
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Mobile Drawer Navigation */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 max-w-full bg-slate-900 text-slate-100 flex flex-col p-4 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <span className="font-bold text-white">Aegis Recovery</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded"
                aria-label="Close navigation menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="space-y-1 flex-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectView(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg ${
                      isActive ? 'bg-blue-700 text-white' : 'text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="pt-3 border-t border-slate-800 space-y-2 text-xs">
              {user ? (
                <button
                  type="button"
                  onClick={() => {
                    signOutUser();
                    setMobileMenuOpen(false);
                  }}
                  className="w-full flex items-center justify-center gap-2 px-3 py-2 font-medium text-slate-200 bg-slate-800 rounded-lg"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign Out Cloud ({user.email?.split('@')[0]})
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    openLoginHub('officer');
                    setMobileMenuOpen(false);
                  }}
                  className="w-full flex items-center justify-center gap-2 px-3 py-2 font-medium text-white bg-blue-700 rounded-lg"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  Branch Officer Sign In
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  openLoginHub('admin');
                  setMobileMenuOpen(false);
                }}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 font-medium text-slate-200 bg-slate-800 border border-slate-700 rounded-lg"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                {branchRole === 'branch_admin' ? 'Admin Governance Active' : 'Branch Admin Login / OTP'}
              </button>
              {associateSession ? (
                <button
                  type="button"
                  onClick={() => {
                    openAssociateWorkspace();
                    setMobileMenuOpen(false);
                  }}
                  className="w-full flex items-center justify-center gap-2 px-3 py-2 font-medium text-white bg-emerald-700 rounded-lg"
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  My Workspace ({associateSession.empanelmentCode})
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    openLoginHub('associate');
                    setMobileMenuOpen(false);
                  }}
                  className="w-full flex items-center justify-center gap-2 px-3 py-2 font-medium text-slate-200 bg-slate-800 border border-slate-700 rounded-lg"
                >
                  <UserCheck className="w-3.5 h-3.5 text-blue-400" />
                  Associate / Staff Login
                </button>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Main Workspace Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Strict 3-Zone Top Bar Contract */}
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between gap-8 no-print">
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 text-slate-600 hover:text-slate-900 rounded-lg border border-slate-200"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onSelectView('overview')}
              className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
            >
              Aegis Credit Recovery
            </button>
          </div>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => onSelectView('overview')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 ${
                activeView === 'overview' ? 'text-blue-700 font-semibold underline underline-offset-8' : ''
              }`}
            >
              Overview
            </button>
            <button
              type="button"
              onClick={() => onSelectView('npa')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 ${
                activeView === 'npa' ? 'text-blue-700 font-semibold underline underline-offset-8' : ''
              }`}
            >
              NPA
            </button>
            <button
              type="button"
              onClick={() => onSelectView('sma')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 ${
                activeView === 'sma' ? 'text-blue-700 font-semibold underline underline-offset-8' : ''
              }`}
            >
              SMA
            </button>
            <button
              type="button"
              onClick={() => onSelectView('registry')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 ${
                activeView === 'registry' ? 'text-blue-700 font-semibold underline underline-offset-8' : ''
              }`}
            >
              Registry
            </button>
            <button
              type="button"
              onClick={() => onSelectView('empanelled')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 ${
                activeView === 'empanelled' ? 'text-blue-700 font-semibold underline underline-offset-8' : ''
              }`}
            >
              Empanelled
            </button>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={exportFullJsonBackup}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Export Backup
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-[1440px] w-full mx-auto space-y-6">
          {children}
        </main>
      </div>

      {uploadModalPortfolio && (
        <SpreadsheetUploadModal
          portfolioType={uploadModalPortfolio}
          onClose={closeUploadModal}
        />
      )}

      {/* Non-blocking Toast Feedback */}
      {toastMessage && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 flex items-center gap-2.5 px-4 py-3 rounded-lg border text-sm font-medium shadow-md no-print ${
            toastMessage.tone === 'success'
              ? 'bg-white border-emerald-200 text-emerald-800'
              : toastMessage.tone === 'error'
              ? 'bg-white border-red-200 text-red-800'
              : 'bg-white border-slate-200 text-slate-800'
          }`}
        >
          {toastMessage.tone === 'success' && <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />}
          {toastMessage.tone === 'error' && <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />}
          {toastMessage.tone === 'info' && <Info className="w-4 h-4 text-blue-600 shrink-0" />}
          <span>{toastMessage.text}</span>
        </div>
      )}
    </div>
  );
}
