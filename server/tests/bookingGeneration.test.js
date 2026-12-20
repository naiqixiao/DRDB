const { isBookingTransition, bookingGenerationExpression, bookingGenerationHooks } = require("../api/utils/bookingGeneration");

const t1 = "2026-03-11T15:00:00.000Z";
const t2 = "2026-03-18T18:00:00.000Z";

describe("isBookingTransition", () => {
  test.each([
    ["booking a schedule", { Status: "TBD" }, { Status: "Confirmed" }, true],
    ["rescheduling a booked visit", { Status: "Confirmed" }, { Status: "Rescheduling" }, true],
    ["reopening a closed schedule into a booking", { Status: "Rejected" }, { Status: "Confirmed" }, true],
    ["a direct time change while confirmed", { Status: "Confirmed", AppointmentTime: t1 }, { AppointmentTime: t2 }, true],
    ["the same time saved again", { Status: "Confirmed", AppointmentTime: t1 }, { Status: "Confirmed", AppointmentTime: new Date(t1) }, false],
    ["a status change that never touches Confirmed", { Status: "TBD" }, { Status: "Rejected" }, false],
    ["a time change on an unconfirmed schedule", { Status: "TBD", AppointmentTime: t1 }, { AppointmentTime: t2 }, false],
    ["bookkeeping that changes neither field", { Status: "Confirmed", AppointmentTime: t1 }, {}, false],
  ])("%s", (_name, previous, next, expected) => {
    expect(isBookingTransition(previous, next)).toBe(expected);
  });
});

describe("bulk update expression", () => {
  const escape = (value) => (value instanceof Date ? `'${value.toISOString()}'` : value === null ? "NULL" : `'${value}'`);

  test("is absent when neither field is written", () => {
    expect(bookingGenerationExpression({ Reminded: 1 }, escape)).toBeNull();
  });

  test("compares against the stored values, not updatedAt", () => {
    const sql = bookingGenerationExpression({ Status: "Confirmed", AppointmentTime: t1 }, escape);
    expect(sql).toContain("`Status` <> 'Confirmed'");
    expect(sql).toContain("`AppointmentTime` <=> '2026-03-11T15:00:00.000Z'");
    expect(sql).toContain("`BookingGeneration` + 1");
    expect(sql).not.toMatch(/updatedAt/);
  });

  test("a time-only write counts only while the stored status is Confirmed", () => {
    const sql = bookingGenerationExpression({ AppointmentTime: t2 }, escape);
    expect(sql).toContain("`Status` = 'Confirmed' AND NOT");
  });
});

describe("hooks", () => {
  const sequelize = { escape: (value) => `'${value instanceof Date ? value.toISOString() : value}'`, literal: (sql) => ({ literal: sql }) };
  const hooks = bookingGenerationHooks(sequelize);

  test("a request-supplied generation is ignored on bulk updates", () => {
    const options = { attributes: { BookingGeneration: 99, Reminded: 1 } };
    hooks.beforeBulkUpdate(options);
    expect(options.attributes).toEqual({ Reminded: 1 });
  });

  test("the generation assignment comes first, so it reads the old Status", () => {
    const options = { attributes: { Status: "Confirmed", BookingGeneration: 99 }, fields: ["Status"] };
    hooks.beforeBulkUpdate(options);
    expect(Object.keys(options.attributes)).toEqual(["BookingGeneration", "Status"]);
    expect(options.fields).toContain("BookingGeneration");
  });

  const instance = (previous, current) => {
    const data = { ...current };
    return {
      ...current, _previousDataValues: previous,
      changed: (name) => data[name] !== undefined && String(data[name]) !== String(previous[name]),
      setDataValue: (name, value) => { data[name] = value; },
      get data() { return data; },
    };
  };

  test("an instance save advances once for a real transition", () => {
    const row = instance({ Status: "TBD", BookingGeneration: 2 }, { Status: "Confirmed", BookingGeneration: 2 });
    hooks.beforeUpdate(row, {});
    expect(row.data.BookingGeneration).toBe(3);
  });

  test("an instance save without a transition keeps the stored value even if the body sent another", () => {
    const row = instance({ Status: "Confirmed", AppointmentTime: t1, BookingGeneration: 2 }, { Status: "Confirmed", AppointmentTime: t1, BookingGeneration: 50 });
    hooks.beforeUpdate(row, {});
    expect(row.data.BookingGeneration).toBe(2);
  });

  test("new schedules start at 1 when born confirmed and ignore a supplied value", () => {
    const born = { Status: "Confirmed", setDataValue: jest.fn() };
    hooks.beforeCreate(born);
    expect(born.setDataValue).toHaveBeenCalledWith("BookingGeneration", 1);
    const open = { Status: "TBD", setDataValue: jest.fn() };
    hooks.beforeCreate(open);
    expect(open.setDataValue).toHaveBeenCalledWith("BookingGeneration", 0);
  });
});

test.each([
  { Status: "Confirmed", AppointmentTime: new Date(t1) },
  { Status: "Rescheduling", BookingGeneration: 44 },
  { AppointmentTime: new Date(t2) },
])("Sequelize evaluates the generation before writing %j", async values => {
  const Sequelize = require("sequelize");
  const db = new Sequelize("test", "test", "", { dialect: "mariadb", logging: false });
  try {
    const Schedule = require("../api/models/SequelizeAuto/Schedule")(db, Sequelize.DataTypes);
    db.query = jest.fn().mockResolvedValue(1);
    await Schedule.update(values, { where: { id: 7 } });
    const [statement] = db.query.mock.calls[0];
    expect(statement.query || statement).toMatch(/SET `BookingGeneration`=IF\(/);
  } finally {
    await db.close();
  }
});
