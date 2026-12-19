import test from "node:test";
import assert from "node:assert/strict";
import { splitReply, hasDifferentSender } from "../src/utils/familyReplyDisplay.js";

for (const history of [
  "On Friday, Lab wrote:\n> Can you come?",
  "On Friday, December 18,\nLab <lab@example.org> wrote:\n> Can you come?",
  "From: Lab\nSent: Friday\nTo: Family\nSubject: Visit\nCan you come?",
  "-----Original Message-----\nCan you come?",
  "> Can you come?\n> Please confirm.",
]) {
  test("separates history beginning with " + history.split("\n")[0], () => {
    assert.deepEqual(splitReply("Yes!\r\nSee you Friday.\r\n\r\n" + history), {
      reply: "Yes!\nSee you Friday.", history,
    });
  });
}

test("keeps unmarked, inline, and bottom-posted replies visible", () => {
  for (const text of ["Yes!\nFrom: Jane", "Hi\n> When?\nFriday.", "> Can you come?\nYes!", "On Friday, Lab wrote:\n> Hi\nYes!", "On Friday we are free."]) {
    assert.deepEqual(splitReply(text), { reply: text, history: "" });
  }
});

test("highlight different addresses only on matched family replies", () => {
  const row = { familyId: 1, scheduleId: 4, kind: "parent", senderEmail: "other@example.org", savedEmail: "family@example.org" };
  assert.equal(hasDifferentSender(row), true);
  assert.equal(hasDifferentSender({ ...row, savedEmail: null }), true);
  for (const changes of [{ savedEmail: " OTHER@example.org " }, { senderEmail: null }, { kind: "automatic" },
    { kind: "bounce" }, { scheduleId: null }, { familyId: null }]) {
    assert.equal(hasDifferentSender({ ...row, ...changes }), false);
  }
});
