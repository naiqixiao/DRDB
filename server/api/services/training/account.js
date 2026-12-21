const fs = require("fs");
const path = require("path");
const { randomUUID, randomInt } = require("crypto");
const { requireInput } = require("./scenarios");
const { FORM_SCOPES } = require("../googleFormsOffer");
const db = require("../../models/DRDB");
const root = path.resolve("api/google/labs/training");
const scopes = [
  ...FORM_SCOPES,
  "https://www.googleapis.com/auth/calendar",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.metadata",
  "https://www.googleapis.com/auth/gmail.settings.basic"
];
const verification = require("./verification");
const cleanup = require("./cleanup");

function file(lab) {
  requireInput(Number.isSafeInteger(lab) && lab > 0, "Invalid lab.");
  return path.join(root, lab + ".json");
}
function saved(lab) {
  if (!fs.existsSync(file(lab))) return null;
  return JSON.parse(fs.readFileSync(file(lab), "utf8"));
}
function configured(lab) {
  try {
    return Boolean(saved(lab)?.email);
  } catch {
    return false;
  } // A damaged Google connection must not disable basic training.
}
function identities() {
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root)
    .filter(n => /^\d+\.json$/.test(n))
    .map(n => saved(parseInt(n, 10)));
}
function oauth(redirect) {
  const config = JSON.parse(fs.readFileSync("api/google/general/credentials.json", "utf8"));
  const c = config.installed || config.web;
  return new (require("googleapis").google.auth.OAuth2)(c.client_id, c.client_secret, redirect);
}
async function profile(auth) {
  const { data } = await auth.request({ url: "https://gmail.googleapis.com/gmail/v1/users/me/profile" });
  requireInput(data.emailAddress, "Google did not return a mailbox identity.");
  return data.emailAddress.toLowerCase();
}
// The address shown to families: the account's default "send as" entry, as
// for the lab and admin mailboxes. Falls back to the primary address when the
// setting cannot be read (for example, a token granted before this scope).
async function defaultSendAs(auth, fallback) {
  try {
    const { data } = await auth.request({
      url: "https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs"
    });
    const entries = data.sendAs || [];
    const entry = entries.find(e => e.isDefault) || entries[0];
    if (entry?.sendAsEmail) return entry.sendAsEmail.toLowerCase();
  } catch {
    /* use the primary address */
  }
  return fallback;
}
async function guardProduction(auth) {
  const accounts = identities();
  if (!accounts.length) return;
  const email = await profile(auth);
  requireInput(!accounts.some(a => a.email === email), "This Google account is reserved for training.");
}
async function assertSeparate(email, lab) {
  const labs = await db.lab.findAll({ attributes: ["Email"] });
  requireInput(
    !labs.some(l => l.Email?.toLowerCase() === email) &&
      !identities().some(a => a.lab !== lab && a.email === email),
    "Use a separate training account for each lab.",
    409
  );
}
// During admin setup compare primary mailbox identities as well as the
// configured send-as addresses. No production tokens enter session operations.
async function checkConfiguredMailboxes(email) {
  const directory = path.resolve("api/google/labs");
  const paths = [path.resolve("api/google/general/token.json")];
  if (fs.existsSync(directory)) {
    for (const name of fs.readdirSync(directory).filter(n => /^lab\d+$/.test(n))) {
      paths.push(path.join(directory, name, "token.json"));
    }
  }
  for (const token of paths.filter(name => fs.existsSync(name))) {
    const client = oauth();
    client.setCredentials(JSON.parse(fs.readFileSync(token, "utf8")));
    let existing;
    try {
      existing = await profile(client);
    } catch (error) {
      // A token its OAuth client can no longer refresh (for example after the
      // client in credentials.json was replaced) cannot send mail either. The
      // lab email addresses are still compared in assertSeparate.
      const code = error.response?.data?.error;
      if (["invalid_grant", "invalid_client", "unauthorized_client"].includes(code)) {
        console.warn("[Training] Skipped an unusable Google token while checking mailboxes:", code, token);
        continue;
      }
      throw error;
    }
    requireInput(existing !== email, "This mailbox is already used for production.", 409);
  }
}
async function connection(lab, expected) {
  const data = saved(lab);
  requireInput(
    data && data.lab === lab && (!expected || data.email === expected),
    "Reconnect the original training Google account.",
    409
  );
  const auth = oauth();
  auth.setCredentials(data.tokens);
  requireInput((await profile(auth)) === data.email, "Training account changed.", 409);
  await assertSeparate(data.email, lab);
  return { auth, email: data.email };
}
async function admin(user, input, origin) {
  requireInput(["Admin", "PI", "Lab manager"].includes(user.Role), "Trainer access required.", 403);
  const lab = user.FK_Lab;
  const session = await db.trainingSession.findOne({
    where: { FK_Personnel: user.id },
    attributes: ["status", "level", "FK_Lab", "googleAccountId"]
  });
  if (session && session.status !== "paused") {
    requireInput(
      session.FK_Lab === lab &&
        session.level === "full" &&
        ["status", "test", "connect", "finish"].includes(input.action),
      "Pause training to manage lab settings.",
      409
    );
  }
  let old;
  try {
    old = saved(lab);
  } catch {
    requireInput(["connect", "finish", "status"].includes(input.action), "Reconnect the training account.");
  }
  if (input.action === "status")
    return { email: old?.email, sendAs: old?.sendAs || old?.email, cleanup: await cleanup.list(lab) };
  if (input.action === "test") {
    const client = await connection(lab);
    await client.auth.request({
      url: "https://www.googleapis.com/calendar/v3/users/me/calendarList",
      params: { maxResults: 1 }
    });
    await client.auth.request({
      url: "https://www.googleapis.com/drive/v3/files",
      params: { pageSize: 1, fields: "files(id)" }
    });
    return { email: client.email, sendAs: saved(lab)?.sendAs || client.email };
  }
  if (input.action === "disconnect") {
    requireInput(
      !(await db.trainingSession.count({
        where: { FK_Lab: lab, googleAccountId: old?.email || "" }
      })),
      "End sessions and wait for pending cleanup before disconnecting.",
      409
    );
    if (old) fs.unlinkSync(file(lab));
    return {};
  }
  requireInput(
    origin && /^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin),
    "Use HTTPS or localhost."
  );
  const redirect = new URL("/oauth/callback", origin).href;
  const auth = oauth(redirect);
  if (input.action === "connect") {
    const state = "training-" + randomUUID();
    const { codeVerifier, codeChallenge } = await auth.generateCodeVerifierAsync();
    await verification.edit(user, "oauth", () => ({
      state,
      lab,
      codeVerifier,
      redirect,
      expires: Date.now() + 600000
    }));
    return {
      url: auth.generateAuthUrl({
        access_type: "offline",
        prompt: "consent select_account",
        scope: scopes,
        state,
        code_challenge_method: "S256",
        code_challenge: codeChallenge
      })
    };
  }
  let flow;
  await verification.edit(user, "oauth", value => {
    flow = value;
    requireInput(
      input.action === "finish" &&
        flow &&
        flow.state === input.state &&
        flow.lab === lab &&
        flow.redirect === redirect &&
        flow.expires > Date.now(),
      "Restart Google sign-in."
    );
    return null;
  });
  const { tokens } = await auth.getToken({ code: input.code, codeVerifier: flow.codeVerifier });
  requireInput(
    tokens.refresh_token && scopes.every(s => tokens.scope?.split(" ").includes(s)),
    "Grant all requested permissions to the training account."
  );
  auth.setCredentials(tokens);
  const email = await profile(auth);
  if (session && session.status !== "paused") {
    requireInput(email === session.googleAccountId, "Reconnect the original training account.", 409);
  }
  requireInput(!old || old.email === email, "Disconnect before changing accounts.");
  const sessions = await db.trainingSession.findAll({
    where: { FK_Lab: lab },
    attributes: ["googleAccountId"]
  });
  requireInput(
    sessions.every(s => !s.googleAccountId || s.googleAccountId === email),
    "Reconnect the original account to finish cleanup.",
    409
  );
  await checkConfiguredMailboxes(email);
  await assertSeparate(email, lab);
  const sendAs = await defaultSendAs(auth, email);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const temp = file(lab) + "." + randomUUID();
  fs.writeFileSync(temp, JSON.stringify({ lab, tokens, email, sendAs }), { mode: 0o600, flag: "wx" });
  fs.renameSync(temp, file(lab));
  return { email, sendAs };
}

async function deliver(client, recipient, subject, body) {
  requireInput(
    typeof recipient === "string" && /^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(recipient),
    "Enter a single valid email address."
  );
  const raw = require("../../utils/emailUtil").encodeMessage({
    from: client.email,
    to: recipient,
    subject: "[DRDB TRAINING] " + subject,
    body: "<p>Practice only. This is a fictional appointment.</p>" + body
  });
  await client.auth.request({
    url: "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    method: "POST",
    data: { raw }
  });
}
async function verify(user, input, sessionId) {
  const current = await db.trainingSession.findOne({
    where: { FK_Personnel: user.id },
    attributes: ["id", "FK_Lab", "status", "level", "expiresAt"]
  });
  requireInput(
    current
      ? current.id === sessionId &&
          current.FK_Lab === user.FK_Lab &&
          current.status === "active" &&
          current.level === "basic" &&
          +current.expiresAt > Date.now()
      : sessionId === undefined,
    "Refresh your practice session.",
    409
  );
  const lab = user.FK_Lab;
  if (Object.hasOwn(input, "code")) {
    let proof;
    await verification.edit(user, "inbox", old => {
      if (!old?.account || old.sessionId !== sessionId || old.proof || old.lab !== lab || old.attempts >= 5)
        return old;
      old.attempts++;
      if (input.code === old.code) {
        proof = old.proof = randomUUID();
        delete old.code;
      }
      return old;
    });
    // Reject after committing the failed attempt count.
    requireInput(proof, "Invalid or expired verification code.");
    return { proof };
  }
  const email = String(input.email || "")
    .trim()
    .toLowerCase();
  requireInput(email.length <= 254 && !/[\r\n]/.test(email), "Invalid inbox.");
  const challenge = {
    sessionId,
    email,
    lab,
    code: String(randomInt(100000, 1000000)),
    attempts: 0,
    sent: Date.now(),
    expires: Date.now() + 600000
  };
  await verification.edit(user, "inbox", old => {
    requireInput(
      !old || Date.now() - old.sent >= 60000,
      "Wait a minute before requesting another code.",
      429
    );
    return challenge;
  });
  const client = await connection(lab);
  requireInput(client.email !== email, "Use a separate participant inbox.");
  await deliver(
    client,
    email,
    "Verify your practice inbox",
    "<p>Verification code: " + challenge.code + "</p>"
  );
  await verification.edit(user, "inbox", current => {
    requireInput(current?.sent === challenge.sent && current.lab === lab, "Request a new verification code.");
    return { ...current, account: client.email };
  });
  return { sent: true };
}
async function consume(user, proof, sessionId, transaction) {
  let c;
  await verification.edit(
    user,
    "inbox",
    value => {
      c = value;
      requireInput(
        c &&
          c.sessionId === sessionId &&
          c.account &&
          proof &&
          c.proof === proof &&
          c.lab === user.FK_Lab &&
          c.expires > Date.now(),
        "Verify your practice inbox first."
      );
      return null;
    },
    transaction
  );
  return { googleAccountId: c.account, simulatedEmail: c.email, emailVerifiedAt: new Date() };
}

module.exports = { configured, admin, guardProduction, connection, verify, consume, deliver };
