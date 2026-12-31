const { GaxiosError } = require("gaxios");

// Failed Google requests carry the full request, including client secrets, tokens and
// email contents. Hide it from logs and JSON; code can still read error.response.
for (const key of ["config", "response"]) {
  Object.defineProperty(GaxiosError.prototype, key, {
    configurable: true,
    set(value) {
      Object.defineProperty(this, key, { value, writable: true, configurable: true, enumerable: false });
    },
  });
}
