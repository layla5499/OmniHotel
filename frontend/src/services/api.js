// API facade used by every page (Phase 4: backed by the Django REST API + PostgreSQL).
// Signatures are unchanged from the Phase 2 demo facade, so pages did not need rewrites.
// The legacy browser demo store (demoStore.js) is no longer imported by the app.
import * as store from './apiStore.js';
import * as http from './http.js';

export const ApiError = http.ApiError;
export const MODE = 'http';

export const api = {
  login: http.login,
  logout: http.logout,
  searchAvailability: store.searchAvailability,
  createReservation: store.createReservation,
  updateReservation: store.updateReservation,
  confirmReservation: store.confirmReservation,
  cancelPreview: store.cancelPreview,
  cancelReservation: store.cancelReservation,
  markNoShow: store.markNoShow,
  checkIn: store.checkIn,
  checkOut: store.checkOut,
  postCharge: store.postCharge,
  voidCharge: store.voidCharge,
  recordPayment: store.recordPayment,
  voidInvoice: store.voidInvoice,
  createTask: store.createTask,
  assignTask: store.assignTask,
  advanceTask: store.advanceTask,
  saveBlock: store.saveBlock,
  closeBlock: store.closeBlock,
  saveRoomType: store.saveRoomType,
  saveRatePlan: store.saveRatePlan,
  saveRoom: store.saveRoom,
  setRoomHousekeeping: store.setRoomHousekeeping,
  saveGuest: store.saveGuest,
  savePolicy: store.savePolicy,
  saveHotel: store.saveHotel,
  saveUser: store.saveUser,
  report: store.report,
  refresh: store.refresh,
};

export const subscribe = store.subscribe;
export const getState = store.getState;
