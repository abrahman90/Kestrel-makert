import React from 'react';
import {
  Activity,
  BarChart3,
  BellRing,
  Briefcase,
  Calendar,
  CandlestickChart,
  ChevronLeft,
  ChevronRight,
  Filter,
  Globe2,
  LayoutDashboard,
  Newspaper,
  Settings,
  Star,
  X,
} from 'lucide-react';
import { usePlatform } from '../../context/PlatformContext';
import { NavSection } from '../../types/market';

interface NavItem {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'charts', label: 'Advanced Charts', icon: CandlestickChart },
  { id: 'markets', label: 'Markets', icon: Globe2 },
  { id: 'screener', label: 'Market Screener', icon: Filter },
  { id: 'watchlists', label: 'Watchlists', icon: Star },
  { id: 'technical', label: 'Technical Analysis', icon: Activity },
  { id: 'alerts', label: 'Price Alerts', icon: BellRing },
  { id: 'news', label: 'Market News', icon: Newspaper },
  { id: 'calendar', label: 'Economic Calendar', icon: Calendar },
  { id: 'portfolio', label: 'Portfolio', icon: Briefcase },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function LeftSidebar({
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  onOpenDrawer,
}: {
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onOpenDrawer?: () => void;
}) {
  const { activeScreen, setActiveScreen, alerts } = usePlatform();
  const activeAlertCount = alerts.filter((a) => a.status === 'Active').length;

  // On the Chart Workspace, always collapse the desktop navigation rail into a sleek
  // 50px icon-only vertical strip to maximize chart canvas width (TradingView style).
  // The full drawer stays one click away via the top-left Menu button or expand arrow.
  const isChartWorkspace = activeScreen === 'charts';
  const effectiveCompact = isChartWorkspace || collapsed;

  const handleSelect = (id: NavSection) => {
    setActiveScreen(id);
    onCloseMobile();
  };

  const navContent = (isCompact: boolean, inDrawer = false) => (
    <div className="flex flex-col h-full bg-[var(--bg-surface)] border-r border-[var(--border-subtle)] select-none">
      <div
        className={`flex-1 py-2 space-y-0.5 ${
          isCompact ? 'px-1 overflow-visible' : 'px-1.5 overflow-y-auto'
        }`}
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeScreen === item.id;
          return (
            <div key={item.id} className="relative group/nav">
              <button
                type="button"
                onClick={() => handleSelect(item.id)}
                aria-label={item.label}
                aria-current={active ? 'page' : undefined}
                title={isCompact ? item.label : undefined}
                className={`relative w-full flex items-center gap-2.5 rounded transition-colors cursor-pointer whitespace-nowrap ${
                  isCompact ? 'h-9 justify-center px-0' : 'px-2.5 py-2 text-xs font-medium'
                } ${
                  active
                    ? 'bg-[#2962FF]/14 text-[#2962FF]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
                }`}
              >
                {active && isCompact && (
                  <span
                    className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded-r bg-[#2962FF]"
                    aria-hidden="true"
                  />
                )}
                <Icon className="w-[18px] h-[18px] shrink-0" />
                {!isCompact && (
                  <span className="flex-1 text-left truncate">{item.label}</span>
                )}
                {!isCompact && item.id === 'alerts' && activeAlertCount > 0 && (
                  <span className="font-mono tabular-nums text-[11px] text-[var(--text-muted)]">
                    {activeAlertCount}
                  </span>
                )}
                {isCompact && item.id === 'alerts' && activeAlertCount > 0 && (
                  <span className="absolute top-1 right-1 min-w-[13px] h-[13px] px-0.5 flex items-center justify-center rounded-full bg-[#2962FF] text-[8px] font-mono font-bold text-white leading-none">
                    {activeAlertCount > 9 ? '9+' : activeAlertCount}
                  </span>
                )}
              </button>

              {/* Crisp TradingView-style floating tooltip for compact icon rail */}
              {isCompact && (
                <div
                  role="tooltip"
                  className="pointer-events-none opacity-0 group-hover/nav:opacity-100 group-focus-within/nav:opacity-100 transition-opacity duration-100 absolute left-[calc(100%+8px)] top-1/2 -translate-y-1/2 z-50 px-2.5 py-1 rounded bg-[#1E222D] text-[#F1F5F9] border border-[#363A45] shadow-xl text-[11px] font-medium whitespace-nowrap flex items-center gap-1.5"
                >
                  <span>{item.label}</span>
                  {item.id === 'alerts' && activeAlertCount > 0 && (
                    <span className="px-1 py-0.2 rounded bg-[#2962FF]/25 text-[#93C5FD] font-mono text-[10px]">
                      {activeAlertCount}
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Desktop Collapse / Drawer Trigger */}
      {!inDrawer && (
        <div className="hidden lg:flex items-center justify-between p-1.5 border-t border-[var(--border-subtle)]">
          {!isCompact && (
            <div className="flex items-center gap-1.5 px-1.5 text-[11px] text-[var(--text-muted)] truncate">
              <BarChart3 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Multi-Market Feed</span>
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              if (isChartWorkspace && onOpenDrawer) {
                onOpenDrawer();
              } else {
                onToggleCollapse();
              }
            }}
            title={
              isChartWorkspace
                ? 'Open full navigation drawer'
                : isCompact
                ? 'Expand sidebar'
                : 'Collapse sidebar'
            }
            aria-label={
              isChartWorkspace
                ? 'Open navigation drawer'
                : isCompact
                ? 'Expand sidebar'
                : 'Collapse sidebar'
            }
            className={`p-1.5 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer ${
              isCompact ? 'mx-auto' : ''
            }`}
          >
            {isCompact ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>
      )}
    </div>
  );

  return (
    <>
      {/* Desktop Navigation Rail: 50px icon strip on Charts, expandable 208px on other screens */}
      <aside
        aria-label="Primary navigation"
        className={`hidden lg:block shrink-0 transition-[width] duration-150 z-40 ${
          effectiveCompact ? 'w-[50px]' : 'w-52'
        }`}
      >
        {navContent(effectiveCompact, false)}
      </aside>

      {/* Slide-Over Full Navigation Drawer (Mobile/Tablet AND Desktop in Chart Workspace) */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/55 backdrop-blur-[1px]"
            onClick={onCloseMobile}
          />
          <aside className="relative w-64 max-w-[80vw] h-full z-10 flex flex-col bg-[var(--bg-surface)] shadow-2xl">
            <div className="h-12 px-4 flex items-center justify-between border-b border-[var(--border-subtle)]">
              <span className="text-sm font-bold text-[var(--text-primary)]">
                Kestrel Navigation
              </span>
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Close navigation menu"
                className="p-1 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-hidden">{navContent(false, true)}</div>
          </aside>
        </div>
      )}
    </>
  );
}
