const http = require("http");
const util = require("util");
// The same library DRDB calls, so a second copy of gaxios would fail these tests.
const { google } = require("googleapis");

let server, base, status, body;
beforeAll(done => {
  require("../../utils/googleErrors");
  server = http.createServer((req, res) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  }).listen(0, "127.0.0.1", () => { base = `http://127.0.0.1:${server.address().port}/`; done(); });
});
afterEach(() => jest.restoreAllMocks());
afterAll(done => { server.closeAllConnections(); server.close(done); });

const client = tokens => {
  const auth = new google.auth.OAuth2("client", "fixture-secret");
  auth.setCredentials(tokens);
  return google.gmail({ version: "v1", auth, rootUrl: base, retry: false });
};

function expectReasonOnly(error, reason) {
  const logged = util.format("failed:", error);
  expect(logged).toContain(reason);
  for (const text of [logged, util.inspect(error, { depth: 10 }), JSON.stringify(error)]) {
    expect(text).not.toContain("fixture");
  }
}

test("a rejected Google sign-in logs the reason without client secrets or tokens", async () => {
  jest.replaceProperty(google.auth.OAuth2, "GOOGLE_OAUTH2_TOKEN_URL_", base);
  status = 401;
  body = { error: "unauthorized_client", error_description: "Unauthorized" };
  const error = await client({ refresh_token: "fixture-refresh" }).users.getProfile({ userId: "me" }).catch(error => error);
  expectReasonOnly(error, "unauthorized_client");
  // Callers decide what to do from these fields.
  expect(error.response).toMatchObject({ status: 401, data: { error: "unauthorized_client" } });
  expect(error.config.data).toContain("fixture-refresh");
});

test("a failed send logs the reason without the access token or message", async () => {
  status = 403;
  body = { error: { code: 403, message: "Quota exceeded", errors: [{ message: "Quota exceeded" }] } };
  const error = await client({ access_token: "fixture-access", expiry_date: Date.now() + 3600000 })
    .users.messages.send({ userId: "me", requestBody: { raw: "fixture-message" } }).catch(error => error);
  expectReasonOnly(error, "Quota exceeded");
  expect(error.response.status).toBe(403);
});
