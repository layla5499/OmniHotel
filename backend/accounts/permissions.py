"""Role → permission matrix. Mirrors frontend/src/services/permissions.js; the server is the enforcement point."""
from rest_framework.permissions import BasePermission

MATRIX = {
    'guest': {
        'availability.search', 'reservation.create_own', 'reservation.cancel_own',
        'invoice.view_own', 'payment.pay_own', 'profile.edit_own',
    },
    'receptionist': {
        'dashboard.view', 'availability.search', 'reservation.view', 'reservation.create', 'reservation.update',
        'reservation.cancel', 'guest.view', 'guest.manage', 'frontdesk.operate', 'charge.view', 'charge.post',
        'invoice.view', 'invoice.manage', 'payment.record', 'housekeeping.view', 'housekeeping.manage',
        'room.view', 'roomtype.view', 'maintenance.view',
    },
    'housekeeper': {'housekeeping.view', 'housekeeping.work', 'room.view'},
    'manager': {'*'},
}


def can(user, perm):
    if not user or not user.is_authenticated or not user.is_active or not getattr(user, 'hotel_id', None):
        return False
    perms = MATRIX.get(user.role, set())
    if '*' in perms:  # every staff permission, but not guest self-service ("..._own") actions
        return not perm.endswith('_own')
    return perm in perms


def can_any(user, perms):
    return any(can(user, p) for p in perms)


def is_guest(user):
    return getattr(user, 'role', None) == 'guest'


class ActionPermission(BasePermission):
    """
    Views declare `action_perms = {'list': [...], 'create': [...], 'default': [...]}`.
    The user needs ANY permission listed for the current action. A missing entry falls back to 'default';
    no entry at all denies. Users without a hotel (e.g. a bare superuser) are denied API access.
    """

    message = 'You do not have permission to perform this action.'

    def has_permission(self, request, view):
        user = request.user
        if not user or not user.is_authenticated or not getattr(user, 'hotel_id', None):
            return False
        mapping = getattr(view, 'action_perms', {})
        action = getattr(view, 'action', None) or request.method.lower()
        perms = mapping.get(action, mapping.get('default'))
        if perms is None:
            return False
        if perms == 'authenticated':
            return True
        return can_any(user, perms)
