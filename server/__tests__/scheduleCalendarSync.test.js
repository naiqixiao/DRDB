jest.mock('../api/models/DRDB', () => ({
  personnel: { findByPk: jest.fn() },
  appointment: { findByPk: jest.fn() },
  schedule: {},
  study: {},
  testingRoom: { findOne: jest.fn() },
}));
jest.mock('../api/services/googleCalendarService', () => ({
  createEvent: jest.fn(),
  updateEvent: jest.fn(),
}));
jest.mock('../api/services/timezoneService', () => ({
  getEffectiveTimezone: jest.fn().mockResolvedValue('America/Toronto'),
}));

const model = require('../api/models/DRDB');
const calendar = require('../api/services/googleCalendarService');
const { loadSyncAppointment, syncAppointment } = require('../api/controllers/calendar');

const appointmentTime = new Date('2027-01-05T15:00:00Z');
const result = { eventId: 'test-event', eventURL: 'https://example.test/cal' };

function request() {
  return {
    req: { userData: { id: 3 }, body: { lab: 1, event: { summary: 'Study', eventId: 'untrusted' } }, params: { id: '9' } },
    res: { locals: {}, status: jest.fn().mockReturnThis(), json: jest.fn(), end: jest.fn() },
    next: jest.fn(),
  };
}

let appointment;
beforeEach(() => {
  jest.clearAllMocks();
  model.personnel.findByPk.mockResolvedValue({ FK_Lab: 1 });
  appointment = { Study: {}, Schedule: { Status: 'Confirmed', AppointmentTime: appointmentTime }, update: jest.fn() };
  model.appointment.findByPk.mockResolvedValue(appointment);
  calendar.createEvent.mockResolvedValue(result);
  calendar.updateEvent.mockResolvedValue(result);
});

test('rejects a mismatched lab before loading Google credentials', async () => {
  const { req, res, next } = request();
  req.body.lab = 2;
  await loadSyncAppointment(req, res, next);
  expect(res.status).toHaveBeenCalledWith(403);
  expect(next).not.toHaveBeenCalled();
  expect(model.appointment.findByPk).not.toHaveBeenCalled();
});

test('skips Google Calendar for a saved decline with no previous event', async () => {
  const { req, res, next } = request();
  appointment.Schedule.Status = 'Rejected';
  await loadSyncAppointment(req, res, next);
  expect(res.status).toHaveBeenCalledWith(204);
  expect(next).not.toHaveBeenCalled();
});

test('creates a calendar event using the saved time and persists its ID on the appointment', async () => {
  const { req, res, next } = request();
  await loadSyncAppointment(req, res, next);
  expect(next).toHaveBeenCalledWith();
  await syncAppointment(req, res, next);
  expect(calendar.createEvent).toHaveBeenCalledWith(undefined, expect.objectContaining({
    AppointmentTime: appointmentTime, eventId: undefined, calendarId: 'primary',
  }));
  expect(appointment.update).toHaveBeenCalledWith({ calendarEventId: result.eventId, eventURL: result.eventURL });
});

test('retrying calendar sync updates the stored event', async () => {
  const { req, res, next } = request();
  appointment.calendarEventId = 'stored-event-id';
  await loadSyncAppointment(req, res, next);
  await syncAppointment(req, res, next);
  expect(calendar.createEvent).not.toHaveBeenCalled();
  expect(calendar.updateEvent).toHaveBeenCalledWith(undefined, expect.objectContaining({ eventId: 'stored-event-id' }));
});
