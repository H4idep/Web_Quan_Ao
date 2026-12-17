const BASE_URL = (process.env.OLLAMA_BASE_URL || "http://localhost:11434").replace(/\/$/, "");
const MODEL = process.env.OLLAMA_MODEL || "qwen3:4b-instruct";
const TIMEOUT_MS = Math.min(Math.max(Number(process.env.OLLAMA_TIMEOUT_MS || 90000), 10000), 180000);

function extractAnswer(payload) {
    const raw = typeof payload?.message?.content === "string"
        ? payload.message.content
        : typeof payload?.response === "string"
            ? payload.response
            : "";

    // Qwen3 may include its private reasoning in <think> tags. Remove those
    // sections before checking whether a user-facing answer remains.
    return raw
        .replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, "")
        .replace(/<\|(?:im_start|im_end|endoftext)\|>/g, "")
        .trim();
}

async function chat(messages) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
        const response = await fetch(`${BASE_URL}/api/chat`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
                model: MODEL,
                messages,
                stream: false,
                keep_alive: "10m",
                think: false,
                options: { num_ctx: 3072, num_predict: 320, temperature: 0.4 },
            }),
        });
        if (!response.ok) {
            const detail = await response.text();
            const error = new Error(detail.includes("not found") ? "model_missing" : "ollama_error");
            error.status = response.status;
            throw error;
        }
        const payload = await response.json();
        // Ollama's thinking API keeps private reasoning in `thinking` and the
        // user-facing response in `content`. Never use `thinking` as a fallback.
        const answer = extractAnswer(payload);
        if (!answer) {
            console.error("Ollama returned no user-facing answer:", JSON.stringify({
                model: payload.model || MODEL,
                done: payload.done,
                doneReason: payload.done_reason,
                responseFields: Object.keys(payload || {}),
                contentLength: typeof payload?.message?.content === "string"
                    ? payload.message.content.length
                    : null,
                thinkingLength: typeof payload?.message?.thinking === "string"
                    ? payload.message.thinking.length
                    : typeof payload?.thinking === "string" ? payload.thinking.length : null,
            }));
            throw new Error(payload.done_reason === "length" ? "response_truncated" : "empty_response");
        }
        return answer;
    } catch (error) {
        if (error.name === "AbortError") throw new Error("timeout");
        if (error.cause?.code === "ECONNREFUSED" || error.cause?.code === "ECONNRESET"
            || error.cause?.code === "ENOTFOUND" || ["ECONNREFUSED", "ECONNRESET", "ENOTFOUND"].includes(error.code)) {
            throw new Error("unavailable");
        }
        throw error;
    } finally {
        clearTimeout(timeout);
    }
}

module.exports = { chat, extractAnswer };
