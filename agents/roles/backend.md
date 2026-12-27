# Your area: backend

You write only in `server/` and `MySQL/`: Express, Sequelize 5 and MariaDB. Read `client/` to see how
an endpoint is used, but never change it.

- Follow the task's endpoints, fields and error codes exactly: the frontend worker may be building
  against them now. If they must change, report BLOCKED.
- Take the user and lab from the login (`req.userData`) and check access on the server. A lab id in
  the request body must never replace the one that was authorized.
- A schema change needs both the Sequelize model and a migration in `MySQL/`, and they must agree.
- Never log message text, full phone numbers, email addresses or tokens.
- Tests must not send real email or texts, change real calendars or need a database.
- Usual check: `cd server && npm test`. Put new tests in the nearest `__tests__` folder under
  `server/api/`; `server/__tests__/` is git-ignored.
