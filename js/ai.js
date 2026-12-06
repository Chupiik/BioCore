// Small OpenAI-compatible client for e-INFRA AI. Keys are supplied by the caller
// and are never written to storage, logs, or source code by this module.
import { t } from "./i18n.js?v=20261206o";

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

// --- reasoning effort ----------------------------------------------------------------------------
// Reasoning models behind OpenAI-compatible endpoints take an optional `reasoning_effort`. Only the
// three levels every reasoning model understands are offered, and an empty value means "send nothing",
// so a plain (non-reasoning) model keeps working exactly as before.
export const REASONING_EFFORTS = ["low", "medium", "high"];

/** A stored setting value, or "" when it is not a level this client will send. */
export const normaliseReasoningEffort = value => (REASONING_EFFORTS.includes(value) ? value : "");

/**
 * The JSON body of one chat completion. `reasoning_effort` is only added when the learner picked a
 * level: a wrong guess would otherwise make an unsupported model reject the whole request.
 */
export function completionBody(model, messages, effort) {
  const level = normaliseReasoningEffort(effort);
  return { model: String(model ?? "").trim(), messages, ...(level ? { reasoning_effort: level } : {}) };
}

export async function sendChat({ apiKey, baseUrl, model, messages, reasoningEffort, signal }) {
  const modelId = String(model ?? "").trim();
  if (!modelId) throw new Error(t("aiModelRequired"));
  const payload = await request("/chat/completions", {
    apiKey, baseUrl, method: "POST", body: completionBody(modelId, messages, reasoningEffort), signal,
  });
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new Error(t("aiErrorResponse"));
  return content;
}

// --- tailored practice questions ------------------------------------------------------------------
// Many open-weight models behind OpenAI-compatible endpoints reject strict `response_format` JSON
// schemas, so the JSON contract is stated in the prompt instead and the reply is parsed leniently.
const LANGUAGE_NAMES = { en: "English", cs: "Czech", sk: "Slovak" };

/** Parse the model's reply into 1-2 validated questions. Throws t("aiErrorResponse") if unusable. */
export function parseTailoredQuestions(content) {
  const text = String(content ?? "").replace(/```(?:json)?/gi, "").trim();
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error(t("aiErrorResponse"));
  let payload;
  try {
    // a model may wrap the object in prose, or answer with a bare array of questions
    payload = JSON.parse(text.startsWith("[") ? text.slice(text.indexOf("["), text.lastIndexOf("]") + 1) : text.slice(start, end + 1));
  } catch (error) {
    throw new Error(t("aiErrorResponse"));
  }
  const list = Array.isArray(payload?.questions) ? payload.questions : Array.isArray(payload) ? payload : [];
  const questions = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const prompt = String(item.prompt ?? "").trim();
    const explain = String(item.explain ?? "").trim();
    const options = (Array.isArray(item.options) ? item.options : [])
      .map(option => String(option ?? "").trim()).filter(Boolean);
    const correctIndex = Number(item.correctIndex);
    if (!prompt || !explain) continue;
    if (options.length < 2 || options.length > 4 || new Set(options).size !== options.length) continue;
    if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) continue;
    questions.push({
      topicTag: String(item.topicTag ?? "").trim() || prompt.split(/\s+/).slice(0, 3).join(" "),
      prompt,
      big: item.big == null ? null : String(item.big).trim() || null,
      options, correctIndex, explain,
    });
    if (questions.length === 2) break;
  }
  if (!questions.length) throw new Error(t("aiErrorResponse"));
  return questions;
}

export async function generateTailoredQuestions({
  apiKey, baseUrl, model, reasoningEffort, lang = "en", chatHistory = [], signal,
} = {}) {
  const modelId = String(model ?? "").trim();
  if (!modelId) throw new Error(t("aiModelRequired"));
  const language = LANGUAGE_NAMES[lang] ?? LANGUAGE_NAMES.en;
  const transcript = chatHistory
    .filter(message => message && (message.role === "user" || message.role === "assistant") && typeof message.content === "string")
    .slice(-8)
    .map(message => `${message.role.toUpperCase()}: ${message.content}`)
    .join("\n\n");
  const system = [
    "You write short multiple-choice practice questions for a university bioinformatics student.",
    `Write every prompt, option and explanation in ${language}.`,
    "Read the conversation below: the student's follow-up question shows exactly which concept they were unsure about.",
    "Write 1 or 2 questions that test that same concept with a new, concrete example (a short RNA sequence, codon or mutation where it fits).",
    "Curriculum rule: never ask the student to recall which amino acid an arbitrary sense codon codes for. Only AUG (methionine, the start codon) and the three stop codons UAA, UAG and UGA may be asked from memory. If a question depends on the meaning of another codon, state that meaning inside the prompt.",
    "Return ONLY valid raw JSON — no markdown fences, no comments, no text before or after. Use exactly this shape:",
    '{"questions":[{"topicTag":"short 2-3 word topic","prompt":"question text","big":"optional short sequence or codon, or null","options":["A","B","C","D"],"correctIndex":0,"explain":"why the correct option is right"}]}',
    "Give exactly 4 options with exactly one correct answer, make the distractors plausible misconceptions, and keep each explanation under 60 words.",
  ].join("\n");
  const payload = await request("/chat/completions", {
    apiKey, baseUrl, method: "POST", signal,
    body: completionBody(modelId, [
      { role: "system", content: system },
      { role: "user", content: `Conversation so far:\n\n${transcript || "(no messages)"}\n\nReturn the JSON now.` },
    ], reasoningEffort),
  });
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new Error(t("aiErrorResponse"));
  return parseTailoredQuestions(content);
}
