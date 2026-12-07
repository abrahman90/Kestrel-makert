import React from 'react';
import { ArrowLeft, ShieldAlert } from 'lucide-react';
import { Button } from '../ui/DesignSystem';

interface AdminForbiddenViewProps {
  onReturnToWorkspace: () => void;
}

export function AdminForbiddenView({ onReturnToWorkspace }: AdminForbiddenViewProps) {
  return (
    <div className="h-screen w-screen flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-primary)] p-6">
      <div className="max-w-md w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 text-center space-y-4 shadow-xl">
        <div className="w-12 h-12 rounded-full bg-[#F23645]/15 text-[#F23645] flex items-center justify-center mx-auto">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <div className="text-xs font-mono uppercase tracking-wider text-[#F23645]">403 Forbidden</div>
          <h1 className="text-base font-bold text-[var(--text-primary)]">
            Administrator Access Required
          </h1>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            Your account does not have administrator permissions to access this area.
          </p>
        </div>
        <div className="pt-1">
          <Button type="button" onClick={onReturnToWorkspace}>
            <ArrowLeft className="w-3.5 h-3.5" />
            Return to Trading Workspace
          </Button>
        </div>
      </div>
    </div>
  );
}
