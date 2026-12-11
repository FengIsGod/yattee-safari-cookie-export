// Yattee splits rows with Python's str.splitlines() and fields with tabs.
const unsafeField = /[\0\t-\r\x1c-\x1e\x85\u2028\u2029]/;
const sapisidNames = ["SAPISID", "__Secure-1PAPISID", "__Secure-3PAPISID"];

export function isYouTubeHost(host) {
  return host === "youtube.com" || host.endsWith(".youtube.com");
}

function cookieRow(cookie) {
  const host = cookie.domain.replace(/^\./, "").toLowerCase();
  const includeSubdomains = cookie.hostOnly === false ||
    (cookie.hostOnly === undefined && cookie.domain.startsWith("."));
  const expiry = cookie.session || !Number.isFinite(cookie.expirationDate)
    ? 0
    : Math.floor(cookie.expirationDate);
  const domain = includeSubdomains ? "." + host : host;
  const fields = [
    // Yattee's upload probe skips all lines starting with "#", including "#HttpOnly_".
    domain,
    includeSubdomains ? "TRUE" : "FALSE",
    cookie.path,
    cookie.secure ? "TRUE" : "FALSE",
    expiry,
    cookie.name,
    cookie.value
  ];
  if (!cookie.path.startsWith("/") || fields.some(field => unsafeField.test(field))) {
    throw new Error("Safari 返回了无法转换的 Cookie。");
  }
  return fields.join("\t");
}

export function exportYouTubeCookies(cookies, now = Date.now() / 1000) {
  const eligible = cookies.filter(cookie =>
    isYouTubeHost(cookie.domain.replace(/^\./, "").toLowerCase()) &&
    !cookie.partitionKey &&
    (cookie.session || !Number.isFinite(cookie.expirationDate) || cookie.expirationDate > now)
  );
  const rows = eligible.map(cookieRow);
  const namesWithValues = new Set(eligible.filter(cookie => cookie.value.trim()).map(cookie => cookie.name));

  return {
    count: rows.length,
    hasLoginCookie: namesWithValues.has("LOGIN_INFO") && sapisidNames.some(name => namesWithValues.has(name)),
    contents: ["# Netscape HTTP Cookie File", ...rows, ""].join("\n")
  };
}

export async function readYouTubeSession(api, tab) {
  if (!tab?.url || !Number.isInteger(tab.id)) {
    throw new Error("请在 YouTube 标签页打开扩展，并允许它访问该网站。");
  }
  const url = new URL(tab.url);
  if (url.protocol !== "https:" || !isYouTubeHost(url.hostname)) {
    throw new Error("请先切换到已登录的 YouTube 网页。");
  }
  if (!api.cookies?.getAll || !api.cookies?.getAllCookieStores) {
    throw new Error("无法使用 Safari Cookie API。请确认 iOS 为 27.2.1 或更新版本，并检查扩展权限。");
  }

  const stores = await api.cookies.getAllCookieStores();
  const store = stores.find(item => item.tabIds.includes(tab.id));
  if (!store) {
    throw new Error("Safari 未提供当前标签页的 Cookie 存储。请检查网站授权，无痕标签页另需开启无痕浏览扩展权限。");
  }
  const cookies = await api.cookies.getAll({ domain: "youtube.com", storeId: store.id });
  const session = exportYouTubeCookies(cookies);
  if (session.count) return session;

  // Query the actual page in the same Safari profile. A domain query may
  // return an empty list when Safari grants access only to the current site.
  const pageCookies = await api.cookies.getAll({ url: url.origin + url.pathname, storeId: store.id });
  const pageSession = exportYouTubeCookies(pageCookies);
  if (pageSession.count) return pageSession;
  return { ...pageSession, emptyReason: cookies.length || pageCookies.length ? "filtered" : "empty" };
}
