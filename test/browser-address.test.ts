import assert from "node:assert/strict";
import test from "node:test";
import { normalizeBrowserAddress } from "../src/renderer/browser-address.js";

test("adds HTTPS to a bare website address", () => {
  assert.equal(normalizeBrowserAddress("contoso.com"), "https://contoso.com");
  assert.equal(normalizeBrowserAddress("google.com"), "https://google.com");
  assert.equal(
    normalizeBrowserAddress("  www.example.com/path?q=one  "),
    "https://www.example.com/path?q=one"
  );
  assert.equal(normalizeBrowserAddress("example.com:8443/guide"), "https://example.com:8443/guide");
});

test("uses HTTP for local hosts with optional ports", () => {
  assert.equal(normalizeBrowserAddress("localhost"), "http://localhost");
  assert.equal(normalizeBrowserAddress("LOCALHOST:5173/path"), "http://LOCALHOST:5173/path");
  assert.equal(normalizeBrowserAddress("127.0.0.1"), "http://127.0.0.1");
  assert.equal(normalizeBrowserAddress("127.0.0.1:3000"), "http://127.0.0.1:3000");
  assert.equal(normalizeBrowserAddress("[::1]"), "http://[::1]");
  assert.equal(normalizeBrowserAddress("[::1]:8080/path"), "http://[::1]:8080/path");
});

test("keeps explicit schemes and empty input unchanged for existing validation", () => {
  assert.equal(normalizeBrowserAddress("https://example.com"), "https://example.com");
  assert.equal(normalizeBrowserAddress("ftp://example.com"), "ftp://example.com");
  assert.equal(normalizeBrowserAddress("javascript:alert(1)"), "javascript:alert(1)");
  assert.equal(normalizeBrowserAddress(""), "");
});
