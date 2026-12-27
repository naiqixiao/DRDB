const model = require("../../models/DRDB");

/** Every number a lab has used, the current one first. */
const numbersOf = sender => [sender.phoneNumber, ...String(sender.previousNumbers || "").split(",").filter(Boolean)];

/** The lab that uses, or used, this number. There are only a few labs, so reading all is fine. */
async function senderFor(number, transaction) {
  if (!number) return null;
  return (await model.smsSender.findAll({ transaction })).find(sender => numbersOf(sender).includes(number)) || null;
}

/** Every WhatsApp number ID a lab has used, the current one first. */
const whatsappIdsOf = sender => [sender.phoneNumberId, ...String(sender.previousPhoneNumberIds || "").split(",").map(value => value.trim()).filter(Boolean)];

/** The WhatsApp lab that uses, or used, this phone number ID. */
async function whatsappSenderFor(phoneNumberId, transaction) {
  if (!phoneNumberId) return null;
  return (await model.whatsappSender.findAll({ transaction })).find(sender => whatsappIdsOf(sender).includes(String(phoneNumberId))) || null;
}

module.exports = { numbersOf, senderFor, whatsappIdsOf, whatsappSenderFor };
