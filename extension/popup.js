import { readYouTubeSession } from "./cookies.js";
import { reportEvent } from "./diagnostics.js";
import { parseServerAddress, syncYouTubeCookies, testYatteeConnection } from "./yattee.js";

const parentPermission = { origins: ["https://youtube.com/*"] };
const grantButton = document.querySelector("#grant-parent");
const readButton = document.querySelector("#read");
const copyButton = document.querySelector("#copy");
const status = document.querySelector("#status");
const settings = document.querySelector("#server-settings");
const serverForm = document.querySelector("#server-form");
const serverInput = document.querySelector("#server");
const saveButton = document.querySelector("#save");
const destination = document.querySelector("#destination");
const serverActions = document.querySelector("#server-actions");
const testButton = document.querySelector("#test");
const forgetButton = document.querySelector("#forget");
const syncButton = document.querySelector("#sync");
const usernameInput = document.querySelector("#username");
const passwordInput = document.querySelector("#password");

let contents;
let server;
let settingsReady = false;

function setBusy(busy) {
  grantButton.disabled = busy;
  readButton.disabled = busy;
  copyButton.disabled = busy || !contents;
  saveButton.disabled = busy || !settingsReady;
  syncButton.disabled = testButton.disabled = forgetButton.disabled = busy || !server;
}

function showServer(address) {
  server = address;
  serverInput.value = server.base;
  destination.textContent = `同步目标：${server.base}`;
  serverActions.hidden = forgetButton.hidden = false;
  settings.open = false;
}

function showError(error, fallback) {
  status.textContent = error instanceof Error ? error.message : fallback;
}

async function activeYouTubeSession() {
  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    grantButton.hidden = true;
    const session = await readYouTubeSession(browser, tab);
    if (!session.count) {
      reportEvent("read." + session.emptyReason);
      if (session.emptyReason === "empty") {
        const [parent, page] = await Promise.all([
          browser.permissions.contains(parentPermission),
          browser.permissions.contains({ origins: [new URL(tab.url).origin + "/*"] })
        ]);
        reportEvent(parent ? "permission.parentAllowed" : "permission.parentMissing");
        reportEvent(page ? "permission.pageAllowed" : "permission.pageMissing");
        grantButton.hidden = parent;
        throw new Error(`Safari 返回 0 项。当前页授权：${page ? "已授予" : "未授予"}；youtube.com 主域授权：${parent ? "已授予" : "未授予"}。`);
      }
      throw new Error("Safari 返回了 Cookie，但没有可导出的有效、非分区 YouTube Cookie。");
    }
    reportEvent(session.hasLoginCookie ? "read.ready" : "read.incomplete");
    return session;
  } catch (error) {
    reportEvent("read.failed");
    throw error;
  }
}

grantButton.addEventListener("click", async () => {
  setBusy(true);
  try {
    const allowed = await browser.permissions.request(parentPermission);
    grantButton.hidden = allowed;
    status.textContent = allowed
      ? "已获得 youtube.com 主域授权，请重新读取当前会话。"
      : "Safari 尚未授予 youtube.com 主域权限。";
  } catch {
    status.textContent = "Safari 无法完成主域授权。请检查扩展的网站设置。";
  } finally {
    setBusy(false);
  }
});

async function keychain(action, fields = {}) {
  let result;
  try {
    result = await browser.runtime.sendNativeMessage("yattee-cookie-export", { action, ...fields });
  } catch {
    throw new Error("无法连接 iOS 钥匙串。请确认安装了新版扩展。");
  }
  if (!result?.ok) throw new Error("iOS 钥匙串操作失败。");
  return result.record;
}

async function grantServerAccess(address) {
  const allowed = await browser.permissions.request({ origins: [address.permission] });
  if (!allowed) {
    reportEvent("permission.denied");
    throw new Error("请允许扩展访问该服务器后重试。");
  }
}

async function initializeSettings() {
  setBusy(true);
  try {
    const record = await keychain("load");
    if (record) {
      showServer(parseServerAddress(record.address));
      usernameInput.value = record.username;
    } else {
      const { yatteeServerAddress } = await browser.storage.local.get("yatteeServerAddress");
      if (yatteeServerAddress) serverInput.value = parseServerAddress(yatteeServerAddress).base;
    }
  } catch (error) {
    showError(error, "无法载入服务器设置。");
  } finally {
    settingsReady = true;
    setBusy(false);
  }
}

serverForm.addEventListener("submit", async event => {
  event.preventDefault();
  setBusy(true);
  try {
    const address = parseServerAddress(serverInput.value);
    const username = usernameInput.value.trim();
    const password = passwordInput.value;
    status.textContent = "正在检查服务器、管理员账号和 YouTube 站点…";
    await grantServerAccess(address);
    await testYatteeConnection(address.base, username, password);
    await keychain("save", { address: address.base, username, password });
    passwordInput.value = "";
    showServer(address);
    status.textContent = "连接成功。管理员账号已保存到 iOS 钥匙串。";
  } catch (error) {
    showError(error, "无法测试或保存管理员账号。");
  } finally {
    setBusy(false);
  }
});

async function savedLogin(address) {
  const login = await keychain("load");
  if (login?.address !== address.base) {
    throw new Error("找不到此服务器的已保存账号。请重新测试并保存。");
  }
  return login;
}

testButton.addEventListener("click", async () => {
  if (!server) return;
  const address = server;
  setBusy(true);
  status.textContent = "正在测试与 Yattee Server 的连接…";
  try {
    await grantServerAccess(address);
    const { username, password } = await savedLogin(address);
    await testYatteeConnection(address.base, username, password);
    status.textContent = "连接成功。管理员认证和 YouTube 站点配置均通过检查。";
  } catch (error) {
    showError(error, "连接测试失败。");
  } finally {
    setBusy(false);
  }
});

forgetButton.addEventListener("click", async () => {
  if (!server) return;
  setBusy(true);
  try {
    await keychain("forget");
    server = undefined;
    serverActions.hidden = forgetButton.hidden = true;
    destination.textContent = "尚未配置服务器。";
    usernameInput.value = passwordInput.value = "";
    status.textContent = "已从此 iPhone 的钥匙串移除保存的账号。";
    await browser.storage.local.remove("yatteeServerAddress");
  } catch (error) {
    showError(error, "无法移除已保存的账号。");
  } finally {
    setBusy(false);
  }
});

syncButton.addEventListener("click", async () => {
  if (!server) return;
  const address = server;
  setBusy(true);
  status.textContent = "正在检查服务器和 YouTube 站点…";
  try {
    await grantServerAccess(address);
    const { username, password } = await savedLogin(address);
    const synced = await syncYouTubeCookies(address.base, username, password, async () => {
      status.textContent = "正在读取当前 YouTube 会话并同步…";
      const result = await activeYouTubeSession();
      if (!result.hasLoginCookie) {
        throw new Error("缺少 Yattee 验证所需的 LOGIN_INFO 或 SAPISID 系列 Cookie。请确认 YouTube 已登录，并检查扩展权限。");
      }
      return result.contents;
    });
    if (!synced.validated) {
      reportEvent("sync.unverified");
      status.textContent = `已上传凭据 #${synced.id}。服务器尚未确认会话有效，请到 Yattee 管理页验证。`;
    } else if (synced.cleanupPending) {
      reportEvent("sync.cleanupPending");
      status.textContent = `凭据 #${synced.id} 已通过验证。部分旧同步凭据仍在服务器上，可在管理页查看。`;
    } else {
      reportEvent("sync.validated");
      status.textContent = `同步成功。凭据 #${synced.id} 已通过服务器验证。`;
    }
  } catch (error) {
    showError(error, "同步失败。请检查 Safari 的网站访问权限。");
    reportEvent("sync.failed");
  } finally {
    setBusy(false);
  }
});

readButton.addEventListener("click", async () => {
  contents = undefined;
  setBusy(true);
  status.textContent = "正在读取当前 YouTube 会话…";
  try {
    const result = await activeYouTubeSession();
    contents = result.contents;
    status.textContent = result.hasLoginCookie
      ? `已读取 ${result.count} 项。复制后粘贴到自建服务器的 Cookie 凭据字段。`
      : `已读取 ${result.count} 项。缺少 LOGIN_INFO 或 SAPISID 系列 Cookie，Yattee 无法验证登录状态。`;
  } catch (error) {
    showError(error, "Safari 无法读取 Cookie。请检查 YouTube 网站权限后重试。");
  } finally {
    setBusy(false);
  }
});

copyButton.addEventListener("click", async () => {
  if (!contents) return;
  setBusy(true);
  try {
    await navigator.clipboard.writeText(contents);
    contents = undefined;
    status.textContent = "已复制。请粘贴到 Yattee Server 的 cookies_file 凭据字段并测试。";
  } catch {
    status.textContent = "Safari 无法复制。请保持 Safari 在前台，然后再次点击复制。";
  } finally {
    setBusy(false);
  }
});

window.addEventListener("pagehide", () => {
  contents = undefined;
  passwordInput.value = "";
});

document.querySelector("#version").textContent = "v" + browser.runtime.getManifest().version;
initializeSettings();
