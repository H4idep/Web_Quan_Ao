const pool = require("../config/database");
const { getCategoryTerms, getSemanticTerms, normalize } = require("../utils/chatIntent");
const fashionStore = require("../utils/productFashionAttributes");

function attributeList(value) {
    return (Array.isArray(value) ? value : String(value || "").split(/[,;|]/))
        .map(item => normalize(item).trim()).filter(Boolean);
}

function seasonEvidence(attributes = {}, season) {
    if (attributeList(attributes.seasons).includes(season)) return true;
    if (season === "winter" && Number(attributes.warmth) >= 4) return true;
    if (season === "summer" && Number(attributes.breathability) >= 4) return true;
    return false;
}

function escapeLike(value) {
    return value.replace(/[!%_]/g, (char) => "!" + char);
}

function conditionForTerms(columns, terms, params) {
    if (!terms.length) return null;
    const clauses = [];
    for (const term of terms) {
        const pattern = `%${escapeLike(term)}%`;
        clauses.push(`(${columns.map((column) => `${column} LIKE ? ESCAPE '!'`).join(" OR ")})`);
        params.push(...columns.map(() => pattern));
    }
    return `(${clauses.join(" OR ")})`;
}

function buildFilters(state, relaxed = [], fashionAttributes = {}) {
    const relaxedSet = new Set(relaxed);
    const conditions = [];
    const params = [];
    const categoryTerms = getCategoryTerms(state.category);
    const seasonTerms = getSemanticTerms({ season: state.season });
    const purposeTerms = getSemanticTerms({ purpose: state.purpose });
    const semanticTerms = [...seasonTerms, ...purposeTerms];

    if (state.gender) {
        const genderIds = Object.entries(fashionAttributes)
            .filter(([, attributes]) => attributes.fashion_gender
                && [state.gender, "unisex"].includes(normalize(attributes.fashion_gender)))
            .map(([id]) => id).filter(id => /^\d+$/.test(id));
        const categoryMatch = "(c.name LIKE ? ESCAPE '!' OR parent.name LIKE ? ESCAPE '!')";
        conditions.push(genderIds.length
            ? `(${categoryMatch} OR p.id IN (${genderIds.map(() => "?").join(",")}))`
            : categoryMatch);
        const genderValue = state.gender === "nu" ? "nữ" : state.gender;
        const genderPattern = `%${escapeLike(genderValue)}%`;
        params.push(genderPattern, genderPattern, ...genderIds);
    }
    if (state.productId) {
        conditions.push("p.id = ?");
        params.push(state.productId);
    }

    if (categoryTerms.length) {
        // Descriptions often mention complementary items (for example an
        // áo thun description mentioning jeans). Keep the requested product
        // type anchored to its name/category so those are not false matches.
        const condition = conditionForTerms(["p.name", "c.name"], categoryTerms, params);
        if (condition) conditions.push(condition);
    }

    if (seasonTerms.length && !relaxedSet.has("season")) {
        const explicitSeasonTerms = state.season === "winter"
            ? ["mùa đông", "giữ ấm", "áo len", "hoodie", "sweater", "áo nỉ"]
            : state.season === "summer"
                ? ["mùa hè", "thoáng mát", "đi biển"]
                : seasonTerms;
        const condition = conditionForTerms(["p.name", "p.description", "c.name"], explicitSeasonTerms, params);
        const seasonIds = Object.entries(fashionAttributes)
            .filter(([, attributes]) => seasonEvidence(attributes, state.season))
            .map(([id]) => id).filter(id => /^\d+$/.test(id));
        if (condition && seasonIds.length) {
            conditions.push(`(${condition} OR p.id IN (${seasonIds.map(() => "?").join(",")}))`);
            params.push(...seasonIds);
        } else if (condition) conditions.push(condition);
        else if (seasonIds.length) {
            conditions.push(`p.id IN (${seasonIds.map(() => "?").join(",")})`);
            params.push(...seasonIds);
        } else conditions.push("1=0");
    }
    if (purposeTerms.length && !relaxedSet.has("purpose")) {
        const condition = conditionForTerms(["p.name", "p.description", "c.name"], purposeTerms, params);
        const occasionIds = Object.entries(fashionAttributes)
            .filter(([, attributes]) => attributeList(attributes.occasions).some(value =>
                purposeTerms.some(term => normalize(term).includes(value) || value.includes(normalize(term)))))
            .map(([id]) => id).filter(id => /^\d+$/.test(id));
        if (condition && occasionIds.length) {
            conditions.push(`(${condition} OR p.id IN (${occasionIds.map(() => "?").join(",")}))`);
            params.push(...occasionIds);
        } else if (condition) conditions.push(condition);
        else if (occasionIds.length) {
            conditions.push(`p.id IN (${occasionIds.map(() => "?").join(",")})`);
            params.push(...occasionIds);
        }
    }

    if (state.size && !relaxedSet.has("size")) {
        conditions.push("EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id = p.id AND pv.size = ? AND pv.stock > 0)");
        params.push(state.size);
    }
    if (state.color && !relaxedSet.has("color")) {
        conditions.push("EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id = p.id AND pv.color LIKE ? ESCAPE '!' AND pv.stock > 0)");
        params.push(`%${escapeLike(state.color)}%`);
    }
    if (!relaxedSet.has("price") && (state.minPrice !== null && state.minPrice !== undefined
        || state.maxPrice !== null && state.maxPrice !== undefined)) {
        const priceTerms = [];
        const priceParams = [];
        if (state.minPrice !== null && state.minPrice !== undefined) {
            priceTerms.push("COALESCE(vp.price, p.price) >= ?");
            priceParams.push(state.minPrice);
        }
        if (state.maxPrice !== null && state.maxPrice !== undefined) {
            priceTerms.push("COALESCE(vp.price, p.price) <= ?");
            priceParams.push(state.maxPrice);
        }
        const variantPriceMatch = `EXISTS (SELECT 1 FROM product_variants vp WHERE vp.product_id = p.id AND vp.stock > 0 AND ${priceTerms.join(" AND ")})`;
        const basePriceMatch = `NOT EXISTS (SELECT 1 FROM product_variants vp0 WHERE vp0.product_id = p.id) AND ${priceTerms.map((term) => term.replace(/COALESCE\(vp\.price, p\.price\)/g, "p.price")).join(" AND ")}`;
        conditions.push(`(${variantPriceMatch} OR (${basePriceMatch}))`);
        params.push(...priceParams, ...priceParams);
    }

    return { where: conditions.length ? conditions.join(" AND ") : "1=1", params, categoryTerms, semanticTerms };
}

function scoreProduct(product, state, categoryTerms, semanticTerms) {
    const text = normalize(`${product.name} ${product.description} ${product.category} ${product.genderCategory || ""}`);
    let score = 0;
    for (const term of categoryTerms) if (text.includes(normalize(term))) score += 10;
    for (const term of semanticTerms) if (text.includes(normalize(term))) score += 2;
    if (state.targetPrice && !state.maxPrice && !state.minPrice) {
        score -= Math.abs(product.price - state.targetPrice) / Math.max(state.targetPrice, 1);
    }
    if (state.pricePreference === "cheap") score -= product.price / 100000;
    if (state.season === "winter") score += Number(product.warmth || 0) * 3;
    if (state.season === "summer") score += Number(product.breathability || 0) * 3;
    if (state.style && attributeList(product.styles).includes(normalize(state.style))) score += 5;
    return score;
}

const ChatModel = {
    async searchProducts(state = {}, relaxed = []) {
        const fashionAttributes = await fashionStore.getAll();
        const filters = buildFilters(state, relaxed, fashionAttributes);
        const [products] = await pool.execute(`
            SELECT p.id, p.name, p.description, p.price, p.stock, p.image_url,
                   c.name AS category_name, parent.name AS gender_category
            FROM products p
            JOIN categories c ON c.id = p.category_id
            LEFT JOIN categories parent ON parent.id = c.parent_id
            WHERE ${filters.where}
            ORDER BY p.created_at DESC, p.id DESC
            LIMIT 30
        `, filters.params);

        if (!products.length) return [];
        const ids = products.map((product) => product.id);
        const placeholders = ids.map(() => "?").join(",");
        const [variants] = await pool.execute(
            `SELECT product_id, color, size, stock, price FROM product_variants WHERE product_id IN (${placeholders}) ORDER BY color, size`,
            ids,
        );
        const byProduct = new Map();
        const productsWithVariants = new Set();
        for (const variant of variants) {
            const key = String(variant.product_id);
            productsWithVariants.add(key);
            if (Number(variant.stock) <= 0) continue;
            if (!byProduct.has(key)) byProduct.set(key, []);
            byProduct.get(key).push({ color: variant.color, size: variant.size, stock: Number(variant.stock), price: variant.price === null ? null : Number(variant.price) });
        }

        return products.map((product) => {
            let availableVariants = byProduct.get(String(product.id)) || [];
            if (state.size && !relaxed.includes("size")) availableVariants = availableVariants.filter((variant) => normalize(variant.size) === normalize(state.size));
            if (state.color && !relaxed.includes("color")) availableVariants = availableVariants.filter((variant) => normalize(variant.color).includes(normalize(state.color)));
            if (!relaxed.includes("price") && (state.minPrice !== undefined || state.maxPrice !== undefined)) {
                availableVariants = availableVariants.filter((variant) => {
                    const price = variant.price ?? Number(product.price);
                    return (state.minPrice === undefined || price >= state.minPrice)
                        && (state.maxPrice === undefined || price <= state.maxPrice);
                });
            }
            return {
                id: product.id,
                name: product.name,
                description: product.description,
                price: availableVariants.length
                    ? Math.min(...availableVariants.map((variant) => variant.price ?? Number(product.price)))
                    : Number(product.price),
                maxPrice: availableVariants.length
                    ? Math.max(...availableVariants.map((variant) => variant.price ?? Number(product.price)))
                    : Number(product.price),
                stock: productsWithVariants.has(String(product.id))
                    ? availableVariants.reduce((total, variant) => total + variant.stock, 0)
                    : Number(product.stock),
                imageUrl: product.image_url,
                detailUrl: `/products/${product.id}`,
                category: product.category_name,
                genderCategory: product.gender_category,
                garmentType: fashionAttributes[String(product.id)]?.garment_type || null,
                seasons: fashionAttributes[String(product.id)]?.seasons || null,
                warmth: fashionAttributes[String(product.id)]?.warmth ?? null,
                breathability: fashionAttributes[String(product.id)]?.breathability ?? null,
                styles: fashionAttributes[String(product.id)]?.styles || null,
                occasions: fashionAttributes[String(product.id)]?.occasions || null,
                variants: availableVariants,
                availableSizes: [...new Set(availableVariants.map((variant) => variant.size))],
                availableColors: [...new Set(availableVariants.map((variant) => variant.color))],
            };
        }).filter((product) => product.stock > 0)
            .map((product) => ({ ...product, relevance: scoreProduct(product, state, filters.categoryTerms, filters.semanticTerms) }))
            .sort((a, b) => b.relevance - a.relevance || a.price - b.price)
            .slice(0, 8);
    },

    async searchOutfitItems(state = {}, type) {
        const requestedTypes = type === "top"
            ? ["ao-khoac", "ao-len", "ao-so-mi", "ao-thun", "ao-polo", "ao-blouse", "ao-dai", "ao"]
            : ["quan-jeans", "quan-au", "quan-kaki", "quan-short", "vay-dam", "quan"];
        const searchState = { ...state };
        if (searchState.outfit && searchState.maxPrice !== undefined) {
            searchState.maxPrice = undefined;
            searchState.minPrice = undefined;
        }
        const results = await Promise.all(requestedTypes.map(category => this.searchProducts({
            ...searchState,
            category,
            productId: null,
            minPrice: undefined,
            maxPrice: undefined,
            budgetMode: undefined,
        })));
        return [...new Map(results.flat().map(product => [String(product.id), product])).values()]
            .sort((a, b) => b.relevance - a.relevance || a.price - b.price)
            .slice(0, 12);
    },

    async findUnavailable(state = {}) {
        const filters = buildFilters(state, ["price", "size", "color"], await fashionStore.getAll());
        const [products] = await pool.execute(`
            SELECT p.id, p.name, p.price, p.stock
            FROM products p
            JOIN categories c ON c.id = p.category_id
            LEFT JOIN categories parent ON parent.id = c.parent_id
            WHERE ${filters.where}
            ORDER BY p.created_at DESC, p.id DESC
            LIMIT 30
        `, filters.params);
        if (!products.length) return [];
        const ids = products.map((product) => product.id);
        const placeholders = ids.map(() => "?").join(",");
        const [variants] = await pool.execute(
            `SELECT product_id, color, size, stock, price FROM product_variants WHERE product_id IN (${placeholders})`,
            ids,
        );
        const byProduct = new Map();
        for (const variant of variants) {
            const key = String(variant.product_id);
            if (!byProduct.has(key)) byProduct.set(key, []);
            byProduct.get(key).push(variant);
        }
        return products.filter((product) => {
            const productVariants = byProduct.get(String(product.id)) || [];
            if (!productVariants.length) {
                return Number(product.stock) <= 0
                    && (state.minPrice === undefined || Number(product.price) >= state.minPrice)
                    && (state.maxPrice === undefined || Number(product.price) <= state.maxPrice);
            }
            const requested = productVariants.filter((variant) => {
                const price = variant.price === null ? Number(product.price) : Number(variant.price);
                return (!state.size || normalize(variant.size) === normalize(state.size))
                    && (!state.color || normalize(variant.color).includes(normalize(state.color)))
                    && (state.minPrice === undefined || price >= state.minPrice)
                    && (state.maxPrice === undefined || price <= state.maxPrice);
            });
            return requested.length > 0 && requested.every((variant) => Number(variant.stock) <= 0);
        }).map((product) => ({ id: product.id, name: product.name }));
    },

    async getPolicies() {
        const [tables] = await pool.execute("SHOW TABLES");
        const tableNames = tables.map((row) => Object.values(row)[0]);
        if (!tableNames.includes("policies")) return [];
        const [columns] = await pool.execute("SHOW COLUMNS FROM policies");
        const names = new Set(columns.map((column) => column.Field));
        if (!names.has("title") || !names.has("content")) return [];
        const where = names.has("is_active") ? "WHERE is_active = ?" : "";
        const [rows] = await pool.execute(`SELECT title, content FROM policies ${where} LIMIT 20`, where ? [1] : []);
        return rows;
    },
};

module.exports = ChatModel;
