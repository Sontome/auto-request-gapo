function isSourcePage() {
    return location.href.startsWith("https://los.tima.vn/loanbrief-search/index.html");
}

function isGapoTargetPage() {
    return window.location.href.includes("/approval/approver");
}

function normalizeText(s) {
    return (s || "").replace(/\s+/g, " ").trim();
}

function extractCustomerInfo() {
    const box = document.querySelector(".m-demo-icon__class.title-uppercase");
    if (!box) return { name: "", cif: "" };

    // text đầu: "HĐ-9655053 Nguyễn Thị Kim Oanh"
    const rawHeader = normalizeText(box.childNodes[0]?.textContent || "");
    const nameMatch = rawHeader.match(/^HĐ-\S+\s+(.+)$/i);
    const name = nameMatch ? normalizeText(nameMatch[1]) : rawHeader;

    // CIF trong span hoặc fallback regex
    const cifFromSpan = normalizeText(box.querySelector("div span")?.textContent || "");
    const cifFromText = (box.textContent.match(/CIF:\s*([0-9]+)/i) || [])[1] || "";
    const cif = cifFromSpan || cifFromText;

    return { name, cif };
}

function extractTcListNotSettled() {
    const rows = [...document.querySelectorAll("tr[data-row]")];
    const result = [];
    const allowedStatuses = new Set(["đang vay", "nợ lãi phí"]);
    for (const row of rows) {
        const cells = row.querySelectorAll("td");
        if (cells.length < 2) continue;
        // Cột TC (theo HTML mẫu là cột thứ 2)
        const tc = normalizeText(cells[1]?.querySelector("span")?.textContent || "");
        if (!tc) continue;
        // Cột trạng thái thường nằm cuối, có thẻ <a>
        const statusAnchor = cells[cells.length - 1]?.querySelector("a");
        const statusText = normalizeText(statusAnchor?.textContent || "").toLowerCase();
        if (allowedStatuses.has(statusText)) {
            result.push(tc);
        }
    }
    return [...new Set(result)];
}


function escapeHtml(str) {
    return String(str || "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}

const SALE_DEFAULT_TLS = [
    { login: "spt_linhtt1", name: "Trần Thị Linh", threadId: "" },
    { login: "spt_anhnh3", name: "Nguyễn Hoàng Anh", threadId: "" }
];
const SALE_DEFAULT_FORMATS = {
    hoi_vay: { label: "Hỏi vay", template: "{contract}\nkh cần hỗ trợ hs vay a/c/e nhé" },
    hoi_tat_toan: { label: "Hỏi tất toán", template: "{contract} hỏi tất toán, liên hệ kh e nhé" },
    dong_ki: { label: "Đóng kì", template: "{contract} hỗ trợ đóng kì giúp e nhé" }
};

function mergeSaleTls(saved, disabled = []) {
    const savedList = Array.isArray(saved) ? saved : [];
    const merged = SALE_DEFAULT_TLS.filter((base) => !disabled.includes(base.login)).map((base) => ({ ...base, ...(savedList.find((item) => item.login === base.login) || {}) }));
    for (const item of savedList) {
        if (disabled.includes(item.login)) continue;
        if (!merged.some((entry) => entry.login === item.login)) merged.push(item);
    }
    return merged;
}

function firstContractNumber() {
    const text = document.body?.innerText || "";
    return text.match(/HĐ\s*[-–]\s*\d+/i)?.[0]?.replace(/\s+/g, "") || "";
}

function detectPageTlsLogin(contract) {
    if (!contract) return "";
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
        const node = walker.currentNode;
        if ((node.nodeValue || "").replace(/\s+/g, "").toLowerCase().indexOf(contract.toLowerCase()) < 0) continue;
        for (let container = node.parentElement; container && container !== document.body; container = container.parentElement) {
            const matches = [...container.querySelectorAll(".item-username")];
            if (matches.length) return normalizeText(matches[0].textContent || "");
        }
    }
    return "";
}

async function openSaleReport(formatKey, selectedContract = "") {
    const contract = selectedContract || firstContractNumber();
    if (!contract) { alert("Không tìm thấy mã hợp đồng dạng HĐ-9908438 trên trang."); return; }
    const stored = await chrome.storage.local.get(["gapoSaleTls", "gapoSaleFormats", "gapoSaleDisabledTls", "gapoSaleGroups"]);
    const tlsList = mergeSaleTls(stored.gapoSaleTls, stored.gapoSaleDisabledTls);
    const formats = { ...SALE_DEFAULT_FORMATS, ...(stored.gapoSaleFormats || {}) };
    let format = formats[formatKey];
    if (!format) { alert("Số thứ tự loại báo không hợp lệ."); return; }
    // Hỏi vay: luôn để số HĐ ở dòng riêng (dễ copy), nội dung xuống dòng dưới
    if (formatKey === "hoi_vay") format = { ...format, template: format.template.replace(/^\s*\{contract\}[ \t]*(?!\n)/, "{contract}\n") };
    // Hỏi tất toán: luôn báo nhóm theo cài đặt, không hỏi chọn chế độ
    const mode = formatKey === "hoi_tat_toan" ? "group"
        : formatKey === "dong_ki" ? await openSaleModeDialog(format.label)
        : "private";
    if (!mode) return;
    const detectedLogin = mode === "group" ? "" : detectPageTlsLogin(contract);
    let selected = detectedLogin ? tlsList.find((tls) => tls.login.toLowerCase() === detectedLogin.toLowerCase()) : null;
    if (detectedLogin && !selected) {
        const name = prompt(`Tự thêm TLS ${detectedLogin}. Nhập tên nhân viên:`);
        if (name === null || !name.trim()) return;
        const userId = prompt(`Nhập user_id (để tag @ và tự lấy thread) của TLS ${detectedLogin}:`);
        if (!userId?.trim()) return;
        selected = { login: detectedLogin, name: name.trim(), threadId: "", userId: userId.trim() };
        tlsList.push(selected);
        await chrome.storage.local.set({ gapoSaleTls: tlsList, gapoSaleDisabledTls: (stored.gapoSaleDisabledTls || []).filter((login) => login.toLowerCase() !== detectedLogin.toLowerCase()) });
    }
    if (mode === "group") {
        const groups = { ...(stored.gapoSaleGroups || {}) };
        const group = { threadId: "", memberLogins: [], ...(groups[formatKey] || {}) };
        if (!group.threadId) {
            const threadId = prompt(`Nhập thread_id nhóm ${format.label}:`);
            if (!threadId?.trim()) return;
            group.threadId = threadId.trim();
            groups[formatKey] = group;
            await chrome.storage.local.set({ gapoSaleGroups: groups });
        }
        const groupSelection = await openSaleGroupComposer({ contract, format, tlsList, group });
        if (!groupSelection) return;
        const missingId = groupSelection.members.find((tls) => !tls.userId);
        if (missingId) { alert(`Chưa có user_id cho ${missingId.login}. Hãy điền user_id trong ⚙ cài đặt TLS rồi thử lại.`); return; }
        const mentionData = buildMentionData(groupSelection.text, groupSelection.members);
        const response = await sendSaleMessageRequest(group.threadId, groupSelection.text.trim(), mentionData);
        if (response?.ok) alert(`Đã gửi báo nhóm ${format.label}.`);
        else alert(`Gửi báo sale thất bại: ${response?.error || "Lỗi không xác định"}`);
        return;
    }

    const mentionRequired = formatKey !== "hoi_vay";
    const selection = await openSaleComposer({ contract, format, tlsList, preselected: selected?.login || "", mentionRequired });
    if (!selection) return;
    selected = selection.tls;
    let outgoingText = selection.text.trim();
    // Hỏi vay: chắc chắn số HĐ nằm 1 dòng riêng, nội dung ở dòng dưới
    if (formatKey === "hoi_vay") outgoingText = outgoingText.replace(/^(?:HĐ\s*[-–]\s*)?(\d+)[ \t]+/i, "$1\n");
    const mentionData = buildMentionData(outgoingText, mentionRequired ? [selected] : []);
    if (!selected.userId) {
        alert(`Chưa có user_id cho ${selected.login}. Hãy điền user_id trong ⚙ cài đặt TLS rồi thử lại.`);
        return;
    }
    if (mentionRequired && !mentionData.mentions.length) {
        alert(`Nội dung cần có @${selected.name} để gửi mention. Hãy thêm lại tên vào nội dung.`);
        return;
    }
    if (!selected.threadId) {
        // Lần đầu (chưa có thread_id): tự gọi API tạo/lấy thread direct từ user_id rồi lưu lại
        const threadResponse = await requestDirectThread(selected.userId);
        if (!threadResponse?.ok || !threadResponse.threadId) {
            alert(`Không lấy được thread_id của ${selected.login}: ${threadResponse?.error || "Lỗi không xác định"}`);
            return;
        }
        selected.threadId = String(threadResponse.threadId);
        await chrome.storage.local.set({ gapoSaleTls: tlsList });
    }
    const response = await sendSaleMessageRequest(selected.threadId, outgoingText, mentionData);
    if (response?.ok) alert(`Đã gửi báo sale tới ${selected.login} — ${selected.name}.`);
    else alert(`Gửi báo sale thất bại: ${response?.error || "Lỗi không xác định"}`);
}

function openSaleModeDialog(label) {
    return new Promise((resolve) => {
        const overlay = document.createElement("div");
        overlay.className = "gapo-settings-overlay";
        const panel = document.createElement("div");
        panel.className = "gapo-sale-mode-panel";
        panel.innerHTML = `<h2>${escapeHtml(label)}</h2><p>Chọn nơi gửi báo sale</p><div><button data-mode="group">Báo nhóm</button><button data-mode="private">Báo riêng</button></div><button class="gapo-sale-mode-cancel">Hủy</button>`;
        overlay.appendChild(panel);
        document.body.appendChild(overlay);
        const finish = (mode) => { overlay.remove(); resolve(mode); };
        panel.querySelector('[data-mode="group"]').onclick = () => finish("group");
        panel.querySelector('[data-mode="private"]').onclick = () => finish("private");
        panel.querySelector(".gapo-sale-mode-cancel").onclick = () => finish(null);
        overlay.addEventListener("click", (event) => { if (event.target === overlay) finish(null); });
    });
}

function buildMentionData(text, members) {
    const mentions = [];
    const ranges = [];
    for (const member of members) {
        const token = `@${member.name}`;
        const offset = text.lastIndexOf(token);
        if (offset < 0 || !member.userId) continue;
        mentions.push({ offset, length: token.length, target: member.userId });
        ranges.push({ offset, length: token.length });
    }
    let payload = text;
    for (const range of ranges.sort((a, b) => b.offset - a.offset)) {
        payload = `${payload.slice(0, range.offset)}${payload.slice(range.offset + range.length)}`;
    }
    return { mentions: mentions.sort((a, b) => a.offset - b.offset), mentionPayload: members.length ? payload.trim() : undefined };
}

function requestDirectThread(userId) {
    return new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: "GAPO_THREAD_FETCH", payload: { userId } }, (response) => {
            resolve(chrome.runtime.lastError ? { ok: false, error: chrome.runtime.lastError.message } : response);
        });
    });
}

function sendSaleMessageRequest(threadId, text, mentionData) {
    return new Promise((resolve) => chrome.runtime.sendMessage({
        type: "GAPO_SALE_SEND",
        payload: { threadId, text, mentions: mentionData.mentions, mentionPayload: mentionData.mentionPayload }
    }, (result) => {
        const error = chrome.runtime.lastError;
        resolve(error ? { ok: false, error: error.message } : result);
    }));
}

function openSaleGroupComposer({ contract, format, tlsList, group }) {
    return new Promise((resolve) => {
        const overlay = document.createElement("div");
        overlay.className = "gapo-settings-overlay gapo-sale-compose-overlay";
        const panel = document.createElement("div");
        panel.className = "gapo-settings-panel gapo-sale-compose-panel";
        panel.innerHTML = `<header class="gapo-settings-header"><div><h2>${escapeHtml(format.label)} · ${escapeHtml(contract)}</h2><p>Báo nhóm · Chọn nhiều người được tag.</p></div><button class="gapo-settings-close" aria-label="Đóng">×</button></header><main class="gapo-settings-body"><section><h3>Người được tag trong nhóm</h3><div class="gapo-sale-tls-table-wrap"><table class="gapo-sale-tls-table"><thead><tr><th></th><th>Tài khoản TLS</th><th>Tên nhân viên</th><th>User ID</th></tr></thead><tbody></tbody></table></div></section><section><h3>Nội dung sẽ gửi</h3><textarea class="gapo-sale-compose-text"></textarea></section></main><footer class="gapo-settings-footer"><span class="gapo-sale-compose-selected"></span><button class="gapo-settings-cancel">Hủy</button><button class="gapo-settings-save">Gửi vào nhóm</button></footer>`;
        overlay.appendChild(panel);
        document.body.appendChild(overlay);
        const finish = (value) => { overlay.remove(); resolve(value); };
        panel.querySelector(".gapo-settings-close").onclick = () => finish(null);
        panel.querySelector(".gapo-settings-cancel").onclick = () => finish(null);
        overlay.addEventListener("click", (event) => { if (event.target === overlay) finish(null); });
        const textarea = panel.querySelector(".gapo-sale-compose-text");
        textarea.value = format.template.replaceAll("{contract}", contract.replace(/^HĐ-?/i, ""));
        const tbody = panel.querySelector("tbody");
        const sendButton = panel.querySelector(".gapo-settings-save");
        const selectedLabel = panel.querySelector(".gapo-sale-compose-selected");
        let selectedMembers = tlsList.filter((tls) => (group.memberLogins || []).includes(tls.login));
        let autoTokens = [];
        const updateTags = () => {
            let base = textarea.value.trimEnd();
            for (const token of [...autoTokens].reverse()) {
                if (base.endsWith(token)) base = base.slice(0, -token.length).trimEnd();
            }
            autoTokens = selectedMembers.map((tls) => `@${tls.name}`);
            if (autoTokens.length) base = `${base} ${autoTokens.join(" ")}`.trim();
            textarea.value = base;
            render();
        };
        const render = () => {
            tbody.replaceChildren();
            tlsList.forEach((tls) => {
                const row = document.createElement("tr");
                const checked = selectedMembers.includes(tls);
                row.className = checked ? "is-selected" : "";
                const check = document.createElement("td"); check.textContent = checked ? "✓" : "";
                const login = document.createElement("td"); login.textContent = tls.login;
                const name = document.createElement("td"); name.textContent = tls.name;
                const id = document.createElement("td"); id.textContent = tls.userId || "Chưa cài";
                id.className = tls.userId ? "gapo-sale-thread-ready" : "gapo-sale-thread-missing";
                row.append(check, login, name, id);
                row.onclick = () => {
                    selectedMembers = checked ? selectedMembers.filter((item) => item !== tls) : [...selectedMembers, tls];
                    updateTags();
                };
                tbody.appendChild(row);
            });
            selectedLabel.textContent = selectedMembers.length ? `Đang tag ${selectedMembers.length} người` : "Chưa chọn người tag";
        };
        textarea.addEventListener("input", render);
        sendButton.onclick = () => finish({ text: textarea.value.trim(), members: selectedMembers });
        updateTags();
    });
}

function openSaleComposer({ contract, format, tlsList, preselected, mentionRequired }) {
    return new Promise((resolve) => {
        const overlay = document.createElement("div");
        overlay.className = "gapo-settings-overlay gapo-sale-compose-overlay";
        const panel = document.createElement("div");
        panel.className = "gapo-settings-panel gapo-sale-compose-panel";
        panel.innerHTML = `<header class="gapo-settings-header"><div><h2>${escapeHtml(format.label)} · ${escapeHtml(contract)}</h2><p>Chọn TLS và kiểm tra nội dung trước khi gửi.</p></div><button class="gapo-settings-close" aria-label="Đóng">×</button></header><main class="gapo-settings-body"><section><h3>Chọn TLS</h3><div class="gapo-sale-tls-table-wrap"><table class="gapo-sale-tls-table"><thead><tr><th></th><th>Tài khoản TLS</th><th>Tên nhân viên</th><th>User ID</th></tr></thead><tbody></tbody></table></div></section><section><h3>Nội dung sẽ gửi</h3><textarea class="gapo-sale-compose-text"></textarea></section></main><footer class="gapo-settings-footer"><span class="gapo-sale-compose-selected">Chưa chọn TLS</span><button class="gapo-settings-cancel">Hủy</button><button class="gapo-settings-save" disabled>Gửi báo sale</button></footer>`;
        overlay.appendChild(panel);
        document.body.appendChild(overlay);
        const finish = (value) => { overlay.remove(); resolve(value); };
        panel.querySelector(".gapo-settings-close").onclick = () => finish(null);
        panel.querySelector(".gapo-settings-cancel").onclick = () => finish(null);
        overlay.addEventListener("click", (event) => { if (event.target === overlay) finish(null); });
        const textarea = panel.querySelector(".gapo-sale-compose-text");
        textarea.value = format.template.replaceAll("{contract}", contract.replace(/^HĐ-?/i, ""));
        const tbody = panel.querySelector("tbody");
        const sendButton = panel.querySelector(".gapo-settings-save");
        const selectedLabel = panel.querySelector(".gapo-sale-compose-selected");
        const initialTls = tlsList.find((tls) => tls.login === preselected) || null;
        let selectedTls = null;
        let autoMention = "";
        const needsMention = mentionRequired;
        const selectTls = (tls) => {
            let currentText = textarea.value.trimEnd();
            if (autoMention && currentText.endsWith(autoMention)) {
                currentText = currentText.slice(0, -autoMention.length).trimEnd();
            }
            selectedTls = tls;
            autoMention = needsMention ? `@${tls.name}` : "";
            if (autoMention && !currentText.includes(autoMention)) currentText = `${currentText} ${autoMention}`.trim();
            textarea.value = currentText;
            renderSelection();
        };
        const renderSelection = () => {
            tbody.replaceChildren();
            tlsList.forEach((tls) => {
                const row = document.createElement("tr");
                row.className = tls === selectedTls ? "is-selected" : "";
                const check = document.createElement("td");
                check.textContent = tls === selectedTls ? "✓" : "";
                const login = document.createElement("td"); login.textContent = tls.login;
                const name = document.createElement("td"); name.textContent = tls.name;
                const thread = document.createElement("td");
                thread.textContent = tls.userId ? "Đã cài" : "Cần nhập";
                thread.className = tls.userId ? "gapo-sale-thread-ready" : "gapo-sale-thread-missing";
                row.append(check, login, name, thread);
                row.onclick = () => selectTls(tls);
                tbody.appendChild(row);
            });
            sendButton.disabled = !selectedTls || !textarea.value.trim();
            selectedLabel.textContent = selectedTls ? `Đã chọn: ${selectedTls.login} — ${selectedTls.name}` : "Chưa chọn TLS";
        };
        textarea.addEventListener("input", renderSelection);
        sendButton.onclick = () => finish(selectedTls && textarea.value.trim() ? { tls: selectedTls, text: textarea.value.trim() } : null);
        if (initialTls) selectTls(initialTls); else renderSelection();
    });
}

async function openSaleSettings() {
    const stored = await chrome.storage.local.get(["gapoSaleTls", "gapoSaleFormats", "gapoSaleDisabledTls", "gapoSaleGroups"]);
    const tlsList = mergeSaleTls(stored.gapoSaleTls, stored.gapoSaleDisabledTls);
    const formats = { ...SALE_DEFAULT_FORMATS, ...(stored.gapoSaleFormats || {}) };
    const groups = {
        hoi_tat_toan: { threadId: "", memberLogins: [], ...(stored.gapoSaleGroups?.hoi_tat_toan || {}) },
        dong_ki: { threadId: "", memberLogins: [], ...(stored.gapoSaleGroups?.dong_ki || {}) }
    };
    const overlay = document.createElement("div");
    overlay.className = "gapo-settings-overlay";
    const panel = document.createElement("div");
    panel.className = "gapo-settings-panel";
    panel.innerHTML = `<header class="gapo-settings-header"><div><h2>Cài đặt báo sale</h2><p>Quản lý TLS, user_id (thread_id cá nhân tự lấy) và cấu hình nhóm.</p></div><button class="gapo-settings-close" aria-label="Đóng">×</button></header><main class="gapo-settings-body"><section><h3>Danh sách TLS cá nhân</h3><div class="gapo-settings-tls-heading"><span>TLS login</span><span>Tên nhân viên</span><span>user_id (tag @ + tự lấy thread)</span><span>thread_id (tự động)</span></div><div class="gapo-settings-tls-list"></div><div class="gapo-settings-add"><input data-new="login" placeholder="Tên đăng nhập TLS"><input data-new="name" placeholder="Tên nhân viên"><input data-new="userId" placeholder="user_id (tag @ + tự lấy thread)"><button class="gapo-settings-add-btn">+ Thêm TLS</button></div></section><section><h3>Cấu hình nhóm</h3><div class="gapo-settings-groups"></div><small>Chọn nhiều TLS để tag mặc định trong từng nhóm.</small></section><section><h3>Mẫu tin nhắn</h3><div class="gapo-settings-formats"></div><small>Dùng {contract} để chèn mã hợp đồng.</small></section></main><footer class="gapo-settings-footer"><button class="gapo-settings-export" title="Xuất cài đặt đã lưu ra file JSON">Xuất JSON</button><button class="gapo-settings-import" title="Nhập cài đặt từ file JSON">Nhập JSON</button><input type="file" class="gapo-settings-import-file" accept=".json,application/json" hidden><span class="gapo-settings-footer-spacer"></span><button class="gapo-settings-cancel">Hủy</button><button class="gapo-settings-save">Lưu cài đặt</button></footer>`;
    overlay.appendChild(panel);
    document.body.appendChild(overlay);
    const tlsContainer = panel.querySelector(".gapo-settings-tls-list");
    const formatContainer = panel.querySelector(".gapo-settings-formats");
    const groupsContainer = panel.querySelector(".gapo-settings-groups");
    const close = () => overlay.remove();
    panel.querySelector(".gapo-settings-close").onclick = close;
    panel.querySelector(".gapo-settings-cancel").onclick = close;
    overlay.addEventListener("click", (event) => { if (event.target === overlay) close(); });
    const renderTls = () => {
        tlsContainer.replaceChildren();
        tlsList.forEach((tls, index) => {
            const row = document.createElement("div");
            row.className = "gapo-settings-tls-row";
            row.innerHTML = `<div class="gapo-settings-tls-fields"><input data-field="login" aria-label="Login TLS" placeholder="TLS login"><input data-field="name" aria-label="Tên nhân viên" placeholder="Tên nhân viên"><input data-field="userId" aria-label="user_id" placeholder="user_id"><input data-field="threadId" aria-label="thread_id tự động" placeholder="Tự động lấy khi gửi lần đầu" readonly></div><div class="gapo-settings-row-actions"><button data-action="clear">Làm mới thread_id</button><button data-action="remove">Xóa TLS</button></div>`;
            row.querySelector('[data-field="login"]').value = tls.login;
            row.querySelector('[data-field="name"]').value = tls.name;
            row.querySelector('[data-field="threadId"]').value = tls.threadId || "";
            row.querySelector('[data-field="userId"]').value = tls.userId || "";
            row.dataset.origUserId = tls.userId || "";
            row.querySelector('[data-action="clear"]').onclick = async () => {
                tlsList[index].threadId = "";
                row.querySelector('[data-field="threadId"]').value = "";
                await chrome.storage.local.set({ gapoSaleTls: tlsList });
            };
            row.querySelector('[data-action="remove"]').onclick = () => { tlsList.splice(index, 1); renderTls(); renderGroups(); };
            tlsContainer.appendChild(row);
        });
    };
    renderTls();
    const renderGroups = () => {
        groupsContainer.replaceChildren();
        [["hoi_tat_toan", "Nhóm Hỏi tất toán"], ["dong_ki", "Nhóm Đóng kì"]].forEach(([key, label]) => {
            const card = document.createElement("div");
            card.className = "gapo-settings-group-card";
            const title = document.createElement("h4"); title.textContent = label;
            const threadRow = document.createElement("div"); threadRow.className = "gapo-settings-group-thread";
            const threadInput = document.createElement("input"); threadInput.dataset.groupThread = key; threadInput.placeholder = "thread_id nhóm"; threadInput.value = groups[key].threadId || "";
            const clearThread = document.createElement("button"); clearThread.textContent = "Xóa thread_id nhóm";
            clearThread.onclick = () => { threadInput.value = ""; groups[key].threadId = ""; };
            threadRow.append(threadInput, clearThread);
            const members = document.createElement("div"); members.className = "gapo-settings-group-members";
            tlsList.forEach((tls) => {
                const labelEl = document.createElement("label");
                const checkbox = document.createElement("input"); checkbox.type = "checkbox"; checkbox.value = tls.login;
                checkbox.checked = (groups[key].memberLogins || []).includes(tls.login);
                const name = document.createElement("span"); name.textContent = `${tls.login} — ${tls.name}${tls.userId ? "" : " (thiếu user_id)"}`;
                labelEl.append(checkbox, name); members.appendChild(labelEl);
            });
            card.append(title, threadRow, members);
            groupsContainer.appendChild(card);
        });
    };
    renderGroups();
    Object.entries(formats).forEach(([key, format]) => {
        const row = document.createElement("label");
        row.className = "gapo-settings-format-row";
        const title = document.createElement("span");
        title.textContent = format.label;
        const textarea = document.createElement("textarea");
        textarea.dataset.format = key;
        textarea.value = format.template;
        row.append(title, textarea);
        formatContainer.appendChild(row);
    });
    panel.querySelector(".gapo-settings-add-btn").onclick = () => {
        const read = (key) => panel.querySelector(`[data-new="${key}"]`).value.trim();
        const login = read("login"), name = read("name"), userId = read("userId");
        if (!login || !name) { alert("Nhập tên đăng nhập TLS và tên nhân viên."); return; }
        const existing = tlsList.findIndex((tls) => tls.login.toLowerCase() === login.toLowerCase());
        const previous = existing >= 0 ? tlsList[existing] : null;
        const entry = { login, name, userId, threadId: previous && previous.userId === userId ? (previous.threadId || "") : "" };
        if (existing >= 0) tlsList[existing] = entry; else tlsList.push(entry);
        panel.querySelectorAll("[data-new]").forEach((input) => { input.value = ""; });
        renderTls();
        renderGroups();
    };
    const SETTINGS_KEYS = ["gapoSaleTls", "gapoSaleFormats", "gapoSaleDisabledTls", "gapoSaleGroups"];
    panel.querySelector(".gapo-settings-export").onclick = async () => {
        const data = await chrome.storage.local.get(SETTINGS_KEYS);
        const exported = { _type: "gapo-auto-tool-settings", version: 1, exportedAt: new Date().toISOString(), data };
        const blob = new Blob([JSON.stringify(exported, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `gapo-auto-tool-settings-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    const importFile = panel.querySelector(".gapo-settings-import-file");
    panel.querySelector(".gapo-settings-import").onclick = () => importFile.click();
    importFile.onchange = async () => {
        const file = importFile.files?.[0];
        importFile.value = "";
        if (!file) return;
        try {
            const parsed = JSON.parse(await file.text());
            const data = parsed?._type === "gapo-auto-tool-settings" ? parsed.data : parsed;
            if (!data || typeof data !== "object") throw new Error("File không đúng định dạng.");
            const str = (value) => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");
            const next = {};
            if (Array.isArray(data.gapoSaleTls)) {
                next.gapoSaleTls = data.gapoSaleTls
                    .map((tls) => ({ login: str(tls?.login), name: str(tls?.name), userId: str(tls?.userId), threadId: str(tls?.threadId) }))
                    .filter((tls) => tls.login && tls.name);
            }
            if (data.gapoSaleFormats && typeof data.gapoSaleFormats === "object" && !Array.isArray(data.gapoSaleFormats)) {
                next.gapoSaleFormats = {};
                for (const [key, format] of Object.entries(data.gapoSaleFormats)) {
                    if (format && typeof format === "object") next.gapoSaleFormats[key] = { label: str(format.label), template: typeof format.template === "string" ? format.template : "" };
                }
            }
            if (Array.isArray(data.gapoSaleDisabledTls)) next.gapoSaleDisabledTls = data.gapoSaleDisabledTls.map(str).filter(Boolean);
            if (data.gapoSaleGroups && typeof data.gapoSaleGroups === "object" && !Array.isArray(data.gapoSaleGroups)) {
                next.gapoSaleGroups = {};
                for (const [key, group] of Object.entries(data.gapoSaleGroups)) {
                    next.gapoSaleGroups[key] = { threadId: str(group?.threadId), memberLogins: Array.isArray(group?.memberLogins) ? group.memberLogins.map(str).filter(Boolean) : [] };
                }
            }
            if (!Object.keys(next).length) throw new Error("Không tìm thấy dữ liệu cài đặt hợp lệ trong file.");
            if (!confirm(`Nhập cài đặt từ "${file.name}"?\nCài đặt hiện tại sẽ bị ghi đè (TLS: ${next.gapoSaleTls ? next.gapoSaleTls.length : "giữ nguyên"}).`)) return;
            await chrome.storage.local.set(next);
            close();
            await openSaleSettings();
            alert("Đã nhập cài đặt.");
        } catch (error) {
            alert(`Nhập cài đặt thất bại: ${error.message}`);
        }
    };
    panel.querySelector(".gapo-settings-save").onclick = async () => {
        const rows = [...tlsContainer.querySelectorAll(".gapo-settings-tls-row")];
        const nextTls = rows.map((row) => {
            const userId = row.querySelector('[data-field="userId"]').value.trim();
            // đổi user_id => bỏ thread_id cũ để lần gửi sau tự lấy lại
            const userChanged = userId !== (row.dataset.origUserId || "");
            return {
                login: row.querySelector('[data-field="login"]').value.trim(),
                name: row.querySelector('[data-field="name"]').value.trim(),
                userId,
                threadId: userChanged ? "" : row.querySelector('[data-field="threadId"]').value.trim()
            };
        }).filter((tls) => tls.login && tls.name);
        const nextFormats = { ...formats };
        formatContainer.querySelectorAll("textarea[data-format]").forEach((area) => {
            nextFormats[area.dataset.format] = { ...nextFormats[area.dataset.format], template: area.value.trim() };
        });
        const disabledDefaults = SALE_DEFAULT_TLS.filter((tls) => !nextTls.some((item) => item.login === tls.login)).map((tls) => tls.login);
        const nextGroups = {};
        groupsContainer.querySelectorAll(".gapo-settings-group-card").forEach((card) => {
            const key = card.querySelector("input[data-group-thread]").dataset.groupThread;
            nextGroups[key] = {
                threadId: card.querySelector("input[data-group-thread]").value.trim(),
                memberLogins: [...card.querySelectorAll(".gapo-settings-group-members input:checked")].map((input) => input.value)
            };
        });
        await chrome.storage.local.set({ gapoSaleTls: nextTls, gapoSaleFormats: nextFormats, gapoSaleDisabledTls: disabledDefaults, gapoSaleGroups: nextGroups });
        close();
        alert("Đã lưu cài đặt báo sale.");
    };
}

async function getGapoToken() {
    const savedAuth = await chrome.storage.local.get("gapoSaleAuthorization");
    const savedToken = String(savedAuth.gapoSaleAuthorization || "").match(/^Bearer\s+(\S+)/i)?.[1] || "";
    const stores = [window.localStorage, window.sessionStorage];
    let token = savedToken;
    for (const storage of stores) {
        if (token) break;
        for (let i = 0; i < storage.length; i++) {
            const value = storage.getItem(storage.key(i)) || "";
            const match = value.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
            if (match) { token = match[0]; break; }
        }
        if (token) break;
    }
    return token;
}

function gapoHeaders(token) {
    return {
        "accept": "application/json, text/plain, */*",
        "content-type": "application/json",
        ...(token ? { "authorization": `Bearer ${token}` } : {}),
        "x-gapo-lang": "vi",
        "x-gapo-workspace-id": "523856745125564"
    };
}

async function fetchDirectThreadId(payload) {
    const userId = String(payload.userId || "").trim();
    if (!userId) throw new Error("Thiếu user_id để lấy thread.");
    const token = await getGapoToken();
    const response = await fetch("https://messenger.gapowork.vn/chat/v3.3/threads", {
        method: "POST",
        credentials: "include",
        headers: gapoHeaders(token),
        body: JSON.stringify({ type: "direct", participant_ids: [userId] })
    });
    const responseText = await response.text();
    let result = null;
    try { result = responseText ? JSON.parse(responseText) : null; } catch (_) {}
    if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
            throw new Error("Phiên GapoWork không được API chấp nhận. Hãy tải lại tab GapoWork, đăng nhập lại nếu cần, rồi thử lại.");
        }
        throw new Error(`GapoWork trả về HTTP ${response.status}${responseText ? `: ${responseText.slice(0, 240)}` : ""}.`);
    }
    const threadId = result?.data?.id;
    if (!threadId) throw new Error("Không tìm thấy thread id trong phản hồi của GapoWork.");
    return { ok: true, threadId: String(threadId) };
}

async function sendSaleMessage(payload) {
    const token = await getGapoToken();
    const response = await fetch("https://messenger.gapowork.vn/chat/v3.3/messages", {
        method: "POST",
        credentials: "include",
        headers: gapoHeaders(token),
        body: JSON.stringify({
            thread_id: Number(payload.threadId) || payload.threadId,
            client_id: crypto.randomUUID(),
            command_id: crypto.randomUUID(),
            body: {
                type: "text",
                text: payload.text,
                metadata: {
                    mentions: Array.isArray(payload.mentions) ? payload.mentions : [],
                    ...(payload.mentionPayload !== undefined ? { payload: payload.mentionPayload } : {})
                },
                is_markdown_text: 0
            }
        })
    });
    const responseText = await response.text();
    let result = null;
    try { result = responseText ? JSON.parse(responseText) : null; } catch (_) {}
    if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
            throw new Error("Phiên GapoWork không được API chấp nhận. Hãy tải lại tab GapoWork, đăng nhập lại nếu cần, rồi thử gửi lại.");
        }
        throw new Error(`GapoWork trả về HTTP ${response.status}${responseText ? `: ${responseText.slice(0, 240)}` : ""}.`);
    }
    if (result?.success === false || result?.error) throw new Error(result.error || "GapoWork không xác nhận gửi tin thành công.");
    return { ok: true };
}

window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== location.origin || event.data?.source !== "gapo-auto-tool-auth") return;
    chrome.runtime.sendMessage({ type: "GAPO_CAPTURE_BEARER", authorization: event.data.authorization });
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.type === "GAPO_PING") {
        sendResponse({ ok: true });
        return;
    }
    if (!location.hostname.endsWith("gapowork.vn")) return;
    if (msg?.type === "GAPO_THREAD_FETCH") {
        fetchDirectThreadId(msg.payload || {}).then(sendResponse).catch((error) => sendResponse({ ok: false, error: error.message }));
        return true;
    }
    if (msg?.type !== "GAPO_SALE_SEND") return;
    sendSaleMessage(msg.payload || {}).then(sendResponse).catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
});
function openTcConfirmModal(initialTcList, onConfirm) {
    const overlay = document.createElement("div");
    overlay.className = "gapo-tc-overlay";
    const box = document.createElement("div");
    box.className = "gapo-tc-modal";
    box.innerHTML = `
        <div class="gapo-tc-modal__header">
            <h3 class="gapo-tc-modal__title">Danh sách TC chưa Tất toán</h3>
            <div class="gapo-tc-modal__subtitle">
                Bạn có thể xóa bớt hoặc thêm TC trước khi xác nhận.
            </div>
        </div>
        <div class="gapo-tc-modal__body">
            <div id="tc-list" class="gapo-tc-list"></div>
            <div class="gapo-tc-add-wrap">
                <input id="tc-new" class="gapo-tc-input" placeholder="Ví dụ: TC-141214" />
                <button id="tc-add" class="gapo-btn gapo-btn--add">+ Thêm</button>
            </div>
            
        </div>
        <div class="gapo-tc-modal__footer">
            <button id="tc-cancel" class="gapo-btn gapo-btn--ghost">Hủy</button>
            <button id="tc-ok" class="gapo-btn gapo-btn--primary">Xác nhận</button>
        </div>
    `;
    let tcList = [...initialTcList];
    const listEl = box.querySelector("#tc-list");
    const inputEl = box.querySelector("#tc-new");
    function renderList() {
        if (!tcList.length) {
            listEl.innerHTML = `<div class="gapo-tc-empty">Chưa có TC nào. Bạn có thể thêm thủ công.</div>`;
            return;
        }
        listEl.innerHTML = tcList
            .map(
                (tc, idx) => `
                <div class="gapo-tc-row">
                    <div class="gapo-tc-row__left">
                        <span class="gapo-tc-index">${idx + 1}</span>
                        <span class="gapo-tc-text">${escapeHtml(tc)}</span>
                    </div>
                    <button data-tc="${escapeHtml(tc)}" class="gapo-tc-remove">Xóa</button>
                </div>
            `
            )
            .join("");
        listEl.querySelectorAll("button[data-tc]").forEach((btn) => {
            btn.onclick = () => {
                const tc = btn.getAttribute("data-tc");
                tcList = tcList.filter((x) => x !== tc);
                renderList();
            };
        });
    }
    function addTc() {
        const val = (inputEl.value || "").trim().replace(/\s+/g, " ");
        if (!val) return;
        if (!tcList.includes(val)) tcList.push(val);
        inputEl.value = "";
        inputEl.focus();
        renderList();
    }
    box.querySelector("#tc-add").onclick = addTc;
    inputEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter") addTc();
    });
    box.querySelector("#tc-cancel").onclick = () => overlay.remove();
    box.querySelector("#tc-ok").onclick = () => {
        const finalTcString = tcList.join(" ");
        onConfirm(finalTcString);
        overlay.remove();
    };
    overlay.addEventListener("click", (e) => {
        if (e.target === overlay) overlay.remove();
    });
    renderList();
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    inputEl.focus();
}

function createSourceStartButton() {
    if (document.getElementById("gapo-source-start")) return;

    const btn = document.createElement("button");
    btn.id = "gapo-source-start";
    btn.textContent = "Tạo đề xuất Tất toán";
    btn.style.cssText = `
        position: fixed;
        right: 20px;
        bottom: 20px;
        z-index: 999999;
        padding: 10px 14px;
        border-radius: 8px;
        border: none;
        background: #6c7293;
        color: #fff;
        font-weight: 600;
        cursor: pointer;
        box-shadow: 0 6px 16px rgba(0,0,0,0.2);
    `;
    btn.addEventListener("mouseenter", () => {
        btn.style.background = "#565c78"; // đậm hơn
    });
    
    btn.addEventListener("mouseleave", () => {
        btn.style.background = "#6c7293";
    });

    btn.onclick = () => {
        const { name, cif } = extractCustomerInfo();
        const tcList = extractTcListNotSettled();

        openTcConfirmModal(tcList, (finalTcString) => {
            const ok = confirm(
                `Xác nhận gửi dữ liệu?\n\n` +
                `Tên: ${name || "(trống)"}\n` +
                `CIF: ${cif || "(trống)"}\n` +
                `TC: ${finalTcString || "(trống)"}`
            );
            if (!ok) return;

            chrome.runtime.sendMessage(
                {
                    // Giữ type cũ để tương thích background.js hiện tại
                    type: "START_GAPO_FROM_SOURCE",
                    payload: {
                        name,
                        cif,
                        tc: finalTcString
                    }
                },
                () => {
                    const err = chrome.runtime.lastError;
                    if (err) {
                        alert("Không gửi được dữ liệu sang background: " + err.message);
                    }
                }
            );
        });
    };

    document.body.appendChild(btn);
}

function showSaleFormatMenu(anchor, contract) {
    document.getElementById("gapo-sale-menu")?.remove();
    const menu = document.createElement("div");
    menu.id = "gapo-sale-menu";
    const rect = anchor.getBoundingClientRect();
    menu.style.cssText = `position:fixed;left:${Math.max(8, Math.min(rect.left, innerWidth - 300))}px;top:${Math.max(8, rect.top - 46)}px;z-index:1000000;padding:6px;background:#fff;border:1px solid #d1d5db;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.18);display:flex;gap:6px`;
    Object.entries(SALE_DEFAULT_FORMATS).forEach(([key, item]) => {
        const option = document.createElement("button");
        option.textContent = item.label;
        option.style.cssText = "padding:8px 10px;border:0;border-radius:7px;background:#f1f5f9;color:#0f172a;cursor:pointer;font-weight:600;white-space:nowrap";
        option.onclick = () => { menu.remove(); openSaleReport(key, contract); };
        menu.appendChild(option);
    });
    document.body.appendChild(menu);
    const close = (event) => {
        if (!menu.contains(event.target) && event.target !== anchor) {
            menu.remove();
            document.removeEventListener("click", close, true);
        }
    };
    setTimeout(() => document.addEventListener("click", close, true), 0);
}

function addContractNoticeIcons() {
    if (!isSourcePage() || !document.body) return;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
            const parent = node.parentElement;
            if (!parent || parent.closest("script,style,button,textarea,input,#gapo-sale-menu")) return NodeFilter.FILTER_REJECT;
            return /HĐ\s*[-–]\s*\d+/i.test(node.nodeValue || "") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        }
    });
    const candidates = [];
    while (walker.nextNode()) candidates.push(walker.currentNode);
    const seen = new Set();
    for (const node of candidates) {
        const regex = /HĐ\s*[-–]\s*\d+/ig;
        let match;
        while ((match = regex.exec(node.nodeValue || ""))) {
            const contract = match[0].replace(/\s+/g, "");
            if (seen.has(contract)) continue;
            seen.add(contract);
            const host = node.parentElement;
            if (!host || host.querySelector(`[data-gapo-contract-notice="${contract}"]`)) continue;
            const notice = document.createElement("button");
            notice.type = "button";
            notice.dataset.gapoContractNotice = contract;
            notice.textContent = "🔔";
            notice.title = `Báo sale cho ${contract}`;
            notice.setAttribute("aria-label", `Báo sale cho ${contract}`);
            notice.style.cssText = "display:inline-flex;align-items:center;justify-content:center;margin-left:5px;padding:1px 4px;border:0;border-radius:5px;background:#fff7ed;cursor:pointer;font-size:13px;line-height:1.2;vertical-align:middle";
            notice.onclick = (event) => { event.preventDefault(); event.stopPropagation(); showSaleFormatMenu(notice, contract); };
            host.appendChild(notice);
        }
    }
}

let contractNoticeObserver;
function watchContractElements() {
    addContractNoticeIcons();
    if (contractNoticeObserver || !document.body) return;
    let queued = false;
    contractNoticeObserver = new MutationObserver(() => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => { queued = false; addContractNoticeIcons(); });
    });
    contractNoticeObserver.observe(document.body, { childList: true, characterData: true, subtree: true });
}

function createSaleButtons() {
    document.getElementById("gapo-sale-start")?.remove();
    document.getElementById("gapo-sale-settings")?.remove();
    const settings = document.createElement("button");
    settings.id = "gapo-sale-settings";
    settings.textContent = "⚙";
    settings.title = "Cài đặt mẫu báo sale và danh sách TLS";
    settings.style.cssText = "position:fixed;right:20px;bottom:20px;z-index:999999;padding:8px 12px;border:0;border-radius:8px;background:#475569;color:#fff;font-weight:600;cursor:pointer";
    settings.onclick = openSaleSettings;
    document.body.append(settings);
}

async function waitForGapoPage() {
    while (!window.GapoPage || !window.GapoEditor) {
        await new Promise((r) => setTimeout(r, 100));
    }
}

async function runSettlementFlow(data) {
    await waitForGapoPage();

    if (!window.GapoPage || !window.GapoEditor) {
        GapoUtils.log("Chưa load đủ Gapo API");
        return;
    }

    GapoUtils.log("START");
    await GapoPage.addApprovNew();

    await GapoEditor.fill(0, `Tất toán ${data.tc} ${data.name}`);
    await waitForGapoPage();

    await GapoEditor.fill(
        1,
        `
Tên khách hàng: ${data.name}
CIF: ${data.cif}
MÃ TC: ${data.tc}
Lý do y/c tất toán: tất toán bớt hđ
Nhờ A/c hỗ trợ đóng hđ cho KH
    `
    );

    await GapoPage.addFollower();
    await GapoPage.addApprover();

    GapoUtils.log("DONE ALL FLOW");
}

async function boot() {
    // có data auto thì chạy luôn, bỏ qua overlay nhập tay
    if (window.GapoConfig?.cif && window.GapoConfig?.name && window.GapoConfig?.tc) {
        await runSettlementFlow(window.GapoConfig);
        return;
    }
    return;
    const overlay = createOverlay();
    const noneBtn = document.getElementById("mode-none");
    const settleBtn = document.getElementById("mode-settlement");
    const form = document.getElementById("form");

    if (!noneBtn || !settleBtn) return;

    let selectedMode = null;

    noneBtn.onclick = () => {
        selectedMode = "none";
        overlay.remove();
        GapoUtils.log("NONE mode");
    };

    settleBtn.onclick = () => {
        selectedMode = "settlement";
        form.style.display = "block";
    };

    document.getElementById("start").onclick = async () => {
        const data = {
            cif: document.getElementById("cif").value,
            name: document.getElementById("name").value,
            tc: document.getElementById("tc").value
        };

        overlay.remove();

        if (selectedMode === "none") {
            GapoUtils.log("SKIP automation");
            return;
        }

        if (selectedMode === "settlement") {
            window.GapoConfig = data;
            await runSettlementFlow(data);
        }
    };
}

chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type !== "RUN_SETTLEMENT_WITH_DATA") return;
    if (!isGapoTargetPage()) return;

    const data = msg.payload || {};
    window.GapoConfig = data;
    window.__gapo_booted__ = false;

    (async () => {
        await runSettlementFlow(data);
    })();
});

async function tryBoot() {
    if (!isGapoTargetPage()) return;

    const waitRoot = () =>
        new Promise((resolve) => {
            const check = () => {
                if (document.querySelector("body")) return resolve();
                requestAnimationFrame(check);
            };
            check();
        });

    await waitRoot();
    await new Promise((r) => setTimeout(r, 800));

    if (window.__gapo_booted__) return;
    window.__gapo_booted__ = true;

    await boot();
}

function patchHistoryOnce() {
    if (window.__gapo_history_patched__) return;
    window.__gapo_history_patched__ = true;

    const originalPushState = history.pushState;

    history.pushState = function () {
        const result = originalPushState.apply(this, arguments);
        setTimeout(() => {
            window.dispatchEvent(new Event("routechange"));
        }, 50);
        return result;
    };

    window.addEventListener("popstate", () => {
        setTimeout(() => {
            window.dispatchEvent(new Event("routechange"));
        }, 50);
    });
}

patchHistoryOnce();

if (isSourcePage()) {
    document.getElementById("gapo-source-start")?.remove();
    createSaleButtons();
    watchContractElements();
} else if (isGapoTargetPage()) {
    // tryBoot();
    // window.addEventListener("routechange", tryBoot);
    // window.addEventListener("popstate", tryBoot);
}



let lastUrl = location.href;

