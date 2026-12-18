const ChatModel = require("../models/ChatModel");
const ollama = require("../../services/ollama");
const { parseIntent, mergeIntent, getCategoryTerms, normalize } = require("../utils/chatIntent");

const MAX_HISTORY = 6;
const MAX_MESSAGE = 1200;
const CHAT_HISTORY_VERSION = 4;

function getSession(req) {
    if (req.session.chatHistoryVersion !== CHAT_HISTORY_VERSION) {
        req.session.chatHistory = [];
        req.session.chatSearchState = {};
        req.session.chatHistoryVersion = CHAT_HISTORY_VERSION;
    }
    if (!Array.isArray(req.session.chatHistory)) req.session.chatHistory = [];
    if (!req.session.chatSearchState || typeof req.session.chatSearchState !== "object") req.session.chatSearchState = {};
    return { history: req.session.chatHistory, searchState: req.session.chatSearchState };
}

function hasSearchState(state) {
    return Boolean(state.category || state.gender || state.size || state.color || state.season || state.purpose
        || state.minPrice !== undefined || state.maxPrice !== undefined);
}

function getRelaxationAttempts(state) {
    const attempts = [];
    const add = (...filters) => {
        const value = [...new Set(filters)].sort();
        if (value.length && value.every((filter) => ["price", "size", "color", "purpose"].includes(filter))
            && !attempts.some((attempt) => attempt.join("|") === value.join("|"))) attempts.push(value);
    };

    // Keep product type, gender and explicit season/occasion intact. Prefer a
    // nearby price match over silently changing requested size or color.
    if (state.minPrice !== undefined || state.maxPrice !== undefined) add("price");
    if (state.color) add("color");
    if (state.size) add("size");
    if (state.color && state.size) add("color", "size");
    if ((state.minPrice !== undefined || state.maxPrice !== undefined) && state.color) add("price", "color");
    if ((state.minPrice !== undefined || state.maxPrice !== undefined) && state.size) add("price", "size");
    if ((state.minPrice !== undefined || state.maxPrice !== undefined) && state.color && state.size) add("price", "color", "size");
    if (state.category && state.purpose) add("purpose");
    return attempts;
}

function friendlyError(error) {
    if (error.message === "unavailable") return "Hiện chưa kết nối được trợ lý AI. Bạn kiểm tra Ollama đã chạy rồi thử lại nhé.";
    if (error.message === "model_missing") return `Mô hình ${process.env.OLLAMA_MODEL || "qwen3:4b-instruct"} chưa được tải. Hãy tải model theo cấu hình Ollama rồi thử lại.`;
    if (error.message === "timeout") return "Trợ lý đang xử lý lâu hơn bình thường. Bạn thử gửi lại sau ít phút nhé.";
    if (error.message === "response_truncated") return "Mô hình đã dừng trước khi tạo câu trả lời. Bạn thử gửi lại câu hỏi nhé.";
    return "Trợ lý đang gặp sự cố tạm thời. Bạn thử lại sau nhé.";
}

function formatMoney(value) {
    return `${Number(value).toLocaleString("vi-VN")}₫`;
}

function relaxationMessage(filters, state) {
    const parts = [];
    if (filters.includes("size") && state.size) parts.push(`size ${state.size}`);
    if (filters.includes("color") && state.color) parts.push(`màu ${state.color}`);
    if (filters.includes("price")) {
        if (state.budgetMode === "around") parts.push(`mức giá quanh ${formatMoney(state.targetPrice)}`);
        else if (state.maxPrice !== undefined) parts.push(`giá tối đa ${formatMoney(state.maxPrice)}`);
        else if (state.minPrice !== undefined) parts.push(`giá từ ${formatMoney(state.minPrice)}`);
        else parts.push("khoảng giá");
    }
    if (filters.includes("purpose")) parts.push("mục đích sử dụng (database chưa có thuộc tính này)");
    return parts;
}

function buildProductReply(products, state, relaxed, unavailable = []) {
    if (!products.length) {
        if (unavailable.length) {
            return `Mình có tìm thấy ${unavailable.map((item) => `“${item.name}”`).join(", ")}, nhưng biến thể/size/màu bạn hỏi hiện đã hết hàng.`;
        }
        if (state.season && !state.category) {
            return "Mình chưa tìm thấy sản phẩm có mô tả phù hợp mùa này trong dữ liệu cửa hàng. Bạn muốn tìm loại áo hoặc quần cụ thể nào?";
        }
        if (state.category) {
            const categoryName = getCategoryTerms(state.category)[0] || "loại sản phẩm này";
            return `Mình chưa tìm thấy ${categoryName} phù hợp trong dữ liệu cửa hàng. Bạn muốn thử loại tương tự hoặc nới một điều kiện như size, màu hay ngân sách không?`;
        }
        return "Mình chưa tìm thấy sản phẩm còn hàng khớp các điều kiện này. Bạn cho mình biết thêm loại sản phẩm hoặc điều kiện nào có thể linh hoạt nhé.";
    }

    const qualifier = relaxationMessage(relaxed, state);
    const productList = products.slice(0, 4).map((product) => {
        const sizes = product.availableSizes.length ? `size còn hàng: ${product.availableSizes.join(", ")}` : "database chưa có size cho mẫu này";
        const colors = product.availableColors.length ? `màu còn hàng: ${product.availableColors.join(", ")}` : "database chưa có màu cho mẫu này";
        return `${product.name} — ${formatMoney(product.price)}; ${sizes}; ${colors}; còn ${product.stock}.`;
    }).join(" ");

    if (qualifier.length) {
        const unavailableNote = unavailable.length
            ? ` Biến thể bạn hỏi của ${unavailable.map((item) => `“${item.name}”`).join(", ")} hiện đã hết hàng.`
            : "";
        return `Mình chưa tìm được mẫu đáp ứng đủ ${qualifier.join(" và ")}.${unavailableNote} Đây là ${products.length} lựa chọn gần nhất; thông tin dưới đây là dữ liệu thực tế để bạn cân nhắc: ${productList}`;
    }

    const opener = state.season && !state.category
        ? `Mình tìm thấy ${products.length} sản phẩm có tên hoặc mô tả liên quan đến mùa/điều kiện bạn nói: `
        : `Mình tìm thấy ${products.length} sản phẩm phù hợp: `;
    const followUp = !state.category && state.season ? " Bạn đang muốn xem áo khoác, áo len hay một loại khác?" : " Bạn muốn mình lọc tiếp theo tiêu chí nào?";
    return `${opener}${productList}${followUp}`;
}

function buildOutfitGroups(products, budget) {
    const tops = products.filter(p => /ao|blouse|cardigan/.test(normalize(`${p.name} ${p.category}`)));
    const bottoms = products.filter(p => /quan|vay|dam|jean|short/.test(normalize(`${p.name} ${p.category}`)));
    const groups = [];
    for (const top of tops) {
        const bottom = bottoms.find(item => item.id !== top.id && top.price + item.price <= (budget ?? Infinity));
        if (!bottom) continue;
        groups.push({ title: groups.length ? "Phối đồ gợi ý" : "Đơn giản, dễ phối", products: [top, bottom], total: top.price + bottom.price });
        if (groups.length >= 2) break;
    }
    return groups;
}

const ChatController = {
    async history(req, res) {
        const { history } = getSession(req);
        return res.json({ messages: history });
    },

    async send(req, res) {
        const text = typeof req.body?.message === "string" ? req.body.message.trim() : "";
        if (!text || text.length > MAX_MESSAGE) {
            return res.status(400).json({ error: `Tin nhắn cần có từ 1 đến ${MAX_MESSAGE} ký tự.` });
        }

        const { history } = getSession(req);
        const intent = parseIntent(text);
        const nextState = mergeIntent(req.session.chatSearchState, intent);
        const previousState = req.session.chatSearchState;
        if (intent.updateOnly && previousState.outfit) nextState.outfit = true;
        const normalizedText = normalize(text);
        const namedPreviousProduct = (req.session.chatSearchState.lastProducts || [])
            .find((product) => normalizedText.includes(normalize(product.name)));
        if (namedPreviousProduct) nextState.productId = namedPreviousProduct.id;

        const previousProducts = req.session.chatSearchState.lastProducts || [];
        if (!nextState.productId && previousProducts.length === 1 && !intent.category
            && (intent.size || intent.color || intent.refersToLastProduct || intent.asksAvailability)) {
            nextState.productId = previousProducts[0].id;
        }

        if (intent.refersToLastProduct || intent.asksAvailability) {
            const lastProducts = req.session.chatSearchState.lastProducts || [];
            if (!namedPreviousProduct && lastProducts.length === 1) nextState.productId = lastProducts[0].id;
            if (!namedPreviousProduct && lastProducts.length > 1 && !intent.category) {
                const reply = "Bạn đang hỏi mẫu nào trong các sản phẩm vừa xem? Bạn gửi tên sản phẩm để mình kiểm tra đúng size, màu và tồn kho nhé.";
                req.session.chatHistory = [...history, { role: "user", content: text }, { role: "assistant", content: reply }].slice(-20);
                return req.session.save((error) => error
                    ? res.status(500).json({ error: "Không lưu được lịch sử trò chuyện. Vui lòng thử lại." })
                    : res.json({ reply, products: [] }));
            }
        }
        const isSearchTurn = intent.hasSearchAttributes && hasSearchState(nextState);

        if (nextState.outfit || intent.outfit) {
            nextState.outfit = true;
            try {
                const [tops, bottoms] = await Promise.all([
                    ChatModel.searchOutfitItems(nextState, "top"),
                    ChatModel.searchOutfitItems(nextState, "bottom"),
                ]);
                const groups = buildOutfitGroups([...tops, ...bottoms], nextState.maxPrice ?? null);
                const products = [...new Map(groups.flatMap(group => group.products).map(product => [String(product.id), product])).values()];
                nextState.lastProducts = products.map(({ id, name }) => ({ id, name }));
                nextState.lastProductIds = products.map(product => String(product.id));
                req.session.chatSearchState = nextState;
                const reply = groups.length
                    ? `Mình ghép ${groups.length} bộ từ các sản phẩm đang có trong cửa hàng. Giá bên dưới là giá thực tế trong danh mục; tổng từng bộ đã cộng đủ các món${nextState.maxPrice ? ` trong ngân sách ${formatMoney(nextState.maxPrice)}` : ""}.`
                    : "Mình chưa tìm được đủ áo và quần/váy còn hàng, phù hợp các thuộc tính đã khai báo và ngân sách này để ghép thành bộ. Bạn muốn nới ngân sách hoặc xem từng món riêng không?";
                req.session.chatHistory = [...history, { role: "user", content: text }, { role: "assistant", content: reply }].slice(-20);
                return req.session.save(error => error
                    ? res.status(500).json({ error: "Không lưu được lịch sử trò chuyện." })
                    : res.json({ reply, products: products.map(({ relevance, ...product }) => product), outfits: groups.map(group => ({ ...group, products: group.products.map(({ relevance, ...product }) => product) })), search: { filters: nextState } }));
            } catch (error) {
                console.error("Chat outfit lookup failed:", error.code || error.message);
                return res.status(503).json({ error: "Chưa truy vấn được sản phẩm để ghép outfit. Vui lòng thử lại." });
            }
        }

        if (isSearchTurn) {
            let products = [];
            let relaxed = [];
            let unavailable = [];
            try {
                products = await ChatModel.searchProducts(nextState);
                if (!products.length) {
                    for (const attempt of getRelaxationAttempts(nextState)) {
                        products = await ChatModel.searchProducts(nextState, attempt);
                        if (products.length) {
                            relaxed = attempt;
                            break;
                        }
                    }
                }
                if (!products.length || relaxed.includes("size") || relaxed.includes("color")) {
                    unavailable = await ChatModel.findUnavailable(nextState);
                }
            } catch (error) {
                console.error("Chat product lookup failed:", error.code || error.message);
                return res.status(503).json({ error: "Chưa truy vấn được dữ liệu sản phẩm. Vui lòng thử lại sau." });
            }

            nextState.lastProductIds = products.map((product) => String(product.id));
            nextState.lastProducts = products.map((product) => ({ id: product.id, name: product.name }));
            req.session.chatSearchState = nextState;
            const reply = buildProductReply(products, nextState, relaxed, unavailable);
            req.session.chatHistory = [...history, { role: "user", content: text }, { role: "assistant", content: reply }].slice(-20);
            return req.session.save((error) => error
                ? res.status(500).json({ error: "Không lưu được lịch sử trò chuyện. Vui lòng thử lại." })
                : res.json({ reply, products: products.map(({ relevance, ...product }) => product), search: { filters: nextState, relaxed } }));
        }

        let policies = [];
        try { policies = await ChatModel.getPolicies(); } catch { /* Policy tables are optional in the current schema. */ }
        const modelHistory = history.slice(-MAX_HISTORY).map(({ role, content }) => ({ role, content: content.slice(0, 500) }));
        const system = `Bạn là nhân viên tư vấn thời trang. Trả lời tự nhiên bằng tiếng Việt, ngắn gọn và lịch sự. Không khẳng định tên, giá, size, màu, tồn kho hay chính sách nếu không có trong dữ liệu. Nếu khách hỏi thông tin sản phẩm cụ thể mà không có dữ liệu, hãy hỏi tên hoặc đường dẫn sản phẩm. Size chỉ là tư vấn tham khảo. Chính sách cửa hàng hiện có: ${JSON.stringify(policies)}`;

        try {
            const reply = await ollama.chat([
                { role: "system", content: system },
                ...modelHistory,
                { role: "user", content: text },
            ]);
            req.session.chatHistory = [...history, { role: "user", content: text }, { role: "assistant", content: reply }].slice(-20);
            return req.session.save((error) => error
                ? res.status(500).json({ error: "Không lưu được lịch sử trò chuyện. Vui lòng thử lại." })
                : res.json({ reply, products: [] }));
        } catch (error) {
            console.error("Ollama chat failed:", error.message);
            return res.status(503).json({ error: friendlyError(error) });
        }
    },

    async clear(req, res) {
        req.session.chatHistory = [];
        req.session.chatSearchState = {};
        return req.session.save((error) => error
            ? res.status(500).json({ error: "Không thể xóa lịch sử lúc này." })
            : res.json({ ok: true }));
    },
};

module.exports = ChatController;
