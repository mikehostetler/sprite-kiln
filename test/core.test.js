import { test } from "node:test";
import assert from "node:assert/strict";
import { owned, compareAccess } from "../dist/core.js";
const config = {
  org: "eboss",
  controller: "kiln-controller-dev",
  id: "new",
  marker: "kiln:test",
};
const info = {
  name: config.controller,
  organization: "eboss",
  id: "new",
  labels: ["app:sprite-kiln", "role:controller", config.marker],
  url_settings: { auth: "sprite" },
};
test("block a collision before any remote write", () => {
  assert.equal(owned(info, config), true);
  for (const patch of [
    { name: "kiln-controller" },
    { organization: "other" },
    { id: "old" },
    { labels: [] },
    { url_settings: { auth: "public" } },
  ]) {
    assert.equal(owned({ ...info, ...patch }, config), false);
  }
});
test("GitHub connector must match the local identity, private repo, commit and Actions access", () => {
  const expected = { user: 7, repo: 123, sha: "a".repeat(40) };
  const result = { ...expected, private: true, actions: true };
  assert.equal(compareAccess(expected, result), true);
  for (const patch of [
    { user: 6 },
    { repo: 1 },
    { sha: "b".repeat(40) },
    { private: false },
    { actions: false },
  ]) {
    assert.equal(compareAccess(expected, { ...result, ...patch }), false);
  }
});
