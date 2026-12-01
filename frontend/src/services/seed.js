// Fictional seed data, generated relative to today so the demo always looks "live".
// All names, emails and phone numbers are invented. No real customer data.
import { addDays, todayISO } from './format.js';
import { deriveInvoiceStatus, invoiceTotals } from './rules.js';

const K = (shillings) => shillings * 100; // KES → cents

export const DEMO_PASSWORD = 'Demo@1234';

export function buildSeed() {
  const T = todayISO();
  const d = (n) => addDays(T, n);
  const ts = (dayOffset, hh = 10, mm = 0) => {
    const dt = new Date(`${d(dayOffset)}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00`);
    return dt.toISOString();
  };

  const hotels = [
    { id: 'h1', code: 'NBO', name: 'OmniHotel Nairobi', city: 'Nairobi, Kenya', address: '12 Riverside Drive, Nairobi (fictional)', phone: '+254 700 000 100', email: 'frontdesk@omnihotel-nairobi.example', currency: 'KES', taxRate: 16, checkInTime: '14:00', checkOutTime: '11:00' },
    { id: 'h2', code: 'MBA', name: 'OmniHotel Mombasa', city: 'Mombasa, Kenya', address: '4 Coral Way, Mombasa (fictional)', phone: '+254 700 000 200', email: 'frontdesk@omnihotel-mombasa.example', currency: 'KES', taxRate: 16, checkInTime: '14:00', checkOutTime: '11:00' },
  ];

  const users = [
    { id: 'u1', hotelId: 'h1', username: 'amina.guest', name: 'Amina Wanjiru', email: 'amina.guest@example.com', role: 'guest', active: true, guestId: 'g1' },
    { id: 'u2', hotelId: 'h1', username: 'brian.front', name: 'Brian Otieno', email: 'brian.front@example.com', role: 'receptionist', active: true },
    { id: 'u3', hotelId: 'h1', username: 'grace.hk', name: 'Grace Mutua', email: 'grace.hk@example.com', role: 'housekeeper', active: true },
    { id: 'u4', hotelId: 'h1', username: 'diana.manager', name: 'Diana Achieng', email: 'diana.manager@example.com', role: 'manager', active: true },
    { id: 'u5', hotelId: 'h1', username: 'peter.hk', name: 'Peter Kamau', email: 'peter.hk@example.com', role: 'housekeeper', active: true },
    { id: 'u6', hotelId: 'h1', username: 'faith.front', name: 'Faith Njeri', email: 'faith.front@example.com', role: 'receptionist', active: true },
    { id: 'u7', hotelId: 'h2', username: 'omar.manager', name: 'Omar Said', email: 'omar.manager@example.com', role: 'manager', active: true },
  ];

  const cancellationPolicies = [
    { id: 'cp1', hotelId: 'h1', name: 'Flexible', freeCancelHours: 48, feeType: 'nights', feeValue: 1, description: 'Free cancellation until 48 hours before arrival; afterwards one night is charged.' },
    { id: 'cp2', hotelId: 'h1', name: 'Moderate', freeCancelHours: 168, feeType: 'percent', feeValue: 50, description: 'Free cancellation until 7 days before arrival; afterwards 50% of the room total.' },
    { id: 'cp3', hotelId: 'h1', name: 'Non-refundable', freeCancelHours: 0, feeType: 'percent', feeValue: 100, description: 'Discounted rate. Cancellation at any time is charged 100% of the room total.' },
    { id: 'cp4', hotelId: 'h2', name: 'Flexible', freeCancelHours: 24, feeType: 'nights', feeValue: 1, description: 'Free until 24 hours before arrival.' },
  ];

  const roomTypes = [
    { id: 'rt1', hotelId: 'h1', code: 'STD', name: 'Standard Queen', capacity: 2, beds: '1 Queen', sizeSqm: 24, baseRate: K(9500), description: 'Comfortable queen room with city view, work desk and rain shower.', active: true },
    { id: 'rt2', hotelId: 'h1', code: 'DLX', name: 'Deluxe King', capacity: 2, beds: '1 King', sizeSqm: 32, baseRate: K(14000), description: 'Spacious king room with garden view, lounge chair and espresso machine.', active: true },
    { id: 'rt3', hotelId: 'h1', code: 'FAM', name: 'Family Suite', capacity: 4, beds: '1 King + 2 Single', sizeSqm: 48, baseRate: K(22000), description: 'Two-room suite for families with a separate children’s room.', active: true },
    { id: 'rt4', hotelId: 'h1', code: 'EXE', name: 'Executive Suite', capacity: 3, beds: '1 King + Sofa bed', sizeSqm: 60, baseRate: K(32000), description: 'Top-floor suite with private lounge access and skyline balcony.', active: true },
    { id: 'rt5', hotelId: 'h2', code: 'OCN', name: 'Ocean View', capacity: 2, beds: '1 King', sizeSqm: 30, baseRate: K(16000), description: 'Sea-facing room.', active: true },
  ];

  const ratePlans = [
    { id: 'rp1', hotelId: 'h1', roomTypeId: 'rt1', code: 'BAR', name: 'Best Available Rate', nightlyRate: K(9500), minNights: 1, includesBreakfast: false, cancellationPolicyId: 'cp1', active: true },
    { id: 'rp2', hotelId: 'h1', roomTypeId: 'rt1', code: 'NRF', name: 'Advance Saver (non-refundable)', nightlyRate: K(8075), minNights: 2, includesBreakfast: false, cancellationPolicyId: 'cp3', active: true },
    { id: 'rp3', hotelId: 'h1', roomTypeId: 'rt2', code: 'BAR', name: 'Best Available Rate', nightlyRate: K(14000), minNights: 1, includesBreakfast: false, cancellationPolicyId: 'cp1', active: true },
    { id: 'rp4', hotelId: 'h1', roomTypeId: 'rt2', code: 'BB', name: 'Bed & Breakfast', nightlyRate: K(15800), minNights: 1, includesBreakfast: true, cancellationPolicyId: 'cp1', active: true },
    { id: 'rp5', hotelId: 'h1', roomTypeId: 'rt2', code: 'NRF', name: 'Advance Saver (non-refundable)', nightlyRate: K(11900), minNights: 2, includesBreakfast: false, cancellationPolicyId: 'cp3', active: true },
    { id: 'rp6', hotelId: 'h1', roomTypeId: 'rt3', code: 'BAR', name: 'Best Available Rate', nightlyRate: K(22000), minNights: 1, includesBreakfast: false, cancellationPolicyId: 'cp2', active: true },
    { id: 'rp7', hotelId: 'h1', roomTypeId: 'rt3', code: 'BB', name: 'Family Bed & Breakfast', nightlyRate: K(25500), minNights: 2, includesBreakfast: true, cancellationPolicyId: 'cp2', active: true },
    { id: 'rp8', hotelId: 'h1', roomTypeId: 'rt4', code: 'BAR', name: 'Best Available Rate', nightlyRate: K(32000), minNights: 1, includesBreakfast: true, cancellationPolicyId: 'cp2', active: true },
    { id: 'rp9', hotelId: 'h2', roomTypeId: 'rt5', code: 'BAR', name: 'Best Available Rate', nightlyRate: K(16000), minNights: 1, includesBreakfast: false, cancellationPolicyId: 'cp4', active: true },
  ];

  const roomDefs = [
    ['101', 1, 'rt1'], ['102', 1, 'rt1'], ['103', 1, 'rt1'], ['104', 1, 'rt1'], ['105', 1, 'rt1'], ['106', 1, 'rt1'],
    ['201', 2, 'rt2'], ['202', 2, 'rt2'], ['203', 2, 'rt2'], ['204', 2, 'rt2'], ['205', 2, 'rt2'],
    ['301', 3, 'rt3'], ['302', 3, 'rt3'], ['303', 3, 'rt3'], ['304', 3, 'rt3'],
    ['401', 4, 'rt4'], ['402', 4, 'rt4'],
  ];
  const rooms = roomDefs.map(([number, floor, roomTypeId]) => ({
    id: `r${number}`, hotelId: 'h1', number, floor, roomTypeId, housekeeping: 'clean', active: true, notes: '',
  }));
  rooms.push(
    { id: 'm101', hotelId: 'h2', number: '101', floor: 1, roomTypeId: 'rt5', housekeeping: 'clean', active: true, notes: '' },
    { id: 'm102', hotelId: 'h2', number: '102', floor: 1, roomTypeId: 'rt5', housekeeping: 'clean', active: true, notes: '' },
  );

  const guestDefs = [
    ['g1', 'Amina', 'Wanjiru', 'KE', true],
    ['g2', 'Daniel', 'Mwangi', 'KE', false],
    ['g3', 'Sarah', 'Lindqvist', 'SE', false],
    ['g4', 'Kofi', 'Mensah', 'GH', true],
    ['g5', 'Priya', 'Raman', 'IN', false],
    ['g6', 'Lucas', 'Moreau', 'FR', false],
    ['g7', 'Halima', 'Abdi', 'KE', true],
    ['g8', 'Tomás', 'Herrera', 'ES', false],
    ['g9', 'Wanjiku', 'Kariuki', 'KE', false],
    ['g10', 'Emeka', 'Okafor', 'NG', false],
    ['g11', 'Hannah', 'Becker', 'DE', false],
    ['g12', 'Joseph', 'Mutiso', 'KE', false],
    ['g13', 'Yuki', 'Tanaka', 'JP', false],
    ['g14', 'Grace', 'Akinyi', 'KE', false],
  ];
  const guests = guestDefs.map(([id, firstName, lastName, country, vip], i) => ({
    id, hotelId: 'h1', firstName, lastName, country, vip,
    email: `${firstName.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')}.${lastName.toLowerCase()}@example.com`,
    phone: `+254 700 ${String(100 + i * 7).padStart(3, '0')} ${String(200 + i * 13).padStart(3, '0')}`,
    idDocument: `FICT-${String(1000 + i * 37)}`,
    notes: vip ? 'Prefers high floor. Fictional VIP profile.' : '',
    userId: id === 'g1' ? 'u1' : null,
    createdAt: ts(-40 + i),
  }));
  guests.push({ id: 'mg1', hotelId: 'h2', firstName: 'Zawadi', lastName: 'Hamisi', country: 'KE', vip: false, email: 'zawadi.hamisi@example.com', phone: '+254 700 900 900', idDocument: 'FICT-9001', notes: '', userId: null, createdAt: ts(-10) });

  const planRate = Object.fromEntries(ratePlans.map((p) => [p.id, p.nightlyRate]));
  const typeOfRoom = Object.fromEntries(rooms.map((r) => [r.id, r.roomTypeId]));
  const sources = ['direct', 'walk_in', 'phone', 'website', 'corporate'];

  // [code, room, ciOffset, coOffset, status, guest, ratePlan, adults, children]
  const resDefs = [
    ['OH-1001', 'r101', -28, -25, 'checked_out', 'g2', 'rp1', 1, 0],
    ['OH-1002', 'r201', -27, -24, 'checked_out', 'g3', 'rp3', 2, 0],
    ['OH-1003', 'r301', -26, -22, 'checked_out', 'g4', 'rp6', 2, 2],
    ['OH-1004', 'r102', -22, -19, 'checked_out', 'g5', 'rp2', 2, 0],
    ['OH-1005', 'r202', -20, -16, 'checked_out', 'g6', 'rp4', 2, 0],
    ['OH-1006', 'r401', -18, -15, 'checked_out', 'g7', 'rp8', 2, 0],
    ['OH-1007', 'r103', -15, -12, 'checked_out', 'g8', 'rp1', 1, 0],
    ['OH-1008', 'r203', -12, -9, 'checked_out', 'g9', 'rp3', 2, 0],
    ['OH-1009', 'r302', -10, -6, 'checked_out', 'g10', 'rp7', 2, 1],
    ['OH-1010', 'r105', -8, -5, 'checked_out', 'g11', 'rp1', 1, 0],
    ['OH-1011', 'r204', -7, -4, 'checked_out', 'g12', 'rp5', 2, 0],
    ['OH-1012', 'r101', -6, -3, 'checked_out', 'g2', 'rp1', 1, 0],
    ['OH-1013', 'r402', -5, -2, 'checked_out', 'g13', 'rp8', 2, 0],
    ['OH-1014', 'r102', -4, -1, 'checked_out', 'g3', 'rp1', 1, 0],
    ['OH-1015', 'r202', -3, 0, 'checked_out', 'g14', 'rp3', 2, 0],
    ['OH-1016', 'r201', -2, 1, 'checked_in', 'g4', 'rp4', 2, 0],
    ['OH-1017', 'r301', -3, 2, 'checked_in', 'g5', 'rp6', 2, 2],
    ['OH-1018', 'r103', -1, 0, 'checked_in', 'g6', 'rp1', 1, 0],
    ['OH-1019', 'r401', -2, 0, 'checked_in', 'g7', 'rp8', 2, 0],
    ['OH-1020', 'r203', -1, 3, 'checked_in', 'g8', 'rp3', 2, 0],
    ['OH-1021', 'r106', -4, 1, 'checked_in', 'g14', 'rp1', 2, 0],
    ['OH-1022', 'r101', 0, 3, 'confirmed', 'g9', 'rp1', 2, 0],
    ['OH-1023', 'r204', 0, 2, 'confirmed', 'g10', 'rp3', 1, 0],
    ['OH-1024', 'r302', 0, 4, 'confirmed', 'g1', 'rp6', 2, 1],
    ['OH-1025', 'r102', 2, 5, 'confirmed', 'g11', 'rp2', 2, 0],
    ['OH-1026', 'r205', 3, 6, 'confirmed', 'g12', 'rp4', 2, 0],
    ['OH-1027', 'r303', 5, 9, 'confirmed', 'g13', 'rp6', 3, 1],
    ['OH-1028', 'r402', 7, 10, 'pending', 'g2', 'rp8', 2, 0],
    ['OH-1029', 'r105', 9, 12, 'confirmed', 'g1', 'rp1', 2, 0],
    ['OH-1030', 'r201', 4, 7, 'confirmed', 'g3', 'rp3', 2, 0],
    ['OH-1031', 'r205', -1, 2, 'cancelled', 'g4', 'rp3', 2, 0],
    ['OH-1032', 'r304', 10, 12, 'cancelled', 'g9', 'rp6', 2, 2],
    ['OH-1033', 'r105', -1, 1, 'no_show', 'g12', 'rp1', 1, 0],
  ];

  const reservations = resDefs.map(([code, roomId, ci, co, status, guestId, ratePlanId, adults, children], i) => ({
    id: `res${i + 1}`,
    code,
    hotelId: 'h1',
    guestId,
    roomId,
    roomTypeId: typeOfRoom[roomId],
    ratePlanId,
    checkIn: d(ci),
    checkOut: d(co),
    adults,
    children,
    status,
    nightlyRate: planRate[ratePlanId],
    source: sources[i % sources.length],
    notes: i % 6 === 0 ? 'Late arrival expected (fictional note).' : '',
    createdAt: ts(ci - 6 - (i % 5), 9 + (i % 8)),
    createdBy: guestId === 'g1' ? 'u1' : 'u2',
    cancelledAt: status === 'cancelled' ? ts(ci - 1, 16) : null,
    cancellationFee: code === 'OH-1031' ? planRate[ratePlanId] : 0,
    cancellationReason: status === 'cancelled' ? (code === 'OH-1031' ? 'Flight rescheduled (late cancellation)' : 'Change of travel plans') : '',
  }));
  reservations.push({
    id: 'mres1', code: 'OM-2001', hotelId: 'h2', guestId: 'mg1', roomId: 'm101', roomTypeId: 'rt5', ratePlanId: 'rp9',
    checkIn: d(1), checkOut: d(3), adults: 2, children: 0, status: 'confirmed', nightlyRate: K(16000), source: 'website',
    notes: '', createdAt: ts(-3), createdBy: 'u7', cancelledAt: null, cancellationFee: 0, cancellationReason: '',
  });

  const stays = reservations
    .filter((r) => r.status === 'checked_in' || r.status === 'checked_out')
    .map((r, i) => {
      const ciOff = resDefs.find((x) => x[0] === r.code)[2];
      const coOff = resDefs.find((x) => x[0] === r.code)[3];
      return {
        id: `st${i + 1}`,
        hotelId: 'h1',
        reservationId: r.id,
        roomId: r.roomId,
        checkedInAt: ts(ciOff, 14, 20 + (i % 30)),
        checkedInBy: 'u2',
        checkedOutAt: r.status === 'checked_out' ? ts(coOff, 10, 15 + (i % 30)) : null,
        checkedOutBy: r.status === 'checked_out' ? 'u6' : null,
        status: r.status === 'checked_out' ? 'completed' : 'in_house',
      };
    });

  // Service charges: [reservationCode, dayOffset, category, description, qty, unitKES]
  const chargeDefs = [
    ['OH-1001', -27, 'restaurant', 'Dinner — Riverside Grill', 1, 3200],
    ['OH-1002', -26, 'laundry', 'Laundry — 6 items', 6, 350],
    ['OH-1003', -25, 'spa', 'Family pool cabana', 1, 4500],
    ['OH-1003', -24, 'room_service', 'In-room breakfast', 4, 1500],
    ['OH-1005', -18, 'minibar', 'Minibar — soft drinks & snacks', 5, 450],
    ['OH-1006', -17, 'spa', 'Deep-tissue massage (60 min)', 2, 6500],
    ['OH-1006', -16, 'transport', 'Airport transfer (JKIA)', 1, 4500],
    ['OH-1008', -11, 'restaurant', 'Lunch — Courtyard Café', 2, 1800],
    ['OH-1009', -8, 'room_service', 'Room service dinner', 3, 2200],
    ['OH-1011', -6, 'parking', 'Secure parking', 3, 500],
    ['OH-1013', -4, 'restaurant', 'Chef’s tasting menu', 2, 7500],
    ['OH-1014', -3, 'laundry', 'Express pressing — suit', 1, 900],
    ['OH-1015', -2, 'minibar', 'Minibar — juices', 3, 400],
    ['OH-1016', -1, 'restaurant', 'Dinner — Riverside Grill', 2, 3400],
    ['OH-1017', -2, 'room_service', 'Kids menu & desserts', 4, 950],
    ['OH-1017', -1, 'spa', 'Family pool cabana', 1, 4500],
    ['OH-1019', -1, 'transport', 'Airport transfer (JKIA)', 1, 4500],
    ['OH-1020', 0, 'minibar', 'Minibar — sparkling water', 2, 350],
    ['OH-1021', -2, 'laundry', 'Laundry — 4 items', 4, 350],
  ];
  const byCode = Object.fromEntries(reservations.map((r) => [r.code, r]));
  const charges = chargeDefs.map(([code, off, category, description, quantity, unit], i) => ({
    id: `ch${i + 1}`,
    hotelId: 'h1',
    reservationId: byCode[code].id,
    category,
    description,
    quantity,
    unitPrice: K(unit),
    amount: K(unit) * quantity,
    postedAt: ts(off, 19, 10 + i),
    postedBy: 'u2',
    voided: false,
    voidReason: '',
  }));

  // Invoices for every stay (open for in-house) and for cancellations with a fee.
  const invoices = [];
  let invNo = 5001;
  reservations
    .filter((r) => r.hotelId === 'h1' && (r.status === 'checked_in' || r.status === 'checked_out' || (r.status === 'cancelled' && r.cancellationFee > 0)))
    .forEach((r) => {
      const coOff = resDefs.find((x) => x[0] === r.code)[3];
      invoices.push({
        id: `inv${invoices.length + 1}`,
        number: `INV-${invNo++}`,
        hotelId: 'h1',
        reservationId: r.id,
        status: 'open',
        issuedAt: r.status === 'checked_in' ? null : r.status === 'cancelled' ? r.cancelledAt : ts(coOff, 10, 30),
        createdAt: r.status === 'cancelled' ? r.cancelledAt : stays.find((s) => s.reservationId === r.id).checkedInAt,
      });
    });

  const state = {
    version: 1,
    seq: 1000,
    hotels, users, cancellationPolicies, roomTypes, ratePlans, rooms, guests,
    reservations, stays, charges, invoices,
    payments: [],
    housekeepingTasks: [],
    maintenanceBlocks: [],
    auditLog: [],
  };

  // Payments: past stays fully paid (except OH-1013 partially), in-house have deposits on some.
  invoices.forEach((inv) => {
    const r = reservations.find((x) => x.id === inv.reservationId);
    const { total } = invoiceTotals(state, inv);
    const coOff = resDefs.find((x) => x[0] === r.code)[3];
    let amount = 0;
    if (r.status === 'checked_out') amount = r.code === 'OH-1013' ? Math.round(total / 2) : total;
    if (r.status === 'cancelled') amount = total;
    if (r.status === 'checked_in' && ['OH-1016', 'OH-1020'].includes(r.code)) amount = r.nightlyRate;
    if (amount > 0) {
      state.payments.push({
        id: `pay${state.payments.length + 1}`,
        hotelId: 'h1',
        invoiceId: inv.id,
        amount,
        method: ['card_sim', 'mobile_sim', 'cash', 'bank_transfer'][state.payments.length % 4],
        reference: `SIM-${String(700000 + state.payments.length * 1371).slice(0, 6)}`,
        status: 'succeeded',
        createdAt: r.status === 'checked_in' ? inv.createdAt : ts(r.status === 'cancelled' ? -1 : coOff, 10, 40),
        createdBy: 'u6',
      });
    }
    inv.status = deriveInvoiceStatus(state, inv);
  });

  // Rooms that changed housekeeping state + tasks.
  const setHK = (roomId, v) => (rooms.find((r) => r.id === roomId).housekeeping = v);
  setHK('r202', 'in_progress');
  state.housekeepingTasks = [
    { id: 'hk1', hotelId: 'h1', roomId: 'r202', reservationId: byCode['OH-1015'].id, type: 'checkout_clean', priority: 'high', status: 'in_progress', assignedTo: 'u3', dueDate: T, notes: 'Departure clean after OH-1015.', createdAt: ts(0, 10, 20), startedAt: ts(0, 10, 45), completedAt: null },
    { id: 'hk2', hotelId: 'h1', roomId: 'r102', reservationId: byCode['OH-1014'].id, type: 'checkout_clean', priority: 'high', status: 'completed', assignedTo: 'u5', dueDate: d(-1), notes: '', createdAt: ts(-1, 10, 20), startedAt: ts(-1, 11, 0), completedAt: ts(-1, 12, 5) },
    { id: 'hk3', hotelId: 'h1', roomId: 'r106', reservationId: byCode['OH-1021'].id, type: 'stayover', priority: 'normal', status: 'pending', assignedTo: 'u3', dueDate: T, notes: 'Fresh towels and linen change.', createdAt: ts(0, 8, 0), startedAt: null, completedAt: null },
    { id: 'hk4', hotelId: 'h1', roomId: 'r301', reservationId: byCode['OH-1017'].id, type: 'stayover', priority: 'normal', status: 'pending', assignedTo: 'u5', dueDate: T, notes: 'Extra cot requested.', createdAt: ts(0, 8, 5), startedAt: null, completedAt: null },
    { id: 'hk5', hotelId: 'h1', roomId: 'r402', reservationId: null, type: 'inspection', priority: 'low', status: 'pending', assignedTo: null, dueDate: d(1), notes: 'Supervisor inspection before VIP arrival.', createdAt: ts(0, 9, 0), startedAt: null, completedAt: null },
    { id: 'hk6', hotelId: 'h1', roomId: 'r101', reservationId: byCode['OH-1012'].id, type: 'checkout_clean', priority: 'high', status: 'completed', assignedTo: 'u3', dueDate: d(-3), notes: '', createdAt: ts(-3, 10, 30), startedAt: ts(-3, 11, 0), completedAt: ts(-3, 11, 50) },
  ];

  state.maintenanceBlocks = [
    { id: 'mb1', hotelId: 'h1', roomId: 'r104', reason: 'Air-conditioning unit replacement', startDate: d(-1), endDate: d(2), status: 'scheduled', createdBy: 'u4', createdAt: ts(-3), completedAt: null },
    { id: 'mb2', hotelId: 'h1', roomId: 'r304', reason: 'Bathroom re-tiling', startDate: d(5), endDate: d(8), status: 'scheduled', createdBy: 'u4', createdAt: ts(-2), completedAt: null },
    { id: 'mb3', hotelId: 'h1', roomId: 'r303', reason: 'Window seal repair', startDate: d(-14), endDate: d(-12), status: 'completed', createdBy: 'u4', createdAt: ts(-16), completedAt: ts(-12, 16) },
  ];

  state.auditLog = [
    { id: 'al1', hotelId: 'h1', at: ts(0, 10, 15), userId: 'u6', action: 'stay.check_out', entity: 'Reservation', entityId: byCode['OH-1015'].id, detail: 'OH-1015 checked out of room 202' },
    { id: 'al2', hotelId: 'h1', at: ts(0, 10, 20), userId: 'u6', action: 'housekeeping.create', entity: 'HousekeepingTask', entityId: 'hk1', detail: 'Auto-created departure clean for room 202' },
    { id: 'al3', hotelId: 'h1', at: ts(0, 10, 45), userId: 'u3', action: 'housekeeping.start', entity: 'HousekeepingTask', entityId: 'hk1', detail: 'Cleaning started in room 202' },
    { id: 'al4', hotelId: 'h1', at: ts(-3), userId: 'u4', action: 'maintenance.create', entity: 'MaintenanceBlock', entityId: 'mb1', detail: 'Room 104 blocked: Air-conditioning unit replacement' },
  ];

  return state;
}
