import assert from "node:assert/strict";
import test from "node:test";
import { exportYouTubeCookies, readYouTubeSession } from "../extension/cookies.js";
import { testYatteeConnection } from "../extension/yattee.js";

function cookie(name, overrides = {}) {
  return { domain: ".youtube.com", path: "/", secure: true, session: true,
    httpOnly: true, name, value: "fixture", ...overrides };
}

test("Yattee can read the two login fields as seven-column Netscape rows", () => {
  for (const name of ["SAPISID", "__Secure-1PAPISID", "__Secure-3PAPISID"]) {
    const jar = exportYouTubeCookies([
      cookie("LOGIN_INFO"),
      cookie(name, { domain: "www.youtube.com", hostOnly: true, session: false, expirationDate: 300.5 })
    ], 200);
    assert.equal(jar.hasLoginCookie, true);
    assert.equal(jar.contents, [
      "# Netscape HTTP Cookie File",
      ".youtube.com\tTRUE\t/\tTRUE\t0\tLOGIN_INFO\tfixture",
      `www.youtube.com\tFALSE\t/\tTRUE\t300\t${name}\tfixture`,
      ""
    ].join("\n"));
  }
});

test("incomplete jars and excluded cookies do not satisfy the login probe", () => {
  assert.equal(exportYouTubeCookies([cookie("SAPISID")]).hasLoginCookie, false);
  const jar = exportYouTubeCookies([
    cookie("SID"), cookie("LOGIN_INFO"), cookie("SAPISID", {value: ""}),
    cookie("SAPISID", { domain: ".other.example" }),
    cookie("__Secure-1PAPISID", { session: false, expirationDate: 200 }),
    cookie("__Secure-3PAPISID", { partitionKey: { topLevelSite: "https://youtube.com" } })
  ], 200);
  assert.equal(jar.count, 3);
  assert.equal(jar.hasLoginCookie, false);
});

test("cookie fields cannot add rows or columns to the upstream parser", () => {
  for (const separator of ["\t", "\n", "\u0085", "\u2028"]) {
    assert.throws(() => exportYouTubeCookies([cookie("test", {value: "a" + separator + "b"})]));
  }
});

test("an exact YouTube extractor matches case-insensitively at both API endpoints", async () => {
  const site = { id: 7, enabled: true, extractor_pattern: "YouTube" };
  const base = "https://yattee.example/prefix";
  const paths = [];
  await testYatteeConnection(base, "admin", "fixture", async (url, init) => {
    paths.push(url);
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "error");
    return Response.json(url === base + "/api/sites"
      ? [site, {...site, id: 8, extractor_pattern: "*"}]
      : {...site, credentials: []});
  });
  assert.deepEqual(paths, [base + "/api/sites", base + "/api/sites/7"]);
});

test("empty domain query retries the mobile page in the same tab store", async () => {
  const calls = [];
  const api = { cookies: {
    getAllCookieStores: async () => [{ id: "private", tabIds: [7] }],
    getAll: async query => {
      calls.push(query);
      return query.url ? [cookie("LOGIN_INFO"), cookie("SAPISID")] : [];
    }
  }};
  const tab = { id: 7, url: "https://m.youtube.com/watch?v=private#part" };
  assert.equal((await readYouTubeSession(api, tab)).hasLoginCookie, true);
  assert.deepEqual(calls, [
    { domain: "youtube.com", storeId: "private" },
    { url: "https://m.youtube.com/watch", storeId: "private" }
  ]);
  api.cookies.getAll = async () => [];
  assert.equal((await readYouTubeSession(api, tab)).emptyReason, "empty");
  api.cookies.getAll = async () => [cookie("SID", { partitionKey: { topLevelSite: tab.url } })];
  assert.equal((await readYouTubeSession(api, tab)).emptyReason, "filtered");
});
