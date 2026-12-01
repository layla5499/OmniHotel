// Role → permission matrix. Mirrors the planned DRF permission classes (Phase 3).
// NOTE: in Phase 2 this only drives the UI; the server will be the real enforcement point.

export const ROLES = {
  guest: 'Guest',
  receptionist: 'Receptionist',
  housekeeper: 'Housekeeper',
  manager: 'Manager',
};

const MATRIX = {
  guest: [
    'availability.search',
    'reservation.create_own',
    'reservation.cancel_own',
    'invoice.view_own',
    'payment.pay_own',
    'profile.edit_own',
  ],
  receptionist: [
    'dashboard.view',
    'availability.search',
    'reservation.view',
    'reservation.create',
    'reservation.update',
    'reservation.cancel',
    'guest.view',
    'guest.manage',
    'frontdesk.operate',
    'charge.view',
    'charge.post',
    'invoice.view',
    'invoice.manage',
    'payment.record',
    'housekeeping.view',
    'housekeeping.manage',
    'room.view',
    'roomtype.view',
    'maintenance.view',
  ],
  housekeeper: ['housekeeping.view', 'housekeeping.work', 'room.view'],
  manager: ['*'],
};

export function can(user, perm) {
  if (!user) return false;
  const perms = MATRIX[user.role] || [];
  // '*' grants every staff permission, but not guest self-service ("…_own") actions.
  if (perms.includes('*')) return !perm.endsWith('_own');
  return perms.includes(perm);
}

export function canAny(user, perms) {
  return perms.some((p) => can(user, p));
}

export function homePathFor(user) {
  if (!user) return '/login';
  if (user.role === 'guest') return '/book';
  if (user.role === 'housekeeper') return '/housekeeping';
  return '/dashboard';
}
