chrome.runtime.onInstalled.addListener(() => {
    console.log("Gapo Auto Click installed");
    installHooksOnOpenGapoTabs();
});

chrome.runtime.onStartup.addListener(installHooksOnOpenGapoTabs);
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status === "complete" && tab.url?.startsWith("https://www.gapowork.vn/")) {
        injectGapoContent(tabId).catch((error) => console.warn("Could not install GapoWork hooks:", error));
    }
});

function captureAuthorizationHeaders() {
    if (window.__gapoAuthHookInstalled) return;
    window.__gapoAuthHookInstalled = true;
    const publish = (headers) => {
        let authorization = "";
        try {
            if (headers instanceof Headers) authorization = headers.get("authorization") || "";
            else if (Array.isArray(headers)) authorization = headers.find(([key]) => String(key).toLowerCase() === "authorization")?.[1] || "";
            else if (headers && typeof headers === "object") {
                const key = Object.keys(headers).find((name) => name.toLowerCase() === "authorization");
                authorization = key ? headers[key] : "";
            }
        } catch (_) {}
        if (/^Bearer\s+\S+/i.test(authorization)) {
            window.postMessage({ source: "gapo-auto-tool-auth", authorization }, location.origin);
        }
    };
    const originalFetch = window.fetch;
    window.fetch = function(input, init) {
        try {
            publish(init?.headers || (input instanceof Request ? input.headers : null));
        } catch (_) {}
        return originalFetch.apply(this, arguments);
    };
    const originalSetRequestHeader = XMLHttpRequest.prototype.setRequestHeader;
    XMLHttpRequest.prototype.setRequestHeader = function(name, value) {
        if (String(name).toLowerCase() === "authorization") publish({ [name]: value });
        return originalSetRequestHeader.apply(this, arguments);
    };
}

async function injectGapoContent(tabId) {
    await chrome.scripting.executeScript({ target: { tabId }, world: "MAIN", func: captureAuthorizationHeaders });
    await new Promise((resolve, reject) => chrome.tabs.sendMessage(tabId, { type: "GAPO_PING" }, async () => {
        if (chrome.runtime.lastError) {
            try {
                await chrome.scripting.executeScript({ target: { tabId }, files: ["utils.js", "popup-ui.js", "page.js", "editor.js", "content.js"] });
            } catch (error) {
                reject(error);
                return;
            }
        }
        resolve();
    }));
}

function installHooksOnOpenGapoTabs() {
    chrome.tabs.query({ url: "https://www.gapowork.vn/*" }, (tabs) => {
        for (const tab of tabs) {
            if (tab.id) injectGapoContent(tab.id).catch((error) => console.warn("Could not install GapoWork hooks:", error));
        }
    });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.type === "GAPO_CAPTURE_BEARER") {
        const authorization = String(msg.authorization || "");
        if (!/^Bearer\s+\S+/i.test(authorization)) {
            sendResponse({ ok: false });
            return;
        }
        chrome.storage.local.set({ gapoSaleAuthorization: authorization }, () => sendResponse({ ok: true }));
        return true;
    }
    if (msg?.type === "GAPO_SALE_SEND" || msg?.type === "GAPO_THREAD_FETCH") {
        chrome.tabs.query({ url: "https://www.gapowork.vn/*" }, (tabs) => {
            const tab = tabs.find((item) => item.active) || tabs.find((item) => item.id !== sender.tab?.id) || tabs[0];
            if (!tab?.id) {
                sendResponse({ ok: false, error: "Hãy mở và đăng nhập GapoWork trong browser trước." });
                return;
            }
            injectGapoContent(tab.id).then(() => {
                chrome.tabs.sendMessage(tab.id, { type: msg.type, payload: msg.payload }, (result) => {
                    const err = chrome.runtime.lastError;
                    sendResponse(err ? { ok: false, error: "Không kết nối được tab GapoWork. Hãy tải lại tab và thử lại." } : result);
                });
            }).catch((error) => sendResponse({ ok: false, error: `Không thể gắn tiện ích vào tab GapoWork: ${error.message}` }));
        });
        return true;
    }

    if (msg?.type !== "START_GAPO_FROM_SOURCE") return;

    const payload = msg.payload || {};
    const targetUrl = "https://www.gapowork.vn/approval/approver?mode=settlement";

    chrome.tabs.create({ url: targetUrl }, (tab) => {
        if (!tab?.id) {
            sendResponse({ ok: false, error: "Cannot create tab" });
            return;
        }

        const tabId = tab.id;

        const onUpdated = (updatedTabId, info) => {
            if (updatedTabId !== tabId) return;
            if (info.status !== "complete") return;

            chrome.tabs.sendMessage(
                tabId,
                {
                    type: "RUN_SETTLEMENT_WITH_DATA",
                    payload
                },
                () => {
                    const err = chrome.runtime.lastError;
                    if (err) {
                        console.warn("Send message to gapowork tab failed:", err.message);
                    }
                }
            );

            chrome.tabs.onUpdated.removeListener(onUpdated);
        };

        chrome.tabs.onUpdated.addListener(onUpdated);
        sendResponse({ ok: true, tabId });
    });

    return true;
});
