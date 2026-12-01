import re

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers

from accounts.models import User

from . import services
from .models import (
    AuditLog, CancellationPolicy, Charge, Guest, Hotel, HousekeepingTask, Invoice, MaintenanceBlock, Payment, RatePlan,
    Reservation, Room, RoomType, Stay,
)

CODE_RE = re.compile(r'^[A-Z0-9]{2,6}$')
ROOM_NO_RE = re.compile(r'^[A-Za-z0-9-]{1,6}$')
PHONE_RE = re.compile(r'^\+?[0-9 ()-]{7,20}$')
EMAIL_RE = re.compile(r'^[^\s@]+@[^\s@]+\.[^\s@]+$')
USERNAME_RE = re.compile(r'^[a-z0-9._-]{3,30}$')
MONEY = {'max_digits': 12, 'decimal_places': 2}


def hotel_id_of(ser):
    return ser.context['request'].user.hotel_id


def clean(value):
    return (value or '').strip()


# ── users / auth ─────────────────────────────────────────────────────────────
class HotelBriefSerializer(serializers.ModelSerializer):
    time_zone = serializers.SerializerMethodField()

    class Meta:
        model = Hotel
        fields = ['id', 'code', 'name', 'city', 'currency', 'tax_rate', 'time_zone']

    def get_time_zone(self, obj) -> str:
        from django.conf import settings
        return settings.TIME_ZONE


class MeSerializer(serializers.ModelSerializer):
    name = serializers.CharField(source='full_name', read_only=True)
    hotel = HotelBriefSerializer(read_only=True)
    guest_id = serializers.SerializerMethodField()
    permissions = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ['id', 'username', 'name', 'first_name', 'last_name', 'email', 'role', 'hotel', 'guest_id', 'permissions', 'last_login']

    def get_guest_id(self, obj) -> int | None:
        g = getattr(obj, 'guest_profile', None)
        return g.id if g else None

    def get_permissions(self, obj) -> list[str]:
        from accounts.permissions import MATRIX
        perms = MATRIX.get(obj.role, set())
        return sorted(perms)


class UserSerializer(serializers.ModelSerializer):
    name = serializers.CharField(source='full_name', max_length=150)
    active = serializers.BooleanField(source='is_active', required=False, default=True)
    password = serializers.CharField(write_only=True, required=False, allow_blank=False, style={'input_type': 'password'})

    class Meta:
        model = User
        fields = ['id', 'username', 'name', 'email', 'role', 'active', 'password', 'last_login', 'date_joined']
        read_only_fields = ['last_login', 'date_joined']

    def validate_username(self, v):
        v = clean(v).lower()
        if not USERNAME_RE.match(v):
            raise serializers.ValidationError('3–30 chars: lowercase letters, digits, dot, dash, underscore.')
        qs = User.objects.filter(username__iexact=v)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError('Username is taken.')
        return v

    def validate_name(self, v):
        if len(clean(v)) < 3:
            raise serializers.ValidationError('Full name is required.')
        return clean(v)

    def validate(self, attrs):
        request_user = self.context['request'].user
        role = attrs.get('role', getattr(self.instance, 'role', None))
        if self.instance is None:
            if role == User.Role.GUEST:
                raise serializers.ValidationError({'role': ['Guest accounts are created through guest self-registration.']})
            if not attrs.get('password'):
                raise serializers.ValidationError({'password': ['An initial password is required.']})
        else:
            if self.instance.pk == request_user.pk and (role != User.Role.MANAGER or attrs.get('is_active') is False):
                raise serializers.ValidationError({'role': ['You cannot remove your own manager access or deactivate yourself.']})
            if role != self.instance.role and User.Role.GUEST in (role, self.instance.role):
                raise serializers.ValidationError({'role': ['Guest accounts cannot be converted to staff (or vice versa).']})
        if attrs.get('password'):
            candidate = self.instance or User(username=attrs.get('username', ''), email=attrs.get('email', ''))
            try:
                validate_password(attrs['password'], candidate)
            except DjangoValidationError as e:
                raise serializers.ValidationError({'password': list(e.messages)})
        return attrs

    def _apply_name(self, user, attrs):
        name = attrs.pop('full_name', None)
        if name is not None:
            first, _, last = name.partition(' ')
            user.first_name, user.last_name = first, last

    def create(self, attrs):
        password = attrs.pop('password')
        user = User(hotel_id=hotel_id_of(self), email=clean(attrs.get('email')).lower(), username=attrs['username'],
                    role=attrs['role'], is_active=attrs.get('is_active', True))
        self._apply_name(user, attrs)
        user.set_password(password)
        user.save()
        return user

    def update(self, user, attrs):
        password = attrs.pop('password', None)
        self._apply_name(user, attrs)
        for k, v in attrs.items():
            setattr(user, k, v.lower() if k == 'email' else v)
        if password:
            user.set_password(password)
        user.save()
        if not user.is_active:
            HousekeepingTask.objects.filter(assigned_to=user).exclude(status='completed').update(assigned_to=None)
        return user


class RegisterSerializer(serializers.Serializer):
    hotel_code = serializers.CharField(max_length=20)
    username = serializers.CharField(max_length=60)
    password = serializers.CharField(write_only=True, style={'input_type': 'password'})
    first_name = serializers.CharField(max_length=60, allow_blank=True)
    last_name = serializers.CharField(max_length=60, allow_blank=True)
    email = serializers.CharField(max_length=254)
    phone = serializers.CharField(max_length=30, allow_blank=True)
    country = serializers.CharField(max_length=60, allow_blank=True)

    def validate(self, attrs):
        errors = {}
        hotel = Hotel.objects.filter(code__iexact=clean(attrs['hotel_code'])).first()
        if hotel is None:
            errors['hotel_code'] = ['Unknown hotel.']
        username = clean(attrs['username']).lower()
        if not USERNAME_RE.match(username):
            errors['username'] = ['3–30 chars: lowercase letters, digits, dot, dash, underscore.']
        elif User.objects.filter(username__iexact=username).exists():
            errors['username'] = ['Username is taken.']
        if len(clean(attrs['first_name'])) < 2:
            errors['first_name'] = ['First name is required.']
        if len(clean(attrs['last_name'])) < 2:
            errors['last_name'] = ['Last name is required.']
        if not PHONE_RE.match(clean(attrs['phone'])):
            errors['phone'] = ['Enter a valid phone number (digits, spaces, +, -).']
        if not re.match(r'^[A-Za-z]{2}$', clean(attrs['country'])):
            errors['country'] = ['Use a 2-letter country code (e.g. KE).']
        from django.core.validators import validate_email
        try:
            validate_email(clean(attrs['email']))
        except DjangoValidationError:
            errors['email'] = ['Enter a valid email address.']
        if hotel and 'email' not in errors and Guest.objects.filter(hotel=hotel, email__iexact=attrs['email']).exists():
            errors['email'] = ['A guest with this email already exists. Ask reception to link your account.']
        try:
            validate_password(attrs['password'], User(username=username, email=attrs['email']))
        except DjangoValidationError as e:
            errors['password'] = list(e.messages)
        if errors:
            raise serializers.ValidationError(errors)
        attrs['hotel'], attrs['username'], attrs['email'] = hotel, username, clean(attrs['email']).lower()
        return attrs


# ── configuration (F01, F02, F11, hotel) ─────────────────────────────────────
class HotelSerializer(serializers.ModelSerializer):
    time_zone = serializers.SerializerMethodField()

    class Meta:
        model = Hotel
        fields = ['id', 'code', 'name', 'city', 'address', 'phone', 'email', 'currency', 'tax_rate', 'check_in_time', 'check_out_time',
                  'time_zone', 'updated_at']
        read_only_fields = ['id', 'code', 'currency', 'updated_at']

    def get_time_zone(self, obj) -> str:
        from django.conf import settings
        return settings.TIME_ZONE

    def validate_name(self, v):
        if len(clean(v)) < 3:
            raise serializers.ValidationError('Hotel name is required.')
        return clean(v)

    def validate_phone(self, v):
        if not PHONE_RE.match(clean(v)):
            raise serializers.ValidationError('Enter a valid phone number.')
        return clean(v)

    def validate_tax_rate(self, v):
        if v != int(v) or not 0 <= v <= 30:
            raise serializers.ValidationError('Tax rate must be a whole percentage 0–30.')
        return v


class CancellationPolicySerializer(serializers.ModelSerializer):
    rate_plan_count = serializers.IntegerField(source='rate_plans.count', read_only=True)

    class Meta:
        model = CancellationPolicy
        fields = ['id', 'name', 'free_cancel_hours', 'fee_type', 'fee_value', 'description', 'rate_plan_count', 'created_at', 'updated_at']

    def validate(self, attrs):
        errors = {}
        name = clean(attrs.get('name', getattr(self.instance, 'name', '')))
        if len(name) < 3:
            errors['name'] = ['Name must be at least 3 characters.']
        else:
            qs = CancellationPolicy.objects.filter(hotel_id=hotel_id_of(self), name__iexact=name)
            if self.instance:
                qs = qs.exclude(pk=self.instance.pk)
            if qs.exists():
                errors['name'] = ['A policy with this name exists.']
        hours = attrs.get('free_cancel_hours', getattr(self.instance, 'free_cancel_hours', 0))
        if not 0 <= hours <= 720:
            errors['free_cancel_hours'] = ['Free-cancellation window must be 0–720 hours.']
        fee_type = attrs.get('fee_type', getattr(self.instance, 'fee_type', None))
        fee_value = attrs.get('fee_value', getattr(self.instance, 'fee_value', 0))
        if fee_type == 'percent' and not (fee_value == int(fee_value) and 1 <= fee_value <= 100):
            errors['fee_value'] = ['Percentage must be 1–100.']
        if fee_type == 'nights' and not (fee_value == int(fee_value) and 1 <= fee_value <= 30):
            errors['fee_value'] = ['Nights must be 1–30.']
        if errors:
            raise serializers.ValidationError(errors)
        attrs['name'] = name
        if fee_type == 'none':
            attrs['fee_value'] = 0
        return attrs


class RoomTypeSerializer(serializers.ModelSerializer):
    active = serializers.BooleanField(source='is_active', required=False, default=True)
    room_count = serializers.SerializerMethodField()

    class Meta:
        model = RoomType
        fields = ['id', 'code', 'name', 'capacity', 'beds', 'size_sqm', 'base_rate', 'description', 'active', 'room_count', 'created_at', 'updated_at']

    def get_room_count(self, obj) -> int:
        return obj.rooms.count()

    def validate_code(self, v):
        v = clean(v).upper()
        if not CODE_RE.match(v):
            raise serializers.ValidationError('Code must be 2–6 letters/digits.')
        qs = RoomType.objects.filter(hotel_id=hotel_id_of(self), code=v)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError('This code is already used in your hotel.')
        return v

    def validate_name(self, v):
        if len(clean(v)) < 3:
            raise serializers.ValidationError('Name must be at least 3 characters.')
        return clean(v)

    def validate_capacity(self, v):
        if not 1 <= v <= 10:
            raise serializers.ValidationError('Capacity must be 1–10 guests.')
        return v

    def validate_base_rate(self, v):
        if v <= 0:
            raise serializers.ValidationError('Enter a positive base rate.')
        return v

    def validate_size_sqm(self, v):
        if v is not None and not 5 <= v <= 500:
            raise serializers.ValidationError('Size must be 5–500 m².')
        return v

    def validate(self, attrs):
        if self.instance:
            active_res = Reservation.objects.filter(room_type=self.instance, status__in=Reservation.ACTIVE)
            if attrs.get('is_active') is False and active_res.filter(check_out__gte=services.today()).exists():
                raise serializers.ValidationError({'active': ['This room type has upcoming reservations and cannot be deactivated.']})
            cap = attrs.get('capacity')
            if cap and any(r.adults + r.children > cap for r in active_res):
                raise serializers.ValidationError({'capacity': ['Existing reservations exceed this capacity.']})
        return attrs


class RatePlanSerializer(serializers.ModelSerializer):
    room_type_id = serializers.PrimaryKeyRelatedField(source='room_type', queryset=RoomType.objects.all())
    cancellation_policy_id = serializers.PrimaryKeyRelatedField(source='cancellation_policy', queryset=CancellationPolicy.objects.all())
    active = serializers.BooleanField(source='is_active', required=False, default=True)
    room_type_code = serializers.CharField(source='room_type.code', read_only=True)
    room_type_name = serializers.CharField(source='room_type.name', read_only=True)
    cancellation_policy_name = serializers.CharField(source='cancellation_policy.name', read_only=True)

    class Meta:
        model = RatePlan
        fields = ['id', 'room_type_id', 'room_type_code', 'room_type_name', 'code', 'name', 'nightly_rate', 'min_nights',
                  'includes_breakfast', 'cancellation_policy_id', 'cancellation_policy_name', 'active', 'created_at', 'updated_at']

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        req = self.context.get('request')
        if req and getattr(getattr(req, 'user', None), 'hotel_id', None):  # tenant-scoped choices → other hotels' ids are "invalid"
            self.fields['room_type_id'].queryset = RoomType.objects.filter(hotel_id=req.user.hotel_id)
            self.fields['cancellation_policy_id'].queryset = CancellationPolicy.objects.filter(hotel_id=req.user.hotel_id)

    def validate(self, attrs):
        errors = {}
        rt = attrs.get('room_type', getattr(self.instance, 'room_type', None))
        code = clean(attrs.get('code', getattr(self.instance, 'code', ''))).upper()
        if not CODE_RE.match(code):
            errors['code'] = ['Code must be 2–6 letters/digits.']
        elif rt:
            qs = RatePlan.objects.filter(room_type=rt, code=code)
            if self.instance:
                qs = qs.exclude(pk=self.instance.pk)
            if qs.exists():
                errors['code'] = ['This code already exists for the room type.']
        if 'name' in attrs and len(clean(attrs['name'])) < 3:
            errors['name'] = ['Name must be at least 3 characters.']
        rate = attrs.get('nightly_rate')
        if rate is not None and rate <= 0:
            errors['nightly_rate'] = ['Enter a positive nightly rate.']
        elif rate is not None and rate > 2000000:
            errors['nightly_rate'] = ['Rate is unrealistically high.']
        mn = attrs.get('min_nights')
        if mn is not None and not 1 <= mn <= 30:
            errors['min_nights'] = ['Minimum nights must be 1–30.']
        if errors:
            raise serializers.ValidationError(errors)
        attrs['code'] = code
        if 'name' in attrs:
            attrs['name'] = clean(attrs['name'])
        return attrs


class RoomSerializer(serializers.ModelSerializer):
    room_type_id = serializers.PrimaryKeyRelatedField(source='room_type', queryset=RoomType.objects.all())
    room_type_code = serializers.CharField(source='room_type.code', read_only=True)
    room_type_name = serializers.CharField(source='room_type.name', read_only=True)
    active = serializers.BooleanField(source='is_active', required=False, default=True)
    status = serializers.SerializerMethodField(help_text='Derived: inactive › maintenance › occupied › dirty › cleaning › available')

    class Meta:
        model = Room
        fields = ['id', 'number', 'floor', 'room_type_id', 'room_type_code', 'room_type_name', 'housekeeping_status', 'status',
                  'active', 'notes', 'created_at', 'updated_at']
        read_only_fields = ['housekeeping_status']

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        req = self.context.get('request')
        if req and getattr(getattr(req, 'user', None), 'hotel_id', None):
            self.fields['room_type_id'].queryset = RoomType.objects.filter(hotel_id=req.user.hotel_id)

    def get_status(self, obj) -> str:
        status_map = self.context.get('status_map')
        if status_map is None:
            status_map = self.context['status_map'] = services.room_status_map(obj.hotel_id)
        return status_map.get(obj.id, 'available')

    def validate_number(self, v):
        v = clean(v)
        if not ROOM_NO_RE.match(v):
            raise serializers.ValidationError('Room number must be 1–6 letters, digits or dashes.')
        qs = Room.objects.filter(hotel_id=hotel_id_of(self), number__iexact=v)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError(f'Room {v} already exists in this hotel.')
        return v

    def validate_floor(self, v):
        if not 0 <= v <= 99:
            raise serializers.ValidationError('Floor must be 0–99.')
        return v

    def validate(self, attrs):
        if self.instance:
            future = list(Reservation.objects.filter(room=self.instance, status__in=Reservation.ACTIVE).values_list('code', flat=True))
            new_type = attrs.get('room_type')
            if new_type and new_type.pk != self.instance.room_type_id and future:
                raise serializers.ValidationError({'room_type_id': [f'Room {self.instance.number} has active reservations; its type cannot change.']})
            if attrs.get('is_active') is False and future:
                raise serializers.ValidationError({'active': [f"Room {self.instance.number} has active reservations ({', '.join(future)}); it cannot be deactivated."]})
        return attrs


# ── F05 guests ───────────────────────────────────────────────────────────────
class GuestSerializer(serializers.ModelSerializer):
    name = serializers.CharField(source='full_name', read_only=True)
    email = serializers.CharField(max_length=254, required=False, allow_blank=True)  # validated in validate()
    has_account = serializers.SerializerMethodField()
    reservation_count = serializers.SerializerMethodField()

    class Meta:
        model = Guest
        fields = ['id', 'first_name', 'last_name', 'name', 'email', 'phone', 'country', 'id_document', 'vip', 'notes',
                  'user_id', 'has_account', 'reservation_count', 'created_at', 'updated_at']
        read_only_fields = ['user_id']
        lenient = {'required': False, 'allow_blank': True}
        extra_kwargs = {'first_name': lenient, 'last_name': lenient, 'phone': lenient,
                        'country': {**lenient, 'max_length': 60}}

    GUEST_EDITABLE = {'first_name', 'last_name', 'email', 'phone', 'country'}

    def get_has_account(self, obj) -> bool:
        return obj.user_id is not None

    def get_reservation_count(self, obj) -> int:
        annotated = getattr(obj, 'reservation_count', None)
        return annotated if annotated is not None else obj.reservations.count()

    def validate(self, attrs):
        request = self.context['request']
        if request.user.role == User.Role.GUEST:  # self-service: only contact details
            attrs = {k: v for k, v in attrs.items() if k in self.GUEST_EDITABLE}
        errors = {}
        for f, msg in (('first_name', 'First name is required.'), ('last_name', 'Last name is required.')):
            if f in attrs or self.instance is None:
                if len(clean(attrs.get(f))) < 2:
                    errors[f] = [msg]
                else:
                    attrs[f] = clean(attrs[f])
        if 'email' in attrs or self.instance is None:
            email = clean(attrs.get('email')).lower()
            qs = Guest.objects.filter(hotel_id=hotel_id_of(self), email__iexact=email)
            if self.instance:
                qs = qs.exclude(pk=self.instance.pk)
            if not EMAIL_RE.match(email):
                errors['email'] = ['Enter a valid email address.']
            elif qs.exists():
                errors['email'] = ['A guest with this email already exists.']
            attrs['email'] = email
        if 'phone' in attrs or self.instance is None:
            if not PHONE_RE.match(clean(attrs.get('phone'))):
                errors['phone'] = ['Enter a valid phone number (digits, spaces, +, -).']
            else:
                attrs['phone'] = clean(attrs['phone'])
        if 'country' in attrs or self.instance is None:
            c = clean(attrs.get('country')).upper()
            if not re.match(r'^[A-Z]{2}$', c):
                errors['country'] = ['Use a 2-letter country code (e.g. KE).']
            attrs['country'] = c
        if errors:
            raise serializers.ValidationError(errors)
        return attrs

    def to_representation(self, obj):
        data = super().to_representation(obj)
        if getattr(self.context['request'].user, 'role', None) == User.Role.GUEST:
            data.pop('notes', None)  # internal staff notes are not shown to the guest
            data.pop('vip', None)
        return data


# ── F04 reservations / F06 stays ─────────────────────────────────────────────
class ReservationSerializer(serializers.ModelSerializer):
    guest_id = serializers.IntegerField(read_only=True)
    guest_name = serializers.CharField(source='guest.full_name', read_only=True)
    room_id = serializers.IntegerField(read_only=True)
    room_number = serializers.CharField(source='room.number', read_only=True)
    room_type_id = serializers.IntegerField(read_only=True)
    room_type_name = serializers.CharField(source='room_type.name', read_only=True)
    rate_plan_id = serializers.IntegerField(read_only=True)
    rate_plan_name = serializers.CharField(source='rate_plan.name', read_only=True)
    nights = serializers.IntegerField(read_only=True)
    room_total = serializers.SerializerMethodField()
    invoice = serializers.SerializerMethodField()
    stay = serializers.SerializerMethodField()

    class Meta:
        model = Reservation
        fields = ['id', 'code', 'status', 'guest_id', 'guest_name', 'room_id', 'room_number', 'room_type_id', 'room_type_name',
                  'rate_plan_id', 'rate_plan_name', 'check_in', 'check_out', 'nights', 'adults', 'children', 'nightly_rate',
                  'room_total', 'source', 'notes', 'cancelled_at', 'cancellation_fee', 'cancellation_reason', 'invoice', 'stay',
                  'created_by_id', 'created_at', 'updated_at']
        read_only_fields = fields

    def get_room_total(self, obj) -> str:
        return str(services.money(obj.nightly_rate * obj.nights))

    def get_invoice(self, obj) -> dict | None:
        try:
            inv = obj.invoice
        except Invoice.DoesNotExist:
            inv = None
        return {'id': inv.id, 'number': inv.number, 'status': inv.status, 'total': str(inv.total), 'balance': str(inv.balance)} if inv else None

    def get_stay(self, obj) -> dict | None:
        try:
            s = obj.stay
        except Stay.DoesNotExist:
            return None
        return {'id': s.id, 'status': s.status, 'checked_in_at': s.checked_in_at, 'checked_out_at': s.checked_out_at}


class ReservationCreateSerializer(serializers.Serializer):
    rate_plan_id = serializers.IntegerField()
    check_in = serializers.DateField()
    check_out = serializers.DateField()
    adults = serializers.IntegerField(default=1)
    children = serializers.IntegerField(default=0)
    guest_id = serializers.IntegerField(required=False, allow_null=True, help_text='Required for staff; ignored for guests.')
    room_id = serializers.IntegerField(required=False, allow_null=True, help_text='Optional: a specific room of the plan’s type.')
    status = serializers.ChoiceField(choices=['pending', 'confirmed'], required=False)
    source = serializers.ChoiceField(choices=Reservation.Source.choices, required=False)
    notes = serializers.CharField(required=False, allow_blank=True, max_length=500)


class ReservationUpdateSerializer(serializers.Serializer):
    check_in = serializers.DateField(required=False)
    check_out = serializers.DateField(required=False)
    room_id = serializers.IntegerField(required=False)
    adults = serializers.IntegerField(required=False)
    children = serializers.IntegerField(required=False)
    notes = serializers.CharField(required=False, allow_blank=True, max_length=500)


class ReasonSerializer(serializers.Serializer):
    reason = serializers.CharField(allow_blank=True, max_length=300)


class CheckInSerializer(serializers.Serializer):
    room_id = serializers.IntegerField(required=False, allow_null=True)


class StaySerializer(serializers.ModelSerializer):
    reservation_code = serializers.CharField(source='reservation.code', read_only=True)
    guest_name = serializers.CharField(source='reservation.guest.full_name', read_only=True)
    room_number = serializers.CharField(source='room.number', read_only=True)
    checked_in_by_name = serializers.CharField(source='checked_in_by.full_name', read_only=True, default=None)
    checked_out_by_name = serializers.CharField(source='checked_out_by.full_name', read_only=True, default=None)

    class Meta:
        model = Stay
        fields = ['id', 'reservation_id', 'reservation_code', 'guest_name', 'room_id', 'room_number', 'status', 'checked_in_at',
                  'checked_in_by_id', 'checked_in_by_name', 'checked_out_at', 'checked_out_by_id', 'checked_out_by_name']


# ── F09 charges / F10 invoices & payments ────────────────────────────────────
class ChargeSerializer(serializers.ModelSerializer):
    reservation_code = serializers.CharField(source='reservation.code', read_only=True)
    guest_name = serializers.CharField(source='reservation.guest.full_name', read_only=True)
    room_number = serializers.CharField(source='reservation.room.number', read_only=True)
    posted_by_name = serializers.CharField(source='posted_by.full_name', read_only=True, default=None)

    class Meta:
        model = Charge
        fields = ['id', 'reservation_id', 'reservation_code', 'guest_name', 'room_number', 'category', 'description', 'quantity',
                  'unit_price', 'amount', 'posted_at', 'posted_by_id', 'posted_by_name', 'is_void', 'void_reason', 'voided_at']


class ChargeCreateSerializer(serializers.Serializer):
    reservation_id = serializers.IntegerField()
    category = serializers.ChoiceField(choices=Charge.Category.choices)
    description = serializers.CharField(max_length=120, allow_blank=True)
    quantity = serializers.IntegerField()
    unit_price = serializers.DecimalField(**MONEY)


class PaymentSerializer(serializers.ModelSerializer):
    invoice_number = serializers.CharField(source='invoice.number', read_only=True)
    created_by_name = serializers.CharField(source='created_by.full_name', read_only=True, default=None)

    class Meta:
        model = Payment
        fields = ['id', 'invoice_id', 'invoice_number', 'amount', 'method', 'reference', 'status', 'created_at', 'created_by_id', 'created_by_name']


class PaymentCreateSerializer(serializers.Serializer):
    invoice_id = serializers.IntegerField()
    amount = serializers.DecimalField(**MONEY)
    method = serializers.ChoiceField(choices=Payment.Method.choices)
    reference = serializers.CharField(required=False, allow_blank=True, max_length=40)


class InvoiceSerializer(serializers.ModelSerializer):
    reservation_code = serializers.CharField(source='reservation.code', read_only=True)
    reservation_status = serializers.CharField(source='reservation.status', read_only=True)
    guest_name = serializers.CharField(source='reservation.guest.full_name', read_only=True)
    room_number = serializers.CharField(source='reservation.room.number', read_only=True)
    balance = serializers.DecimalField(**MONEY, read_only=True)

    class Meta:
        model = Invoice
        fields = ['id', 'number', 'status', 'reservation_id', 'reservation_code', 'reservation_status', 'guest_name', 'room_number',
                  'tax_rate', 'subtotal', 'tax_amount', 'total', 'amount_paid', 'balance', 'issued_at', 'void_reason', 'created_at', 'updated_at']


class InvoiceDetailSerializer(InvoiceSerializer):
    lines = serializers.SerializerMethodField()
    payments = PaymentSerializer(many=True, read_only=True)
    currency = serializers.CharField(source='hotel.currency', read_only=True)

    class Meta(InvoiceSerializer.Meta):
        fields = InvoiceSerializer.Meta.fields + ['currency', 'lines', 'payments']

    def get_lines(self, obj) -> list[dict]:
        return [{**l, 'unit_price': str(l['unit_price']), 'amount': str(l['amount'])} for l in services.invoice_lines(obj)]


# ── F07 housekeeping / F08 maintenance ───────────────────────────────────────
class HousekeepingTaskSerializer(serializers.ModelSerializer):
    room_number = serializers.CharField(source='room.number', read_only=True)
    room_housekeeping_status = serializers.CharField(source='room.housekeeping_status', read_only=True)
    reservation_code = serializers.CharField(source='reservation.code', read_only=True, default=None)
    assigned_to_id = serializers.IntegerField(read_only=True)
    assigned_to_name = serializers.CharField(source='assigned_to.full_name', read_only=True, default=None)

    class Meta:
        model = HousekeepingTask
        fields = ['id', 'room_id', 'room_number', 'room_housekeeping_status', 'reservation_id', 'reservation_code', 'task_type',
                  'priority', 'status', 'assigned_to_id', 'assigned_to_name', 'due_date', 'notes', 'started_at', 'completed_at', 'created_at']


class HousekeepingTaskCreateSerializer(serializers.Serializer):
    room_id = serializers.IntegerField()
    task_type = serializers.ChoiceField(choices=HousekeepingTask.Type.choices)
    priority = serializers.ChoiceField(choices=HousekeepingTask.Priority.choices, default='normal')
    due_date = serializers.DateField()
    assigned_to_id = serializers.IntegerField(required=False, allow_null=True)
    notes = serializers.CharField(required=False, allow_blank=True, max_length=300)


class AssignSerializer(serializers.Serializer):
    assigned_to_id = serializers.IntegerField(allow_null=True)


class RoomHousekeepingSerializer(serializers.Serializer):
    housekeeping_status = serializers.ChoiceField(choices=[('clean', 'Clean'), ('dirty', 'Dirty')])


class MaintenanceBlockSerializer(serializers.ModelSerializer):
    room_number = serializers.CharField(source='room.number', read_only=True)
    display_status = serializers.SerializerMethodField()
    created_by_name = serializers.CharField(source='created_by.full_name', read_only=True, default=None)

    class Meta:
        model = MaintenanceBlock
        fields = ['id', 'room_id', 'room_number', 'reason', 'start_date', 'end_date', 'status', 'display_status', 'created_by_id',
                  'created_by_name', 'completed_at', 'created_at', 'updated_at']

    def get_display_status(self, obj) -> str:
        return services.block_display_status(obj)


class MaintenanceBlockWriteSerializer(serializers.Serializer):
    room_id = serializers.IntegerField()
    reason = serializers.CharField(max_length=200, allow_blank=True)
    start_date = serializers.DateField()
    end_date = serializers.DateField()


class AuditLogSerializer(serializers.ModelSerializer):
    user_name = serializers.CharField(source='user.full_name', read_only=True, default=None)

    class Meta:
        model = AuditLog
        fields = ['id', 'created_at', 'user_id', 'user_name', 'action', 'entity', 'entity_id', 'detail', 'ip_address']


# ── query-parameter serializers ──────────────────────────────────────────────
class AvailabilityQuerySerializer(serializers.Serializer):
    check_in = serializers.DateField()
    check_out = serializers.DateField()
    adults = serializers.IntegerField(default=1)
    children = serializers.IntegerField(default=0)
    room_type_id = serializers.IntegerField(required=False)
    max_rate = serializers.DecimalField(**MONEY, required=False)


class QuoteSerializer(serializers.Serializer):
    rate_plan_id = serializers.IntegerField()
    check_in = serializers.DateField()
    check_out = serializers.DateField()


class RangeQuerySerializer(serializers.Serializer):
    date_from = serializers.DateField(required=False)
    date_to = serializers.DateField(required=False)

    def to_internal_value(self, data):
        mapped = {'date_from': data.get('from') or None, 'date_to': data.get('to') or None}
        try:
            return super().to_internal_value({k: v for k, v in mapped.items() if v})
        except serializers.ValidationError as e:
            raise serializers.ValidationError({('from' if k == 'date_from' else 'to'): v for k, v in e.detail.items()})


def default_range():
    t = services.today()
    return t.replace(day=1), t

