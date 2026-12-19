// Google Forms calls for appointment time offers.
// See docs/google-forms-time-slot-offers-plan.md.
const fs = require("fs");
const fetch = require("node-fetch");
const { NONE_LABEL } = require("./scheduleTimeOfferRules");

const FORMS_URL = "https://forms.googleapis.com/v1/forms";
const FORM_SCOPES = [
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/forms.body",
  "https://www.googleapis.com/auth/forms.responses.readonly",
];
const CHOICE_TITLE = "Which time works for your family?";
const DATE_TITLE = "Which date would work better?";
const FROM_TITLE = "Earliest start time";
const TO_TITLE = "Latest end time";
const PREFERRED_TITLE = "Anything else we should know?";
const DESCRIPTION = "Choose one time and press Submit. If none of these times work, choose " +
  "\"None of these times work\" and tell us a date and the range of times that would suit you. " +
  "The lab will contact you to confirm your appointment.";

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
 * Creates and publishes the offer form: one page, so families submit without
 * a Next button. The choice is required; the date, time range and note are
 * read only when the family picks "None of these times work".
 * On failure the error carries `formId` when Google created a form, so the
 * caller can close it. `titles` is { title, documentTitle }.
 */
async function createOfferForm(auth, labels, saveFormId, titles = {}) {
  const title = (titles.title || "Choose a study appointment time").slice(0, 300);
  const documentTitle = (titles.documentTitle || title).slice(0, 300);
  const { data: { formId } } = await auth.request({
    url: `${FORMS_URL}?unpublished=true`,
    method: "POST",
    data: { info: { title, documentTitle } },
  });
  const url = `${FORMS_URL}/${encodeURIComponent(formId)}`;
  try {
    await saveFormId(formId);
    const question = (index, itemTitle, body, extra = {}) => ({ createItem: { location: { index }, item: {
      title: itemTitle, ...extra, questionItem: { question: { required: false, ...body } },
    } } });
    const { data: created } = await auth.request({
      url: `${url}:batchUpdate`,
      method: "POST",
      data: {
        includeFormInResponse: false,
        requests: [
          // Forms ignores info.title on create for some accounts; set it again.
          { updateFormInfo: { info: { title, description: DESCRIPTION }, updateMask: "title,description" } },
          { updateSettings: { settings: { emailCollectionType: "DO_NOT_COLLECT" }, updateMask: "emailCollectionType" } },
          { createItem: { location: { index: 0 }, item: {
            title: CHOICE_TITLE,
            questionItem: { question: { required: true, choiceQuestion: {
              type: "RADIO", options: [...labels, NONE_LABEL].map((value) => ({ value })),
            } } },
          } } },
          { createItem: { location: { index: 1 }, item: {
            title: "If none of these times work",
            description: "Tell us a date and the times that would suit your family. Skip the date and time questions if you chose a time above.",
            textItem: {},
          } } },
          question(2, DATE_TITLE, { dateQuestion: { includeYear: true, includeTime: false } }),
          question(3, FROM_TITLE, { timeQuestion: { duration: false } }),
          question(4, TO_TITLE, { timeQuestion: { duration: false } }),
          question(5, PREFERRED_TITLE, { textQuestion: { paragraph: true } }, {
            description: "Optional for all families. Your note will be emailed to the researcher.",
          }),
        ],
      },
    });
    const [choice, , date, from, to, preferred] = created.replies.slice(2).map((reply) => reply.createItem);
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
      choiceQuestionId: choice.questionId[0],
      dateQuestionId: date.questionId[0],
      fromQuestionId: from.questionId[0],
      toQuestionId: to.questionId[0],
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

// Use only the individual file ID returned when DRDB created the offer.
async function trashForm(auth, formId) {
  if (!/^[A-Za-z0-9_-]+$/.test(formId)) throw new Error("Invalid offer form ID");
  const url = `https://www.googleapis.com/drive/v3/files/${formId}`;
  const { data: file } = await auth.request({
    url, method: "GET", params: { fields: "id,mimeType,trashed" },
  });
  if (file.id !== formId || file.mimeType !== "application/vnd.google-apps.form") {
    throw new Error("Drive file is not the expected Google Form");
  }
  if (file.trashed) return;
  const { data } = await auth.request({
    url, method: "PATCH", params: { fields: "id,trashed" }, data: { trashed: true },
  });
  if (data.id !== formId || !data.trashed) throw new Error("Drive did not confirm form removal");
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
  CHOICE_TITLE,
  DATE_TITLE,
  FROM_TITLE,
  TO_TITLE,
  PREFERRED_TITLE,
  FORM_SCOPES,
  hasFormsScopes,
  readPrefillEntry,
  buildLinks,
  createOfferForm,
  closeForm,
  trashForm,
  listResponses,
  isGoogleAuthError,
};
