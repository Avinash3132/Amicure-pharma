// Load compiled packages through Node's normal resolver, with no tsx/Vite aliases.
const assert = require("node:assert/strict");
const { createApp } = require("../server/dist/app.js");
const { API_PREFIX_BY_PORTAL } = require("@amicure/shared");
for (const mode of ["customer", "pharmacist", "rider", "admin"]) {
  process.env.PORTAL_MODE = mode;
  assert.equal(API_PREFIX_BY_PORTAL[mode], "/api/v2/" + mode);
  assert.equal(typeof createApp().listen, "function");
}
console.log("Compiled Express app loaded in all four portal modes.");
