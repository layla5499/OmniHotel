"""
OmniHotel data model.

Tenancy: every business record carries a `hotel` FK; API querysets are always filtered by the
requesting user's hotel, so another hotel's records behave as "not found".

Money: DecimalField(12, 2) in the hotel currency (KES). Never floats.

Dates: Reservation stays are half-open [check_in, check_out). Maintenance blocks are inclusive
[start_date, end_date] (the UI shows "until" the end date).
"""
from django.conf import settings
from django.contrib.postgres.constraints import ExclusionConstraint
from django.contrib.postgres.fields import DateRangeField, RangeOperators
from django.db import models
from django.db.models import F, Func, Q
from django.db.models.functions import Lower

USER = settings.AUTH_USER_MODEL
MONEY = {'max_digits': 12, 'decimal_places': 2}


class TimeStamped(models.Model):
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True


class DateRange(Func):
    """daterange(start, end, '[)') — used by the double-booking exclusion constraint."""

    function = 'DATERANGE'
    output_field = DateRangeField()


class Hotel(TimeStamped):
    code = models.CharField(max_length=6, unique=True)
    name = models.CharField(max_length=120)
    city = models.CharField(max_length=120, blank=True)
    address = models.CharField(max_length=255, blank=True)
    phone = models.CharField(max_length=30, blank=True)
    email = models.EmailField(blank=True)
    currency = models.CharField(max_length=3, default='KES')
    tax_rate = models.DecimalField(max_digits=5, decimal_places=2, default=16)
    check_in_time = models.TimeField(default='14:00')
    check_out_time = models.TimeField(default='11:00')
    reservation_prefix = models.CharField(max_length=4, default='OH')

    class Meta:
        ordering = ['name']

    def __str__(self):
        return self.name


class CancellationPolicy(TimeStamped):
    class FeeType(models.TextChoices):
        PERCENT = 'percent', 'Percentage of room total'
        NIGHTS = 'nights', 'Number of nights'
        NONE = 'none', 'No fee'

    hotel = models.ForeignKey(Hotel, on_delete=models.CASCADE, related_name='cancellation_policies')
    name = models.CharField(max_length=80)
    # 0 means "never free" (non-refundable) unless fee_type is 'none'.
    free_cancel_hours = models.PositiveIntegerField(default=48)
    fee_type = models.CharField(max_length=10, choices=FeeType.choices, default=FeeType.NIGHTS)
    fee_value = models.DecimalField(max_digits=6, decimal_places=2, default=1)
    description = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ['name']
        verbose_name_plural = 'cancellation policies'
        constraints = [
            models.UniqueConstraint(Lower('name'), 'hotel', name='uniq_policy_name_per_hotel'),
            models.CheckConstraint(condition=Q(fee_value__gte=0), name='policy_fee_value_non_negative'),
        ]

    def __str__(self):
        return self.name


class RoomType(TimeStamped):
    hotel = models.ForeignKey(Hotel, on_delete=models.CASCADE, related_name='room_types')
    code = models.CharField(max_length=6)
    name = models.CharField(max_length=80)
    capacity = models.PositiveSmallIntegerField()
    beds = models.CharField(max_length=60, blank=True)
    size_sqm = models.PositiveSmallIntegerField(null=True, blank=True)
    base_rate = models.DecimalField(**MONEY)
    description = models.CharField(max_length=400, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ['base_rate', 'code']
        constraints = [
            models.UniqueConstraint(fields=['hotel', 'code'], name='uniq_roomtype_code_per_hotel'),
            models.CheckConstraint(condition=Q(capacity__gte=1, capacity__lte=10), name='roomtype_capacity_range'),
            models.CheckConstraint(condition=Q(base_rate__gt=0), name='roomtype_base_rate_positive'),
        ]

    def __str__(self):
        return f'{self.code} · {self.name}'


class RatePlan(TimeStamped):
    hotel = models.ForeignKey(Hotel, on_delete=models.CASCADE, related_name='rate_plans')
    room_type = models.ForeignKey(RoomType, on_delete=models.PROTECT, related_name='rate_plans')
    code = models.CharField(max_length=6)
    name = models.CharField(max_length=80)
    nightly_rate = models.DecimalField(**MONEY)
    min_nights = models.PositiveSmallIntegerField(default=1)
    includes_breakfast = models.BooleanField(default=False)
    cancellation_policy = models.ForeignKey(CancellationPolicy, on_delete=models.PROTECT, related_name='rate_plans')
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ['room_type__base_rate', 'nightly_rate']
        constraints = [
            models.UniqueConstraint(fields=['room_type', 'code'], name='uniq_rateplan_code_per_roomtype'),
            models.CheckConstraint(condition=Q(nightly_rate__gt=0), name='rateplan_rate_positive'),
            models.CheckConstraint(condition=Q(min_nights__gte=1, min_nights__lte=30), name='rateplan_min_nights_range'),
        ]

    def __str__(self):
        return f'{self.room_type.code}/{self.code}'


class Room(TimeStamped):
    class Housekeeping(models.TextChoices):
        CLEAN = 'clean', 'Clean'
        DIRTY = 'dirty', 'Dirty'
        IN_PROGRESS = 'in_progress', 'Cleaning in progress'

    hotel = models.ForeignKey(Hotel, on_delete=models.CASCADE, related_name='rooms')
    room_type = models.ForeignKey(RoomType, on_delete=models.PROTECT, related_name='rooms')
    number = models.CharField(max_length=6)
    floor = models.PositiveSmallIntegerField(default=0)
    housekeeping_status = models.CharField(max_length=12, choices=Housekeeping.choices, default=Housekeeping.CLEAN, db_index=True)
    is_active = models.BooleanField(default=True)
    notes = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ['number']
        constraints = [models.UniqueConstraint(Lower('number'), 'hotel', name='uniq_room_number_per_hotel')]

    def __str__(self):
        return f'Room {self.number}'


class Guest(TimeStamped):
    hotel = models.ForeignKey(Hotel, on_delete=models.CASCADE, related_name='guests')
    user = models.OneToOneField(USER, on_delete=models.SET_NULL, null=True, blank=True, related_name='guest_profile')
    first_name = models.CharField(max_length=60)
    last_name = models.CharField(max_length=60)
    email = models.EmailField()
    phone = models.CharField(max_length=30)
    country = models.CharField(max_length=2)
    id_document = models.CharField(max_length=40, blank=True, help_text='Fictional document reference only.')
    vip = models.BooleanField(default=False)
    notes = models.CharField(max_length=500, blank=True)

    class Meta:
        ordering = ['last_name', 'first_name']
        constraints = [models.UniqueConstraint(Lower('email'), 'hotel', name='uniq_guest_email_per_hotel')]
        indexes = [models.Index(fields=['hotel', 'last_name', 'first_name'])]

    @property
    def full_name(self):
        return f'{self.first_name} {self.last_name}'

    def __str__(self):
        return self.full_name


class Reservation(TimeStamped):
    class Status(models.TextChoices):
        PENDING = 'pending', 'Pending'
        CONFIRMED = 'confirmed', 'Confirmed'
        CHECKED_IN = 'checked_in', 'Checked in'
        CHECKED_OUT = 'checked_out', 'Checked out'
        CANCELLED = 'cancelled', 'Cancelled'
        NO_SHOW = 'no_show', 'No-show'

    class Source(models.TextChoices):
        DIRECT = 'direct', 'Direct'
        WALK_IN = 'walk_in', 'Walk-in'
        PHONE = 'phone', 'Phone'
        WEBSITE = 'website', 'Website'
        CORPORATE = 'corporate', 'Corporate'

    ACTIVE = (Status.PENDING, Status.CONFIRMED, Status.CHECKED_IN)  # hold the room
    OCCUPYING = (Status.CONFIRMED, Status.CHECKED_IN, Status.CHECKED_OUT)  # count in occupancy reports

    hotel = models.ForeignKey(Hotel, on_delete=models.CASCADE, related_name='reservations')
    code = models.CharField(max_length=12)
    guest = models.ForeignKey(Guest, on_delete=models.PROTECT, related_name='reservations')
    room = models.ForeignKey(Room, on_delete=models.PROTECT, related_name='reservations')
    room_type = models.ForeignKey(RoomType, on_delete=models.PROTECT, related_name='reservations')
    rate_plan = models.ForeignKey(RatePlan, on_delete=models.PROTECT, related_name='reservations')
    check_in = models.DateField()
    check_out = models.DateField()
    adults = models.PositiveSmallIntegerField(default=1)
    children = models.PositiveSmallIntegerField(default=0)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.CONFIRMED, db_index=True)
    nightly_rate = models.DecimalField(**MONEY, help_text='Rate locked at booking time.')
    source = models.CharField(max_length=12, choices=Source.choices, default=Source.DIRECT)
    notes = models.CharField(max_length=500, blank=True)
    created_by = models.ForeignKey(USER, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    cancelled_at = models.DateTimeField(null=True, blank=True)
    cancellation_fee = models.DecimalField(**MONEY, default=0)
    cancellation_reason = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ['check_in', 'code']
        indexes = [
            models.Index(fields=['hotel', 'check_in', 'check_out']),
            models.Index(fields=['room', 'check_in']),
            models.Index(fields=['hotel', 'status']),
        ]
        constraints = [
            models.UniqueConstraint(fields=['hotel', 'code'], name='uniq_reservation_code_per_hotel'),
            models.CheckConstraint(condition=Q(check_out__gt=F('check_in')), name='reservation_dates_ordered'),
            models.CheckConstraint(condition=Q(adults__gte=1), name='reservation_has_adult'),
            # Core rule "no double booking", guaranteed by PostgreSQL even under concurrent requests.
            ExclusionConstraint(
                name='no_double_booking',
                expressions=[(DateRange('check_in', 'check_out'), RangeOperators.OVERLAPS), ('room', RangeOperators.EQUAL)],
                condition=Q(status__in=['pending', 'confirmed', 'checked_in']),
            ),
        ]

    @property
    def nights(self):
        return (self.check_out - self.check_in).days

    def __str__(self):
        return self.code


class Stay(TimeStamped):
    class Status(models.TextChoices):
        IN_HOUSE = 'in_house', 'In house'
        COMPLETED = 'completed', 'Completed'

    hotel = models.ForeignKey(Hotel, on_delete=models.CASCADE, related_name='stays')
    reservation = models.OneToOneField(Reservation, on_delete=models.PROTECT, related_name='stay')
    room = models.ForeignKey(Room, on_delete=models.PROTECT, related_name='stays')
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.IN_HOUSE, db_index=True)
    checked_in_at = models.DateTimeField()
    checked_in_by = models.ForeignKey(USER, on_delete=models.SET_NULL, null=True, related_name='+')
    checked_out_at = models.DateTimeField(null=True, blank=True)
    checked_out_by = models.ForeignKey(USER, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')

    class Meta:
        ordering = ['-checked_in_at']
        constraints = [
            # A room can hold only one in-house stay at a time.
            models.UniqueConstraint(fields=['room'], condition=Q(status='in_house'), name='one_open_stay_per_room'),
        ]


class Charge(TimeStamped):
    class Category(models.TextChoices):
        RESTAURANT = 'restaurant', 'Restaurant'
        ROOM_SERVICE = 'room_service', 'Room service'
        MINIBAR = 'minibar', 'Minibar'
        LAUNDRY = 'laundry', 'Laundry'
        SPA = 'spa', 'Spa & wellness'
        TRANSPORT = 'transport', 'Airport transfer'
        PARKING = 'parking', 'Parking'
        OTHER = 'other', 'Other'

    hotel = models.ForeignKey(Hotel, on_delete=models.CASCADE, related_name='charges')
    reservation = models.ForeignKey(Reservation, on_delete=models.PROTECT, related_name='charges')
    category = models.CharField(max_length=14, choices=Category.choices)
    description = models.CharField(max_length=120)
    quantity = models.PositiveSmallIntegerField(default=1)
    unit_price = models.DecimalField(**MONEY)
    amount = models.DecimalField(**MONEY)
    posted_at = models.DateTimeField(db_index=True)
    posted_by = models.ForeignKey(USER, on_delete=models.SET_NULL, null=True, related_name='+')
    is_void = models.BooleanField(default=False)
    void_reason = models.CharField(max_length=200, blank=True)
    voided_at = models.DateTimeField(null=True, blank=True)
    voided_by = models.ForeignKey(USER, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')

    class Meta:
        ordering = ['-posted_at']
        constraints = [
            models.CheckConstraint(condition=Q(quantity__gte=1, quantity__lte=99), name='charge_quantity_range'),
            models.CheckConstraint(condition=Q(unit_price__gt=0), name='charge_unit_price_positive'),
        ]


class Invoice(TimeStamped):
    class Status(models.TextChoices):
        OPEN = 'open', 'Open (guest in house)'
        ISSUED = 'issued', 'Issued'
        PARTIALLY_PAID = 'partially_paid', 'Partially paid'
        PAID = 'paid', 'Paid'
        VOID = 'void', 'Void'

    hotel = models.ForeignKey(Hotel, on_delete=models.CASCADE, related_name='invoices')
    reservation = models.OneToOneField(Reservation, on_delete=models.PROTECT, related_name='invoice')
    number = models.CharField(max_length=20)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.OPEN, db_index=True)
    issued_at = models.DateTimeField(null=True, blank=True)
    # Denormalised totals, recomputed by services.refresh_invoice() after every related change.
    tax_rate = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    subtotal = models.DecimalField(**MONEY, default=0)
    tax_amount = models.DecimalField(**MONEY, default=0)
    total = models.DecimalField(**MONEY, default=0)
    amount_paid = models.DecimalField(**MONEY, default=0)
    void_reason = models.CharField(max_length=200, blank=True)

    class Meta:
        ordering = ['-created_at']
        constraints = [models.UniqueConstraint(fields=['hotel', 'number'], name='uniq_invoice_number_per_hotel')]

    @property
    def balance(self):
        return self.total - self.amount_paid


class Payment(TimeStamped):
    """Simulated payments only — no real card or mobile-money processing."""

    class Method(models.TextChoices):
        CASH = 'cash', 'Cash'
        CARD_SIM = 'card_sim', 'Card (simulated)'
        MOBILE_SIM = 'mobile_sim', 'Mobile money (simulated)'
        BANK_TRANSFER = 'bank_transfer', 'Bank transfer (simulated)'

    class Status(models.TextChoices):
        SUCCEEDED = 'succeeded', 'Succeeded'

    hotel = models.ForeignKey(Hotel, on_delete=models.CASCADE, related_name='payments')
    invoice = models.ForeignKey(Invoice, on_delete=models.PROTECT, related_name='payments')
    amount = models.DecimalField(**MONEY)
    method = models.CharField(max_length=14, choices=Method.choices)
    reference = models.CharField(max_length=40)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.SUCCEEDED)
    created_by = models.ForeignKey(USER, on_delete=models.SET_NULL, null=True, related_name='+')

    class Meta:
        ordering = ['-created_at']
        constraints = [models.CheckConstraint(condition=Q(amount__gt=0), name='payment_amount_positive')]


class HousekeepingTask(TimeStamped):
    class Type(models.TextChoices):
        CHECKOUT_CLEAN = 'checkout_clean', 'Departure clean'
        STAYOVER = 'stayover', 'Stay-over service'
        DEEP_CLEAN = 'deep_clean', 'Deep clean'
        INSPECTION = 'inspection', 'Inspection'
        TURNDOWN = 'turndown', 'Turndown'

    class Priority(models.TextChoices):
        LOW = 'low', 'Low'
        NORMAL = 'normal', 'Normal'
        HIGH = 'high', 'High'

    class Status(models.TextChoices):
        PENDING = 'pending', 'Pending'
        IN_PROGRESS = 'in_progress', 'In progress'
        COMPLETED = 'completed', 'Completed'

    CLEANING_TYPES = (Type.CHECKOUT_CLEAN, Type.STAYOVER, Type.DEEP_CLEAN)

    hotel = models.ForeignKey(Hotel, on_delete=models.CASCADE, related_name='housekeeping_tasks')
    room = models.ForeignKey(Room, on_delete=models.PROTECT, related_name='housekeeping_tasks')
    reservation = models.ForeignKey(Reservation, on_delete=models.SET_NULL, null=True, blank=True, related_name='housekeeping_tasks')
    task_type = models.CharField(max_length=16, choices=Type.choices)
    priority = models.CharField(max_length=8, choices=Priority.choices, default=Priority.NORMAL)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.PENDING, db_index=True)
    assigned_to = models.ForeignKey(USER, on_delete=models.SET_NULL, null=True, blank=True, related_name='housekeeping_tasks')
    due_date = models.DateField()
    notes = models.CharField(max_length=300, blank=True)
    started_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['status', 'due_date', '-priority']
        indexes = [models.Index(fields=['hotel', 'status', 'due_date']), models.Index(fields=['assigned_to', 'status'])]
        constraints = [
            models.UniqueConstraint(
                fields=['room', 'task_type'], condition=~Q(status='completed'), name='one_open_task_per_room_and_type',
            ),
        ]


class MaintenanceBlock(TimeStamped):
    class Status(models.TextChoices):
        SCHEDULED = 'scheduled', 'Scheduled'
        COMPLETED = 'completed', 'Completed'
        CANCELLED = 'cancelled', 'Cancelled'

    hotel = models.ForeignKey(Hotel, on_delete=models.CASCADE, related_name='maintenance_blocks')
    room = models.ForeignKey(Room, on_delete=models.PROTECT, related_name='maintenance_blocks')
    reason = models.CharField(max_length=200)
    start_date = models.DateField()
    end_date = models.DateField(help_text='Inclusive.')
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.SCHEDULED, db_index=True)
    created_by = models.ForeignKey(USER, on_delete=models.SET_NULL, null=True, related_name='+')
    completed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-start_date']
        indexes = [models.Index(fields=['room', 'start_date', 'end_date'])]
        constraints = [models.CheckConstraint(condition=Q(end_date__gte=F('start_date')), name='block_dates_ordered')]


class AuditLog(models.Model):
    hotel = models.ForeignKey(Hotel, on_delete=models.CASCADE, null=True, related_name='audit_logs')
    user = models.ForeignKey(USER, on_delete=models.SET_NULL, null=True, related_name='+')
    action = models.CharField(max_length=40, db_index=True)
    entity = models.CharField(max_length=40)
    entity_id = models.CharField(max_length=40, blank=True)
    detail = models.CharField(max_length=300)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ['-created_at', '-id']
        indexes = [models.Index(fields=['hotel', '-created_at'])]
