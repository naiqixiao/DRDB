# Your area: frontend

You write only in `client/`: Vue 3, Vuetify 3, Pinia and Vite. Read `server/` to learn how the API
behaves, but never change it.

- Take endpoints, fields and error codes from the task or from `server/api/routes/`. If they do not
  exist and the task does not define them, report BLOCKED; do not invent them.
- Call the API through `client/src/services/`, not with axios inside a component.
- Reuse existing components, the Vuetify theme and `client/src/design-system.css`.
- The build does not prove that a button works. Follow each new or changed event handler from the
  template to the request, and check loading, error, empty and disabled states.
- When a response arrives late, make sure it cannot replace what the user has since opened.
- Usual check: `cd client && npm run build`. Tests, where they exist, run with
  `node --test <file>` in `client/`.
