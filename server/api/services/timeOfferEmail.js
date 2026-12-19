const moment = require("moment-timezone");
const { escapeHtml } = require("../utils/emailLayout");

// Render from the saved form only. The browser sends an offer ID, never links or HTML.
function timeOfferEmail(offer) {
  const { links, prefillEntry, expiresAt, timeZone } = offer;
  if (!Array.isArray(links) || links.length < 2 ||
      !links.every(item => item?.label && /^https:\/\/docs\.google\.com\/forms\//.test(item.url))) return null;
  const link = (item, label) => `<a href="${escapeHtml(item.url)}">${escapeHtml(label)}</a>`;
  const form = link(links[links.length - 1], "open the form");
  const submit = "<strong style='color:#b91c1c'>Submit</strong>";
  const instructions = prefillEntry
    ? `Click the time that works best for you. The form opens with that time selected; please press ${submit} to send it to us.`
    : `Please ${form} and choose the time that works best, then press ${submit}.`;
  const choices = links.slice(0, -1).map(item =>
    `<li>${prefillEntry ? link(item, item.label) : escapeHtml(item.label)}</li>`).join("");
  const alternative = prefillEntry ? form + ", then choose" : "choose";
  const deadline = moment.tz(expiresAt, timeZone).format("dddd, MMMM D [at] h:mm A z");
  return `<p>${instructions}</p><ul>${choices}</ul>` +
    `<p>If none of these times work, ${alternative} “None of these times work” and tell us which days and times suit you.</p>` +
    `<p>Please respond by ${escapeHtml(deadline)}. We will confirm your appointment separately once we hear from you.</p>`;
}

// The composer leaves this placeholder where the offer goes (client/src/utils/offerEmail.js).
const OFFER_MARKER = '<div data-time-offer="true"></div>';
const PARAGRAPH = "<p style='margin: 0 0 1em 0; padding: 0; font-size: 12pt;'>";

// Fill the composer's placeholder with the saved offer. Returns null when the
// offer is not sendable or the body does not hold exactly one placeholder.
function fillOfferMarker(body, offer) {
  if (typeof body !== "string" || body.split(OFFER_MARKER).length !== 2) return null;
  const now = Date.now();
  if (!offer || offer.status !== "active" || offer.formState !== "open" ||
      !offer.ActiveScheduleId || offer.ActiveScheduleId !== offer.FK_Schedule ||
      !(new Date(offer.expiresAt) > now) || !offer.Slots?.length ||
      !offer.Slots.every(slot => new Date(slot.startAt) > now)) return null;
  const html = timeOfferEmail(offer);
  return html && body.replace(OFFER_MARKER, () => html.replace(/<p>/g, PARAGRAPH));
}

module.exports = { timeOfferEmail, fillOfferMarker, OFFER_MARKER };
