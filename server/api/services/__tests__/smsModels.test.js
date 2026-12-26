const Sequelize = jest.requireActual("sequelize");

test("every text messaging column keeps its own name", () => {
  const db = new Sequelize("test", "test", "test", { dialect: "mariadb", logging: false });
  const models = require("../../models/sms")(db);
  for (const model of Object.values(models)) {
    for (const [name, attribute] of Object.entries(model.rawAttributes)) {
      expect(`${model.name}.${attribute.field}`).toBe(`${model.name}.${name}`);
    }
    for (const index of model.options.indexes || []) {
      for (const field of index.fields) expect(Object.keys(model.rawAttributes)).toContain(field);
    }
  }
});
