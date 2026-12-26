const model = require("../../models/DRDB");

/** Every number a lab has used, the current one first. */
const numbersOf = sender => [sender.phoneNumber, ...String(sender.previousNumbers || "").split(",").filter(Boolean)];

/** The lab that uses, or used, this number. There are only a few labs, so reading all is fine. */
async function senderFor(number, transaction) {
  if (!number) return null;
  return (await model.smsSender.findAll({ transaction })).find(sender => numbersOf(sender).includes(number)) || null;
}

module.exports = { numbersOf, senderFor };
