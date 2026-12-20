const { patchScheduleEmailSchema } = require("../api/utils/scheduleEmailSchemaPatch");

test("upgrade sync-created tables once, with the parent index before the composite constraint", async () => {
  const columns = {};
  const indexes = [];
  const constraints = [];
  const ddl = [];
  const qi = {
    describeTable: async () => columns,
    addColumn: async (table, name, options) => { columns[name] = options; },
    showIndex: async () => indexes,
    addIndex: async (table, fields, options) => {
      indexes.push({ ...options, fields: fields.map(attribute => ({ attribute })) });
    },
    sequelize: { query: async sql => {
      if (sql.startsWith("SELECT")) return constraints;
      const [, tableName, constraintName] = sql.match(/ALTER TABLE `(\w+)` ADD CONSTRAINT `(\w+)`/);
      expect(indexes[0]).toMatchObject({ unique: true, fields: [{ attribute: "id" }, { attribute: "FK_Schedule" }] });
      constraints.push({ tableName: tableName.toLowerCase(), constraintName });
      ddl.push(sql);
    } },
  };
  await patchScheduleEmailSchema(qi);
  await patchScheduleEmailSchema(qi);
  expect(Object.keys(columns).sort()).toEqual(["gmailThreadId", "subject"]);
  expect(indexes).toHaveLength(1);
  expect(ddl).toHaveLength(2);
  expect(ddl[0]).toContain("FOREIGN KEY (FK_Schedule) REFERENCES Schedule (id) ON DELETE CASCADE");
  expect(ddl[1]).toContain("FOREIGN KEY (threadRowId, FK_Schedule) REFERENCES ScheduleEmailThread (id, FK_Schedule) ON DELETE CASCADE");
});
