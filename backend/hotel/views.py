from datetime import timedelta
from decimal import Decimal

from django.db import connection, transaction
from django.db.models import Count, Q
from django_filters import rest_framework as df
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, OpenApiResponse, extend_schema, extend_schema_view, inline_serializer
from rest_framework import mixins, serializers as rf, status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.serializers import TokenObtainPairSerializer
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.views import TokenObtainPairView, TokenRefreshView

from accounts.models import User
from accounts.permissions import ActionPermission

from . import serializers as S
from . import services
from .exceptions import Invalid
from .models import (
    AuditLog, CancellationPolicy, Charge, Guest, Hotel, HousekeepingTask, Invoice, MaintenanceBlock, Payment, RatePlan,
    Reservation, Room, RoomType, Stay,
)

PERMS = [IsAuthenticated, ActionPermission]


def money_json(value):
    """Money as exact 2-dp strings everywhere (same as serializer DecimalFields), never floats."""
    if isinstance(value, Decimal):
        return f'{value:.2f}'
    if isinstance(value, dict):
        return {k: money_json(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [money_json(v) for v in value]
    return value


def is_guest(user):
    return getattr(user, 'role', None) == User.Role.GUEST


def validated(serializer_cls, data, **kw):
    ser = serializer_cls(data=data, **kw)
    ser.is_valid(raise_exception=True)
    return ser.validated_data


class TenantMixin:
    """Scope every queryset to the caller's hotel; other tenants' rows are invisible (404)."""

    permission_classes = PERMS
    model = None

    def base_queryset(self):
        if getattr(self, 'swagger_fake_view', False):  # OpenAPI schema generation (no user)
            return self.model.objects.none()
        return self.model.objects.filter(hotel_id=self.request.user.hotel_id)

    def get_queryset(self):
        return self.base_queryset()


# ── auth ─────────────────────────────────────────────────────────────────────
class LoginSerializer(TokenObtainPairSerializer):
    default_error_messages = {'no_active_account': 'Invalid username or password.'}

    def validate(self, attrs):
        attrs['username'] = (attrs.get('username') or '').strip().lower()
        data = super().validate(attrs)
        data['user'] = S.MeSerializer(self.user).data
        return data


@extend_schema(tags=['auth'], summary='Sign in (JWT access + refresh tokens)')
class LoginView(TokenObtainPairView):
    serializer_class = LoginSerializer
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'login'

    def post(self, request, *args, **kwargs):
        response = super().post(request, *args, **kwargs)
        if response.status_code == 200:
            user = User.objects.get(username=request.data.get('username', '').strip().lower())
            services.audit(user, 'auth.login', 'User', user.id, f'{user.username} signed in', request)
        return response


@extend_schema(tags=['auth'], summary='Exchange a refresh token for a new access token (rotating)')
class RefreshView(TokenRefreshView):
    pass


@extend_schema(tags=['auth'], summary='Sign out (blacklists the refresh token)',
               request=inline_serializer('Logout', {'refresh': rf.CharField()}), responses={205: None})
class LogoutView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        token = request.data.get('refresh')
        if not token:
            raise Invalid({'refresh': ['Refresh token is required.']})
        try:
            RefreshToken(token).blacklist()
        except TokenError:
            raise Invalid({'refresh': ['Token is invalid or already revoked.']})
        services.audit(request.user, 'auth.logout', 'User', request.user.id, f'{request.user.username} signed out', request)
        return Response(status=status.HTTP_205_RESET_CONTENT)


@extend_schema(tags=['auth'], summary='Current user, role, hotel and permissions', responses=S.MeSerializer)
class MeView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response(S.MeSerializer(request.user).data)


@extend_schema(tags=['auth'], summary='Guest self-registration (creates a guest account and profile)',
               request=S.RegisterSerializer, responses={201: S.MeSerializer})
class RegisterView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'login'

    @transaction.atomic
    def post(self, request):
        data = validated(S.RegisterSerializer, request.data)
        user = User(username=data['username'], email=data['email'].lower(), first_name=data['first_name'].strip(),
                    last_name=data['last_name'].strip(), role=User.Role.GUEST, hotel=data['hotel'])
        user.set_password(data['password'])
        user.save()
        Guest.objects.create(hotel=data['hotel'], user=user, first_name=user.first_name, last_name=user.last_name,
                             email=user.email, phone=data['phone'].strip(), country=data['country'].upper())
        services.audit(user, 'auth.register', 'User', user.id, f'Guest account {user.username} registered', request, hotel_id=data['hotel'].id)
        return Response(S.MeSerializer(user).data, status=status.HTTP_201_CREATED)


@extend_schema(tags=['system'], summary='Health check (app + database)', auth=[],
               responses=inline_serializer('Health', {'status': rf.CharField(), 'database': rf.CharField()}))
class HealthView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request):
        try:
            with connection.cursor() as c:
                c.execute('SELECT 1')
            return Response({'status': 'ok', 'database': 'ok'})
        except Exception:  # noqa: BLE001 — report, never leak details
            return Response({'status': 'degraded', 'database': 'unavailable'}, status=status.HTTP_503_SERVICE_UNAVAILABLE)


# ── hotel settings ───────────────────────────────────────────────────────────
@extend_schema(tags=['settings'])
class HotelView(APIView):
    permission_classes = PERMS
    action_perms = {'get': 'authenticated', 'patch': ['settings.manage'], 'put': ['settings.manage']}

    def get_object(self):
        return Hotel.objects.get(pk=self.request.user.hotel_id)

    @extend_schema(summary='Current hotel', responses=S.HotelSerializer)
    def get(self, request):
        return Response(S.HotelSerializer(self.get_object()).data)

    @extend_schema(summary='Update hotel settings (manager)', request=S.HotelSerializer, responses=S.HotelSerializer)
    @transaction.atomic
    def patch(self, request):
        hotel = Hotel.objects.select_for_update().get(pk=request.user.hotel_id)
        ser = S.HotelSerializer(hotel, data=request.data, partial=True, context={'request': request})
        ser.is_valid(raise_exception=True)
        ser.save()
        for inv in Invoice.objects.filter(hotel=hotel, status=Invoice.Status.OPEN):
            services.refresh_invoice(inv)  # in-house folios follow the new tax rate
        services.audit(request.user, 'hotel.update', 'Hotel', hotel.id, 'Hotel settings updated', request)
        return Response(ser.data)

    put = patch


class AuditedModelViewSet(TenantMixin, mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin,
                          mixins.UpdateModelMixin, viewsets.GenericViewSet):
    """CRUD (no hard delete — records are deactivated instead, preserving history)."""

    entity = ''
    audit_prefix = ''

    def audit_label(self, obj):
        return str(obj)

    @transaction.atomic
    def perform_create(self, serializer):
        obj = serializer.save(hotel_id=self.request.user.hotel_id)
        services.audit(self.request.user, f'{self.audit_prefix}.create', self.entity, obj.id, f'{self.entity} {self.audit_label(obj)} created', self.request)

    @transaction.atomic
    def perform_update(self, serializer):
        obj = serializer.save()
        services.audit(self.request.user, f'{self.audit_prefix}.update', self.entity, obj.id, f'{self.entity} {self.audit_label(obj)} updated', self.request)


# ── F11 cancellation policies ────────────────────────────────────────────────
@extend_schema_view(list=extend_schema(summary='F11 · List cancellation policies'), create=extend_schema(summary='F11 · Create policy (manager)'))
@extend_schema(tags=['F11 cancellation rules'])
class CancellationPolicyViewSet(AuditedModelViewSet):
    model = CancellationPolicy
    serializer_class = S.CancellationPolicySerializer
    entity, audit_prefix = 'CancellationPolicy', 'policy'
    search_fields = ['name', 'description']
    ordering_fields = ['name', 'free_cancel_hours']
    readers = ['roomtype.view', 'reservation.view', 'settings.manage', 'availability.search']  # guests see policy terms
    action_perms = {'list': readers, 'retrieve': readers, 'default': ['settings.manage']}


# ── F01 room types & rate plans ──────────────────────────────────────────────
class RoomTypeFilter(df.FilterSet):
    active = df.BooleanFilter(field_name='is_active')

    class Meta:
        model = RoomType
        fields = ['active', 'capacity']


@extend_schema(tags=['F01 room types & rate plans'])
class RoomTypeViewSet(AuditedModelViewSet):
    model = RoomType
    serializer_class = S.RoomTypeSerializer
    filterset_class = RoomTypeFilter
    entity, audit_prefix = 'RoomType', 'roomtype'
    search_fields = ['code', 'name', 'description']
    ordering_fields = ['code', 'name', 'base_rate', 'capacity']
    action_perms = {'list': ['roomtype.view', 'availability.search'], 'retrieve': ['roomtype.view', 'availability.search'], 'default': ['roomtype.manage']}

    def get_queryset(self):
        qs = super().get_queryset()
        return qs.filter(is_active=True) if is_guest(self.request.user) else qs

    def audit_label(self, obj):
        return obj.code


class RatePlanFilter(df.FilterSet):
    active = df.BooleanFilter(field_name='is_active')
    room_type = df.NumberFilter(field_name='room_type_id')

    class Meta:
        model = RatePlan
        fields = ['active', 'room_type', 'includes_breakfast']


@extend_schema(tags=['F01 room types & rate plans'])
class RatePlanViewSet(AuditedModelViewSet):
    model = RatePlan
    serializer_class = S.RatePlanSerializer
    filterset_class = RatePlanFilter
    entity, audit_prefix = 'RatePlan', 'rateplan'
    search_fields = ['code', 'name', 'room_type__name']
    ordering_fields = ['nightly_rate', 'code', 'name']
    action_perms = {'list': ['roomtype.view', 'availability.search'], 'retrieve': ['roomtype.view', 'availability.search'], 'default': ['roomtype.manage']}

    def get_queryset(self):
        qs = super().get_queryset().select_related('room_type', 'cancellation_policy')
        return qs.filter(is_active=True) if is_guest(self.request.user) else qs

    def audit_label(self, obj):
        return f'{obj.room_type.code}/{obj.code} (existing reservations keep their booked rate)'


# ── F02 room inventory ───────────────────────────────────────────────────────
class RoomFilter(df.FilterSet):
    active = df.BooleanFilter(field_name='is_active')
    room_type = df.NumberFilter(field_name='room_type_id')
    status = df.CharFilter(method='filter_status', help_text='Derived status: available, occupied, dirty, cleaning, maintenance, inactive')

    class Meta:
        model = Room
        fields = ['active', 'room_type', 'floor', 'housekeeping_status', 'status']

    def filter_status(self, qs, name, value):
        status_map = services.room_status_map(self.request.user.hotel_id)
        wanted = {v.strip() for v in value.split(',') if v.strip()}
        return qs.filter(pk__in=[pk for pk, s in status_map.items() if s in wanted])


@extend_schema(tags=['F02 room inventory'])
class RoomViewSet(AuditedModelViewSet):
    model = Room
    serializer_class = S.RoomSerializer
    filterset_class = RoomFilter
    entity, audit_prefix = 'Room', 'room'
    search_fields = ['number', 'room_type__name', 'room_type__code', 'notes']
    ordering_fields = ['number', 'floor']
    action_perms = {'list': ['room.view'], 'retrieve': ['room.view'], 'housekeeping': ['housekeeping.manage'], 'default': ['room.manage']}

    def get_queryset(self):
        return super().get_queryset().select_related('room_type')

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        if getattr(self.request, 'user', None) and self.request.user.is_authenticated and self.request.user.hotel_id:
            ctx['status_map'] = services.room_status_map(self.request.user.hotel_id)
        return ctx

    def audit_label(self, obj):
        return obj.number

    @extend_schema(summary='Set room housekeeping status (clean/dirty)', request=S.RoomHousekeepingSerializer, responses=S.RoomSerializer)
    @action(detail=True, methods=['post'])
    def housekeeping(self, request, pk=None):
        data = validated(S.RoomHousekeepingSerializer, request.data)
        room = services.set_room_housekeeping(request.user, pk, data['housekeeping_status'], request)
        return Response(S.RoomSerializer(room, context=self.get_serializer_context()).data)


# ── F03 availability search & quotes ────────────────────────────────────────
@extend_schema(tags=['F03 availability search'], summary='Search available room types, rooms and quotes for dates',
               parameters=[S.AvailabilityQuerySerializer], responses=OpenApiTypes.OBJECT)
class AvailabilityView(APIView):
    permission_classes = PERMS
    action_perms = {'get': ['availability.search']}

    def get(self, request):
        q = validated(S.AvailabilityQuerySerializer, request.query_params)
        return Response(money_json(services.search_availability(request.user, **q)))


@extend_schema(tags=['F03 availability search'], summary='Rate quote for a plan and dates (step 2)', request=S.QuoteSerializer, responses=OpenApiTypes.OBJECT)
class QuoteView(APIView):
    permission_classes = PERMS
    action_perms = {'post': ['availability.search']}

    def post(self, request):
        return Response(money_json(services.quote_for(request.user, **validated(S.QuoteSerializer, request.data))))


# ── F05 guest profiles ───────────────────────────────────────────────────────
class GuestFilter(df.FilterSet):
    class Meta:
        model = Guest
        fields = ['vip', 'country']


@extend_schema(tags=['F05 guest profiles'])
class GuestViewSet(AuditedModelViewSet):
    model = Guest
    serializer_class = S.GuestSerializer
    filterset_class = GuestFilter
    entity, audit_prefix = 'Guest', 'guest'
    search_fields = ['first_name', 'last_name', 'email', 'phone', 'id_document']
    ordering_fields = ['last_name', 'first_name', 'created_at']
    action_perms = {'list': ['guest.view', 'profile.edit_own'], 'retrieve': ['guest.view', 'profile.edit_own'], 'create': ['guest.manage'],
                    'update': ['guest.manage', 'profile.edit_own'], 'partial_update': ['guest.manage', 'profile.edit_own']}

    def get_queryset(self):
        qs = super().get_queryset().annotate(reservation_count=Count('reservations'))
        if is_guest(self.request.user):
            qs = qs.filter(user=self.request.user)
        return qs

    def perform_update(self, serializer):
        super().perform_update(serializer)
        g = serializer.instance
        if g.user_id and is_guest(self.request.user):  # keep the account name in sync with the profile
            User.objects.filter(pk=g.user_id).update(first_name=g.first_name, last_name=g.last_name, email=g.email)

    def audit_label(self, obj):
        return obj.full_name


# ── F04 reservations, calendar; F06 check-in / check-out; F11 cancellation ─
class ReservationFilter(df.FilterSet):
    status = df.CharFilter(method='filter_status', help_text='Comma-separated, e.g. confirmed,checked_in')
    date_from = df.DateFilter(method='filter_from', label='from', help_text='Stays overlapping on/after this date')
    date_to = df.DateFilter(method='filter_to', label='to', help_text='Stays overlapping on/before this date')
    room = df.NumberFilter(field_name='room_id')
    guest = df.NumberFilter(field_name='guest_id')
    room_type = df.NumberFilter(field_name='room_type_id')
    arrival = df.DateFilter(field_name='check_in')
    departure = df.DateFilter(field_name='check_out')

    class Meta:
        model = Reservation
        fields = ['status', 'room', 'guest', 'room_type', 'arrival', 'departure', 'source']

    def filter_status(self, qs, name, value):
        return qs.filter(status__in=[v.strip() for v in value.split(',') if v.strip()])

    def filter_from(self, qs, name, value):
        return qs.filter(check_out__gt=value)

    def filter_to(self, qs, name, value):
        return qs.filter(check_in__lte=value)


@extend_schema(tags=['F04 reservations & calendar'])
class ReservationViewSet(TenantMixin, mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    model = Reservation
    serializer_class = S.ReservationSerializer
    filterset_class = ReservationFilter
    search_fields = ['code', 'guest__first_name', 'guest__last_name', 'guest__email', 'room__number']
    ordering_fields = ['check_in', 'check_out', 'code', 'created_at', 'status']
    ordering = ['check_in', 'code']
    view_perms = ['reservation.view', 'frontdesk.operate', 'reservation.create_own']
    action_perms = {
        'list': view_perms, 'retrieve': view_perms, 'cancel_preview': view_perms,
        'create': ['reservation.create', 'reservation.create_own'],
        'partial_update': ['reservation.update'], 'confirm': ['reservation.update'],
        'cancel': ['reservation.cancel', 'reservation.cancel_own'],
        'no_show': ['frontdesk.operate'], 'check_in': ['frontdesk.operate'], 'check_out': ['frontdesk.operate'],
    }

    def get_queryset(self):
        qs = super().get_queryset().select_related('guest', 'room', 'room_type', 'rate_plan', 'invoice', 'stay')
        if is_guest(self.request.user):
            qs = qs.filter(guest__user=self.request.user)
        return qs

    def _out(self, res, code=status.HTTP_200_OK, **extra):
        res = self.get_queryset().get(pk=res.pk)
        return Response({**S.ReservationSerializer(res).data, **extra}, status=code)

    @extend_schema(summary='Create reservation (step 3) — availability is re-checked under lock', request=S.ReservationCreateSerializer,
                   responses={201: S.ReservationSerializer, 400: OpenApiResponse(description='Field errors'), 409: OpenApiResponse(description='Room no longer available')})
    def create(self, request):
        res = services.create_reservation(request.user, validated(S.ReservationCreateSerializer, request.data), request)
        return self._out(res, status.HTTP_201_CREATED)

    @extend_schema(summary='Modify dates / room / party (pending, confirmed; in-house: departure only)', request=S.ReservationUpdateSerializer,
                   responses=S.ReservationSerializer)
    def partial_update(self, request, pk=None):
        res = services.update_reservation(request.user, pk, validated(S.ReservationUpdateSerializer, request.data), request)
        return self._out(res)

    @extend_schema(summary='Confirm a pending reservation', request=None, responses=S.ReservationSerializer)
    @action(detail=True, methods=['post'])
    def confirm(self, request, pk=None):
        return self._out(services.confirm_reservation(request.user, pk, request))

    @extend_schema(summary='F11 · Preview the cancellation fee under the plan’s policy', responses=OpenApiTypes.OBJECT)
    @action(detail=True, methods=['get'], url_path='cancel-preview')
    def cancel_preview(self, request, pk=None):
        return Response(money_json(services.cancel_preview(request.user, pk)))

    @extend_schema(summary='F11 · Cancel (applies policy fee, releases the room)', request=S.ReasonSerializer, responses=S.ReservationSerializer)
    @action(detail=True, methods=['post'])
    def cancel(self, request, pk=None):
        out = services.cancel_reservation(request.user, pk, validated(S.ReasonSerializer, request.data)['reason'], request)
        return self._out(out['reservation'], fee=str(out['fee']))

    @extend_schema(summary='Mark a confirmed arrival as no-show', request=None, responses=S.ReservationSerializer)
    @action(detail=True, methods=['post'], url_path='no-show')
    def no_show(self, request, pk=None):
        return self._out(services.mark_no_show(request.user, pk, request))

    @extend_schema(tags=['F06 check-in & check-out'], summary='Check in (step 4): creates Stay, opens invoice, room occupied',
                   request=S.CheckInSerializer, responses=S.ReservationSerializer)
    @action(detail=True, methods=['post'], url_path='check-in')
    def check_in(self, request, pk=None):
        data = validated(S.CheckInSerializer, request.data)
        return self._out(services.check_in(request.user, pk, data.get('room_id'), request)['reservation'])

    @extend_schema(tags=['F06 check-in & check-out'], summary='Check out (step 6): issues invoice, room → dirty, cleaning task created',
                   request=None, responses=S.ReservationSerializer)
    @action(detail=True, methods=['post'], url_path='check-out')
    def check_out(self, request, pk=None):
        out = services.check_out(request.user, pk, request)
        return self._out(out['reservation'], housekeeping_task=S.HousekeepingTaskSerializer(out['task']).data)


@extend_schema(tags=['F04 reservations & calendar'], summary='Calendar grid: rooms, reservations and maintenance blocks in a date range',
               parameters=[OpenApiParameter('from', OpenApiTypes.DATE), OpenApiParameter('to', OpenApiTypes.DATE)], responses=OpenApiTypes.OBJECT)
class CalendarView(APIView):
    permission_classes = PERMS
    action_perms = {'get': ['reservation.view']}

    def get(self, request):
        q = validated(S.RangeQuerySerializer, request.query_params)
        start = q.get('date_from') or services.today()
        end = q.get('date_to') or start + timedelta(days=13)
        if end < start:
            raise Invalid({'to': ['End date must be on or after start date.']})
        if (end - start).days > 62:
            raise Invalid({'to': ['The calendar shows at most 62 days at a time.']})
        H = request.user.hotel_id
        end_excl = end + timedelta(days=1)
        rooms = Room.objects.filter(hotel_id=H).select_related('room_type')
        status_map = services.room_status_map(H)
        res = (Reservation.objects.filter(hotel_id=H, check_in__lt=end_excl, check_out__gt=start)
               .exclude(status__in=[Reservation.Status.CANCELLED, Reservation.Status.NO_SHOW])
               .select_related('guest', 'room', 'room_type', 'rate_plan', 'invoice', 'stay'))
        blocks = MaintenanceBlock.objects.filter(hotel_id=H, start_date__lt=end_excl, end_date__gte=start).exclude(
            status=MaintenanceBlock.Status.CANCELLED).select_related('room', 'created_by')
        return Response({
            'from': start, 'to': end,
            'rooms': S.RoomSerializer(rooms, many=True, context={'request': request, 'status_map': status_map}).data,
            'reservations': S.ReservationSerializer(res, many=True).data,
            'maintenance_blocks': S.MaintenanceBlockSerializer(blocks, many=True).data,
        })


class StayFilter(df.FilterSet):
    class Meta:
        model = Stay
        fields = ['status', 'room']


@extend_schema(tags=['F06 check-in & check-out'])
class StayViewSet(TenantMixin, mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    model = Stay
    serializer_class = S.StaySerializer
    filterset_class = StayFilter
    search_fields = ['reservation__code', 'reservation__guest__last_name', 'room__number']
    ordering_fields = ['checked_in_at', 'checked_out_at']
    action_perms = {'default': ['frontdesk.operate', 'reservation.view']}

    def get_queryset(self):
        return super().get_queryset().select_related('reservation__guest', 'room', 'checked_in_by', 'checked_out_by')


# ── F09 service charges ──────────────────────────────────────────────────────
class ChargeFilter(df.FilterSet):
    reservation = df.NumberFilter(field_name='reservation_id')
    posted_from = df.DateFilter(field_name='posted_at', lookup_expr='date__gte')
    posted_to = df.DateFilter(field_name='posted_at', lookup_expr='date__lte')

    class Meta:
        model = Charge
        fields = ['reservation', 'category', 'is_void', 'posted_from', 'posted_to']


@extend_schema(tags=['F09 service charges'])
class ChargeViewSet(TenantMixin, mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    model = Charge
    serializer_class = S.ChargeSerializer
    filterset_class = ChargeFilter
    search_fields = ['description', 'reservation__code', 'reservation__guest__last_name', 'reservation__room__number']
    ordering_fields = ['posted_at', 'amount']
    action_perms = {'list': ['charge.view', 'invoice.view_own'], 'retrieve': ['charge.view', 'invoice.view_own'],
                    'create': ['charge.post'], 'void': ['charge.post']}

    def get_queryset(self):
        qs = super().get_queryset().select_related('reservation__guest', 'reservation__room', 'posted_by')
        if is_guest(self.request.user):  # guests see the charges on their own folio only
            qs = qs.filter(reservation__guest__user=self.request.user, is_void=False)
        return qs

    @extend_schema(summary='Post a charge to an in-house reservation (step 5) — updates the invoice', request=S.ChargeCreateSerializer,
                   responses={201: S.ChargeSerializer})
    def create(self, request):
        ch = services.post_charge(request.user, validated(S.ChargeCreateSerializer, request.data), request)
        return Response(S.ChargeSerializer(self.get_queryset().get(pk=ch.pk)).data, status=status.HTTP_201_CREATED)

    @extend_schema(summary='Void a charge (reason required)', request=S.ReasonSerializer, responses=S.ChargeSerializer)
    @action(detail=True, methods=['post'])
    def void(self, request, pk=None):
        ch = services.void_charge(request.user, pk, validated(S.ReasonSerializer, request.data)['reason'], request)
        return Response(S.ChargeSerializer(self.get_queryset().get(pk=ch.pk)).data)


# ── F10 invoices & payments ──────────────────────────────────────────────────
class InvoiceFilter(df.FilterSet):
    status = df.CharFilter(method='filter_status')
    reservation = df.NumberFilter(field_name='reservation_id')
    outstanding = df.BooleanFilter(method='filter_outstanding')

    class Meta:
        model = Invoice
        fields = ['status', 'reservation', 'outstanding']

    def filter_status(self, qs, name, value):
        return qs.filter(status__in=[v.strip() for v in value.split(',') if v.strip()])

    def filter_outstanding(self, qs, name, value):
        from django.db.models import F
        return qs.filter(total__gt=F('amount_paid')).exclude(status='void') if value else qs


@extend_schema(tags=['F10 invoices & payments'])
class InvoiceViewSet(TenantMixin, mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    model = Invoice
    filterset_class = InvoiceFilter
    search_fields = ['number', 'reservation__code', 'reservation__guest__last_name', 'reservation__guest__first_name']
    ordering_fields = ['created_at', 'total', 'number', 'issued_at']
    action_perms = {'list': ['invoice.view', 'invoice.view_own'], 'retrieve': ['invoice.view', 'invoice.view_own'], 'void': ['invoice.manage']}

    def get_serializer_class(self):
        return S.InvoiceDetailSerializer if self.action == 'retrieve' else S.InvoiceSerializer

    def get_queryset(self):
        qs = super().get_queryset().select_related('reservation__guest', 'reservation__room', 'reservation__room_type',
                                                   'reservation__rate_plan', 'hotel').prefetch_related('payments')
        if is_guest(self.request.user):
            qs = qs.filter(reservation__guest__user=self.request.user)
        return qs

    @extend_schema(summary='Void an unpaid invoice (manager)', request=S.ReasonSerializer, responses=S.InvoiceDetailSerializer)
    @action(detail=True, methods=['post'])
    def void(self, request, pk=None):
        inv = services.void_invoice(request.user, pk, validated(S.ReasonSerializer, request.data)['reason'], request)
        return Response(S.InvoiceDetailSerializer(self.get_queryset().get(pk=inv.pk)).data)


class PaymentFilter(df.FilterSet):
    invoice = df.NumberFilter(field_name='invoice_id')

    class Meta:
        model = Payment
        fields = ['invoice', 'method']


@extend_schema(tags=['F10 invoices & payments'])
class PaymentViewSet(TenantMixin, mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    model = Payment
    serializer_class = S.PaymentSerializer
    filterset_class = PaymentFilter
    search_fields = ['reference', 'invoice__number']
    ordering_fields = ['created_at', 'amount']
    action_perms = {'list': ['payment.record', 'invoice.view', 'invoice.view_own'], 'retrieve': ['payment.record', 'invoice.view', 'invoice.view_own'],
                    'create': ['payment.record', 'payment.pay_own']}

    def get_queryset(self):
        qs = super().get_queryset().select_related('invoice', 'created_by')
        if is_guest(self.request.user):
            qs = qs.filter(invoice__reservation__guest__user=self.request.user)
        return qs

    @extend_schema(summary='Record a SIMULATED payment (no real processing); cannot exceed the balance',
                   request=S.PaymentCreateSerializer, responses={201: S.PaymentSerializer})
    def create(self, request):
        pay = services.record_payment(request.user, validated(S.PaymentCreateSerializer, request.data), request)
        return Response(S.PaymentSerializer(self.get_queryset().get(pk=pay.pk)).data, status=status.HTTP_201_CREATED)


# ── F07 housekeeping ─────────────────────────────────────────────────────────
class TaskFilter(df.FilterSet):
    status = df.CharFilter(method='filter_status')
    room = df.NumberFilter(field_name='room_id')
    assigned_to = df.CharFilter(method='filter_assignee', help_text='User id, "me" or "none"')

    class Meta:
        model = HousekeepingTask
        fields = ['status', 'room', 'task_type', 'priority', 'due_date', 'assigned_to']

    def filter_status(self, qs, name, value):
        return qs.filter(status__in=[v.strip() for v in value.split(',') if v.strip()])

    def filter_assignee(self, qs, name, value):
        if value == 'me':
            return qs.filter(assigned_to=self.request.user)
        if value == 'none':
            return qs.filter(assigned_to__isnull=True)
        return qs.filter(assigned_to_id=value) if value.isdigit() else qs.none()


@extend_schema(tags=['F07 housekeeping'])
class HousekeepingTaskViewSet(TenantMixin, mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    model = HousekeepingTask
    serializer_class = S.HousekeepingTaskSerializer
    filterset_class = TaskFilter
    search_fields = ['room__number', 'notes', 'reservation__code']
    ordering_fields = ['due_date', 'priority', 'status', 'created_at']
    work = ['housekeeping.work', 'housekeeping.manage']
    action_perms = {'list': ['housekeeping.view'], 'retrieve': ['housekeeping.view'], 'create': ['housekeeping.manage'],
                    'assign': work, 'start': work, 'complete': work, 'reopen': work}

    def get_queryset(self):
        qs = super().get_queryset().select_related('room', 'reservation', 'assigned_to')
        user = self.request.user
        if getattr(user, 'role', None) == User.Role.HOUSEKEEPER:  # own tasks plus unassigned ones they may claim
            qs = qs.filter(Q(assigned_to=user) | Q(assigned_to__isnull=True))
        return qs

    def _out(self, task, code=status.HTTP_200_OK):
        return Response(S.HousekeepingTaskSerializer(HousekeepingTask.objects.select_related('room', 'reservation', 'assigned_to').get(pk=task.pk)).data, status=code)

    @extend_schema(summary='Create a housekeeping task', request=S.HousekeepingTaskCreateSerializer, responses={201: S.HousekeepingTaskSerializer})
    def create(self, request):
        return self._out(services.create_task(request.user, validated(S.HousekeepingTaskCreateSerializer, request.data), request), status.HTTP_201_CREATED)

    @extend_schema(summary='Assign / unassign (housekeepers may claim unassigned tasks)', request=S.AssignSerializer, responses=S.HousekeepingTaskSerializer)
    @action(detail=True, methods=['post'])
    def assign(self, request, pk=None):
        return self._out(services.assign_task(request.user, pk, validated(S.AssignSerializer, request.data)['assigned_to_id'], request))

    @extend_schema(summary='Start cleaning (room → cleaning in progress)', request=None, responses=S.HousekeepingTaskSerializer)
    @action(detail=True, methods=['post'])
    def start(self, request, pk=None):
        return self._out(services.advance_task(request.user, pk, HousekeepingTask.Status.IN_PROGRESS, request))

    @extend_schema(summary='Complete (step 7: room → clean, available for sale)', request=None, responses=S.HousekeepingTaskSerializer)
    @action(detail=True, methods=['post'])
    def complete(self, request, pk=None):
        return self._out(services.advance_task(request.user, pk, HousekeepingTask.Status.COMPLETED, request))

    @extend_schema(summary='Put an in-progress task back to pending', request=None, responses=S.HousekeepingTaskSerializer)
    @action(detail=True, methods=['post'])
    def reopen(self, request, pk=None):
        return self._out(services.advance_task(request.user, pk, HousekeepingTask.Status.PENDING, request))


# ── F08 maintenance blocking ─────────────────────────────────────────────────
class BlockFilter(df.FilterSet):
    room = df.NumberFilter(field_name='room_id')
    date_from = df.DateFilter(field_name='end_date', lookup_expr='gte', label='from')
    date_to = df.DateFilter(field_name='start_date', lookup_expr='lte', label='to')

    class Meta:
        model = MaintenanceBlock
        fields = ['status', 'room', 'date_from', 'date_to']


@extend_schema(tags=['F08 maintenance blocking'])
class MaintenanceBlockViewSet(TenantMixin, mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    model = MaintenanceBlock
    serializer_class = S.MaintenanceBlockSerializer
    filterset_class = BlockFilter
    search_fields = ['reason', 'room__number']
    ordering_fields = ['start_date', 'end_date', 'created_at']
    action_perms = {'list': ['maintenance.view'], 'retrieve': ['maintenance.view'], 'default': ['maintenance.manage']}

    def get_queryset(self):
        return super().get_queryset().select_related('room', 'created_by')

    def _out(self, block, code=status.HTTP_200_OK):
        return Response(S.MaintenanceBlockSerializer(self.get_queryset().get(pk=block.pk)).data, status=code)

    @extend_schema(summary='Block a room for maintenance (rejected if reservations overlap)', request=S.MaintenanceBlockWriteSerializer,
                   responses={201: S.MaintenanceBlockSerializer})
    def create(self, request):
        return self._out(services.save_block(request.user, validated(S.MaintenanceBlockWriteSerializer, request.data), None, request), status.HTTP_201_CREATED)

    @extend_schema(summary='Edit a scheduled block', request=S.MaintenanceBlockWriteSerializer, responses=S.MaintenanceBlockSerializer)
    def partial_update(self, request, pk=None):
        own = services.own(MaintenanceBlock, request.user, pk, 'Maintenance block')
        data = {'room_id': own.room_id, 'reason': own.reason, 'start_date': own.start_date, 'end_date': own.end_date}
        data.update(validated(S.MaintenanceBlockWriteSerializer, {**{k: str(v) for k, v in data.items()}, **request.data}))
        return self._out(services.save_block(request.user, data, pk, request))

    @extend_schema(summary='Complete (room returns via a deep-clean task)', request=None, responses=S.MaintenanceBlockSerializer)
    @action(detail=True, methods=['post'])
    def complete(self, request, pk=None):
        return self._out(services.close_block(request.user, pk, MaintenanceBlock.Status.COMPLETED, request))

    @extend_schema(summary='Cancel a scheduled block', request=None, responses=S.MaintenanceBlockSerializer)
    @action(detail=True, methods=['post'])
    def cancel(self, request, pk=None):
        return self._out(services.close_block(request.user, pk, MaintenanceBlock.Status.CANCELLED, request))


# ── users & audit ────────────────────────────────────────────────────────────
class UserFilter(df.FilterSet):
    active = df.BooleanFilter(field_name='is_active')

    class Meta:
        model = User
        fields = ['role', 'active']


@extend_schema(tags=['users & roles'])
class UserViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin, mixins.UpdateModelMixin, viewsets.GenericViewSet):
    permission_classes = PERMS
    serializer_class = S.UserSerializer
    filterset_class = UserFilter
    search_fields = ['username', 'first_name', 'last_name', 'email']
    ordering_fields = ['username', 'role', 'last_login']
    action_perms = {'housekeepers': ['housekeeping.manage', 'users.manage'], 'default': ['users.manage']}

    def get_queryset(self):
        if getattr(self, 'swagger_fake_view', False):
            return User.objects.none()
        return User.objects.filter(hotel_id=self.request.user.hotel_id)

    @transaction.atomic
    def perform_create(self, serializer):
        u = serializer.save()
        services.audit(self.request.user, 'user.create', 'User', u.id, f'User {u.username} created as {u.role}', self.request)

    @transaction.atomic
    def perform_update(self, serializer):
        before = serializer.instance.role
        u = serializer.save()
        extra = f' (role {before} → {u.role})' if before != u.role else ''
        services.audit(self.request.user, 'user.update', 'User', u.id, f"User {u.username} updated{extra}{'' if u.is_active else ' — deactivated'}", self.request)

    @extend_schema(summary='Active housekeepers (for task assignment)',
                   responses=inline_serializer('Housekeeper', {'id': rf.IntegerField(), 'name': rf.CharField(), 'username': rf.CharField()}, many=True))
    @action(detail=False, methods=['get'], pagination_class=None)
    def housekeepers(self, request):
        qs = self.get_queryset().filter(role=User.Role.HOUSEKEEPER, is_active=True)
        return Response([{'id': u.id, 'name': u.full_name, 'username': u.username} for u in qs])


class AuditFilter(df.FilterSet):
    date_from = df.DateFilter(field_name='created_at', lookup_expr='date__gte', label='from')
    date_to = df.DateFilter(field_name='created_at', lookup_expr='date__lte', label='to')

    class Meta:
        model = AuditLog
        fields = ['action', 'entity', 'user', 'date_from', 'date_to']


@extend_schema(tags=['settings'])
class AuditLogViewSet(TenantMixin, mixins.ListModelMixin, viewsets.GenericViewSet):
    model = AuditLog
    serializer_class = S.AuditLogSerializer
    filterset_class = AuditFilter
    search_fields = ['action', 'detail', 'entity']
    ordering_fields = ['created_at']
    action_perms = {'default': ['audit.view']}

    def get_queryset(self):
        return super().get_queryset().select_related('user')


# ── F12 dashboards & reports ─────────────────────────────────────────────────
@extend_schema(tags=['F12 occupancy & revenue'], summary='Occupancy & revenue report for a date range (defaults to month-to-date)',
               parameters=[OpenApiParameter('from', OpenApiTypes.DATE), OpenApiParameter('to', OpenApiTypes.DATE)], responses=OpenApiTypes.OBJECT)
class ReportView(APIView):
    permission_classes = PERMS
    action_perms = {'get': ['dashboard.view']}

    def get(self, request):
        q = validated(S.RangeQuerySerializer, request.query_params)
        start, end = S.default_range()
        return Response(money_json(services.report(request.user, q.get('date_from') or start, q.get('date_to') or end)))


@extend_schema(tags=['F12 occupancy & revenue'], summary="Today's operational dashboard", responses=OpenApiTypes.OBJECT)
class DashboardView(APIView):
    permission_classes = PERMS
    action_perms = {'get': ['dashboard.view']}

    def get(self, request):
        return Response(money_json(services.dashboard(request.user)))

