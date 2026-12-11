// Diagnostics are best-effort so the native bridge never blocks export or sync.
export function reportEvent(event, status = 0) {
  try {
    globalThis.browser?.runtime.sendNativeMessage("yattee-cookie-export", {
      action: "diagnostic", event, status
    }).catch(() => {});
  } catch {
    // The popup may already have closed.
  }
}
