/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router-dom';
import { AuthResponse } from './api/kestrelApi';
import { PlatformProvider, usePlatform } from './context/PlatformContext';
import { AuthProvider } from './context/AuthContext';
import { AuthGate } from './components/auth/AuthGate';
import { Layout } from './components/layout/Layout';
import { TopNavBar } from './components/layout/TopNavBar';
import { RightWorkspaceDock } from './components/layout/RightWorkspaceDock';
import {
  MobileBottomNav,
  MobileMenuView,
  MobileTabId,
  MobileWatchlistView,
  screenToMobileTab,
} from './components/layout/MobileWorkspaceShell';
import { CreateAlertModal, GlobalSearchModal } from './components/layout/GlobalModals';
import { ToastContainer } from './components/ui/DesignSystem';
import { KestrelLoader } from './components/ui/KestrelLoader';
import { captureFrontendError } from './utils/errorTracker';
import {
  AdminSection,
  adminSectionToPath,
  evaluateAdminRouteAccess,
  isAdminUser,
  parseAdminSectionFromPath,
} from './utils/adminGuard';

// Route & workspace code splitting: keeps the main entry chunk lean and cacheable
const AdminForbiddenView = lazy(() =>
  import('./components/admin/AdminForbiddenView').then((m) => ({ default: m.AdminForbiddenView }))
);
const AdminPortal = lazy(() =>
  import('./components/admin/AdminPortal').then((m) => ({ default: m.AdminPortal }))
);
const OverviewScreen = lazy(() =>
  import('./components/screens/OverviewScreen').then((m) => ({ default: m.OverviewScreen }))
);
const ChartWorkspace = lazy(() =>
  import('./components/charts/ChartWorkspace').then((m) => ({ default: m.ChartWorkspace }))
);
const SharedLayoutView = lazy(() =>
  import('./components/charts/SharedLayoutView').then((m) => ({ default: m.SharedLayoutView }))
);
const MarketsScreen = lazy(() =>
  import('./components/screens/MarketsScreen').then((m) => ({ default: m.MarketsScreen }))
);
const ScreenerScreen = lazy(() =>
  import('./components/screens/ScreenerScreen').then((m) => ({ default: m.ScreenerScreen }))
);
const WatchlistScreen = lazy(() =>
  import('./components/screens/WatchlistScreen').then((m) => ({ default: m.WatchlistScreen }))
);
const TechnicalAnalysisScreen = lazy(() =>
  import('./components/screens/TechnicalAnalysisScreen').then((m) => ({
    default: m.TechnicalAnalysisScreen,
  }))
);
const AlertsScreen = lazy(() =>
  import('./components/screens/AlertsScreen').then((m) => ({ default: m.AlertsScreen }))
);
const NewsScreen = lazy(() =>
  import('./components/screens/NewsScreen').then((m) => ({ default: m.NewsScreen }))
);
const CalendarScreen = lazy(() =>
  import('./components/screens/CalendarScreen').then((m) => ({ default: m.CalendarScreen }))
);
const PortfolioScreen = lazy(() =>
  import('./components/screens/PortfolioScreen').then((m) => ({ default: m.PortfolioScreen }))
);
const SettingsScreen = lazy(() =>
  import('./components/screens/SettingsScreen').then((m) => ({ default: m.SettingsScreen }))
);
const Landing = lazy(() => import('./pages/Landing').then((m) => ({ default: m.Landing })));
const Journal = lazy(() => import('./pages/Journal').then((m) => ({ default: m.Journal })));
const Calendar = lazy(() => import('./pages/Calendar').then((m) => ({ default: m.Calendar })));
const Affiliate = lazy(() => import('./pages/Affiliate').then((m) => ({ default: m.Affiliate })));
const Blog = lazy(() => import('./pages/Blog').then((m) => ({ default: m.Blog })));
const Contact = lazy(() => import('./pages/Contact').then((m) => ({ default: m.Contact })));

function WorkspaceRouter({
  chartRightPanelOpen,
  chartRightPanelTab,
  onRightPanelStateChange,
  onDrawingCountChange,
  onOpenAdmin,
}: {
  chartRightPanelOpen: boolean;
  chartRightPanelTab: 'market' | 'objects';
  onRightPanelStateChange: (open: boolean, tab: 'market' | 'objects') => void;
  onDrawingCountChange: (count: number) => void;
  onOpenAdmin?: () => void;
}) {
  const { activeScreen } = usePlatform();

  let screenEl: React.ReactNode;
  switch (activeScreen) {
    case 'overview':
      screenEl = <OverviewScreen />;
      break;
    case 'charts':
      screenEl = (
        <ChartWorkspace
          externalRightPanelOpen={chartRightPanelOpen}
          externalRightPanelTab={chartRightPanelTab}
          onRightPanelStateChange={onRightPanelStateChange}
          onDrawingCountChange={onDrawingCountChange}
          onOpenAdmin={onOpenAdmin}
        />
      );
      break;
    case 'markets':
      screenEl = <MarketsScreen />;
      break;
    case 'screener':
      screenEl = <ScreenerScreen />;
      break;
    case 'watchlists':
      screenEl = <WatchlistScreen />;
      break;
    case 'technical':
      screenEl = <TechnicalAnalysisScreen />;
      break;
    case 'alerts':
      screenEl = <AlertsScreen />;
      break;
    case 'news':
      screenEl = <NewsScreen />;
      break;
    case 'calendar':
      screenEl = <CalendarScreen />;
      break;
    case 'portfolio':
      screenEl = <PortfolioScreen />;
      break;
    case 'settings':
      screenEl = <SettingsScreen />;
      break;
    default:
      screenEl = (
        <ChartWorkspace
          externalRightPanelOpen={chartRightPanelOpen}
          externalRightPanelTab={chartRightPanelTab}
          onRightPanelStateChange={onRightPanelStateChange}
          onDrawingCountChange={onDrawingCountChange}
          onOpenAdmin={onOpenAdmin}
        />
      );
      break;
  }

  return (
    <Suspense fallback={<KestrelLoader variant="fullscreen" label="Loading workspace..." />}>
      {screenEl}
    </Suspense>
  );
}

function SharedLayoutRoute() {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const { toasts, dismissToast } = usePlatform();

  if (!token) {
    return <Navigate to="/" replace />;
  }

  return (
    <>
      <SharedLayoutView token={token} onExitToWorkspace={() => navigate('/chart')} />
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}

function AdminRoute() {
  const location = useLocation();
  const navigate = useNavigate();
  const { authReady, isAuthenticated, authUser, completeAuth, setActiveScreen, toasts, dismissToast } =
    usePlatform();

  const handleAuthenticated = useCallback(
    (auth: AuthResponse) => {
      completeAuth(auth);
      if (isAdminUser(auth.user)) {
        navigate('/admin', { replace: true });
      } else {
        navigate('/chart', { replace: true });
      }
    },
    [completeAuth, navigate]
  );

  if (!authReady) {
    return <KestrelLoader variant="fullscreen" label="Connecting to Kestrel backend..." />;
  }

  if (!isAuthenticated) {
    return <AuthGate onAuthenticated={handleAuthenticated} />;
  }

  const decision = evaluateAdminRouteAccess(authUser, location.pathname);
  if (decision === 'forbidden') {
    return (
      <>
        <AdminForbiddenView
          onReturnToWorkspace={() => {
            setActiveScreen('charts');
            navigate('/chart');
          }}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  const adminSection: AdminSection = parseAdminSectionFromPath(location.pathname);
  return (
    <>
      <AdminPortal
        section={adminSection}
        onSelectSection={(sec) => navigate(adminSectionToPath(sec))}
        onOpenTradingWorkspace={() => {
          setActiveScreen('charts');
          navigate('/chart');
        }}
      />
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}

function ChartWorkspaceRoute() {
  const navigate = useNavigate();
  const {
    authReady,
    isAuthenticated,
    authUser,
    completeAuth,
    activeScreen,
    setActiveScreen,
    setSelectedSymbol,
    unreadNotifications,
    toasts,
    dismissToast,
  } = usePlatform();
  const [chartRightPanelOpen, setChartRightPanelOpen] = useState(true);
  const [chartRightPanelTab, setChartRightPanelTab] = useState<'market' | 'objects'>('market');
  const [chartDrawingCount, setChartDrawingCount] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    setActiveScreen('charts');
  }, [setActiveScreen]);

  const handleRightPanelStateChange = useCallback(
    (open: boolean, tab: 'market' | 'objects') => {
      setChartRightPanelOpen(open);
      setChartRightPanelTab(tab);
    },
    []
  );

  const handleToggleChartRightPanel = useCallback(
    (tab: 'market' | 'objects') => {
      setChartRightPanelOpen((prevOpen) => {
        if (prevOpen && chartRightPanelTab === tab) {
          return false;
        }
        return true;
      });
      setChartRightPanelTab(tab);
    },
    [chartRightPanelTab]
  );

  const handleAuthenticated = useCallback(
    (auth: AuthResponse) => {
      completeAuth(auth);
      setActiveScreen('charts');
      navigate('/chart', { replace: true });
    },
    [completeAuth, navigate, setActiveScreen]
  );

  if (!authReady) {
    return <KestrelLoader variant="fullscreen" label="Connecting to Kestrel backend..." />;
  }

  if (!isAuthenticated) {
    return <AuthGate onAuthenticated={handleAuthenticated} />;
  }

  const openAdminHandler = isAdminUser(authUser) ? () => navigate('/admin') : undefined;
  const activeMobileTab = screenToMobileTab(activeScreen, mobileMenuOpen);

  const handleSelectMobileTab = (tab: MobileTabId) => {
    if (tab === 'menu') {
      setMobileMenuOpen(true);
      return;
    }
    setMobileMenuOpen(false);
    if (tab === 'watchlist') setActiveScreen('watchlists');
    else if (tab === 'chart') setActiveScreen('charts');
    else if (tab === 'explore') setActiveScreen('markets');
    else if (tab === 'community') setActiveScreen('news');
  };

  return (
    <div className="h-[100dvh] w-screen flex bg-[var(--bg-canvas)] text-[var(--text-primary)] overflow-hidden">
      {/* Main Workspace Column: Full-bleed TradingView Chart on mobile & desktop */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
        {activeScreen !== 'charts' && (
          <div className="hidden sm:block shrink-0">
            <TopNavBar onOpenAdmin={openAdminHandler} />
          </div>
        )}

        {/* Mobile-Only Native TradingView Watchlist & Menu Views */}
        {mobileMenuOpen ? (
          <div className="sm:hidden flex-1 min-h-0 overflow-hidden">
            <MobileMenuView
              onNavigate={(sec) => {
                setMobileMenuOpen(false);
                setActiveScreen(sec);
              }}
              onOpenAdmin={openAdminHandler}
            />
          </div>
        ) : activeScreen === 'watchlists' ? (
          <div className="sm:hidden flex-1 min-h-0 overflow-hidden">
            <MobileWatchlistView
              onSelectSymbolAndChart={(sym) => {
                setSelectedSymbol(sym);
                setActiveScreen('charts');
              }}
            />
          </div>
        ) : null}

        <main
          className={`flex-1 min-w-0 min-h-0 ${
            mobileMenuOpen || activeScreen === 'watchlists' ? 'hidden sm:block' : ''
          } ${activeScreen === 'charts' ? 'overflow-hidden' : 'overflow-y-auto'}`}
        >
          <WorkspaceRouter
            chartRightPanelOpen={chartRightPanelOpen}
            chartRightPanelTab={chartRightPanelTab}
            onRightPanelStateChange={handleRightPanelStateChange}
            onDrawingCountChange={setChartDrawingCount}
            onOpenAdmin={openAdminHandler}
          />
        </main>

        {/* TradingView-style 5-Tab Bottom Navigation Bar on Smartphones */}
        <MobileBottomNav
          activeTab={activeMobileTab}
          unreadCount={unreadNotifications}
          onSelectTab={handleSelectMobileTab}
        />
      </div>

      {/* TradingView-style Far-Right Vertical Icon Dock + Products Menu + Tool Drawers (Desktop/Tablet) */}
      <RightWorkspaceDock
        chartRightPanelOpen={chartRightPanelOpen}
        chartRightPanelTab={chartRightPanelTab}
        chartDrawingCount={chartDrawingCount}
        onToggleChartRightPanel={handleToggleChartRightPanel}
        onOpenAdmin={openAdminHandler}
      />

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

  componentDidCatch(error: Error) {
    captureFrontendError(error, 'error_boundary');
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
      <BrowserRouter>
        <PlatformProvider>
          <AuthProvider>
            <Suspense fallback={<KestrelLoader variant="fullscreen" label="Loading Kestrel..." />}>
              <Routes>
                {/* Public marketing & content routes sharing <Header /> and <Footer /> */}
                <Route element={<Layout />}>
                  <Route path="/" element={<Landing />} />
                  <Route path="/journal" element={<Journal />} />
                  <Route path="/calendar" element={<Calendar />} />
                  <Route path="/affiliate" element={<Affiliate />} />
                  <Route path="/blog" element={<Blog />} />
                  <Route path="/contact" element={<Contact />} />
                </Route>

                {/* Existing trading workspace, admin portal, and shared snapshot routes */}
                <Route path="/chart" element={<ChartWorkspaceRoute />} />
                <Route path="/admin/*" element={<AdminRoute />} />
                <Route path="/shared/:token" element={<SharedLayoutRoute />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </AuthProvider>
        </PlatformProvider>
      </BrowserRouter>
    </PlatformErrorBoundary>
  );
}
