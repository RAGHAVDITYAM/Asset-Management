/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState } from 'react';
import { RecoveryProvider } from './context/RecoveryContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExecutiveLayout } from './components/ExecutiveLayout';
import { OverviewDashboard } from './components/OverviewDashboard';
import { NPADashboard } from './components/NPADashboard';
import { SMADashboard } from './components/SMADashboard';
import { OutreachRegistry } from './components/OutreachRegistry';
import { EmpanelledDashboard } from './components/EmpanelledDashboard';
import { AdminControls } from './components/AdminControls';
import { AssociatePortal } from './components/AssociatePortal';
import { UnifiedLoginModal } from './components/UnifiedLoginModal';
import { CaseDrawerModal } from './components/CaseDrawerModal';
import { ActiveView, NpaFilterPreset, SmaFilterPreset } from './types/recovery';

function WorkspaceRouter() {
  const [activeView, setActiveView] = useState<ActiveView>('overview');
  const [npaPreset, setNpaPreset] = useState<NpaFilterPreset | undefined>(undefined);
  const [smaPreset, setSmaPreset] = useState<SmaFilterPreset | undefined>(undefined);

  function handleNavigate(view: ActiveView, preset?: NpaFilterPreset | SmaFilterPreset) {
    if (view === 'npa' && preset) {
      setNpaPreset(preset as NpaFilterPreset);
    }
    if (view === 'sma' && preset) {
      setSmaPreset(preset as SmaFilterPreset);
    }
    setActiveView(view);
  }

  return (
    <ExecutiveLayout activeView={activeView} onSelectView={(v) => handleNavigate(v)}>
      {activeView === 'overview' && <OverviewDashboard onNavigate={handleNavigate} />}
      {activeView === 'npa' && <NPADashboard filterPreset={npaPreset} />}
      {activeView === 'sma' && <SMADashboard filterPreset={smaPreset} />}
      {activeView === 'registry' && <OutreachRegistry />}
      {activeView === 'empanelled' && <EmpanelledDashboard />}
      {activeView === 'admin' && <AdminControls />}
      <AssociatePortal />
      <UnifiedLoginModal />
      <CaseDrawerModal />
    </ExecutiveLayout>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <RecoveryProvider>
        <WorkspaceRouter />
      </RecoveryProvider>
    </ErrorBoundary>
  );
}
