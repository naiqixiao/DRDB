// Google Forms calls for appointment time offers.
// See docs/google-forms-time-slot-offers-plan.md.
const fs = require("fs");
const fetch = require("node-fetch");
const { NONE_LABEL } = require("./scheduleTimeOfferRules");

const FORMS_URL = "https://forms.googleapis.com/v1/forms";
const FORM_SCOPES = [
  "https://www.googleapis.com/auth/forms.body",
  "https://www.googleapis.com/auth/forms.responses.readonly",
];
const CHOICE_TITLE = "Which time works for your family?";
const PREFERRED_TITLE = "What days and times would work better for your family?";

/** True, false, or null when the saved token does not list its scopes. */
function hasFormsScopes(labId) {
  try {
    const token = JSON.parse(fs.readFileSync(`api/google/labs/lab${labId}/token.json`, "utf8"));
    if (typeof token.scope !== "string") return null;
    const granted = new Set(token.scope.split(/\s+/));
    return FORM_SCOPES.every((scope) => granted.has(scope));
  } catch {
    return false;
  }
}

// The Forms API does not expose the entry ID that prefilled links need, so read
// it from the public responder page. Google can change this page format, so
// callers fall back to a plain link when this returns null.
function readPrefillEntry(html) {
  try {
    const data = html.match(/\bFB_PUBLIC_LOAD_DATA_\s*=\s*(\[[\s\S]*?\]);\s*<\/script>/);
    const questions = data && JSON.parse(data[1])?.[1]?.[1];
    const entryId = questions?.find((item) => item[1] === CHOICE_TITLE)?.[4]?.[0]?.[0];
    return Number.isSafeInteger(entryId) ? `entry.${entryId}` : null;
  } catch {
    return null;
  }
}

function buildLinks(responderUrl, prefillEntry, labels) {
  return [...labels, NONE_LABEL].map((label) => {
    if (!prefillEntry) return { label, url: responderUrl, prefilled: false };
    const link = new URL(responderUrl);
    link.searchParams.set("usp", "pp_url");
    link.searchParams.set(prefillEntry, label);
    return { label, url: link.href, prefilled: true };
  });
}

function setPublished(auth, formId, { published, accepting }) {
  return auth.request({
    url: `${FORMS_URL}/${encodeURIComponent(formId)}:setPublishSettings`,
    method: "POST",
    data: { publishSettings: { publishState: { isPublished: published, isAcceptingResponses: accepting } } },
  });
}

/**
 * Creates and publishes the offer form. On failure the error carries `formId`
 * when Google created a form, so the caller can close it.
 */
async function createOfferForm(auth, labels, saveFormId) {
  const { data: { formId } } = await auth.request({
    url: `${FORMS_URL}?unpublished=true`,
    method: "POST",
    data: { info: { title: "Choose a study appointment time" } },
  });
  const url = `${FORMS_URL}/${encodeURIComponent(formId)}`;
  try {
    await saveFormId(formId);
    const { data: created } = await auth.request({
      url: `${url}:batchUpdate`,
      method: "POST",
      data: {
        includeFormInResponse: false,
        requests: [
          { updateFormInfo: {
            info: { description: "Please choose one time and press Submit. The lab will contact you to confirm your appointment." },
            updateMask: "description",
          } },
          { updateSettings: { settings: { emailCollectionType: "DO_NOT_COLLECT" }, updateMask: "emailCollectionType" } },
          { createItem: { location: { index: 0 }, item: {
            title: CHOICE_TITLE,
            questionItem: { question: { required: true, choiceQuestion: {
              type: "RADIO", options: [...labels, NONE_LABEL].map((value) => ({ value })),
            } } },
          } } },
          { createItem: { location: { index: 1 }, item: {
            title: "Suggest a different time",
            description: "Tell us which days and times suit you, and we will get back to you.",
            pageBreakItem: {},
          } } },
          { createItem: { location: { index: 2 }, item: {
            title: PREFERRED_TITLE,
            questionItem: { question: { required: true, textQuestion: { paragraph: true } } },
          } } },
        ],
      },
    });
    const [choice, pageBreak, preferred] = created.replies.slice(2).map((reply) => reply.createItem);
    const choiceQuestionId = choice.questionId[0];
    // Google Forms cannot show a field conditionally within one section, so
    // "None" jumps to the second section and every proposed time submits.
    await auth.request({
      url: `${url}:batchUpdate`,
      method: "POST",
      data: { requests: [{ updateItem: {
        location: { index: 0 },
        item: {
          itemId: choice.itemId,
          title: CHOICE_TITLE,
          questionItem: { question: { questionId: choiceQuestionId, required: true, choiceQuestion: {
            type: "RADIO",
            options: [
              ...labels.map((value) => ({ value, goToAction: "SUBMIT_FORM" })),
              { value: NONE_LABEL, goToSectionId: pageBreak.itemId },
            ],
          } } },
        },
        updateMask: "questionItem.question.choiceQuestion.options",
      } }] },
    });
    await setPublished(auth, formId, { published: true, accepting: true });
    const { data: { responderUri } } = await auth.request({ url });
    const responderUrl = new URL(responderUri);
    if (responderUrl.origin !== "https://docs.google.com" || !responderUrl.pathname.startsWith("/forms/")) {
      throw new Error("Unexpected Google Forms responder URL.");
    }

    // Fetch without credentials to check that families can open the form signed out.
    const response = await fetch(responderUrl.href, { redirect: "error", timeout: 10000 });
    if (!response.ok) {
      throw Object.assign(new Error("The Google Form is not open to signed-out respondents."), { code: "FORM_NOT_PUBLIC" });
    }
    const html = await response.text();
    if (![CHOICE_TITLE, ...labels, NONE_LABEL].every((value) => html.includes(value))) {
      throw Object.assign(new Error("Missing signed-out form choices."), { code: "FORM_NOT_PUBLIC" });
    }
    const prefillEntry = readPrefillEntry(html);
    return {
      formId,
      responderUrl: responderUrl.href,
      editUrl: `https://docs.google.com/forms/d/${encodeURIComponent(formId)}/edit`,
      choiceQuestionId,
      preferredQuestionId: preferred.questionId[0],
      prefillEntry,
      links: buildLinks(responderUrl.href, prefillEntry, labels),
    };
  } catch (error) {
    error.formId = formId;
    throw error;
  }
}

/** Stops accepting responses but keeps the form and its responses for review. */
async function closeForm(auth, formId) {
  try {
    await setPublished(auth, formId, { published: true, accepting: false });
  } catch (error) {
    if (Number(error.response?.status ?? error.code) === 404) return;
    throw error;
  }
}

async function listResponses(auth, formId) {
  const responses = [];
  let pageToken;
  do {
    const { data } = await auth.request({
      url: `${FORMS_URL}/${encodeURIComponent(formId)}/responses`,
      params: pageToken ? { pageToken } : {},
    });
    responses.push(...(data.responses || []));
    pageToken = data.nextPageToken;
  } while (pageToken);
  return responses;
}

function isGoogleAuthError(error) {
  const status = Number(error.response?.status ?? error.code);
  return status === 401 || status === 403 || error.response?.data?.error === "invalid_grant";
}

module.exports = {
  FORM_SCOPES,
  hasFormsScopes,
  readPrefillEntry,
  buildLinks,
  createOfferForm,
  closeForm,
  listResponses,
  isGoogleAuthError,
};
