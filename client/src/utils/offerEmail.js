// The list and link are assembled from escaped labels and URLs by the composer.
export function offerInstructions(prefilled, list, formLink) {
  const submit = "<strong style='color:#b91c1c'>Submit</strong>";
  const how = prefilled
    ? `<p>Click the time that works best for you. The form opens with that time selected; please press ${submit} to send it to us.</p>`
    : `<p>Please ${formLink} and choose the time that works best, then press ${submit}.</p>`;
  const alternative = prefilled ? formLink + ", then choose" : "choose";
  return how + list + `<p>If none of these times work, ${alternative} “None of these times work” and tell us which days and times suit you.</p>`;
}

// TipTap keeps this marker as one non-editable block. Only the outgoing
// preview and message expand it into the saved form links.
export const offerMarker = '<div data-time-offer="true"></div>';
export const availabilityRequest = "We would appreciate it if you could provide us with your availability by replying to this email. We will do our best to find a time that works for you.";

export function insertOfferMarker(body) {
  if (body.includes(offerMarker)) return body;
  const request = body.indexOf(availabilityRequest);
  if (request >= 0) {
    const start = body.lastIndexOf("<p", request);
    const end = body.indexOf("</p>", request);
    if (start >= 0 && end >= 0 && body.slice(start, end).replace(/<[^>]+>/g, "").trim() === availabilityRequest)
      return body.slice(0, start) + offerMarker + body.slice(end + 4);
  }
  // Keep a custom message intact when the researcher rewrote the request.
  const signature = body.search(/<p[^>]*>Best,<br/i);
  return signature < 0 ? body + offerMarker : body.slice(0, signature) + offerMarker + body.slice(signature);
}
