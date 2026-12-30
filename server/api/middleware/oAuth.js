const asyncHandler = require("express-async-handler");
const fs = require("fs");

const { google } = require("googleapis");
// Require oAuth2 from our google instance.
const { OAuth2 } = google.auth;

function oauthMiddleware(failureStatus) {
  return asyncHandler(async (req, res, next) => {
    // Each lab has its own Google account. Only an Admin may use another lab's.
    // Check every place a lab can be named, because handlers do not all read the same one.
    const labs = [req.body?.lab, req.query.lab, req.params.lab].filter(value => value !== undefined);
    if (req.userData?.role !== "Admin" && labs.some(value => Number(value) !== req.userData?.lab)) {
      return res.status(403).json({ message: "You can only use your own lab's Google account." });
    }

    try {
      const lab = req.body.lab || req.query.lab || req.params.lab;

      const credentialsPath = "api/google/general/credentials.json";
      const tokenPath = "api/google/labs/lab" + lab + "/token.json";
      // const credentials = await fs.promises.readFile(credentialsPath);
      const credentials = fs.readFileSync(credentialsPath);
      const parsedCredentials = JSON.parse(credentials);
      const config = parsedCredentials.installed || parsedCredentials.web;
      const { client_secret, client_id, redirect_uris } = config;
      const oAuth2Client = new OAuth2(client_id, client_secret, redirect_uris[0]);

      // const token = await fs.promises.readFile(tokenPath);
      const token = fs.readFileSync(tokenPath);
      oAuth2Client.setCredentials(JSON.parse(token));

      req.oAuth2Client = oAuth2Client;
      next();
    } catch (error) {
      return res.status(failureStatus).send({
        message: "Google Authentication Failed.",
      });
    }
  });
}

module.exports = oauthMiddleware(401);
module.exports.withFailureStatus = oauthMiddleware;
