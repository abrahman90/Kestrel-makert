export type AdminSection = 'dashboard' | 'users' | 'symbols' | 'templates' | 'audit';

export function isAdminUser(user: { role?: string | null } | null | undefined): boolean {
  const role = user?.role?.trim().toUpperCase();
  return role === 'ADMIN' || role === 'ROLE_ADMIN';
}

export function isAdminRoutePath(pathname: string): boolean {
  const trimmed = pathname.trim();
  return trimmed === '/admin' || trimmed.startsWith('/admin/');
}

export function parseAdminSectionFromPath(pathname: string): AdminSection {
  const clean = pathname.trim().replace(/\/+$/, '');
  if (clean === '/admin/users') return 'users';
  if (clean === '/admin/symbols') return 'symbols';
  if (clean === '/admin/templates') return 'templates';
  if (clean === '/admin/audit') return 'audit';
  return 'dashboard';
}

export function adminSectionToPath(section: AdminSection): string {
  return section === 'dashboard' ? '/admin' : `/admin/${section}`;
}

export type AdminRouteAccessDecision =
  | 'not_admin_route'
  | 'unauthenticated'
  | 'forbidden'
  | 'allow';

export function evaluateAdminRouteAccess(
  user: { role?: string | null } | null | undefined,
  pathname: string
): AdminRouteAccessDecision {
  if (!isAdminRoutePath(pathname)) {
    return 'not_admin_route';
  }
  if (!user) {
    return 'unauthenticated';
  }
  return isAdminUser(user) ? 'allow' : 'forbidden';
}

export function canModifyAdminUser(
  actorUserId: string | null | undefined,
  target: { id: string; role: string; enabled: boolean },
  next: { role: string; enabled: boolean },
  enabledAdminCount: number
): { allowed: true } | { allowed: false; reason: string } {
  const targetIsAdmin = target.role.toUpperCase() === 'ADMIN';
  const nextIsAdmin = next.role.toUpperCase() === 'ADMIN';

  if (actorUserId && actorUserId === target.id) {
    if (!next.enabled) {
      return { allowed: false, reason: 'You cannot disable your own administrator account.' };
    }
    if (targetIsAdmin && !nextIsAdmin) {
      return { allowed: false, reason: 'You cannot demote your own administrator role.' };
    }
  }

  const removingEnabledAdmin = targetIsAdmin && target.enabled && (!next.enabled || !nextIsAdmin);
  if (removingEnabledAdmin && enabledAdminCount <= 1) {
    return {
      allowed: false,
      reason: 'Cannot disable or demote the last remaining enabled administrator.',
    };
  }

  return { allowed: true };
}
