function normalize(text) {
    return String(text || "")
        .toLocaleLowerCase("vi")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d");
}

const CATEGORY_RULES = [
    { id: "clothing", aliases: ["quan ao", "trang phuc", "do mac", "san pham", "mat hang"] },
    { id: "ao-khoac", aliases: ["ao khoac", "khoac", "jacket"] },
    { id: "ao-len", aliases: ["ao len", "cardigan", "sweater", "ao giu am"] },
    { id: "ao-so-mi", aliases: ["ao so mi", "so mi"] },
    { id: "ao-thun", aliases: ["ao thun", "ao phong", "t shirt", "tee"] },
    { id: "ao-polo", aliases: ["ao polo", "polo"] },
    { id: "ao-blouse", aliases: ["blouse", "ao kieu"] },
    { id: "ao-dai", aliases: ["ao dai"] },
    { id: "quan-jeans", aliases: ["quan jeans", "quan jean", "quan bo", "jeans", "jean"] },
    { id: "quan-au", aliases: ["quan au", "quan tay", "quan cong so"] },
    { id: "quan-kaki", aliases: ["quan kaki"] },
    { id: "quan-short", aliases: ["quan short", "quan sooc"] },
    { id: "vay-dam", aliases: ["vay", "dam", "chan vay"] },
    { id: "ao", aliases: ["ao"] },
    { id: "quan", aliases: ["quan"] },
];

const CATEGORY_TERMS = {
    "ao-khoac": ["áo khoác", "khoác"],
    "ao-len": ["áo len", "cardigan", "sweater", "giữ ấm"],
    "ao-so-mi": ["áo sơ mi", "sơ mi"],
    "ao-thun": ["áo thun", "áo phông"],
    "ao-polo": ["áo polo", "polo"],
    "ao-blouse": ["blouse", "áo kiểu"],
    "ao-dai": ["áo dài"],
    "quan-jeans": ["quần jean", "quần jeans", "quần bò", "jeans", "jean"],
    "quan-au": ["quần âu", "quần tây", "công sở"],
    "quan-kaki": ["quần kaki"],
    "quan-short": ["quần short", "quần soóc"],
    "vay-dam": ["váy", "đầm", "chân váy"],
    ao: ["áo"],
    quan: ["quần"],
};

const COLOR_ALIASES = [
    ["xanh navy", "xanh navy"], ["xanh duong", "xanh dương"], ["xanh den", "xanh đen"],
    ["den", "đen"], ["trang", "trắng"], ["be", "be"], ["kem", "kem"],
    ["hong", "hồng"], ["do", "đỏ"], ["vang", "vàng"], ["nau", "nâu"],
    ["xam", "xám"], ["xanh", "xanh"],
];

function parseMoney(raw, unit = "") {
    const grouped = /^\d{1,3}(?:[.,]\d{3})+$/.test(raw);
    const value = grouped ? Number(raw.replace(/[.,]/g, "")) : Number(raw.replace(/,/g, "."));
    if (!Number.isFinite(value)) return null;
    if (unit === "trieu" || unit === "tr") return value * 1000000;
    if (unit === "k" || unit === "nghin" || unit === "ngan") return value * 1000;
    if (grouped) return value;
    if (/[.,]/.test(raw) && value < 10000) return value * 1000000;
    return value < 10000 ? value * 1000 : value;
}

function parseBudget(text) {
    const range = text.match(/(?:tu\s*)?(\d+(?:[.,]\d+)?)\s*(k|nghin|ngan|trieu|tr)?\s*(?:den|toi|[-])\s*(\d+(?:[.,]\d+)?)\s*(k|nghin|ngan|trieu|tr)?/);
    if (range) {
        const low = parseMoney(range[1], range[2] || range[4] || "");
        const high = parseMoney(range[3], range[4] || range[2] || "");
        if (low !== null && high !== null) return { minPrice: Math.min(low, high), maxPrice: Math.max(low, high), targetPrice: (low + high) / 2, budgetMode: "range" };
    }

    const single = text.match(/(duoi|thap hon|khong qua|toi da|tren|cao hon|tu|khoang|tam|gan|gia|ngan sach)[^\d]{0,12}(\d+(?:[.,]\d+)?)\s*(k|nghin|ngan|trieu|tr)?/)
        || text.match(/(\d+(?:[.,]\d+)?)\s*(k|nghin|ngan|trieu|tr)\b/);
    if (!single) return null;
    const hasLead = typeof single[1] === "string" && /[a-z]/i.test(single[1]);
    const lead = hasLead ? single[1] : "";
    const raw = hasLead ? single[2] : single[1];
    const unit = hasLead ? single[3] || "" : single[2] || "";
    const amount = parseMoney(raw, unit);
    if (amount === null) return null;
    if (/^(duoi|thap hon|khong qua|toi da)$/.test(lead)) return { minPrice: null, maxPrice: amount, targetPrice: amount, budgetMode: "max" };
    if (/^(tren|cao hon)$/.test(lead)) return { minPrice: amount, maxPrice: null, targetPrice: amount, budgetMode: "min" };
    if (/^(tu)$/.test(lead)) return { minPrice: amount, maxPrice: null, targetPrice: amount, budgetMode: "min" };
    const tolerance = amount * 0.2;
    return { minPrice: Math.max(0, amount - tolerance), maxPrice: amount + tolerance, targetPrice: amount, budgetMode: "around" };
}

function parseIntent(message) {
    const text = normalize(message);
    let category = null;
    for (const rule of CATEGORY_RULES) {
        if (rule.aliases.some((alias) => new RegExp(`(?:^|\\b)${alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\b|$)`).test(text))) {
            category = rule.id;
            break;
        }
    }

    const gender = /\b(nam|dan ong|con trai)\b/.test(text) ? "nam"
        : /\b(nu|phu nu|con gai)\b/.test(text) ? "nu" : null;
    const sizeMatch = text.match(/\b(?:size|co|mac size)\s*(xxl|2xl|3xl|xl|xs|[sml]|[2-9]\d)\b/);
    let color = null;
    for (const [alias, value] of COLOR_ALIASES) {
        const colorWord = `(?:${alias})`;
        const explicitlyColored = new RegExp(`\\bmau\\s+${colorWord}\\b`).test(text)
            || new RegExp(`\\b(?:ao|quan|vay|dam|polo)\\s+(?:mau\\s+)?${colorWord}\\b`).test(text)
            || new RegExp(`\\bthich\\s+(?:mau\\s+)?${colorWord}\\b`).test(text)
            || text.trim() === alias;
        if (explicitlyColored) { color = value; break; }
    }
    const budget = parseBudget(text);
    const season = /mua dong|troi lanh|mua ret|giu am|ret/.test(text) ? "winter"
        : /mua he|troi nong|thoi tiet nong/.test(text) ? "summer" : null;
    const purpose = /di lam|cong so|van phong/.test(text) ? "work"
        : /di choi|dao pho/.test(text) ? "casual"
            : /du lich|di bien/.test(text) ? "travel"
                : /o nha|mac nha/.test(text) ? "home" : null;
    const outfit = /outfit|bo do|phoi do|goi y.*(mac|trang phuc|outfit|bo do)|tu van.*(mac|outfit|phoi)|phong cach|mac.*(don gian|lich su)/.test(text);
    const style = /don gian|toi gian/.test(text) ? "minimal"
        : /thanh lich|lich su|di le/.test(text) ? "elegant"
            : /tre trung/.test(text) ? "youthful"
                : /nang dong/.test(text) ? "dynamic"
                    : /nu tinh/.test(text) ? "feminine"
                        : /ca tinh|streetwear/.test(text) ? "streetwear"
                            : null;
    const occasion = /di le/.test(text) ? "formal"
        : /hen ho/.test(text) ? "date"
            : purpose === "work" ? "work"
                : purpose === "travel" ? "travel"
                    : purpose === "casual" ? "casual" : null;
    const updateOnly = !outfit && !category && Boolean(style || gender || season || budget);
    const asksAvailability = /con hang|het hang|con san pham|co san khong|con size|con mau/.test(text);
    const refersToLastProduct = /san pham nay|mon nay|cai nay|mau nay|ao nay|quan nay/.test(text);
    const resetSearch = /\b(doi sang|lam lai|bat dau lai)\b/.test(text);
    const newSearch = resetSearch || (/\b(tim|mua|can tim|muon tim)\b/.test(text) && Boolean(category) && category !== "clothing");

    const pricePreference = /gia re|re nhat|binh dan|tiet kiem/.test(text) ? "cheap" : null;
    return {
        category,
        gender,
        size: sizeMatch ? sizeMatch[1].toUpperCase() : null,
        color,
        ...(budget || {}),
        season,
        purpose,
        outfit: (outfit || (Boolean(style) && /goi y|tu van|muon/.test(text))) ? true : null,
        updateOnly,
        style,
        occasion,
        pricePreference,
        resetSearch,
        asksAvailability,
        refersToLastProduct,
        newSearch,
        hasSearchAttributes: Boolean(category || gender || sizeMatch || color || budget || season || purpose || pricePreference || asksAvailability),
    };
}

function mergeIntent(previous = {}, next = {}) {
    const categoryChanged = Boolean(next.category && previous.category && previous.category !== "clothing"
        && next.category !== "clothing" && next.category !== previous.category);
    const broadContext = previous.outfit || previous.category === "clothing" || (!previous.category && (previous.season || previous.purpose));
    const startsDifferentSearch = Boolean(next.newSearch && !broadContext);
    const result = next.resetSearch || startsDifferentSearch || categoryChanged ? {} : { ...previous };
    if (next.budgetMode) {
        delete result.minPrice;
        delete result.maxPrice;
        delete result.targetPrice;
        delete result.budgetMode;
    }
    for (const key of ["category", "gender", "size", "color", "minPrice", "maxPrice", "targetPrice", "budgetMode", "season", "purpose", "pricePreference", "outfit", "style", "occasion"]) {
        if (next[key] !== undefined && next[key] !== null) result[key] = next[key];
    }
    if (!next.resetSearch && !next.newSearch && !next.category && previous.outfit) result.outfit = true;
    if (next.size !== undefined && next.size !== null) result.size = next.size;
    if (next.color !== undefined && next.color !== null) result.color = next.color;
    return result;
}

function getCategoryTerms(category) {
    return CATEGORY_TERMS[category] || [];
}

function getSemanticTerms(state = {}) {
    const terms = [];
    if (state.season === "winter") terms.push("thu đông", "mùa đông", "thời tiết mát", "se lạnh", "giữ ấm", "cardigan", "áo khoác", "áo len");
    if (state.season === "summer") terms.push("mùa hè", "thoáng mát", "tay ngắn", "đi biển");
    if (state.purpose === "work") terms.push("công sở", "đi làm", "lịch sự", "thanh lịch");
    if (state.purpose === "casual") terms.push("đi chơi", "dạo phố", "hằng ngày");
    if (state.purpose === "travel") terms.push("du lịch", "đi biển", "thoải mái");
    if (state.purpose === "home") terms.push("mặc nhà", "thoải mái");
    return [...new Set(terms)];
}

module.exports = { normalize, parseIntent, mergeIntent, getCategoryTerms, getSemanticTerms };
