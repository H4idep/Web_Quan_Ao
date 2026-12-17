(() => {
    const launcher = document.getElementById("chat-launcher");
    const panel = document.getElementById("chat-panel");
    const messages = document.getElementById("chat-messages");
    const form = document.getElementById("chat-form");
    const input = document.getElementById("chat-input");
    if (!launcher || !panel || !messages || !form || !input) return;

    function addBubble(text, role) {
        const bubble = document.createElement("div");
        bubble.className = `chat-bubble ${role}`;
        bubble.textContent = text;
        messages.appendChild(bubble);
        messages.scrollTop = messages.scrollHeight;
        return bubble;
    }

    function renderProducts(products) {
        if (!products?.length) return;
        const container = document.createElement("div");
        container.className = "chat-products";
        products.forEach((product) => {
            const link = document.createElement("a");
            link.className = "chat-product";
            link.href = product.detailUrl;
            const image = document.createElement("img");
            image.src = product.imageUrl || "/images/no-image.png";
            image.alt = product.name;
            const details = document.createElement("span");
            details.className = "chat-product-details";
            const name = document.createElement("strong");
            name.textContent = product.name;
            const price = document.createElement("small");
            price.textContent = `${Number(product.price).toLocaleString("vi-VN")} \u20ab`;
            const sizes = document.createElement("small");
            sizes.textContent = product.availableSizes?.length
                ? `Size còn hàng: ${product.availableSizes.join(", ")}`
                : "Size: cửa hàng chưa có dữ liệu";
            const colors = document.createElement("small");
            colors.textContent = product.availableColors?.length
                ? `Màu còn hàng: ${product.availableColors.join(", ")}`
                : "Màu: cửa hàng chưa có dữ liệu";
            const stock = document.createElement("small");
            stock.textContent = `Còn hàng: ${Number(product.stock)}`;
            const action = document.createElement("span");
            action.className = "chat-product-cta";
            action.textContent = "Xem chi tiết";
            details.append(name, price, sizes, colors, stock, action);
            link.append(image, details);
            container.appendChild(link);
        });
        messages.appendChild(container);
        messages.scrollTop = messages.scrollHeight;
    }

    function renderOutfits(outfits) {
        if (!outfits?.length) return;
        outfits.forEach((outfit, index) => {
            const title = document.createElement("div");
            title.className = "chat-outfit-title";
            title.textContent = `Gợi ý outfit ${index + 1} – ${outfit.title}`;
            messages.appendChild(title);
            renderProducts(outfit.products);
            const total = document.createElement("div");
            total.className = "chat-outfit-total";
            total.textContent = `Tổng giá outfit: ${Number(outfit.total).toLocaleString("vi-VN")} ₫`;
            messages.appendChild(total);
        });
        messages.scrollTop = messages.scrollHeight;
    }

    async function loadHistory() {
        try {
            const response = await fetch("/api/chat/history");
            const data = await response.json();
            (data.messages || []).forEach((item) => addBubble(item.content, item.role));
        } catch { /* Keep the chat usable if loading history fails. */ }
        if (!messages.children.length) {
            addBubble("Xin chào! Mình có thể giúp bạn tìm sản phẩm và tư vấn thời trang.", "assistant");
        }
    }

    launcher.addEventListener("click", async () => {
        panel.hidden = !panel.hidden;
        if (!panel.hidden && !panel.dataset.loaded) {
            panel.dataset.loaded = "true";
            await loadHistory();
            input.focus();
        }
    });

    document.getElementById("chat-close")?.addEventListener("click", () => { panel.hidden = true; });
    document.getElementById("chat-suggestions")?.addEventListener("click", (event) => {
        const button = event.target.closest("[data-chat-suggestion]");
        if (!button) return;
        input.value = button.dataset.chatSuggestion;
        form.requestSubmit();
    });

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const message = input.value.trim();
        if (!message) return;
        addBubble(message, "user");
        input.value = "";
        const typing = addBubble("Đang tìm và trả lời…", "assistant");
        typing.classList.add("chat-typing");
        const csrf = document.querySelector('meta[name="csrf-token"]')?.content
            || document.querySelector('input[name="_csrf"]')?.value || "";
        try {
            const response = await fetch("/api/chat/message", {
                method: "POST",
                headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
                body: JSON.stringify({ message }),
            });
            const data = await response.json();
            typing.remove();
            if (!response.ok) throw new Error(data.error || "Không gửi được tin nhắn.");
            addBubble(data.reply, "assistant");
            if (data.outfits) renderOutfits(data.outfits);
            else renderProducts(data.products);
        } catch (error) {
            typing.textContent = error.message || "Không thể kết nối lúc này.";
            typing.classList.remove("chat-typing");
        }
    });
})();
