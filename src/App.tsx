/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Profiler, useCallback, useEffect, useState } from 'react';
import { AuthResponse } from './api/kestrelApi';
import { PlatformProvider, usePlatform } from './context/PlatformContext';
import { chartTelemetry } from './utils/chartTelemetry';
import { AuthGate } from './components/auth/AuthGate';
import { TopNavBar } from './components/layout/TopNavBar';
import { LeftSidebar } from './components/layout/LeftSidebar';
import { CreateAlertModal, GlobalSearchModal } from './components/layout/GlobalModals';
import { ToastContainer } from './components/ui/DesignSystem';
import { KestrelLoader } from './components/ui/KestrelLoader';
import { AdminForbiddenView } from './components/admin/AdminForbiddenView';
import { AdminPortal } from './components/admin/AdminPortal';
import { OverviewScreen } from './components/screens/OverviewScreen';
import { ChartWorkspace } from './components/charts/ChartWorkspace';
import { SharedLayoutView } from './components/charts/SharedLayoutView';
import { MarketsScreen } from './components/screens/MarketsScreen';
import { ScreenerScreen } from './components/screens/ScreenerScreen';
import { WatchlistScreen } from './components/screens/WatchlistScreen';
import { TechnicalAnalysisScreen } from './components/screens/TechnicalAnalysisScreen';
import { AlertsScreen } from './components/screens/AlertsScreen';
import { NewsScreen } from './components/screens/NewsScreen';
import { CalendarScreen } from './components/screens/CalendarScreen';
import { PortfolioScreen } from './components/screens/PortfolioScreen';
import { SettingsScreen } from './components/screens/SettingsScreen';
import {
  AdminSection,
  adminSectionToPath,
  evaluateAdminRouteAccess,
  isAdminRoutePath,
  isAdminUser,
  parseAdminSectionFromPath,
} from './utils/adminGuard';
import { parseSharedLayoutRoute } from './utils/layoutHelpers';

function WorkspaceRouter() {
  const { activeScreen } = usePlatform();

  switch (activeScreen) {
    case 'overview':
      return <OverviewScreen />;
    case 'charts':
      return <ChartWorkspace />;
    case 'markets':
      return <MarketsScreen />;
    case 'screener':
      return <ScreenerScreen />;
    case 'watchlists':
      return <WatchlistScreen />;
    case 'technical':
      return <TechnicalAnalysisScreen />;
    case 'alerts':
      return <AlertsScreen />;
    case 'news':
      return <NewsScreen />;
    case 'calendar':
      return <CalendarScreen />;
    case 'portfolio':
      return <PortfolioScreen />;
    case 'settings':
      return <SettingsScreen />;
    default:
      return <OverviewScreen />;
  }
}

function PlatformShell() {
  const {
    authReady,
    isAuthenticated,
    authUser,
    completeAuth,
    activeScreen,
    setActiveScreen,
    toasts,
    dismissToast,
  } = usePlatform();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [pathname, setPathname] = useState<string>(() => window.location.pathname);

  const navigatePath = useCallback((nextPath: string) => {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setPathname(nextPath);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setPathname(window.location.pathname);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Ensure /admin route does not linger after logout
  useEffect(() => {
    if (authReady && !isAuthenticated && isAdminRoutePath(pathname)) {
      window.history.replaceState({}, '', '/');
      setPathname('/');
    }
  }, [authReady, isAuthenticated, pathname]);

  const handleAuthenticated = useCallback(
    (auth: AuthResponse) => {
      completeAuth(auth);
      if (isAdminUser(auth.user)) {
        navigatePath('/admin');
      } else if (isAdminRoutePath(window.location.pathname)) {
        navigatePath('/');
      }
    },
    [completeAuth, navigatePath]
  );

  const sharedToken = parseSharedLayoutRoute(pathname);
  if (sharedToken) {
    return (
      <>
        <SharedLayoutView
          token={sharedToken}
          onExitToWorkspace={() => navigatePath('/')}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  if (!authReady) {
    return <KestrelLoader variant="fullscreen" label="Connecting to Kestrel backend..." />;
  }

  if (!isAuthenticated) {
    return <AuthGate onAuthenticated={handleAuthenticated} />;
  }

  const adminDecision = evaluateAdminRouteAccess(authUser, pathname);
  if (adminDecision === 'forbidden') {
    return (
      <>
        <AdminForbiddenView
          onReturnToWorkspace={() => {
            navigatePath('/');
            setActiveScreen('charts');
          }}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  if (adminDecision === 'allow') {
    const adminSection: AdminSection = parseAdminSectionFromPath(pathname);
    return (
      <>
        <AdminPortal
          section={adminSection}
          onSelectSection={(sec) => navigatePath(adminSectionToPath(sec))}
          onOpenTradingWorkspace={() => {
            navigatePath('/');
            setActiveScreen('charts');
          }}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] overflow-hidden">
      <TopNavBar
        onToggleMobileNav={() => setMobileNavOpen((o) => !o)}
        onOpenAdmin={isAdminUser(authUser) ? () => navigatePath('/admin') : undefined}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <LeftSidebar
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
          mobileOpen={mobileNavOpen}
          onCloseMobile={() => setMobileNavOpen(false)}
          onOpenDrawer={() => setMobileNavOpen(true)}
        />

        <main
          className={`flex-1 min-w-0 ${
            activeScreen === 'charts' ? 'overflow-hidden' : 'overflow-y-auto'
          }`}
        >
          <WorkspaceRouter />
        </main>
      </div>

      <GlobalSearchModal />
      <CreateAlertModal />
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

class PlatformErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Unexpected rendering error' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="h-screen w-screen flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-primary)] p-6">
          <div className="max-w-md w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 space-y-3">
            <h2 className="text-sm font-semibold">Something went wrong</h2>
            <p className="text-xs text-[var(--text-secondary)] font-mono break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-3 py-1.5 text-xs font-medium rounded bg-[#2962FF] text-white hover:bg-[#1E53E5] cursor-pointer"
            >
              Reload Workspace
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <PlatformErrorBoundary>
      <Profiler id="platform-provider" onRender={chartTelemetry.onPlatformProfilerRender}>
        <PlatformProvider>
          <PlatformShell />
        </PlatformProvider>
      </Profiler>
    </PlatformErrorBoundary>
  );
}
