import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronRight,
  Globe,
  HelpCircle,
  Home,
  Keyboard,
  LogOut,
  Mail,
  Maximize2,
  Monitor,
  Moon,
  PanelLeft,
  Search,
  Settings,
  Shield,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { AuthUserDto } from '../../api/kestrelApi';
import { NavSection, UserSettingsState } from '../../types/market';
import { isAdminUser } from '../../utils/adminGuard';
import { UserAvatar } from '../ui/UserAvatar';

export interface ProfileWorkspaceMenuProps {
  authUser: AuthUserDto | null;
  settings: UserSettingsState;
  theme: 'dark' | 'light';
  unreadNotifications: number;
  audioUnlockState: string;
  showDrawingsPanel: boolean;
  onToggleDrawingsPanel: () => void;
  onToggleTheme: () => void;
  onToggleFullscreen: () => void;
  onOpenQuickSearch: () => void;
  onOpenChartSettings: () => void;
  onNavigateScreen: (screen: NavSection) => void;
  onOpenAdmin?: () => void;
  onUpdateLanguage: (language: UserSettingsState['language']) => void;
  onUnlockAlertAudio: () => void;
  onLogout: () => void;
  onNotify?: (title: string, description?: string) => void;
}

const LANGUAGES: { value: UserSettingsState['language']; short: string }[] = [
  { value: 'English (US)', short: 'English' },
  { value: 'English (UK)', short: 'English (UK)' },
  { value: 'Deutsch', short: 'Deutsch' },
  { value: 'Français', short: 'Français' },
  { value: '日本語', short: '日本語' },
];

const KEYBOARD_SHORTCUTS: { keys: string; action: string }[] = [
  { keys: 'Ctrl + K', action: 'Quick symbol search' },
  { keys: 'Shift + F', action: 'Toggle fullscreen chart' },
  { keys: 'Ctrl + /', action: 'Open keyboard shortcuts' },
  { keys: 'Ctrl + Z / Y', action: 'Undo / Redo drawing' },
  { keys: 'Alt + H', action: 'Horizontal line tool' },
  { keys: 'Alt + T', action: 'Trendline tool' },
  { keys: 'Esc', action: 'Cancel active drawing tool' },
  { keys: 'Del / Backspace', action: 'Delete selected drawing' },
  { keys: '1–9 + Enter', action: 'Quick timeframe jump (e.g. 15, 1h, 1D)' },
  { keys: 'Double-click axis', action: 'Reset price scale to Auto-fit' },
];

function PillToggle({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center w-9 h-5 rounded-full p-0.5 transition-colors shrink-0 ${
        checked ? 'bg-white' : 'bg-[#475569]/60'
      }`}
    >
      <span
        className={`w-4 h-4 rounded-full transition-transform ${
          checked ? 'translate-x-4 bg-[#131722]' : 'translate-x-0 bg-[#E2E8F0]'
        }`}
      />
    </span>
  );
}

export function ProfileWorkspaceMenu({
  authUser,
  settings,
  theme,
  unreadNotifications,
  audioUnlockState,
  showDrawingsPanel,
  onToggleDrawingsPanel,
  onToggleTheme,
  onToggleFullscreen,
  onOpenQuickSearch,
  onOpenChartSettings,
  onNavigateScreen,
  onOpenAdmin,
  onUpdateLanguage,
  onUnlockAlertAudio,
  onLogout,
  onNotify,
}: ProfileWorkspaceMenuProps) {
  const [open, setOpen] = useState(false);
  const [profileSubmenuOpen, setProfileSubmenuOpen] = useState(false);
  const [langSubmenuOpen, setLangSubmenuOpen] = useState(false);
  const [shortcutsModalOpen, setShortcutsModalOpen] = useState(false);
  const [plansModalOpen, setPlansModalOpen] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setProfileSubmenuOpen(false);
      setLangSubmenuOpen(false);
      return;
    }
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Global Shift+F fullscreen and Ctrl+/ keyboard shortcuts modal
  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (inInput) return;

      if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        onToggleFullscreen();
      } else if ((e.ctrlKey || e.metaKey) && e.key === '/') {
        e.preventDefault();
        setShortcutsModalOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [onToggleFullscreen]);

  const displayName =
    (settings.fullName || authUser?.fullName || authUser?.email?.split('@')[0] || 'Trader').trim();
  const planLabel =
    authUser?.planTier?.toUpperCase() === 'PRO'
      ? 'Pro'
      : 'Basic';
  const currentLangShort =
    LANGUAGES.find((l) => l.value === settings.language)?.short ?? 'English';

  const closeAnd = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  return (
    <>
      <div className="relative shrink-0" ref={rootRef}>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-label="Account and workspace menu"
          aria-expanded={open}
          className="relative h-8 w-8 rounded-full flex items-center justify-center hover:ring-2 hover:ring-[#2962FF]/60 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF]"
        >
          <UserAvatar
            userId={authUser?.id}
            fullName={settings.fullName || authUser?.fullName}
            email={settings.email || authUser?.email}
            avatarUrl={authUser?.avatarUrl}
            avatarVersion={authUser?.avatarVersion}
            size="xs"
          />
          {unreadNotifications > 0 && (
            <span className="absolute -top-0.5 -right-0.5 min-w-[15px] h-[15px] px-1 rounded-full bg-[#F23645] text-white text-[9px] font-mono font-bold flex items-center justify-center leading-none">
              {unreadNotifications > 99 ? '99+' : unreadNotifications}
            </span>
          )}
        </button>

        {open && (
          <div className="fixed left-2 top-12 w-[276px] rounded-xl bg-[#1E222D] text-[#E2E8F0] border border-[#2E3342] shadow-2xl z-[70] py-2 select-none">
            {/* Brand + Plan Header */}
            <div className="px-4 pt-1 pb-2.5 flex items-center gap-2">
              <span className="inline-flex items-center justify-center w-6 h-6 rounded bg-[#2962FF] text-white font-black text-xs tracking-tight">
                K
              </span>
              <span className="text-[15px] font-bold tracking-tight text-white">
                Kestrel <span className="font-semibold text-[#CBD5E1]">{planLabel}</span>
              </span>
            </div>

            {/* Profile Row with Right Flyout Submenu */}
            <div
              className="relative px-2 pb-1.5"
              onMouseEnter={() => {
                setProfileSubmenuOpen(true);
                setLangSubmenuOpen(false);
              }}
              onMouseLeave={() => setProfileSubmenuOpen(false)}
            >
              <button
                type="button"
                onClick={() => setProfileSubmenuOpen((v) => !v)}
                className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg transition-colors cursor-pointer ${
                  profileSubmenuOpen ? 'bg-white/10 text-white' : 'bg-white/[0.05] hover:bg-white/10 text-white'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <UserAvatar
                    userId={authUser?.id}
                    fullName={settings.fullName || authUser?.fullName}
                    email={settings.email || authUser?.email}
                    avatarUrl={authUser?.avatarUrl}
                    avatarVersion={authUser?.avatarVersion}
                    size="xs"
                  />
                  <span className="text-[13.5px] font-semibold truncate">{displayName}</span>
                </div>
                <ChevronRight className="w-4 h-4 text-[#94A3B8] shrink-0" />
              </button>

              {profileSubmenuOpen && (
                <div className="absolute left-full top-0 ml-1.5 w-52 rounded-xl bg-[#252936] border border-[#343A4B] shadow-2xl py-1.5 z-[75]">
                  <button
                    type="button"
                    onClick={() => closeAnd(() => setPlansModalOpen(true))}
                    className="w-full px-3.5 py-2 text-left text-[13px] font-medium text-[#60A5FA] hover:bg-white/8 transition-colors cursor-pointer"
                  >
                    Explore our plans
                  </button>
                  <button
                    type="button"
                    onClick={() => closeAnd(() => onNavigateScreen('settings'))}
                    className="w-full px-3.5 py-2 text-left text-[13px] text-[#E2E8F0] hover:bg-white/8 transition-colors cursor-pointer"
                  >
                    Your profile
                  </button>
                  <button
                    type="button"
                    onClick={() => closeAnd(() => onNavigateScreen('settings'))}
                    className="w-full px-3.5 py-2 text-left text-[13px] text-[#E2E8F0] hover:bg-white/8 transition-colors cursor-pointer"
                  >
                    Settings and billing
                  </button>
                  <a
                    href="/affiliate"
                    onClick={() => setOpen(false)}
                    className="w-full px-3.5 py-2 flex items-center justify-between text-[13px] text-[#E2E8F0] hover:bg-white/8 transition-colors"
                  >
                    <span>Refer a friend</span>
                    <span className="text-xs font-mono text-[#94A3B8]">$0</span>
                  </a>
                </div>
              )}
            </div>

            {/* Alert sound unlock banner if still locked */}
            {settings.notifySound && audioUnlockState === 'locked' && (
              <div className="px-2 pb-1">
                <button
                  type="button"
                  onClick={() => closeAnd(onUnlockAlertAudio)}
                  className="w-full flex items-center gap-3 px-2.5 py-1.5 rounded-lg text-[12.5px] font-medium text-[#F0B90B] bg-[#F0B90B]/10 hover:bg-[#F0B90B]/20 cursor-pointer"
                >
                  <VolumeX className="w-4 h-4 shrink-0" />
                  <span>Enable alert sound</span>
                </button>
              </div>
            )}

            {/* Section 1: Home, Help, Support, What's new, Admin */}
            <div className="px-2 py-1 space-y-0.5">
              <button
                type="button"
                onClick={() => closeAnd(() => onNavigateScreen('overview'))}
                className="w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-[13.5px] text-[#CBD5E1] hover:text-white hover:bg-white/8 transition-colors cursor-pointer"
              >
                <Home className="w-[18px] h-[18px] text-[#94A3B8] shrink-0" />
                <span>Home</span>
              </button>

              <button
                type="button"
                onClick={() => closeAnd(() => setShortcutsModalOpen(true))}
                className="w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-[13.5px] text-[#CBD5E1] hover:text-white hover:bg-white/8 transition-colors cursor-pointer"
              >
                <HelpCircle className="w-[18px] h-[18px] text-[#94A3B8] shrink-0" />
                <span>Help</span>
              </button>

              <a
                href="/contact"
                onClick={() => setOpen(false)}
                className="w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-[13.5px] text-[#CBD5E1] hover:text-white hover:bg-white/8 transition-colors"
              >
                <Mail className="w-[18px] h-[18px] text-[#94A3B8] shrink-0" />
                <span>Support tickets</span>
              </a>

              <button
                type="button"
                onClick={() => closeAnd(() => onNavigateScreen('news'))}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[13.5px] text-[#CBD5E1] hover:text-white hover:bg-white/8 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <Zap className="w-[18px] h-[18px] text-[#94A3B8] shrink-0" />
                  <span>What&apos;s new</span>
                </span>
                {unreadNotifications > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-[#F23645] text-white text-[10.5px] font-mono font-bold leading-none">
                    {unreadNotifications}
                  </span>
                )}
              </button>

              {isAdminUser(authUser) && onOpenAdmin && (
                <button
                  type="button"
                  onClick={() => closeAnd(onOpenAdmin)}
                  className="w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-[13.5px] font-medium text-[#D8B4FE] hover:bg-[#AB47BC]/15 transition-colors cursor-pointer"
                >
                  <Shield className="w-[18px] h-[18px] text-[#C084FC] shrink-0" />
                  <span>Admin Portal</span>
                </button>
              )}
            </div>

            <div className="my-1.5 border-t border-[#2E3342]" />

            {/* Section 2: Quick search, Settings, Fullscreen, Dark theme, Drawings panel, Language, Shortcuts, Desktop */}
            <div className="px-2 py-1 space-y-0.5">
              <button
                type="button"
                onClick={() => closeAnd(onOpenQuickSearch)}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[13.5px] text-[#CBD5E1] hover:text-white hover:bg-white/8 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <Search className="w-[18px] h-[18px] text-[#94A3B8] shrink-0" />
                  <span>Quick search</span>
                </span>
                <span className="text-[11px] font-mono text-[#78849E]">Ctrl + K</span>
              </button>

              <button
                type="button"
                onClick={() => closeAnd(onOpenChartSettings)}
                className="w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-[13.5px] text-[#CBD5E1] hover:text-white hover:bg-white/8 transition-colors cursor-pointer"
              >
                <Settings className="w-[18px] h-[18px] text-[#94A3B8] shrink-0" />
                <span>Settings</span>
              </button>

              <button
                type="button"
                onClick={() => closeAnd(onToggleFullscreen)}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[13.5px] text-[#CBD5E1] hover:text-white hover:bg-white/8 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <Maximize2 className="w-[18px] h-[18px] text-[#94A3B8] shrink-0" />
                  <span>Fullscreen mode</span>
                </span>
                <span className="text-[11px] font-mono text-[#78849E]">Shift + F</span>
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={theme === 'dark'}
                onClick={onToggleTheme}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[13.5px] text-[#CBD5E1] hover:text-white hover:bg-white/8 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <Moon className="w-[18px] h-[18px] text-[#94A3B8] shrink-0" />
                  <span>Dark theme</span>
                </span>
                <PillToggle checked={theme === 'dark'} />
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={showDrawingsPanel}
                onClick={onToggleDrawingsPanel}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[13.5px] text-[#CBD5E1] hover:text-white hover:bg-white/8 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <PanelLeft className="w-[18px] h-[18px] text-[#94A3B8] shrink-0" />
                  <span>Drawings panel</span>
                </span>
                <PillToggle checked={showDrawingsPanel} />
              </button>

              {/* Language Row with Flyout */}
              <div
                className="relative"
                onMouseEnter={() => {
                  setLangSubmenuOpen(true);
                  setProfileSubmenuOpen(false);
                }}
                onMouseLeave={() => setLangSubmenuOpen(false)}
              >
                <button
                  type="button"
                  onClick={() => setLangSubmenuOpen((v) => !v)}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[13.5px] text-[#CBD5E1] hover:text-white hover:bg-white/8 transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-3">
                    <Globe className="w-[18px] h-[18px] text-[#94A3B8] shrink-0" />
                    <span>Language</span>
                  </span>
                  <span className="inline-flex items-center gap-1 text-[12px] text-[#94A3B8]">
                    <span>{currentLangShort}</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </span>
                </button>

                {langSubmenuOpen && (
                  <div className="absolute left-full top-0 ml-1.5 w-44 rounded-xl bg-[#252936] border border-[#343A4B] shadow-2xl py-1.5 z-[75]">
                    {LANGUAGES.map((lang) => (
                      <button
                        key={lang.value}
                        type="button"
                        onClick={() => {
                          onUpdateLanguage(lang.value);
                          setLangSubmenuOpen(false);
                        }}
                        className={`w-full px-3.5 py-1.5 text-left text-[13px] transition-colors cursor-pointer ${
                          settings.language === lang.value
                            ? 'bg-[#2962FF]/20 text-white font-semibold'
                            : 'text-[#CBD5E1] hover:bg-white/8'
                        }`}
                      >
                        {lang.value}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => closeAnd(() => setShortcutsModalOpen(true))}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[13.5px] text-[#CBD5E1] hover:text-white hover:bg-white/8 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <Keyboard className="w-[18px] h-[18px] text-[#94A3B8] shrink-0" />
                  <span>Keyboard shortcuts</span>
                </span>
                <span className="text-[11px] font-mono text-[#78849E]">Ctrl + /</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  closeAnd(() =>
                    onNotify?.(
                      'Install Kestrel as an App',
                      'Use your browser address bar "Install App" / "Add to Home Screen" icon for a standalone desktop window.'
                    )
                  )
                }
                className="w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-[13.5px] text-[#CBD5E1] hover:text-white hover:bg-white/8 transition-colors cursor-pointer"
              >
                <Monitor className="w-[18px] h-[18px] text-[#94A3B8] shrink-0" />
                <span>Get desktop app</span>
              </button>
            </div>

            <div className="my-1.5 border-t border-[#2E3342]" />

            {/* Footer: Log out */}
            <div className="px-2 pt-0.5">
              <button
                type="button"
                onClick={() => closeAnd(onLogout)}
                className="w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-[13.5px] font-medium text-[#F23645] hover:bg-[#F23645]/10 transition-colors cursor-pointer"
              >
                <LogOut className="w-[18px] h-[18px] shrink-0" />
                <span>Log out</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* KEYBOARD SHORTCUTS MODAL */}
      {shortcutsModalOpen && (
        <div
          className="fixed inset-0 z-[80] bg-black/60 flex items-center justify-center p-4"
          onClick={() => setShortcutsModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between">
              <h2 className="text-sm font-bold text-[var(--text-primary)]">Keyboard shortcuts</h2>
              <button
                type="button"
                onClick={() => setShortcutsModalOpen(false)}
                aria-label="Close shortcuts"
                className="p-1 rounded hover:bg-[var(--bg-panel)] text-[var(--text-secondary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 divide-y divide-[var(--border-subtle)]/60">
              {KEYBOARD_SHORTCUTS.map((sc) => (
                <div key={sc.keys} className="py-2 flex items-center justify-between gap-4 text-xs">
                  <span className="text-[var(--text-secondary)]">{sc.action}</span>
                  <kbd className="px-2 py-0.5 rounded bg-[var(--bg-panel)] border border-[var(--border-subtle)] font-mono text-[11px] text-[var(--text-primary)]">
                    {sc.keys}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* EXPLORE PLANS MODAL */}
      {plansModalOpen && (
        <div
          className="fixed inset-0 z-[80] bg-black/60 flex items-center justify-center p-4"
          onClick={() => setPlansModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between">
              <h2 className="text-sm font-bold text-[var(--text-primary)]">Kestrel Plans</h2>
              <button
                type="button"
                onClick={() => setPlansModalOpen(false)}
                aria-label="Close plans"
                className="p-1 rounded hover:bg-[var(--bg-panel)] text-[var(--text-secondary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-4 rounded-xl border border-[#2962FF] bg-[#2962FF]/10 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm text-[var(--text-primary)]">Basic (Free)</span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-[#2962FF] text-white">
                    {planLabel === 'Basic' ? 'Current' : 'Free'}
                  </span>
                </div>
                <p className="text-[var(--text-secondary)]">
                  Up to 5,000 historical bars per timeframe, full drawing tools, Pine indicators, alerts, and paper portfolio.
                </p>
              </div>
              <div className="p-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm text-[var(--text-primary)]">Pro</span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-[var(--bg-panel)] text-[var(--text-secondary)]">
                    {planLabel === 'Pro' ? 'Current' : 'Coming soon'}
                  </span>
                </div>
                <p className="text-[var(--text-secondary)]">
                  Up to 25,000 historical bars, multi-chart layouts, priority feeds, and unlimited alert webhooks.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
