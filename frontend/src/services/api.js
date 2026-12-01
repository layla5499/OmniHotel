// API facade used by every page.
// Phase 2: delegates to the browser demo store (with a small simulated network delay).
// Phase 4: each function is swapped for a fetch() to /api/v1/… with JWT auth; pages stay unchanged.
import * as store from './demoStore.js';

export const ApiError = store.ApiError;
export const MODE = 'demo'; // 'demo' | 'http' (Phase 4)

// The signed-in user's id plays the role of the bearer token: the "server" (store) resolves it
// to a fresh user record on every call, so role changes / deactivation take effect immediately.
let sessionUserId = null;
export function setSessionUser(id) {
  sessionUserId = id || null;
}
function currentUser() {
  const u = sessionUserId && store.getState().users.find((x) => x.id === sessionUserId);
  if (!u || !u.active) throw new store.ApiError(401, 'Your session has expired. Please sign in again.');
  return { ...u };
}

const latency = () => new Promise((r) => setTimeout(r, 180 + Math.random() * 220));

function call(fn, { auth = true } = {}) {
  return async (...args) => {
    await latency();
    try {
      return structuredClone(auth ? fn(currentUser(), ...args) : fn(...args));
    } catch (e) {
      if (e instanceof store.ApiError) throw e;
      console.error(e);
      throw new store.ApiError(500, 'Unexpected error. Please try again.');
    }
  };
}

export const api = {
  login: call(store.login, { auth: false }),
  searchAvailability: call(store.searchAvailability),
  createReservation: call(store.createReservation),
  updateReservation: call(store.updateReservation),
  confirmReservation: call(store.confirmReservation),
  cancelPreview: call(store.cancelPreview),
  cancelReservation: call(store.cancelReservation),
  markNoShow: call(store.markNoShow),
  checkIn: call(store.checkIn),
  checkOut: call(store.checkOut),
  postCharge: call(store.postCharge),
  voidCharge: call(store.voidCharge),
  recordPayment: call(store.recordPayment),
  voidInvoice: call(store.voidInvoice),
  createTask: call(store.createTask),
  assignTask: call(store.assignTask),
  advanceTask: call(store.advanceTask),
  saveBlock: call(store.saveBlock),
  closeBlock: call(store.closeBlock),
  saveRoomType: call(store.saveRoomType),
  saveRatePlan: call(store.saveRatePlan),
  saveRoom: call(store.saveRoom),
  setRoomHousekeeping: call(store.setRoomHousekeeping),
  saveGuest: call(store.saveGuest),
  savePolicy: call(store.savePolicy),
  saveHotel: call(store.saveHotel),
  saveUser: call(store.saveUser),
  report: call(store.report),
  resetDemoData: call(store.resetDemoData),
};

export const subscribe = store.subscribe;
export const getState = store.getState;
