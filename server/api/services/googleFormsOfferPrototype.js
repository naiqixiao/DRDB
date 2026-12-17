const fetch = require("node-fetch");

const formsUrl = "https://forms.googleapis.com/v1/forms";
const questionTitle = "Which time works for your family?";
const none = "None of these times work";

function getPrefillEntry(html) {
  // Forms REST does not expose the responder page's entry ID. Isolate this
  // prototype's dependency on Google's published page format here.
  const data = html.match(/\bFB_PUBLIC_LOAD_DATA_\s*=\s*(\[[\s\S]*?\]);\s*<\/script>/);
  const questions = data && JSON.parse(data[1])?.[1]?.[1];
  const entryId = questions?.find((item) => item[1] === questionTitle)?.[4]?.[0]?.[0];
  if (!Number.isSafeInteger(entryId)) throw new Error("Google did not expose a prefill entry.");
  return `entry.${entryId}`;
}

async function createOffer(auth, slotLabels) {
  const title = "Choose a study appointment time";
  const choices = [...slotLabels, none];
  const { data: { formId } } = await auth.request({
    url: `${formsUrl}?unpublished=true`,
    method: "POST",
    data: { info: { title } },
  });
  const url = `${formsUrl}/${encodeURIComponent(formId)}`;
  const setPublished = (published) => auth.request({
    url: `${url}:setPublishSettings`,
    method: "POST",
    data: { publishSettings: { publishState: { isPublished: published, isAcceptingResponses: published } } },
  });

  try {
    await auth.request({
      url: `${url}:batchUpdate`,
      method: "POST",
      data: {
        requests: [
          { updateFormInfo: {
            info: { description: "Please choose one time. The lab will contact you to confirm your appointment." },
            updateMask: "description",
          } },
          { updateSettings: { settings: { emailCollectionType: "DO_NOT_COLLECT" }, updateMask: "emailCollectionType" } },
          { createItem: {
            location: { index: 0 },
            item: {
              title: questionTitle,
              questionItem: { question: {
                required: true,
                choiceQuestion: { type: "RADIO", options: choices.map((value) => ({ value })) },
              } },
            },
          } },
        ],
      },
    });
    await setPublished(true);
    const { data: { responderUri } } = await auth.request({ url });
    const responderUrl = new URL(responderUri);
    if (responderUrl.origin !== "https://docs.google.com" || !responderUrl.pathname.startsWith("/forms/")) {
      throw new Error("Unexpected Google Forms responder URL.");
    }

    // Fetch without credentials to check that families can open the form signed out.
    const response = await fetch(responderUrl.href, { redirect: "error", timeout: 10000 });
    if (!response.ok) throw new Error("Google Form is unavailable to signed-out responders.");
    const entry = getPrefillEntry(await response.text());

    return {
      formId,
      editUrl: `https://docs.google.com/forms/d/${encodeURIComponent(formId)}/edit`,
      links: choices.map((label) => {
        const link = new URL(responderUrl);
        link.searchParams.set("usp", "pp_url");
        link.searchParams.set(entry, label);
        return { label, url: link.href };
      }),
    };
  } catch (error) {
    try {
      await setPublished(false);
    } catch (cleanupError) {
      console.warn("Could not unpublish appointment offer form", formId, cleanupError.response?.status);
    }
    throw error;
  }
}

module.exports = { createOffer };
