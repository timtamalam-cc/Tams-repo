// Opens the app page, and records Substack write requests while "teach mode" is on,
// so the app can replay the exact unsubscribe call Substack's own site uses.
chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: chrome.runtime.getURL("app.html") });
});

function decodeBody(requestBody) {
  if (!requestBody) return null;
  if (requestBody.raw && requestBody.raw.length) {
    try {
      return requestBody.raw
        .map((part) => (part.bytes ? new TextDecoder().decode(part.bytes) : ""))
        .join("");
    } catch (e) {
      return null;
    }
  }
  if (requestBody.formData) return JSON.stringify({ __form: requestBody.formData });
  return null;
}

chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (!["POST", "PUT", "DELETE", "PATCH"].includes(details.method)) return;
    if (!details.url.includes("/api/")) return;
    if (details.initiator && details.initiator.startsWith("chrome-extension://")) return;
    chrome.storage.local.get({ teaching: false, captures: [] }, ({ teaching, captures }) => {
      if (!teaching) return;
      captures.unshift({
        method: details.method,
        url: details.url,
        body: decodeBody(details.requestBody),
        at: Date.now(),
      });
      chrome.storage.local.set({ captures: captures.slice(0, 25) });
    });
  },
  { urls: ["https://substack.com/*", "https://*.substack.com/*"] },
  ["requestBody"]
);
