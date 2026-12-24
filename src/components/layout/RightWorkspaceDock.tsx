import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlarmClock,
  Bell,
  Briefcase,
  Calendar,
  CandlestickChart,
  ExternalLink,
  Eye,
  EyeOff,
  Filter,
  Globe2,
  Grip,
  HelpCircle,
  Keyboard,
  Layers,
  LayoutDashboard,
  LayoutList,
  MessageSquare,
  Newspaper,
  Play,
  Plus,
  Rss,
  Send,
  Settings,
  Shield,
  Star,
  Terminal,
  Trash2,
  TrendingDown,
  TrendingUp,
  VolumeX,
  X,
} from 'lucide-react';
import { usePlatform } from '../../context/PlatformContext';
import { NavSection, Timeframe } from '../../types/market';
import { isAdminUser } from '../../utils/adminGuard';
import { evaluatePineScript, parsePineHeader } from '../../utils/pineScriptEngine';
import { InstrumentLogo } from '../ui/InstrumentLogo';

export type RightDockDrawerId = 'pine' | 'community' | 'notifications' | 'chats' | 'help' | null;

type ProductActionId =
  | NavSection
  | 'pine'
  | 'community'
  | 'notifications'
  | 'chats'
  | 'admin';

interface ProductCatalogItem {
  id: ProductActionId;
  label: string;
  subtitle?: string;
  section: 'PRODUCTS' | 'SOCIAL';
  icon: React.ComponentType<{ className?: string }>;
  pinnable?: boolean;
}

const PINNED_STORAGE_KEY = 'kestrel_right_dock_pinned_v1';

const DEFAULT_PINNED_IDS: ProductActionId[] = [
  'screener',
  'pine',
  'calendar',
  'community',
  'notifications',
  'chats',
];

function PineScriptIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M12 3.5L4.5 18.5h15L12 3.5z" />
      <path d="M8.8 14.5l3.2-3 3.2 3" />
    </svg>
  );
}

function ScreenerRadarIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <path d="M12 12l5.2-5.2" />
    </svg>
  );
}

const PRODUCT_CATALOG: ProductCatalogItem[] = [
  { id: 'charts', label: 'Charts', subtitle: 'Live workspace', section: 'PRODUCTS', icon: CandlestickChart, pinnable: true },
  { id: 'overview', label: 'Overview', subtitle: 'Market dashboard', section: 'PRODUCTS', icon: LayoutDashboard, pinnable: true },
  { id: 'markets', label: 'All Markets', subtitle: 'FX, Crypto, Equities', section: 'PRODUCTS', icon: Globe2, pinnable: true },
  { id: 'screener', label: 'Screeners', subtitle: 'Filter & scan pairs', section: 'PRODUCTS', icon: ScreenerRadarIcon, pinnable: true },
  { id: 'watchlists', label: 'Watchlists', subtitle: 'Manage lists', section: 'PRODUCTS', icon: Filter, pinnable: true },
  { id: 'pine', label: 'Pine Editor', subtitle: 'Indicators & scripts', section: 'PRODUCTS', icon: PineScriptIcon, pinnable: true },
  { id: 'calendar', label: 'Calendars', subtitle: 'Economic releases', section: 'PRODUCTS', icon: Calendar, pinnable: true },
  { id: 'news', label: 'News Flow', subtitle: 'Live macro headlines', section: 'PRODUCTS', icon: Newspaper, pinnable: true },
  { id: 'alerts', label: 'Price Alerts', subtitle: 'Active triggers', section: 'PRODUCTS', icon: AlarmClock, pinnable: true },
  { id: 'portfolio', label: 'Portfolio', subtitle: 'Positions & P&L', section: 'PRODUCTS', icon: Briefcase, pinnable: true },
  { id: 'technical', label: 'Technical Analysis', subtitle: 'Signals & gauges', section: 'PRODUCTS', icon: Activity, pinnable: true },
  { id: 'settings', label: 'Settings', subtitle: 'Sound, email & profile', section: 'PRODUCTS', icon: Settings, pinnable: true },
  // SOCIAL section (matches TradingView Products menu)
  { id: 'community', label: 'Community', subtitle: 'Ideas & trade setups', section: 'SOCIAL', icon: Rss, pinnable: true },
  { id: 'notifications', label: 'Notifications', subtitle: 'Alerts & deliveries', section: 'SOCIAL', icon: Bell, pinnable: true },
  { id: 'chats', label: 'Chats', subtitle: "People's charts", section: 'SOCIAL', icon: MessageSquare, pinnable: true },
];

const PINE_TEMPLATES: { id: string; name: string; code: string }[] = [
  {
    id: 'sessions',
    name: 'Sessions [NY / London / Tokyo / Sydney]',
    code: `//@version=6\nindicator("Sessions [LuxAlgo]", "LuxAlgo - Sessions", overlay = true)\nbool showSessionAInput = input.bool(true, "Enable")\nstring sessionANameInput = input.string("New York", "Name")\nstring sessionATimeInput = input.session("1300-2200", "Hours")\nbool sessionARangeInput = input.bool(true, "Range")\ncolor sessionAColorInput = input.color(#ff5d00, "New York")\n\nbool showSessionBInput = input.bool(true, "Enable")\nstring sessionBNameInput = input.string("London", "Name")\nstring sessionBTimeInput = input.session("0700-1600", "Hours")\nbool sessionBRangeInput = input.bool(true, "Range")\ncolor sessionBColorInput = input.color(#2157f3, "London")\n\nbool showSessionCInput = input.bool(true, "Enable")\nstring sessionCNameInput = input.string("Tokyo", "Name")\nstring sessionCTimeInput = input.session("0000-0900", "Hours")\nbool sessionCRangeInput = input.bool(true, "Range")\ncolor sessionCColorInput = input.color(#e91e63, "Tokyo")\n\nbool showSessionDInput = input.bool(true, "Enable")\nstring sessionDNameInput = input.string("Sydney", "Name")\nstring sessionDTimeInput = input.session("2100-0600", "Hours")\nbool sessionDRangeInput = input.bool(true, "Range")\ncolor sessionDColorInput = input.color(#ffeb3b, "Sydney")\n\nint rangeTransparencyInput = input.int(90, "Range Area Transparency")\nbool showRangeOutlineInput = input.bool(true, "Range Outline")\nbool showRangeLabelInput = input.bool(true, "Range Label")\nbool showDayDividerInput = input.bool(true, "Show Daily Divider")\nbool dashboardInput = input.bool(false, "Dashboard")`,
  },
  {
    id: 'ema-cross',
    name: 'EMA 20 / 50 Trend Cross',
    code: `//@version=5\nindicator("Kestrel EMA 20/50 Cross", overlay=true)\nfastLen = input.int(20, "Fast EMA")\nslowLen = input.int(50, "Slow EMA")\nfast = ta.ema(close, fastLen)\nslow = ta.ema(close, slowLen)\nplot(fast, color=color.new(#2962FF, 0), linewidth=2)\nplot(slow, color=color.new(#F59E0B, 0), linewidth=2)\nalertcondition(ta.crossover(fast, slow), "Bullish EMA Cross")`,
  },
  {
    id: 'session-hl',
    name: 'Session High / Low Sweep',
    code: `//@version=5\nindicator("Kestrel Session High/Low", overlay=true)\nh = ta.highest(high, 24)\nl = ta.lowest(low, 24)\nplot(h, "Session High", color=#089981, style=plot.style_stepline)\nplot(l, "Session Low", color=#F23645, style=plot.style_stepline)`,
  },
];

interface CommunityIdea {
  id: string;
  author: string;
  symbol: string;
  timeframe: Timeframe;
  bias: 'Long' | 'Short' | 'Neutral';
  title: string;
  note: string;
  postedAt: string;
  likes: number;
}

const INITIAL_COMMUNITY_IDEAS: CommunityIdea[] = [
  {
    id: 'idea-1',
    author: 'Elena M.',
    symbol: 'EUR/USD',
    timeframe: '15m',
    bias: 'Long',
    title: 'London session sweep into 1.0740 demand',
    note: 'Watching for 15m structure shift above London open before targeting prior day high.',
    postedAt: '12m ago',
    likes: 34,
  },
  {
    id: 'idea-2',
    author: 'Kenji T.',
    symbol: 'GBP/JPY',
    timeframe: '1h',
    bias: 'Short',
    title: 'Supply reaction below 208.50 psychological handle',
    note: 'Bearish engulfing on 1h after BoE rate commentary. Invalidated above 209.20.',
    postedAt: '38m ago',
    likes: 27,
  },
  {
    id: 'idea-3',
    author: 'Marcus V.',
    symbol: 'BTC/USD',
    timeframe: '4h',
    bias: 'Long',
    title: '4h range reclaim with rising spot volume',
    note: 'Higher lows holding cleanly on 4h EMA 20. Watching continuation into range highs.',
    postedAt: '1h ago',
    likes: 51,
  },
  {
    id: 'idea-4',
    author: 'Amina K.',
    symbol: 'XAU/USD',
    timeframe: '15m',
    bias: 'Neutral',
    title: 'Pre-CPI tight compression on Gold',
    note: 'Waiting for US CPI release spike to settle before trading the retest.',
    postedAt: '2h ago',
    likes: 19,
  },
];

interface ChatChartPost {
  id: string;
  user: string;
  symbol: string;
  timeframe: Timeframe;
  message: string;
  time: string;
  bias: 'Bullish' | 'Bearish' | 'Watch';
}

const INITIAL_CHAT_POSTS: ChatChartPost[] = [
  {
    id: 'chat-1',
    user: 'DicksonFX',
    symbol: 'EUR/CAD',
    timeframe: '15m',
    message: 'Clean break of structure on EUR/CAD 15m — watching the 1.5490 pullback zone.',
    time: '08:14',
    bias: 'Bearish',
  },
  {
    id: 'chat-2',
    user: 'SoraTrades',
    symbol: 'GBP/USD',
    timeframe: '1h',
    message: 'Pound holding NY session support nicely ahead of UK macro prints.',
    time: '08:05',
    bias: 'Bullish',
  },
  {
    id: 'chat-3',
    user: 'QuantDesk',
    symbol: 'USD/ZAR',
    timeframe: '4h',
    message: 'Sharing my 4h channel setup on USD/ZAR — volatility expanding into US open.',
    time: '07:49',
    bias: 'Watch',
  },
];

function loadPinnedIds(): ProductActionId[] {
  try {
    const raw = window.localStorage.getItem(PINNED_STORAGE_KEY);
    if (!raw) return DEFAULT_PINNED_IDS;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter((x): x is ProductActionId => typeof x === 'string');
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_PINNED_IDS;
}

export interface RightWorkspaceDockProps {
  chartRightPanelOpen: boolean;
  chartRightPanelTab: 'market' | 'objects';
  chartDrawingCount: number;
  onToggleChartRightPanel: (tab: 'market' | 'objects') => void;
  onOpenAdmin?: () => void;
}

export function RightWorkspaceDock({
  chartRightPanelOpen,
  chartRightPanelTab,
  chartDrawingCount,
  onToggleChartRightPanel,
  onOpenAdmin,
}: RightWorkspaceDockProps) {
  const {
    authUser,
    activeScreen,
    setActiveScreen,
    selectedSymbol,
    timeframe,
    setTimeframe,
    openChart,
    alerts,
    openCreateAlertModal,
    unreadNotifications,
    notifications,
    refreshNotifications,
    markNotificationsRead,
    audioUnlockState,
    unlockAlertAudio,
    settings,
    pushToast,
    pineScripts,
    upsertPineScript,
    togglePineScriptVisibility,
    removePineScript,
    pineEditorRequest,
  } = usePlatform();

  const [pinnedIds, setPinnedIds] = useState<ProductActionId[]>(loadPinnedIds);
  const [productsOpen, setProductsOpen] = useState(false);
  const [activeDrawer, setActiveDrawer] = useState<RightDockDrawerId>(null);

  // Pine Editor state
  const [selectedTemplateId, setSelectedTemplateId] = useState(PINE_TEMPLATES[0].id);
  const [pineCode, setPineCode] = useState(PINE_TEMPLATES[0].code);
  const [pineLog, setPineLog] = useState<string[]>([
    'Kestrel Pine Compiler v6 ready. Select a template or paste Pine Script below.',
  ]);

  // Open Pine Editor pre-loaded when user clicks "{}" Source code on any chart indicator legend
  const lastHandledPineReqRef = useRef<number>(0);
  useEffect(() => {
    if (!pineEditorRequest || pineEditorRequest.seq === lastHandledPineReqRef.current) return;
    lastHandledPineReqRef.current = pineEditorRequest.seq;
    const target = pineScripts.find((s) => s.id === pineEditorRequest.scriptId);
    if (target) {
      setPineCode(target.code);
      setActiveDrawer('pine');
    }
  }, [pineEditorRequest, pineScripts]);

  // Community & Chats interactive state
  const [ideas, setIdeas] = useState<CommunityIdea[]>(INITIAL_COMMUNITY_IDEAS);
  const [ideaDraftTitle, setIdeaDraftTitle] = useState('');
  const [ideaDraftBias, setIdeaDraftBias] = useState<'Long' | 'Short' | 'Neutral'>('Long');
  const [chatPosts, setChatPosts] = useState<ChatChartPost[]>(INITIAL_CHAT_POSTS);
  const [chatDraft, setChatDraft] = useState('');

  const productsPopoverRef = useRef<HTMLDivElement>(null);
  const productsBtnRef = useRef<HTMLButtonElement>(null);

  const activeAlertCount = useMemo(
    () => alerts.filter((a) => a.status === 'Active').length,
    [alerts]
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(PINNED_STORAGE_KEY, JSON.stringify(pinnedIds));
    } catch {
      // ignore storage errors
    }
  }, [pinnedIds]);

  useEffect(() => {
    if (!productsOpen) return;
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        productsPopoverRef.current &&
        !productsPopoverRef.current.contains(target) &&
        productsBtnRef.current &&
        !productsBtnRef.current.contains(target)
      ) {
        setProductsOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setProductsOpen(false);
    };
    document.addEventListener('mousedown', onDocDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [productsOpen]);

  const togglePin = (id: ProductActionId, e: React.MouseEvent) => {
    e.stopPropagation();
    setPinnedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const triggerProductAction = (id: ProductActionId) => {
    setProductsOpen(false);
    if (id === 'admin') {
      onOpenAdmin?.();
      return;
    }
    if (id === 'pine' || id === 'community' || id === 'notifications' || id === 'chats') {
      setActiveDrawer((cur) => {
        const next = cur === id ? null : id;
        if (next === 'notifications') {
          void refreshNotifications();
          markNotificationsRead();
        }
        return next;
      });
      return;
    }
    setActiveDrawer(null);
    setActiveScreen(id);
  };

  const isProductActive = (id: ProductActionId): boolean => {
    if (id === 'pine' || id === 'community' || id === 'notifications' || id === 'chats') {
      return activeDrawer === id;
    }
    if (id === 'admin') return false;
    return activeScreen === id && activeDrawer === null;
  };

  const pinnedCatalogItems = useMemo(() => {
    const byId = new Map(PRODUCT_CATALOG.map((item) => [item.id, item]));
    return pinnedIds
      .map((id) => byId.get(id))
      .filter((item): item is ProductCatalogItem => Boolean(item));
  }, [pinnedIds]);

  const productsGroup = useMemo(
    () => PRODUCT_CATALOG.filter((item) => item.section === 'PRODUCTS'),
    []
  );
  const socialGroup = useMemo(
    () => PRODUCT_CATALOG.filter((item) => item.section === 'SOCIAL'),
    []
  );

  const handleRunPineScript = () => {
    const header = parsePineHeader(pineCode);
    const check = evaluatePineScript(pineCode, [], 'UTC');
    const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    if (!check.ok) {
      setPineLog((prev) => [`[${stamp}] Error: ${check.error || 'Invalid script'}`, ...prev.slice(0, 7)]);
      pushToast({
        title: 'Pine Script error',
        description: check.error || 'Could not compile script.',
        variant: 'error',
      });
      return;
    }

    upsertPineScript({
      name: header.title,
      shortTitle: header.shortTitle,
      code: pineCode,
      overlay: header.overlay,
      visible: true,
    });
    if (activeScreen !== 'charts') {
      setActiveScreen('charts');
    }

    setPineLog((prev) => [
      `[${stamp}] Added "${header.title}" (${pineCode.split('\n').length} lines) to ${selectedSymbol} ${timeframe} chart.`,
      ...prev.slice(0, 7),
    ]);
    pushToast({
      title: 'Added to chart',
      description: `"${header.shortTitle}" is now live on ${selectedSymbol} (${timeframe}).`,
      variant: 'success',
    });
  };

  const handlePublishIdea = (e: React.FormEvent) => {
    e.preventDefault();
    const title = ideaDraftTitle.trim();
    if (!title) return;
    const author = settings.fullName || authUser?.fullName || 'Kestrel Trader';
    setIdeas((prev) => [
      {
        id: `idea-${Date.now()}`,
        author,
        symbol: selectedSymbol,
        timeframe,
        bias: ideaDraftBias,
        title,
        note: `Published live from ${selectedSymbol} ${timeframe} chart.`,
        postedAt: 'Just now',
        likes: 1,
      },
      ...prev,
    ]);
    setIdeaDraftTitle('');
    pushToast({ title: 'Idea published to Community', description: `${selectedSymbol} · ${title}`, variant: 'success' });
  };

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    const msg = chatDraft.trim();
    if (!msg) return;
    const user = settings.fullName || authUser?.fullName || 'Kestrel Trader';
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setChatPosts((prev) => [
      {
        id: `chat-${Date.now()}`,
        user,
        symbol: selectedSymbol,
        timeframe,
        message: msg,
        time,
        bias: 'Watch',
      },
      ...prev,
    ]);
    setChatDraft('');
  };

  const railBtnClass = (active: boolean) =>
    `relative w-9 h-9 rounded-md flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
      active
        ? 'bg-[#2962FF]/20 text-[#60A5FA] dark:text-[#60A5FA] ring-1 ring-[#2962FF]/45'
        : 'text-[#1E293B] dark:text-[#D1D4DC] hover:text-black dark:hover:text-white hover:bg-black/8 dark:hover:bg-white/10'
    }`;

  return (
    <div className="hidden sm:flex relative shrink-0 h-full z-40">
      {/* SLIDE-OVER UTILITY DRAWER (Pine Editor / Community / Notifications / Chats / Help) */}
      {activeDrawer && (
        <aside
          aria-label="Workspace tool panel"
          className="w-[330px] max-w-[85vw] h-full flex flex-col bg-[var(--bg-surface)] border-l border-[var(--border-subtle)] shadow-2xl overflow-hidden"
        >
          {/* Drawer Header */}
          <div className="h-11 shrink-0 px-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 bg-[var(--bg-canvas)]/70">
            <div className="flex items-center gap-2 min-w-0">
              {activeDrawer === 'pine' && <PineScriptIcon className="w-4 h-4 text-[#2962FF] shrink-0" />}
              {activeDrawer === 'community' && <Rss className="w-4 h-4 text-[#2962FF] shrink-0" />}
              {activeDrawer === 'notifications' && <Bell className="w-4 h-4 text-[#2962FF] shrink-0" />}
              {activeDrawer === 'chats' && <MessageSquare className="w-4 h-4 text-[#2962FF] shrink-0" />}
              {activeDrawer === 'help' && <HelpCircle className="w-4 h-4 text-[#2962FF] shrink-0" />}
              <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                {activeDrawer === 'pine' && 'Pine Editor'}
                {activeDrawer === 'community' && 'Community Ideas'}
                {activeDrawer === 'notifications' && 'Notifications'}
                {activeDrawer === 'chats' && "Chats & People's Charts"}
                {activeDrawer === 'help' && 'Help & Shortcuts'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setActiveDrawer(null)}
              aria-label="Close panel"
              className="p-1 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* PINE EDITOR DRAWER */}
          {activeDrawer === 'pine' && (
            <div className="flex-1 min-h-0 flex flex-col p-3 gap-2.5 overflow-hidden">
              <div className="flex items-center justify-between gap-2">
                <select
                  aria-label="Pine script template"
                  value={selectedTemplateId}
                  onChange={(e) => {
                    const tpl = PINE_TEMPLATES.find((t) => t.id === e.target.value);
                    if (tpl) {
                      setSelectedTemplateId(tpl.id);
                      setPineCode(tpl.code);
                    }
                  }}
                  className="flex-1 h-8 px-2 text-xs rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[#2962FF] cursor-pointer"
                >
                  {PINE_TEMPLATES.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleRunPineScript}
                  className="h-8 px-2.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Add to Chart</span>
                </button>
              </div>

              <textarea
                value={pineCode}
                onChange={(e) => setPineCode(e.target.value)}
                spellCheck={false}
                aria-label="Pine script source code"
                className="flex-1 min-h-[160px] w-full p-2.5 rounded bg-[#0E1117] text-[#E2E8F0] border border-[#2A2E39] font-mono text-[11px] leading-relaxed resize-none focus:outline-none focus:border-[#2962FF]"
              />

              {/* Active Scripts Currently Rendered on the Chart */}
              {pineScripts.length > 0 && (
                <div className="rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] p-2 space-y-1 max-h-32 overflow-y-auto">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Active on Chart ({pineScripts.length})
                  </div>
                  {pineScripts.map((ps) => (
                    <div
                      key={ps.id}
                      className="flex items-center justify-between gap-1.5 px-1.5 py-1 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px]"
                    >
                      <button
                        type="button"
                        onClick={() => setPineCode(ps.code)}
                        className="flex-1 text-left truncate font-medium text-[var(--text-primary)] hover:text-[#60A5FA] cursor-pointer"
                      >
                        {ps.shortTitle}
                      </button>
                      <button
                        type="button"
                        aria-label={ps.visible ? `Hide ${ps.shortTitle}` : `Show ${ps.shortTitle}`}
                        onClick={() => togglePineScriptVisibility(ps.id)}
                        className="p-1 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
                      >
                        {ps.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${ps.shortTitle}`}
                        onClick={() => removePineScript(ps.id)}
                        className="p-1 rounded text-[var(--text-secondary)] hover:text-[#F23645] hover:bg-[#F23645]/10 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] p-2 space-y-1 max-h-28 overflow-y-auto">
                <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <Terminal className="w-3 h-3" />
                  <span>Console</span>
                </div>
                {pineLog.map((line, i) => (
                  <p key={i} className="text-[10.5px] font-mono text-[var(--text-secondary)] leading-snug">
                    {line}
                  </p>
                ))}
              </div>
            </div>
          )}

          {/* COMMUNITY IDEAS DRAWER */}
          {activeDrawer === 'community' && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <form
                onSubmit={handlePublishIdea}
                className="p-3 border-b border-[var(--border-subtle)] space-y-2 bg-[var(--bg-canvas)]/40"
              >
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                    <TrendingUp className="w-3.5 h-3.5 text-[#2962FF]" />
                    Share idea on {selectedSymbol} ({timeframe})
                  </span>
                  <select
                    aria-label="Trade bias"
                    value={ideaDraftBias}
                    onChange={(e) => setIdeaDraftBias(e.target.value as 'Long' | 'Short' | 'Neutral')}
                    className="h-6 px-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[10.5px] text-[var(--text-primary)] cursor-pointer"
                  >
                    <option value="Long">Long</option>
                    <option value="Short">Short</option>
                    <option value="Neutral">Neutral</option>
                  </select>
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={ideaDraftTitle}
                    onChange={(e) => setIdeaDraftTitle(e.target.value)}
                    placeholder="Headline for your chart idea..."
                    className="flex-1 h-8 px-2.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[#2962FF]"
                  />
                  <button
                    type="submit"
                    className="h-8 px-2.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Post</span>
                  </button>
                </div>
              </form>

              <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]">
                {ideas.map((idea) => (
                  <div key={idea.id} className="p-3 space-y-1.5 hover:bg-[var(--bg-panel)]/50 transition-colors">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setTimeframe(idea.timeframe);
                          openChart(idea.symbol);
                        }}
                        className="inline-flex items-center gap-1.5 text-xs font-mono font-bold text-[var(--text-primary)] hover:text-[#2962FF] cursor-pointer"
                      >
                        <InstrumentLogo symbol={idea.symbol} category="Forex" size={16} />
                        <span>{idea.symbol}</span>
                        <span className="text-[10px] font-normal text-[var(--text-muted)]">
                          {idea.timeframe}
                        </span>
                      </button>
                      <span
                        className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                          idea.bias === 'Long'
                            ? 'bg-[#089981]/15 text-[#089981]'
                            : idea.bias === 'Short'
                            ? 'bg-[#F23645]/15 text-[#F23645]'
                            : 'bg-white/10 text-[var(--text-secondary)]'
                        }`}
                      >
                        {idea.bias === 'Long' && <TrendingUp className="w-3 h-3" />}
                        {idea.bias === 'Short' && <TrendingDown className="w-3 h-3" />}
                        {idea.bias}
                      </span>
                    </div>
                    <p className="text-xs font-semibold text-[var(--text-primary)] leading-snug">
                      {idea.title}
                    </p>
                    <p className="text-[11px] text-[var(--text-secondary)] leading-snug">
                      {idea.note}
                    </p>
                    <div className="flex items-center justify-between pt-1 text-[10.5px] text-[var(--text-muted)]">
                      <span>
                        by <strong className="text-[var(--text-secondary)]">{idea.author}</strong> · {idea.postedAt}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setTimeframe(idea.timeframe);
                          openChart(idea.symbol);
                        }}
                        className="text-[#60A5FA] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        <span>Load chart</span>
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* NOTIFICATIONS DRAWER */}
          {activeDrawer === 'notifications' && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <div className="px-3 py-2 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 bg-[var(--bg-canvas)]/40">
                {settings.notifySound && audioUnlockState === 'locked' ? (
                  <button
                    type="button"
                    onClick={() => void unlockAlertAudio()}
                    className="inline-flex items-center gap-1.5 px-2 py-1 rounded border border-[#F0B90B]/40 bg-[#F0B90B]/15 text-[11px] font-medium text-[#F0B90B] cursor-pointer"
                  >
                    <VolumeX className="w-3.5 h-3.5" />
                    <span>Enable alert sound</span>
                  </button>
                ) : (
                  <span className="text-[11px] text-[var(--text-secondary)]">
                    {activeAlertCount} active alert{activeAlertCount === 1 ? '' : 's'}
                  </span>
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openCreateAlertModal(selectedSymbol)}
                    className="text-[11px] font-medium text-[#60A5FA] hover:underline cursor-pointer"
                  >
                    + New Alert
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveDrawer(null);
                      setActiveScreen('alerts');
                    }}
                    className="text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    Manage
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]">
                {notifications.length === 0 ? (
                  <div className="p-6 text-center space-y-2">
                    <Bell className="w-7 h-7 mx-auto text-[var(--text-muted)] opacity-60" />
                    <p className="text-xs text-[var(--text-secondary)]">
                      No alert notifications yet.
                    </p>
                  </div>
                ) : (
                  notifications.slice(0, 30).map((n) => {
                    const statusColor =
                      n.deliveryStatus === 'SENT'
                        ? 'bg-[#089981]/15 text-[#089981] border-[#089981]/30'
                        : n.deliveryStatus === 'FAILED'
                        ? 'bg-[#F23645]/15 text-[#F23645] border-[#F23645]/30'
                        : n.deliveryStatus === 'PENDING'
                        ? 'bg-[#2962FF]/15 text-[#60A5FA] border-[#2962FF]/30'
                        : 'bg-[var(--bg-panel)] text-[var(--text-muted)] border-[var(--border-subtle)]';
                    const matchedAlert = n.alertId ? alerts.find((a) => a.id === n.alertId) : undefined;
                    return (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => {
                          if (matchedAlert?.symbol) {
                            openChart(matchedAlert.symbol);
                          } else {
                            setActiveScreen('alerts');
                          }
                        }}
                        className="w-full text-left px-3 py-2.5 hover:bg-[var(--bg-panel)] transition-colors cursor-pointer space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span className="px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] font-mono text-[9.5px] text-[var(--text-secondary)]">
                              {n.channel}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded border font-mono text-[9.5px] font-semibold ${statusColor}`}
                              title={n.failureReason || undefined}
                            >
                              {n.deliveryStatus}
                            </span>
                          </div>
                          <span className="text-[10px] font-mono text-[var(--text-muted)]">
                            {new Date(n.sentAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                        <p className="text-[11px] text-[var(--text-primary)] leading-snug">
                          {n.message}
                        </p>
                        {n.failureReason && (
                          <p className="text-[10.5px] font-mono text-[#F23645] leading-snug break-words">
                            {n.failureReason}
                          </p>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* CHATS / PEOPLE'S CHARTS DRAWER */}
          {activeDrawer === 'chats' && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                {chatPosts.map((post) => (
                  <div
                    key={post.id}
                    className="rounded-md bg-[var(--bg-canvas)] border border-[var(--border-subtle)] p-2.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--text-primary)]">
                        {post.user}
                      </span>
                      <span className="text-[10px] font-mono text-[var(--text-muted)]">
                        {post.time}
                      </span>
                    </div>
                    <p className="text-[11.5px] text-[var(--text-secondary)] leading-snug">
                      {post.message}
                    </p>
                    <div className="flex items-center justify-between pt-1 border-t border-[var(--border-subtle)]/70">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-semibold text-[var(--text-primary)]">
                        <InstrumentLogo symbol={post.symbol} category="Forex" size={15} />
                        {post.symbol} · {post.timeframe}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setTimeframe(post.timeframe);
                          openChart(post.symbol);
                        }}
                        className="px-2 py-0.5 rounded bg-[#2962FF]/15 text-[#60A5FA] hover:bg-[#2962FF]/25 text-[10.5px] font-semibold cursor-pointer"
                      >
                        Open Chart
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <form
                onSubmit={handleSendChat}
                className="p-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 flex items-center gap-1.5"
              >
                <input
                  type="text"
                  value={chatDraft}
                  onChange={(e) => setChatDraft(e.target.value)}
                  placeholder={`Share ${selectedSymbol} ${timeframe} chart note...`}
                  className="flex-1 h-8 px-2.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[#2962FF]"
                />
                <button
                  type="submit"
                  aria-label="Send chart message"
                  className="h-8 w-8 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white flex items-center justify-center cursor-pointer shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            </div>
          )}

          {/* HELP & KEYBOARD SHORTCUTS DRAWER */}
          {activeDrawer === 'help' && (
            <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <Keyboard className="w-3.5 h-3.5" />
                  <span>Chart Shortcuts</span>
                </div>
                <div className="rounded-md border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 text-xs">
                  {[
                    ['Symbol Search', '⌘K / Ctrl+K'],
                    ['Create Price Alert', 'Alt + A'],
                    ['Undo / Redo Drawing', 'Ctrl+Z / Ctrl+Y'],
                    ['Cancel Active Tool', 'Esc'],
                    ['Reset Price Auto-Fit', 'Double-click Price Axis'],
                    ['Delete Selected Drawing', 'Delete / Backspace'],
                  ].map(([action, key]) => (
                    <div key={action} className="px-2.5 py-2 flex items-center justify-between gap-2">
                      <span className="text-[var(--text-secondary)]">{action}</span>
                      <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-mono text-[10px] text-[var(--text-primary)]">
                        {key}
                      </kbd>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Quick Navigation
                </div>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  Click the <strong>Products (9-dots)</strong> icon on the bottom-right dock to
                  open any Kestrel section (Overview, Markets, Screener, Watchlists, Portfolio,
                  News, Calendar, Settings) and star your favorites to pin them to the right bar.
                </p>
              </div>
            </div>
          )}
        </aside>
      )}

      {/* TRADINGVIEW-STYLE FLOATING PRODUCTS & ALL NAVIGATION MENU */}
      {productsOpen && (
        <div
          ref={productsPopoverRef}
          role="menu"
          aria-label="Kestrel Products and Navigation"
          className="absolute right-[48px] bottom-3 w-[256px] max-h-[calc(100vh-28px)] overflow-y-auto rounded-xl bg-[#181B22] text-[#F1F5F9] border border-[#2E3340] shadow-[0_20px_50px_rgba(0,0,0,0.65)] py-2 z-50"
        >
          <div className="px-3.5 pt-1 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
            Products
          </div>
          <div className="px-1.5 space-y-0.5">
            {productsGroup.map((item) => {
              const Icon = item.icon;
              const active = isProductActive(item.id);
              const pinned = pinnedIds.includes(item.id);
              return (
                <div
                  key={item.id}
                  onClick={() => triggerProductAction(item.id)}
                  role="menuitem"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      triggerProductAction(item.id);
                    }
                  }}
                  className={`group w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[13px] transition-colors cursor-pointer ${
                    active
                      ? 'bg-white/12 text-white font-semibold'
                      : 'text-[#E2E8F0] hover:bg-white/8'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Icon className="w-[18px] h-[18px] text-[#E2E8F0] shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </div>
                  {item.pinnable && (
                    <button
                      type="button"
                      onClick={(e) => togglePin(item.id, e)}
                      aria-label={pinned ? `Unpin ${item.label}` : `Pin ${item.label}`}
                      className={`p-1 rounded hover:bg-white/10 cursor-pointer shrink-0 transition-opacity ${
                        pinned ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus:opacity-100'
                      }`}
                    >
                      <Star
                        className={`w-3.5 h-3.5 ${
                          pinned ? 'text-white fill-white' : 'text-[#94A3B8] hover:text-white'
                        }`}
                      />
                    </button>
                  )}
                </div>
              );
            })}

            {isAdminUser(authUser) && onOpenAdmin && (
              <button
                type="button"
                role="menuitem"
                onClick={() => triggerProductAction('admin')}
                className="w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-[13px] text-[#E9D5FF] hover:bg-[#AB47BC]/15 transition-colors cursor-pointer"
              >
                <Shield className="w-[18px] h-[18px] text-[#C084FC] shrink-0" />
                <span className="truncate font-medium">Admin Portal</span>
              </button>
            )}
          </div>

          <div className="my-2 border-t border-[#2A2E39]" />

          <div className="px-3.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
            Social
          </div>
          <div className="px-1.5 space-y-0.5">
            {socialGroup.map((item) => {
              const Icon = item.icon;
              const active = isProductActive(item.id);
              const pinned = pinnedIds.includes(item.id);
              return (
                <div
                  key={item.id}
                  onClick={() => triggerProductAction(item.id)}
                  role="menuitem"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      triggerProductAction(item.id);
                    }
                  }}
                  className={`group w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[13px] transition-colors cursor-pointer ${
                    active
                      ? 'bg-white/12 text-white font-semibold'
                      : 'text-[#E2E8F0] hover:bg-white/8'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Icon className="w-[18px] h-[18px] text-[#E2E8F0] shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {item.id === 'notifications' && unreadNotifications > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-[#F23645] text-white text-[9px] font-mono font-bold">
                        {unreadNotifications}
                      </span>
                    )}
                    {item.pinnable && (
                      <button
                        type="button"
                        onClick={(e) => togglePin(item.id, e)}
                        aria-label={pinned ? `Unpin ${item.label}` : `Pin ${item.label}`}
                        className={`p-1 rounded hover:bg-white/10 cursor-pointer transition-opacity ${
                          pinned ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus:opacity-100'
                        }`}
                      >
                        <Star
                          className={`w-3.5 h-3.5 ${
                            pinned ? 'text-white fill-white' : 'text-[#94A3B8] hover:text-white'
                          }`}
                        />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* FAR-RIGHT TRADINGVIEW VERTICAL ICON RAIL */}
      <nav
        aria-label="Workspace tools and navigation"
        className="w-[46px] shrink-0 h-full flex flex-col items-center py-2 gap-1 bg-[var(--bg-surface)] border-l border-[var(--border-subtle)] select-none"
      >
        {/* TOP GROUP: Chart Watchlist, Alerts, Object Tree */}
        <button
          type="button"
          aria-label="Watchlist, details and news"
          onClick={() => {
            setActiveDrawer(null);
            if (activeScreen !== 'charts') {
              setActiveScreen('charts');
              if (!chartRightPanelOpen || chartRightPanelTab !== 'market') {
                onToggleChartRightPanel('market');
              }
            } else {
              onToggleChartRightPanel('market');
            }
          }}
          className={railBtnClass(
            activeScreen === 'charts' &&
              activeDrawer === null &&
              chartRightPanelOpen &&
              chartRightPanelTab === 'market'
          )}
        >
          <LayoutList className="w-[19px] h-[19px]" />
        </button>

        <button
          type="button"
          aria-label="Price Alerts"
          onClick={() => {
            setActiveDrawer(null);
            setActiveScreen('alerts');
          }}
          className={railBtnClass(activeScreen === 'alerts' && activeDrawer === null)}
        >
          <AlarmClock className="w-[19px] h-[19px]" />
          {activeAlertCount > 0 && (
            <span className="absolute top-0.5 right-0.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[#2962FF] text-white text-[8.5px] font-mono font-bold flex items-center justify-center leading-none">
              {activeAlertCount > 9 ? '9+' : activeAlertCount}
            </span>
          )}
        </button>

        <button
          type="button"
          aria-label="Object Tree and Data Window"
          onClick={() => {
            setActiveDrawer(null);
            if (activeScreen !== 'charts') {
              setActiveScreen('charts');
              if (!chartRightPanelOpen || chartRightPanelTab !== 'objects') {
                onToggleChartRightPanel('objects');
              }
            } else {
              onToggleChartRightPanel('objects');
            }
          }}
          className={railBtnClass(
            activeScreen === 'charts' &&
              activeDrawer === null &&
              chartRightPanelOpen &&
              chartRightPanelTab === 'objects'
          )}
        >
          <Layers className="w-[19px] h-[19px]" />
          {chartDrawingCount > 0 && (
            <span className="absolute top-0.5 right-0.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[#2962FF] text-white text-[8.5px] font-mono font-bold flex items-center justify-center leading-none">
              {chartDrawingCount > 99 ? '99+' : chartDrawingCount}
            </span>
          )}
        </button>

        <div className="w-6 h-px bg-[var(--border-subtle)] my-1.5" />

        {/* MIDDLE GROUP: Pinned Products & Social (Screener, Pine Editor, Calendar, Community, Notifications, Chats) */}
        <div className="flex-1 flex flex-col items-center gap-1 overflow-visible">
          {pinnedCatalogItems.map((item) => {
            const Icon = item.icon;
            const active = isProductActive(item.id);
            return (
              <button
                key={item.id}
                type="button"
                aria-label={item.label}
                onClick={() => triggerProductAction(item.id)}
                className={railBtnClass(active)}
              >
                <Icon className="w-[19px] h-[19px]" />
                {item.id === 'notifications' && unreadNotifications > 0 && (
                  <span className="absolute top-0.5 right-0.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[#F23645] text-white text-[8.5px] font-mono font-bold flex items-center justify-center leading-none">
                    {unreadNotifications > 9 ? '9+' : unreadNotifications}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* BOTTOM GROUP: Products Grid (All Navigation) + Help */}
        <div className="flex flex-col items-center gap-1.5 pt-2 border-t border-[var(--border-subtle)]">
          <button
            ref={productsBtnRef}
            type="button"
            aria-label="Products and all navigation"
            aria-expanded={productsOpen}
            onClick={() => setProductsOpen((o) => !o)}
            className={`relative w-9 h-9 rounded-full flex items-center justify-center transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
              productsOpen
                ? 'bg-white text-[#131722] shadow-lg scale-105'
                : 'text-[#1E293B] dark:text-[#E2E8F0] hover:bg-black/8 dark:hover:bg-white/12'
            }`}
          >
            <Grip className="w-5 h-5" />
          </button>

          <button
            type="button"
            aria-label="Help and shortcuts"
            onClick={() => setActiveDrawer((cur) => (cur === 'help' ? null : 'help'))}
            className={railBtnClass(activeDrawer === 'help')}
          >
            <HelpCircle className="w-[19px] h-[19px]" />
          </button>
        </div>
      </nav>
    </div>
  );
}
