import React from 'react';
import {
  ArrowUpRight,
  Bookmark,
  CandlestickChart,
  FileClock,
  LayoutDashboard,
  LogOut,
  Shield,
  Users,
} from 'lucide-react';
import { usePlatform } from '../../context/PlatformContext';
import { AdminSection } from '../../utils/adminGuard';
import { Button } from '../ui/DesignSystem';
import { UserAvatar } from '../ui/UserAvatar';
import { AdminAuditLogSection } from './AdminAuditLogSection';
import { AdminDashboardSection } from './AdminDashboardSection';
import { AdminSymbolsSection } from './AdminSymbolsSection';
import { AdminTemplatesSection } from './AdminTemplatesSection';
import { AdminUsersSection } from './AdminUsersSection';

interface AdminPortalProps {
  section: AdminSection;
  onSelectSection: (section: AdminSection) => void;
  onOpenTradingWorkspace: () => void;
}

const ADMIN_NAV: { id: AdminSection; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'users', label: 'Users', icon: Users },
  { id: 'symbols', label: 'Symbols', icon: CandlestickChart },
  { id: 'templates', label: 'System templates', icon: Bookmark },
  { id: 'audit', label: 'Audit log', icon: FileClock },
];

export function AdminPortal({
  section,
  onSelectSection,
  onOpenTradingWorkspace,
}: AdminPortalProps) {
  const { authUser, logout } = usePlatform();

  return (
    <div className="h-screen w-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] overflow-hidden">
      {/* Admin Top Bar */}
      <header className="h-12 shrink-0 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] px-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div className="w-6 h-6 rounded bg-[#2962FF] text-white flex items-center justify-center">
            <Shield className="w-3.5 h-3.5" />
          </div>
          <span className="text-sm font-bold tracking-tight text-[var(--text-primary)]">
            Kestrel Admin
          </span>
          <span className="hidden sm:inline-block px-2 py-0.5 rounded bg-[#AB47BC]/20 text-[#D8B4FE] text-[10px] font-semibold">
            ROLE_ADMIN
          </span>
        </div>

        <div className="flex items-center gap-3">
          <Button type="button" variant="primary" size="sm" onClick={onOpenTradingWorkspace}>
            <span>Open trading workspace</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </Button>

          <div className="h-4 w-px bg-[var(--border-subtle)]" />

          <div className="flex items-center gap-2">
            <UserAvatar
              userId={authUser?.id}
              fullName={authUser?.fullName}
              email={authUser?.email}
              avatarUrl={authUser?.avatarUrl}
              avatarVersion={authUser?.avatarVersion}
              size="xs"
            />
            <span className="hidden md:inline text-xs font-medium text-[var(--text-secondary)] max-w-[140px] truncate">
              {authUser?.fullName || authUser?.email}
            </span>
          </div>

          <button
            type="button"
            onClick={() => void logout()}
            title="Sign Out"
            aria-label="Sign Out"
            className="p-1.5 rounded text-[var(--text-secondary)] hover:text-[#F23645] hover:bg-[#F23645]/10 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Body: Left Admin Nav + Content */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <nav
          aria-label="Admin navigation"
          className="w-56 shrink-0 bg-[var(--bg-surface)] border-r border-[var(--border-subtle)] p-3 flex flex-col gap-1 overflow-y-auto"
        >
          <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Administration
          </div>
          {ADMIN_NAV.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                className={`w-full px-2.5 py-2 rounded-md text-xs font-medium flex items-center gap-2.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
                  active
                    ? 'bg-[#2962FF]/15 text-[#60A5FA]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <main className="flex-1 min-w-0 overflow-y-auto p-5 lg:p-6">
          <div className="max-w-[1280px] mx-auto">
            {section === 'dashboard' && <AdminDashboardSection />}
            {section === 'users' && <AdminUsersSection />}
            {section === 'symbols' && <AdminSymbolsSection />}
            {section === 'templates' && <AdminTemplatesSection />}
            {section === 'audit' && <AdminAuditLogSection />}
          </div>
        </main>
      </div>
    </div>
  );
}
