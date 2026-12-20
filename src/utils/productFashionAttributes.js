const fs = require("node:fs/promises");
const path = require("node:path");

const FILE = path.join(
    __dirname,
    "..",
    "..",
    "data",
    "product-fashion-attributes.json"
);

async function readAll() {
    try {
        const value = JSON.parse(await fs.readFile(FILE, "utf8"));
        return value && typeof value === "object" && !Array.isArray(value) ? value : {};
    } catch (error) {
        if (error.code === "ENOENT") return {};
        throw error;
    }
}

async function writeAll(value) {
    const temporary = `${FILE}.tmp`;
    await fs.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    await fs.rename(temporary, FILE);
}

module.exports = {
    async getAll() { return readAll(); },
    async get(productId) {
        const all = await readAll();
        return all[String(productId)] || {};
    },
    async save(productId, attributes) {
        const all = await readAll();
        all[String(productId)] = attributes;
        await writeAll(all);
    },
    async remove(productId) {
        const all = await readAll();
        delete all[String(productId)];
        await writeAll(all);
    },
};
