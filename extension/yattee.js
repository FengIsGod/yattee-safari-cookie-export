import { isYouTubeHost } from "./cookies.js";
import { reportEvent } from "./diagnostics.js";

const credentialType = "cookies_file";
const syncKey = "yattee-safari-cookie-export";
const requestTimeout = 45_000;

export function parseServerAddress(input) {
  let url;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error("请输入完整的 Yattee Server HTTPS 地址。");
  }
  if (url.protocol !== "https:" || url.username || url.password ||
      url.search || url.hash || isYouTubeHost(url.hostname)) {
    throw new Error("请使用自建 Yattee Server 的 HTTPS 地址，省略账号、查询参数和片段。");
  }
  return {
    base: url.origin + url.pathname.replace(/\/+$/, ""),
    permission: `https://${url.hostname}/*`
  };
}

class ApiError extends Error {
  constructor(status) {
    super(status === 401 ? "Yattee 管理员账号或密码未通过认证。" :
      status === 403 ? "Yattee 拒绝访问。请使用有管理员权限的账号。" :
      status === 404 ? "Yattee 管理接口或目标站点不存在。请检查服务器根地址和版本。" :
      status === 429 ? "Yattee 已限制认证请求。请稍后检查管理员账号并重试。" :
      `Yattee 管理接口返回 HTTP ${status}。`);
    this.status = status;
  }
}

function authorization(username, password) {
  if (!username || !password || username.includes(":")) {
    throw new Error("请输入 Yattee 管理员用户名和密码。用户名不能含有冒号。");
  }
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  return "Basic " + btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(""));
}

function createRequest(server, auth, fetchRequest) {
  return async (path, method = "GET", body) => {
    const headers = { Accept: "application/json", Authorization: auth };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), requestTimeout);
    let response;
    try {
      response = await fetchRequest(server.base + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: controller.signal
      });
      reportEvent("api." + method, response.status);
      if (!response.ok) throw new ApiError(response.status);
      return await response.json();
    } catch (error) {
      if (!response) reportEvent("api." + method);
      if (error instanceof ApiError) throw error;
      if (response && error instanceof SyntaxError) {
        throw new Error("服务器返回的不是 Yattee 管理 API 的 JSON。请检查服务器根地址和反向代理。");
      }
      throw new Error("连不上 Yattee Server。请检查 HTTPS 地址、证书、网络和 Safari 网站权限。");
    } finally {
      clearTimeout(timer);
    }
  };
}

async function listSites(request) {
  const sites = await request("/api/sites");
  if (!Array.isArray(sites) || sites.some(site =>
    !Number.isSafeInteger(site?.id) || typeof site.extractor_pattern !== "string"
  )) {
    throw new Error("Yattee 返回了无法识别的站点列表。");
  }
  return sites;
}

async function findYouTubeSite(request) {
  const sites = await listSites(request);
  const youtubeSites = sites.filter(site =>
    site.enabled === true && site.extractor_pattern.toLowerCase() === "youtube" &&
    Number.isSafeInteger(site.id) && site.id > 0
  );
  if (!youtubeSites.length) {
    throw new Error("找不到已启用的 YouTube 站点。请在 Yattee 的 Sites 中启用提取器为 youtube 的站点。");
  }
  if (youtubeSites.length > 1) {
    throw new Error("找到多个已启用的 YouTube 站点。请在 Yattee 的 Sites 中确认同步目标，只启用一个。");
  }

  const siteId = youtubeSites[0].id;
  const sitePath = `/api/sites/${siteId}`;
  const site = await request(sitePath);
  if (site?.id !== siteId || site.enabled !== true || typeof site.extractor_pattern !== "string" ||
      site.extractor_pattern.toLowerCase() !== "youtube" ||
      !Array.isArray(site.credentials)) {
    throw new Error("YouTube 站点配置有变动或无法识别，请在管理页核对。");
  }
  return { site, sitePath };
}

export async function testYatteeConnection(address, username, password, fetchRequest = fetch) {
  const server = parseServerAddress(address);
  const request = createRequest(server, authorization(username, password), fetchRequest);
  await findYouTubeSite(request);
}

export async function syncYouTubeCookies(address, username, password, readContents, fetchRequest = fetch) {
  const server = parseServerAddress(address);
  const request = createRequest(server, authorization(username, password), fetchRequest);
  const { site, sitePath } = await findYouTubeSite(request);
  const contents = await readContents();
  const credentialPath = sitePath + "/credentials";
  let created;
  try {
    created = await request(credentialPath, "POST", {
      credential_type: credentialType,
      key: syncKey,
      value: contents
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 400) {
      throw new Error("Yattee 拒绝了这份 Cookie（HTTP 400）。请重新登录 YouTube 后再同步。");
    }
    if (error instanceof ApiError && error.status === 422) {
      throw new Error("Yattee 无法解析上传的凭据字段（HTTP 422）。请检查服务器 API 版本。");
    }
    if (error instanceof ApiError && [401, 403, 404, 429].includes(error.status)) throw error;
    throw new Error("上传结果未确认。请先在 Yattee 管理页检查凭据列表，再决定是否重试。");
  }
  if (!Number.isSafeInteger(created?.id) || created.id <= 0 ||
      created.key !== syncKey || created.credential_type !== credentialType ||
      created.has_value !== true) {
    throw new Error("上传结果未确认。请先在 Yattee 管理页检查凭据列表，再决定是否重试。");
  }

  const validated = created.status === "ok" && Boolean(created.last_validated_at);
  if (!validated) return { id: created.id, validated, cleanupPending: false };

  // Only retire earlier credentials from this extension after the new one passes the upload probe.
  const oldSyncs = site.credentials.filter(item =>
    item?.credential_type === credentialType && item.key === syncKey &&
    Number.isSafeInteger(item.id) && item.id > 0 && item.id < created.id
  );
  let cleanupPending = false;
  for (const item of oldSyncs) {
    try {
      const result = await request(`${credentialPath}/${item.id}`, "DELETE");
      if (result?.success !== true) cleanupPending = true;
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) cleanupPending = true;
    }
  }
  return { id: created.id, validated, cleanupPending };
}
