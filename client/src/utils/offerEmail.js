// The list and link are assembled from escaped labels and URLs by the composer.
export function offerInstructions(prefilled, list, formLink) {
  const submit = "<strong style='color:#b91c1c'>Submit</strong>";
  const how = prefilled
    ? `<p>Click the time that works best for you. The form opens with that time selected; please press ${submit} to send it to us.</p>`
    : `<p>Please ${formLink} and choose the time that works best, then press ${submit}.</p>`;
  const alternative = prefilled ? formLink + ", then choose" : "choose";
  return how + list + `<p>If none of these times work, ${alternative} “None of these times work” and tell us which days and times suit you.</p>`;
}
