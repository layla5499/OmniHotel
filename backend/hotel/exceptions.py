"""Consistent API errors: {"status": 400, "detail": "...", "fields": {"field": ["message"]}}."""
from django.core.exceptions import PermissionDenied as DjangoPermissionDenied
from django.db import IntegrityError
from django.http import Http404
from rest_framework import exceptions, status
from rest_framework.views import exception_handler

DEFAULT_INVALID = 'Please correct the highlighted fields.'


class Conflict(exceptions.APIException):
    """A valid request that conflicts with current state (double booking, wrong status transition, …)."""

    status_code = status.HTTP_409_CONFLICT
    default_detail = 'This action conflicts with the current state of the record.'
    default_code = 'conflict'

    def __init__(self, detail=None, fields=None):
        super().__init__(detail)
        self.fields = fields or {}


class Invalid(exceptions.ValidationError):
    """Field-level validation error raised by the service layer."""

    def __init__(self, fields=None, detail=DEFAULT_INVALID):
        self.fields = fields or {}
        self.message = detail
        super().__init__(self.fields or {'non_field_errors': [detail]})


def _flatten(value):
    if isinstance(value, dict):
        return {k: _flatten(v) for k, v in value.items()}
    if isinstance(value, list):
        if all(not isinstance(v, (dict, list)) for v in value):
            return [str(v) for v in value]
        return [_flatten(v) for v in value]
    return [str(value)]


def api_exception_handler(exc, context):
    if isinstance(exc, Http404):
        exc = exceptions.NotFound()
    elif isinstance(exc, DjangoPermissionDenied):
        exc = exceptions.PermissionDenied()
    elif isinstance(exc, IntegrityError):
        # Last-resort guard: DB constraints (e.g. the double-booking exclusion constraint) won a race.
        text = str(exc)
        detail = 'This change conflicts with existing data.'
        if 'no_double_booking' in text:
            detail = 'The room is already booked for these dates. Double booking is not allowed.'
        elif 'one_open_stay_per_room' in text:
            detail = 'The room is already occupied.'
        exc = Conflict(detail)

    response = exception_handler(exc, context)
    if response is None:
        return None

    data = response.data
    fields = {}
    detail = None
    if isinstance(exc, Invalid):
        fields, detail = _flatten(exc.fields), exc.message
    elif isinstance(exc, Conflict):
        fields, detail = _flatten(exc.fields), str(exc.detail)
    elif isinstance(exc, exceptions.ValidationError):
        if isinstance(data, dict):
            fields = _flatten(data)
            non_field = fields.pop('non_field_errors', None)
            detail = non_field[0] if non_field else DEFAULT_INVALID
        else:
            detail = '; '.join(_flatten(data)) if isinstance(data, list) else str(data)
    elif isinstance(data, dict) and 'detail' in data:
        detail = str(data['detail'])
    else:
        detail = str(data)

    if isinstance(exc, exceptions.NotAuthenticated) or isinstance(exc, exceptions.AuthenticationFailed):
        detail = detail or 'Authentication required.'

    payload = {'status': response.status_code, 'detail': detail, 'fields': fields}
    code = getattr(exc, 'default_code', None)
    if code:
        payload['code'] = code
    response.data = payload
    return response
