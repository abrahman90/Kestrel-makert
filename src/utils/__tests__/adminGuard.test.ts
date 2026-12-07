import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  adminSectionToPath,
  canModifyAdminUser,
  evaluateAdminRouteAccess,
  isAdminRoutePath,
  isAdminUser,
  parseAdminSectionFromPath,
} from '../adminGuard';

describe('adminGuard (role guard & self/last-admin protection)', () => {
  it('identifies ADMIN and ROLE_ADMIN users and rejects normal USERs', () => {
    assert.equal(isAdminUser({ role: 'ADMIN' }), true);
    assert.equal(isAdminUser({ role: 'role_admin' }), true);
    assert.equal(isAdminUser({ role: 'USER' }), false);
    assert.equal(isAdminUser({ role: null }), false);
    assert.equal(isAdminUser(null), false);
  });

  it('evaluates /admin* route access for unauthenticated, USER, and ADMIN actors', () => {
    assert.equal(isAdminRoutePath('/admin'), true);
    assert.equal(isAdminRoutePath('/admin/users'), true);
    assert.equal(isAdminRoutePath('/administrator'), false);

    assert.equal(evaluateAdminRouteAccess(null, '/'), 'not_admin_route');
    assert.equal(evaluateAdminRouteAccess(null, '/admin'), 'unauthenticated');
    assert.equal(evaluateAdminRouteAccess({ role: 'USER' }, '/admin/users'), 'forbidden');
    assert.equal(evaluateAdminRouteAccess({ role: 'ADMIN' }, '/admin/users'), 'allow');
    assert.equal(evaluateAdminRouteAccess({ role: 'USER' }, '/shared/token12345'), 'not_admin_route');
  });

  it('maps admin section URLs bidirectionally', () => {
    assert.equal(parseAdminSectionFromPath('/admin'), 'dashboard');
    assert.equal(parseAdminSectionFromPath('/admin/users/'), 'users');
    assert.equal(parseAdminSectionFromPath('/admin/symbols'), 'symbols');
    assert.equal(parseAdminSectionFromPath('/admin/templates'), 'templates');
    assert.equal(parseAdminSectionFromPath('/admin/audit'), 'audit');
    assert.equal(parseAdminSectionFromPath('/admin/unknown'), 'dashboard');

    assert.equal(adminSectionToPath('dashboard'), '/admin');
    assert.equal(adminSectionToPath('users'), '/admin/users');
    assert.equal(adminSectionToPath('audit'), '/admin/audit');
  });

  it('prevents self-disable, self-demote, and disabling/demoting the last enabled admin', () => {
    // Self-disable blocked
    const selfDisable = canModifyAdminUser(
      'admin-1',
      { id: 'admin-1', role: 'ADMIN', enabled: true },
      { role: 'ADMIN', enabled: false },
      2
    );
    assert.equal(selfDisable.allowed, false);

    // Self-demote blocked
    const selfDemote = canModifyAdminUser(
      'admin-1',
      { id: 'admin-1', role: 'ADMIN', enabled: true },
      { role: 'USER', enabled: true },
      2
    );
    assert.equal(selfDemote.allowed, false);

    // Last enabled admin blocked even if actor is different
    const lastAdminDisable = canModifyAdminUser(
      'system',
      { id: 'admin-1', role: 'ADMIN', enabled: true },
      { role: 'ADMIN', enabled: false },
      1
    );
    assert.equal(lastAdminDisable.allowed, false);

    // Disabling another admin when >= 2 enabled admins exist is allowed
    const otherAdminDisable = canModifyAdminUser(
      'admin-1',
      { id: 'admin-2', role: 'ADMIN', enabled: true },
      { role: 'ADMIN', enabled: false },
      2
    );
    assert.equal(otherAdminDisable.allowed, true);

    // Disabling a regular USER is allowed even when only 1 admin exists
    const disableRegularUser = canModifyAdminUser(
      'admin-1',
      { id: 'user-1', role: 'USER', enabled: true },
      { role: 'USER', enabled: false },
      1
    );
    assert.equal(disableRegularUser.allowed, true);
  });
});
