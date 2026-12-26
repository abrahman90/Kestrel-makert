import React, { useMemo, useState } from 'react';
import {
  Bell,
  Briefcase,
  Calendar,
  ChevronDown,
  ChevronRight,
  Compass,
  Filter,
  HelpCircle,
  LayoutList,
  LogOut,
  Menu,
  Moon,
  Plus,
  Search,
  Settings,
  Shield,
  Sun,
  TrendingUp,
  Users,
} from 'lucide-react';
import { usePlatform } from '../../context/PlatformContext';
import { Instrument, NavSection } from '../../types/market';
import { formatPrice } from '../../utils/indicators';
import { InstrumentLogo } from '../ui/InstrumentLogo';
import { UserAvatar } from '../ui/UserAvatar';

export type MobileTabId = 'watchlist' | 'chart' | 'explore' | 'community' | 'menu';

export function screenToMobileTab(screen: NavSection, mobileMenuOpen: boolean): MobileTabId {
  if (mobileMenuOpen) return 'menu';
  switch (screen) {
    case 'watchlists':
      return 'watchlist';
    case 'charts':
      return 'chart';
    case 'markets':
    case 'screener':
    case 'calendar':
    case 'overview':
    case 'technical':
      return 'explore';
    case 'news':
      return 'community';
    case 'alerts':
    case 'portfolio':
    case 'settings':
      return 'menu';
    default:
      return 'chart';
  }
}

function renderMobilePrice(inst: Instrument) {
  if (typeof inst.price !== 'number' || !Number.isFinite(inst.price)) {
    return <span className="text-[12px] font-sans text-[#8A94A6]">No data</span>;
  }
  const formatted = formatPrice(inst.price, inst.decimals);
  // Render fractional 5th/3rd decimal pipet as superscript on Forex pairs (TradingView mobile style)
  if (inst.category === 'Forex' && (inst.decimals === 5 || inst.decimals === 3) && formatted.length > 2) {
    return (
      <>
        <span>{formatted.slice(0, -1)}</span>
        <sup className="text-[11px] font-semibold ml-[1px]">{formatted.slice(-1)}</sup>
      </>
    );
  }
  return <span>{formatted}</span>;
}

export function MobileWatchlistView({
  onSelectSymbolAndChart,
}: {
  onSelectSymbolAndChart: (symbol: string) => void;
}) {
  const {
    instruments,
    watchlists,
    activeWatchlistId,
    setActiveWatchlistId,
    selectedSymbol,
    setIsSearchModalOpen,
  } = usePlatform();
  const [sectionOpen, setSectionOpen] = useState(true);

  const activeWatchlist = useMemo(
    () => watchlists.find((w) => w.id === activeWatchlistId) ?? watchlists[0] ?? null,
    [watchlists, activeWatchlistId]
  );

  const displayInstruments = useMemo(() => {
    const bySym = new Map(instruments.map((i) => [i.symbol, i]));
    if (activeWatchlist && activeWatchlist.symbols.length > 0) {
      const matched = activeWatchlist.symbols
        .map((s) => bySym.get(s))
        .filter((i): i is Instrument => Boolean(i));
      if (matched.length > 0) return matched;
    }
    return instruments;
  }, [instruments, activeWatchlist]);

  return (
    <div className="sm:hidden h-full flex flex-col bg-[#0F1218] text-[#E2E6EE] overflow-hidden">
      {/* Top Header */}
      <div className="px-3 py-2.5 border-b border-[#262C38] bg-[#161A22] flex items-center justify-between gap-2 shrink-0">
        <div className="text-sm font-semibold tracking-tight text-[#E2E6EE]">
          Watchlist
        </div>

        <button
          type="button"
          aria-label="Search symbols"
          onClick={() => setIsSearchModalOpen(true)}
          className="w-8 h-8 rounded flex items-center justify-center text-[#8B93A3] hover:text-white hover:bg-[#1C212B] cursor-pointer"
        >
          <Search className="w-[18px] h-[18px]" />
        </button>
      </div>

      {/* Watchlist Pill Switcher */}
      <div className="px-4 pb-2.5 flex items-center gap-2 overflow-x-auto no-scrollbar shrink-0">
        {watchlists.length > 0 ? (
          watchlists.map((wl) => {
            const active = activeWatchlist?.id === wl.id;
            return (
              <button
                key={wl.id}
                type="button"
                onClick={() => setActiveWatchlistId(wl.id)}
                className={`h-8 px-3.5 rounded-lg text-sm font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#2A2E39] text-white'
                    : 'bg-[#131722] text-[#94A3B8]'
                }`}
              >
                {wl.name}
              </button>
            );
          })
        ) : (
          <span className="h-8 px-3.5 rounded-lg bg-[#2A2E39] text-white text-sm font-semibold inline-flex items-center">
            Watchlist
          </span>
        )}
      </div>

      {/* Section Header */}
      <button
        type="button"
        onClick={() => setSectionOpen((v) => !v)}
        className="px-4 py-2 flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-[#8A94A6] uppercase shrink-0 cursor-pointer"
      >
        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${sectionOpen ? '' : '-rotate-90'}`} />
        <span>SECTION 1 ({displayInstruments.length})</span>
      </button>

      {/* Scrollable Pair List */}
      <div className="flex-1 overflow-y-auto divide-y divide-[#151821]">
        {sectionOpen &&
          displayInstruments.map((inst) => {
            const hasQuote =
              typeof inst.change === 'number' &&
              Number.isFinite(inst.change) &&
              typeof inst.changePercent === 'number' &&
              Number.isFinite(inst.changePercent);
            const isPos = hasQuote && inst.changePercent >= 0;
            const isSelected = inst.symbol === selectedSymbol;
            const compactSym = inst.symbol.replace('/', '');
            return (
              <button
                key={inst.symbol}
                type="button"
                onClick={() => onSelectSymbolAndChart(inst.symbol)}
                className={`w-full px-4 py-3 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                  isSelected ? 'bg-[#161B26]' : 'active:bg-[#131722]'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <InstrumentLogo symbol={inst.symbol} category={inst.category} size={34} />
                  <div className="min-w-0 flex-1">
                    <div className="text-[15px] font-bold text-white leading-tight truncate">
                      {compactSym}
                    </div>
                    <div className="text-[12.5px] text-[#8A94A6] truncate mt-0.5">
                      {inst.name}
                    </div>
                  </div>
                </div>

                <div className="text-right shrink-0 font-mono tabular-nums">
                  <div className="text-[16px] font-semibold text-white leading-tight">
                    {renderMobilePrice(inst)}
                  </div>
                  <div
                    className={`text-[12.5px] font-medium mt-0.5 ${
                      !hasQuote ? 'text-[#8A94A6]' : isPos ? 'text-[#089981]' : 'text-[#F23645]'
                    }`}
                  >
                    {hasQuote ? (
                      <>
                        {inst.change >= 0 ? '+' : ''}
                        {inst.change.toFixed(inst.decimals)}{' '}
                        <span className="ml-1">
                          {isPos ? '+' : ''}
                          {inst.changePercent.toFixed(2)}%
                        </span>
                      </>
                    ) : (
                      '—'
                    )}
                  </div>
                </div>
              </button>
            );
          })}

        {/* + Add Symbol CTA */}
        <div className="py-5 flex justify-center">
          <button
            type="button"
            onClick={() => setIsSearchModalOpen(true)}
            className="inline-flex items-center gap-1.5 h-10 px-5 rounded-xl bg-[#222633] hover:bg-[#2C3142] text-sm font-semibold text-white cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add Symbol</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function MobileMenuView({
  onNavigate,
  onOpenAdmin,
}: {
  onNavigate: (screen: NavSection) => void;
  onOpenAdmin?: () => void;
}) {
  const {
    authUser,
    theme,
    toggleTheme,
    alerts,
    watchlists,
    holdings,
    unreadNotifications,
    logout,
  } = usePlatform();

  const planLabel = (authUser?.planTier || 'FREE').toUpperCase() === 'PRO' ? 'PRO' : 'BASIC';
  const activeAlertsCount = alerts.filter((a) => a.status === 'Active').length;

  return (
    <div className="sm:hidden h-full flex flex-col bg-[#0F1218] text-[#E2E6EE] overflow-y-auto px-3 pt-3 pb-6 space-y-3">
      {/* Top Icons Row (Notifications & Settings) */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          aria-label="Alerts and notifications"
          onClick={() => onNavigate('alerts')}
          className="relative w-9 h-9 rounded flex items-center justify-center text-[#E2E6EE] hover:bg-[#1C212B] cursor-pointer"
        >
          <Bell className="w-[18px] h-[18px]" />
          {unreadNotifications > 0 && (
            <span className="w-2 h-2 rounded-full bg-[#F23645] absolute top-2 right-2" />
          )}
        </button>

        <button
          type="button"
          aria-label="Account settings"
          onClick={() => onNavigate('settings')}
          className="w-9 h-9 rounded flex items-center justify-center text-[#E2E6EE] hover:bg-[#1C212B] cursor-pointer"
        >
          <Settings className="w-[18px] h-[18px]" />
        </button>
      </div>

      {/* User Profile Card */}
      <button
        type="button"
        onClick={() => onNavigate('settings')}
        className="w-full rounded-md bg-[#161A22] border border-[#262C38] p-3.5 text-left space-y-3 cursor-pointer"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <UserAvatar
              fullName={authUser?.fullName || authUser?.email || 'Trader'}
              email={authUser?.email}
              avatarUrl={authUser?.avatarUrl}
              size="md"
            />
            <div className="min-w-0">
              <div className="text-[15px] font-semibold text-[#E2E6EE] truncate">
                {authUser?.fullName || authUser?.email?.split('@')[0] || 'Trader'}
              </div>
              <span className="inline-block mt-1 px-1.5 py-0.5 rounded border border-[#323949] text-[10px] font-mono font-semibold tracking-wider text-[#8B93A3]">
                {planLabel}
              </span>
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-[#5C6475] shrink-0" />
        </div>

        <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#262C38]">
          <div>
            <div className="text-[15px] font-mono tabular-nums font-semibold text-[#E2E6EE]">
              {activeAlertsCount}
            </div>
            <div className="text-[11px] text-[#8B93A3]">Active Alerts</div>
          </div>
          <div>
            <div className="text-[15px] font-mono tabular-nums font-semibold text-[#E2E6EE]">
              {watchlists.length}
            </div>
            <div className="text-[11px] text-[#8B93A3]">Watchlists</div>
          </div>
          <div>
            <div className="text-[15px] font-mono tabular-nums font-semibold text-[#E2E6EE]">
              {holdings.length}
            </div>
            <div className="text-[11px] text-[#8B93A3]">Positions</div>
          </div>
        </div>
      </button>

      {/* 2-Column Workspace Shortcuts */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => onNavigate('portfolio')}
          className="rounded-md bg-[#161A22] border border-[#262C38] p-3 text-left space-y-1.5 active:bg-[#1C212B] cursor-pointer"
        >
          <div className="flex items-center justify-between text-[#8B93A3]">
            <Briefcase className="w-[18px] h-[18px]" />
            <ChevronRight className="w-4 h-4" />
          </div>
          <div className="text-[13.5px] font-semibold text-[#E2E6EE]">Portfolio</div>
          <div className="text-[11.5px] text-[#8B93A3] leading-snug">
            Cash, holdings &amp; P&amp;L
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('alerts')}
          className="rounded-md bg-[#161A22] border border-[#262C38] p-3 text-left space-y-1.5 active:bg-[#1C212B] cursor-pointer"
        >
          <div className="flex items-center justify-between text-[#8B93A3]">
            <Bell className="w-[18px] h-[18px]" />
            <ChevronRight className="w-4 h-4" />
          </div>
          <div className="text-[13.5px] font-semibold text-[#E2E6EE]">Price Alerts</div>
          <div className="text-[11.5px] text-[#8B93A3] leading-snug">
            Sound, email &amp; log
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('screener')}
          className="rounded-md bg-[#161A22] border border-[#262C38] p-3 text-left space-y-1.5 active:bg-[#1C212B] cursor-pointer"
        >
          <div className="flex items-center justify-between text-[#8B93A3]">
            <Filter className="w-[18px] h-[18px]" />
            <ChevronRight className="w-4 h-4" />
          </div>
          <div className="text-[13.5px] font-semibold text-[#E2E6EE]">Screener</div>
          <div className="text-[11.5px] text-[#8B93A3] leading-snug">
            FX, Crypto &amp; Stocks
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('calendar')}
          className="rounded-md bg-[#161A22] border border-[#262C38] p-3 text-left space-y-1.5 active:bg-[#1C212B] cursor-pointer"
        >
          <div className="flex items-center justify-between text-[#8B93A3]">
            <Calendar className="w-[18px] h-[18px]" />
            <ChevronRight className="w-4 h-4" />
          </div>
          <div className="text-[13.5px] font-semibold text-[#E2E6EE]">Calendar</div>
          <div className="text-[11.5px] text-[#8B93A3] leading-snug">
            Economic schedule
          </div>
        </button>
      </div>

      {/* Admin Portal Link (shown strictly for admins; zero promo banners) */}
      {onOpenAdmin && (
        <button
          type="button"
          onClick={onOpenAdmin}
          className="w-full rounded-md bg-[#161A22] border border-[#2962FF]/50 p-3 flex items-center justify-between text-left cursor-pointer"
        >
          <div>
            <div className="text-[13.5px] font-semibold text-[#E2E6EE] flex items-center gap-1.5">
              <Shield className="w-4 h-4 text-[#2962FF]" />
              <span>Admin Operations Portal</span>
            </div>
            <div className="text-[11.5px] text-[#8B93A3] mt-0.5">
              Chart metrics, feeds &amp; user management
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-[#8B93A3] shrink-0" />
        </button>
      )}

      {/* List Actions */}
      <div className="divide-y divide-[#1C202B] border-t border-[#1C202B]">
        <button
          type="button"
          onClick={toggleTheme}
          className="w-full py-3.5 flex items-center justify-between text-[15px] text-white cursor-pointer"
        >
          <span className="flex items-center gap-3">
            {theme === 'dark' ? (
              <Moon className="w-5 h-5 text-[#94A3B8]" />
            ) : (
              <Sun className="w-5 h-5 text-[#F0B90B]" />
            )}
            <span>Dark Theme</span>
          </span>
          <span
            className={`w-10 h-5 rounded-full relative transition-colors ${
              theme === 'dark' ? 'bg-[#2962FF]' : 'bg-[#334155]'
            }`}
          >
            <span
              className={`w-4 h-4 rounded-full bg-white absolute top-0.5 transition-transform ${
                theme === 'dark' ? 'translate-x-5' : 'translate-x-0.5'
              }`}
            />
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('settings')}
          className="w-full py-3.5 flex items-center justify-between text-[15px] text-white cursor-pointer"
        >
          <span className="flex items-center gap-3">
            <Settings className="w-5 h-5 text-[#94A3B8]" />
            <span>Settings &amp; Notifications</span>
          </span>
          <ChevronRight className="w-4 h-4 text-[#64748B]" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('technical')}
          className="w-full py-3.5 flex items-center justify-between text-[15px] text-white cursor-pointer"
        >
          <span className="flex items-center gap-3">
            <HelpCircle className="w-5 h-5 text-[#94A3B8]" />
            <span>Technical Analysis</span>
          </span>
          <ChevronRight className="w-4 h-4 text-[#64748B]" />
        </button>

        <button
          type="button"
          onClick={logout}
          className="w-full py-3.5 flex items-center gap-3 text-[15px] font-medium text-[#F23645] cursor-pointer"
        >
          <LogOut className="w-5 h-5" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );
}

export function MobileBottomNav({
  activeTab,
  unreadCount,
  onSelectTab,
}: {
  activeTab: MobileTabId;
  unreadCount: number;
  onSelectTab: (tab: MobileTabId) => void;
}) {
  const tabs: Array<{
    id: MobileTabId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'watchlist', label: 'Watchlist', icon: LayoutList },
    { id: 'chart', label: 'Chart', icon: TrendingUp },
    { id: 'explore', label: 'Explore', icon: Compass },
    { id: 'community', label: 'Community', icon: Users },
    { id: 'menu', label: 'Menu', icon: Menu },
  ];

  return (
    <nav
      aria-label="Mobile workspace navigation"
      className="sm:hidden shrink-0 h-[56px] bg-[#0B0E14] border-t border-[#1E222D] grid grid-cols-5 items-center select-none z-40 pb-[env(safe-area-inset-bottom)]"
    >
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const active = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            aria-current={active ? 'page' : undefined}
            onClick={() => onSelectTab(tab.id)}
            className={`h-full flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
              active ? 'text-white' : 'text-[#8A94A6] active:text-white'
            }`}
          >
            <span className="relative flex items-center justify-center">
              {tab.id === 'chart' ? (
                <span
                  className={`w-6 h-5 rounded-md border flex items-center justify-center ${
                    active
                      ? 'bg-white text-[#0B0E14] border-white'
                      : 'border-current text-current'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                </span>
              ) : (
                <Icon className="w-5 h-5" />
              )}
              {tab.id === 'menu' && unreadCount > 0 && (
                <span className="w-2 h-2 rounded-full bg-[#F23645] absolute -top-0.5 -right-1" />
              )}
            </span>
            <span className={`text-[10.5px] leading-tight ${active ? 'font-semibold' : 'font-medium'}`}>
              {tab.label}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
