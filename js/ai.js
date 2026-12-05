// Small OpenAI-compatible client for e-INFRA AI. Keys are supplied by the caller
// and are never written to storage, logs, or source code by this module.
import { t } from "./i18n.js";

function httpError(status) {
  const key = status === 401 ? "aiError401" : status === 403 ? "aiError403" : status === 404 ? "aiError404" : status === 429 ? "aiError429" : "aiErrorHttp";
  return new Error(t(key, { status }));
}

async function request(path, { apiKey, baseUrl, method = "GET", body, signal } = {}) {
  const key = String(apiKey ?? "").trim();
  const base = String(baseUrl ?? "").trim().replace(/\/+$/, "");
  if (!key) throw new Error(t("aiKeyRequired"));
  if (!base) throw new Error(t("aiBaseRequired"));

  let response;
  try {
    response = await fetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${key}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    throw new Error(t("aiErrorNetwork"));
  }

  if (!response.ok) throw httpError(response.status);
  try {
    return await response.json();
  } catch (error) {
    throw new Error(t("aiErrorResponse"));
  }
}

export async function fetchModels(apiKey, baseUrl) {
  const payload = await request("/models", { apiKey, baseUrl });
  if (!Array.isArray(payload?.data)) throw new Error(t("aiErrorResponse"));
  return [...new Set(payload.data
    .map(model => typeof model?.id === "string" ? model.id.trim() : "")
    .filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
}

export async function sendChat({ apiKey, baseUrl, model, messages, signal }) {
  const modelId = String(model ?? "").trim();
  if (!modelId) throw new Error(t("aiModelRequired"));
  const payload = await request("/chat/completions", {
    apiKey, baseUrl, method: "POST", body: { model: modelId, messages }, signal,
  });
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new Error(t("aiErrorResponse"));
  return content;
}
