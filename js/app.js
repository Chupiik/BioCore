// ?v= on every local module import is a cache-busting tag shared by index.html and all js/*.js files:
// the browser must never mix a new entry file with a stale cached module. Bump it everywhere at once.
import * as store from "./store.js?v=20261206o";
import { fetchModels, generateTailoredQuestions, sendChat, REASONING_EFFORTS } from "./ai.js?v=20261206o";
import { t, setLang, getLang, LANGS, nameOf } from "./i18n.js?v=20261206o";
import {
  AMINO_UNITS, GENETIC_UNITS, BASES, CHEM, CODONS, GENETIC_CODE, START_CODON,
  aiQueueQuestion, buildAnkiRound, codonsOf, createGenerator, getPracticeTopics,
  prettyFormula, topicSrsPrefix,
} from "./questions.js?v=20261206o";
import { drawStructure } from "./structure.js?v=20261206o";
import { createSprint } from "./sprint.js?v=20261206o";
import {
  DEFAULT_WINDOW, WINDOW_SIZES, RNA_BASES as TR_BASES, analyze, createAlignment, defaultWindowStart,
  deleteColumn, editCount, fetchGeneSequence, insertColumn, sanitizeSequence, substituteColumn, windowSlice,
} from "./translator.js?v=20261206o";

const app = document.getElementById("app");
const XP_CORRECT = 10;
const XP_RETRY = 4;
const ROUND_SIZE = 10;
const XP_SPRINT = 2;            // per amino acid answered right at the first try
const NODE_OFFSETS = [0, 36, 60, 36, 0, -36, -60, -36];

let aas = [];
let byOne = {};             // one-letter code -> amino acid record (filled by init)
let view = "home";          // home | lesson | result | wheel | translate | sprint
let session = null;
let ui = null;              // handlers of the question on screen (used by the keyboard)
let cancelTutorChat = null; // aborts the AI request in flight (the lesson's, or a tool's)

// --- tiny DOM helper -------------------------------------------------------------------------------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
}

const ICONS = {
  flame: '<path fill="currentColor" d="M12 2c.8 3.2-1 4.8-2.4 6.6C8.2 10.4 8 12.3 9.4 14c-1.5-.3-2.6-1.6-2.7-3.2C4.9 12.6 4 14.7 5 17.4A7 7 0 0 0 19 16c0-3.6-2.6-5.6-3.8-7.8-.9 1-1.3 1.5-1.9 2.1.4-3-.5-5.6-1.3-8.3z"/>',
  bolt: '<path fill="currentColor" d="M13 2 4.5 13.5H11L10 22l9-12h-6.5z"/>',
  check: '<path fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="M5 12.5l4.5 4.5L19 7"/>',
  x: '<path fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" d="M6 6l12 12M18 6 6 18"/>',
  lock: '<path fill="currentColor" d="M7 10V8a5 5 0 0 1 10 0v2h1a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zm2 0h6V8a3 3 0 0 0-6 0z"/>',
  star: '<path fill="currentColor" d="M12 2.5l2.9 6.2 6.8.8-5 4.7 1.4 6.7-6.1-3.4-6.1 3.4 1.4-6.7-5-4.7 6.8-.8z"/>',
  sun: '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M12 4V2m0 20v-2M4 12H2m20 0h-2M6 6 4.6 4.6M19.4 19.4 18 18M6 18l-1.4 1.4M19.4 4.6 18 6"/><circle cx="12" cy="12" r="4" fill="currentColor"/>',
  moon: '<path fill="currentColor" d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/>',
  back: '<path fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" d="M15 4.5 7.5 12l7.5 7.5"/>',
  wheel: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="4.5" r="2.2" fill="currentColor"/><circle cx="19.5" cy="12" r="2.2" fill="currentColor"/><circle cx="12" cy="19.5" r="2.2" fill="currentColor"/><circle cx="4.5" cy="12" r="2.2" fill="currentColor"/><circle cx="12" cy="12" r="2.6" fill="currentColor"/>',
  dna: '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M8 3c0 6 8 6 8 12s-8 6-8 6M16 3c0 6-8 6-8 12s8 6 8 6"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M9.3 7.5h5.4M9.3 12h5.4M9.3 16.5h5.4"/>',
  ai: '<rect x="4" y="7" width="16" height="13" rx="4" fill="none" stroke="currentColor" stroke-width="2"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M12 3v4M8 12v2m8-2v2M9 17h6M2 11v4m20-4v4"/>',
  eyeOff: '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M3.5 3.5l17 17"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M10.6 6.2A10 10 0 0 1 12 6c5.2 0 9 6 9 6a17 17 0 0 1-3 3.5M6.3 7.9A17 17 0 0 0 3 12s3.8 6 9 6a9.4 9.4 0 0 0 4-.9"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  shuffle: '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M3 7h4l10 10h4M3 17h4L17 7h4M18 3l3 4-3 4M18 13l3 4-3 4"/>',
};
function icon(name, size = 18) {
  const span = document.createElement("span");
  span.className = "icon";
  span.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true">${ICONS[name]}</svg>`;
  return span;
}

// --- Markdown for the AI tutor -----------------------------------------------------------------------
// The tutor answers in Markdown (**bold**, `AUG`, "- " lists ...). The text is escaped *first*, so a
// model can never inject HTML or a script: the only tags below are the ones this code builds itself.
const escapeHtml = text => String(text ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// an underscore inside a word ("e_INFRA") must not turn into italics, a real "_word_" must
const wordUnderscore = (whole, offset, match) =>
  /[\w]/.test(whole[offset - 1] ?? " ") || /[\w]/.test(whole[offset + match.length] ?? " ");

function applyEmphasis(text, pattern, tag, guarded = false) {
  return text.replace(new RegExp(pattern, "g"), (match, inner, offset, whole) =>
    (guarded && wordUnderscore(whole, offset, match) ? match : `<${tag}>${inner}</${tag}>`));
}

// inline code first (it must survive bold/italic untouched), then bold, then italic
function inlineMarkdown(value) {
  const codes = [];
  let text = value.replace(/`([^`]+)`/g, (_, code) => {
    codes.push(`<code>${code}</code>`);
    return `\u0000C${codes.length - 1}\u0000`;
  });
  text = applyEmphasis(text, "\\*\\*([^*]+)\\*\\*", "strong");
  text = applyEmphasis(text, "__([^_]+)__", "strong");
  text = applyEmphasis(text, "\\*([^*]+)\\*", "em");
  text = applyEmphasis(text, "_([^_]+)_", "em", true);
  return text.replace(/\u0000C(\d+)\u0000/g, (_, i) => codes[Number(i)]);
}

/**
 * Markdown -> safe HTML: fenced code, inline code, bold/italic, headings, bullet and numbered lists,
 * paragraphs and line breaks. Exported so js/tests.js can check it without the app around it.
 */
export function renderMarkdown(md) {
  const blocks = [];
  // 1. escape everything, 2. lift fenced code out of the document so it is never parsed as Markdown
  let text = escapeHtml(md).replace(/```[^\n`]*\n?([\s\S]*?)```/g, (_, code) => {
    blocks.push(`<pre><code>${code.replace(/\n$/, "")}</code></pre>`);
    return `\u0000B${blocks.length - 1}\u0000`;
  });

  const out = [], paragraph = [];
  let list = null;
  const flushParagraph = () => {
    if (paragraph.length) out.push(`<p>${paragraph.join("<br>")}</p>`);
    paragraph.length = 0;
  };
  const closeList = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };

  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) { flushParagraph(); closeList(); continue; }
    if (/^\u0000B\d+\u0000$/.test(line)) { flushParagraph(); closeList(); out.push(line); continue; }
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (heading) { flushParagraph(); closeList(); out.push(`<h4>${inlineMarkdown(heading[1])}</h4>`); continue; }
    const bullet = line.match(/^[-*•+]\s+(.*)$/);
    if (bullet) {
      flushParagraph();
      if (list !== "ul") { closeList(); out.push("<ul>"); list = "ul"; }
      out.push(`<li>${inlineMarkdown(bullet[1])}</li>`);
      continue;
    }
    const numbered = line.match(/^\d+[.)]\s+(.*)$/);
    if (numbered) {
      flushParagraph();
      if (list !== "ol") { closeList(); out.push("<ol>"); list = "ol"; }
      out.push(`<li>${inlineMarkdown(numbered[1])}</li>`);
      continue;
    }
    closeList();
    paragraph.push(inlineMarkdown(line));
  }
  flushParagraph();
  closeList();
  return out.join("").replace(/\u0000B(\d+)\u0000/g, (_, i) => blocks[Number(i)]);
}

// --- helpers ---------------------------------------------------------------------------------------
const progressOf = () => ({ strength: l => store.strength(l), due: l => store.isDue(l) });
const isMuted = key => store.isQuestionMuted(key);
const makeGen = () => createGenerator({ aas, progress: progressOf(), muted: isMuted });
const tileOrder = () => [...aas].sort((a, b) => CHEM.indexOf(a.imgt_chemical) - CHEM.indexOf(b.imgt_chemical) || a.one.localeCompare(b.one));

// --- mixed practice (Anki SRS): topics, due counter, cards ---------------------------------------
const practiceTopics = () => getPracticeTopics(store.aiQuestions().length);

/** Topic ids the learner enabled; stored null means "every topic that exists right now". */
function enabledTopics() {
  const all = practiceTopics().map(topic => topic.id);
  const saved = store.get().srsTopics;
  if (!Array.isArray(saved)) return all;
  return all.filter(id => saved.includes(id));
}

/** How many scheduled items of the enabled topics are due (unseen items are not counted). */
function ankiDueCount(enabledIds) {
  const srs = store.get().srs ?? {};
  const prefixes = new Set(enabledIds.map(topicSrsPrefix));
  const now = Date.now();
  return Object.entries(srs)
    .filter(([key, entry]) => (entry?.dueAt ?? 0) <= now && [...prefixes].some(prefix => key.startsWith(prefix)))
    .length;
}

/** The current interval of an item in the learner's own units, for the badge in a mixed round. */
function intervalText(days) {
  const d = Number(days) || 0;
  if (d <= 0) return t("intervalSoon");
  if (d < 1) return t("intervalHours", { n: Math.max(1, Math.round(d * 24)) });
  if (d < 365) return t("intervalDays", { n: Math.round(d) });
  return t("intervalYears", { n: Math.round(d / 36.5) / 10 });
}

// --- modules -----------------------------------------------------------------------------------------
const activeModule = () => store.getModule();
const isGenetic = () => activeModule() === "genetic";
const unitsOf = () => (isGenetic() ? GENETIC_UNITS : AMINO_UNITS);

function stopTutorChat() {
  if (cancelTutorChat) cancelTutorChat();
  cancelTutorChat = null;
}

function switchModule(id) {
  if (activeModule() === id) return;
  stopTutorChat();
  store.setModule(id);
  session = null; ui = null; view = "home";
  render();
}

const unlocked = (unit, i) => i === 0 || store.lessonDone(unit.lessons[i - 1].id);
function nextLesson() {
  const units = unitsOf();
  for (const unit of units) for (let i = 0; i < unit.lessons.length; i++)
    if (!store.lessonDone(unit.lessons[i].id) && unlocked(unit, i)) return unit.lessons[i];
  return units[0].lessons[0];
}

// Spaced repetition keys: the one-letter amino acid code, or the three-letter codon in the other module.
function reviewPool() {
  if (isGenetic()) {
    const due = CODONS.filter(c => store.isDue(c));
    const pool = due.slice();
    if (pool.length < 4) {
      const weakest = CODONS.filter(c => store.seen(c) && !pool.includes(c))
        .sort((a, b) => store.strength(a) - store.strength(b));
      pool.push(...weakest.slice(0, 4 - pool.length));
    }
    return { pool, due: due.length, any: CODONS.some(c => store.seen(c)) };
  }
  const due = aas.filter(a => store.isDue(a.one));
  const pool = due.slice();
  if (pool.length < 4) {
    const weakest = aas.filter(a => store.seen(a.one) && !pool.includes(a))
      .sort((a, b) => store.strength(a.one) - store.strength(b.one));
    pool.push(...weakest.slice(0, 4 - pool.length));
  }
  return { pool, due: due.length, any: aas.some(a => store.seen(a.one)) };
}
const pips = s => h("span", { class: "pips" }, [1, 2, 3, 4, 5].map(i => h("i", { class: i <= s ? "on" : "" })));

function applyTheme() { document.documentElement.dataset.theme = store.get().theme; }

// --- shared pieces -----------------------------------------------------------------------------------
function chip(iconName, value, text) {
  return h("span", { class: `chip ${iconName}` }, icon(iconName, 16), h("b", {}, String(value)), text ? h("span", { class: "muted" }, text) : null);
}

function langSwitch() {
  return h("div", { class: "seg", role: "group", "aria-label": "Language" },
    LANGS.map(l => h("button", {
      // a chat remembers the language it was opened in, so a language switch rebuilds the tool panels
      class: l === getLang() ? "on" : "", onclick: () => { setLang(l); store.set("lang", l); resetToolChats(); render(); },
    }, l === "cs" ? "CZ" : l.toUpperCase())));
}

function themeButton() {
  return h("button", {
    class: "icon-btn", "aria-label": "Theme",
    onclick: () => { store.set("theme", store.get().theme === "dark" ? "light" : "dark"); applyTheme(); render(); },
  }, icon(store.get().theme === "dark" ? "sun" : "moon", 20));
}

function syncAiButtons() {
  document.querySelectorAll(".ai-settings-btn").forEach(button =>
    button.classList.toggle("configured", Boolean(store.get().aiKey)));
}

// A tutor chat has its own reasoning-effort control. When the settings sheet changes the same setting,
// every chat that is still on screen follows it, so no select can show a level that is not being sent.
function syncReasoningSelects() {
  const effort = store.get().aiReasoningEffort;
  document.querySelectorAll("select.ai-reasoning").forEach(select => { select.value = effort; });
}

function aiSettingsButton() {
  return h("button", {
    class: `icon-btn ai-settings-btn${store.get().aiKey ? " configured" : ""}`,
    "aria-label": t("aiSettings"), title: t("aiSettings"), onclick: openAiSettings,
  }, icon("ai", 20), h("i", { class: "ai-dot", "aria-hidden": "true" }));
}

// The reasoning-effort control appears twice — in the settings sheet and again in the tutor chat, where it
// can be changed mid-conversation — so both build their options, labels and descriptions from one list.
const effortSuffix = value => (value ? value[0].toUpperCase() + value.slice(1) : "Default");
const effortLabel = value => t(`aiReasoning${effortSuffix(value)}`);
const effortDescKey = value => `aiReasoning${effortSuffix(value)}Desc`;
const effortOptions = selected => ["", ...REASONING_EFFORTS].map(value =>
  h("option", { value, selected: value === selected }, effortLabel(value)));

// `afterClose` lets a caller react to the sheet closing: the tool pages show the tutor chat only once a
// key exists, so they re-render themselves and let the panel appear.
function openAiSettings(afterClose = null) {
  const previousFocus = document.activeElement;
  const config = { ...store.get() };
  let overlay;
  const close = () => {
    overlay.remove();
    document.removeEventListener("keydown", onEsc);
    if (previousFocus?.isConnected) previousFocus.focus();
    if (afterClose) afterClose();
  };
  const onEsc = e => { if (e.key === "Escape") { e.preventDefault(); close(); } };
  const field = (id, label, control, note) => h("div", { class: "ai-field" },
    h("label", { for: id }, label), control, note ?? null);
  const status = h("p", { class: "ai-status muted", role: "status", "aria-live": "polite" });
  const setStatus = (text, error = false) => {
    status.textContent = text;
    status.classList.toggle("error", error);
  };

  const keyInput = h("input", {
    id: "ai-key", class: "ai-control", type: "password", value: config.aiKey,
    autocomplete: "off", autocapitalize: "off", spellcheck: "false",
    oninput: () => { store.set("aiKey", keyInput.value.trim()); syncAiButtons(); syncAdaptive(); },
  });
  const visibilityButton = h("button", {
    class: "btn ai-small", type: "button", onclick: () => {
      const show = keyInput.type === "password";
      keyInput.type = show ? "text" : "password";
      visibilityButton.textContent = t(show ? "aiHideKey" : "aiShowKey");
    },
  }, t("aiShowKey"));
  const clearButton = h("button", {
    class: "btn ai-small", type: "button", onclick: () => {
      keyInput.value = "";
      store.set("aiKey", "");
      syncAiButtons();
      syncAdaptive();
      keyInput.focus();
    },
  }, t("aiClearKey"));

  const manualModel = h("input", {
    id: "ai-model-manual", class: "ai-control", type: "text", value: config.aiModel,
    placeholder: t("aiManualModelPlaceholder"), autocomplete: "off", spellcheck: "false",
    oninput: () => store.set("aiModel", manualModel.value.trim()),
  });
  const modelSelect = h("select", {
    id: "ai-model", class: "ai-control", disabled: true,
    onchange: () => {
      store.set("aiModel", modelSelect.value);
      manualModel.value = modelSelect.value;
    },
  }, h("option", { value: config.aiModel }, config.aiModel || t("aiLoadModels")));
  const loadModelsButton = h("button", { class: "btn ai-small", type: "button", onclick: loadModels }, t("aiLoadModels"));

  async function loadModels() {
    const key = keyInput.value.trim(), baseUrl = endpointInput.value.trim();
    store.set("aiKey", key);
    store.set("aiBaseUrl", baseUrl);
    syncAiButtons();
    syncAdaptive();
    if (!key) { setStatus(t("aiKeyRequired"), true); keyInput.focus(); return; }
    if (!baseUrl) { setStatus(t("aiBaseRequired"), true); endpointInput.focus(); return; }
    loadModelsButton.disabled = true;
    loadModelsButton.textContent = t("aiLoadingModels");
    setStatus("");
    try {
      const models = await fetchModels(key, baseUrl);
      const selected = store.get().aiModel || models[0] || "";
      const choices = [...models];
      if (selected && !choices.includes(selected)) choices.unshift(selected);
      modelSelect.replaceChildren(...choices.map(id => h("option", { value: id, selected: id === selected }, id)));
      modelSelect.disabled = !choices.length;
      manualModel.value = selected;
      store.set("aiModel", selected);
      setStatus(models.length ? t("aiModelCount", { n: models.length }) : t("aiNoModels"));
    } catch (error) {
      setStatus(error.message, true);
    } finally {
      loadModelsButton.disabled = false;
      loadModelsButton.textContent = t("aiLoadModels");
    }
  }

  const styleDescription = h("p", { class: "ai-note muted" });
  const styleSelect = h("select", {
    id: "ai-style", class: "ai-control",
    onchange: () => {
      store.set("aiStyle", styleSelect.value);
      const suffix = styleSelect.value[0].toUpperCase() + styleSelect.value.slice(1);
      styleDescription.textContent = t(`aiStyle${suffix}Desc`);
    },
  }, ["concise", "detailed", "socratic"].map(style => {
    const suffix = style[0].toUpperCase() + style.slice(1);
    return h("option", { value: style, selected: config.aiStyle === style }, t(`aiStyle${suffix}`));
  }));
  styleDescription.textContent = t(`aiStyle${config.aiStyle[0].toUpperCase() + config.aiStyle.slice(1)}Desc`);
  const reasoningDescription = h("p", { class: "ai-note muted" });
  const reasoningSelect = h("select", {
    id: "ai-reasoning", class: "ai-control",
    onchange: () => {
      store.set("aiReasoningEffort", reasoningSelect.value);
      reasoningDescription.textContent = t(effortDescKey(reasoningSelect.value));
      syncReasoningSelects();
    },
  }, effortOptions(config.aiReasoningEffort));
  reasoningDescription.textContent = t(effortDescKey(config.aiReasoningEffort));
  const customPrompt = h("textarea", {
    id: "ai-custom", class: "ai-control", rows: "3", placeholder: t("aiCustomPromptPlaceholder"),
    oninput: () => store.set("aiCustomPrompt", customPrompt.value),
  });
  customPrompt.value = config.aiCustomPrompt;
  const endpointInput = h("input", {
    id: "ai-endpoint", class: "ai-control", type: "url", value: config.aiBaseUrl,
    autocomplete: "off", spellcheck: "false",
    oninput: () => store.set("aiBaseUrl", endpointInput.value),
  });

  // Opt-in: the feature only runs with a key (and a model), so it is disabled until a key is entered.
  const adaptiveToggle = h("input", {
    id: "ai-adaptive", class: "ai-checkbox", type: "checkbox",
    onchange: () => store.set("aiAdaptiveQueue", adaptiveToggle.checked),
  });
  adaptiveToggle.checked = Boolean(config.aiAdaptiveQueue);
  const adaptiveNote = h("p", { class: "ai-note muted" });
  function syncAdaptive() {
    const hasKey = Boolean(store.get().aiKey);
    adaptiveToggle.disabled = !hasKey;
    adaptiveNote.textContent = hasKey ? t("aiAdaptiveQueueHint") : t("aiAdaptiveQueueNeedsKey");
  }
  syncAdaptive();

  overlay = h("div", { class: "overlay", onclick: e => { if (e.target === overlay) close(); } },
    h("div", { class: "sheet ai-sheet", role: "dialog", "aria-modal": "true", "aria-labelledby": "ai-settings-title" },
      h("button", { class: "icon-btn close", type: "button", "aria-label": t("close"), onclick: close }, icon("x", 20)),
      h("div", { class: "sheet-head" }, h("div", {},
        h("h2", { id: "ai-settings-title" }, t("aiSettings")), h("p", { class: "muted" }, t("aiSettingsIntro")))),
      h("div", { class: "ai-form" },
        field("ai-key", t("aiApiKey"), h("div", { class: "ai-input-row" }, keyInput, visibilityButton, clearButton),
          h("p", { class: "ai-note muted" }, t("aiLocalOnly"))),
        field("ai-model", t("aiModel"), h("div", { class: "ai-input-row" }, loadModelsButton, modelSelect), status),
        field("ai-model-manual", t("aiManualModel"), manualModel),
        field("ai-reasoning", t("aiReasoningEffort"), reasoningSelect,
          h("div", { class: "ai-notes" }, reasoningDescription,
            h("p", { class: "ai-note muted" }, t("aiReasoningHint")))),
        field("ai-style", t("aiStyle"), styleSelect, styleDescription),
        field("ai-custom", t("aiCustomPrompt"), customPrompt),
        h("div", { class: "ai-field" },
          h("label", { class: "ai-toggle", for: "ai-adaptive" }, adaptiveToggle, h("span", {}, t("aiAdaptiveQueue"))),
          adaptiveNote),
        field("ai-endpoint", t("aiBaseUrl"), endpointInput))));
  document.addEventListener("keydown", onEsc);
  document.body.append(overlay);
  keyInput.focus();
}

function moduleSwitch() {
  return h("div", { class: "seg mods", role: "tablist", "aria-label": t("modules") },
    [["amino", "mod_amino"], ["genetic", "mod_genetic"]].map(([id, key]) => h("button", {
      class: activeModule() === id ? "on" : "", role: "tab", "aria-selected": activeModule() === id ? "true" : "false",
      onclick: () => switchModule(id),
    }, t(key))));
}

function header() {
  return h("header", { class: "top" },
    h("div", { class: "brand" }, h("span", { class: "logo" }, "B"), h("div", {}, h("b", {}, "BioCore"), h("span", { class: "muted" }, t("tagline")))),
    h("div", { class: "chips" },
      chip("flame", store.currentStreak(), t("days")), chip("bolt", store.get().xp, t("xp")),
      h("span", { class: "chip" }, `${t("level")} ${store.level()}`)),
    h("div", { class: "tools" }, moduleSwitch(), langSwitch(), themeButton(), aiSettingsButton()));
}

function backHome() { stopTutorChat(); closeTranslatePopover(); view = "home"; render(); }

// header for the standalone tool views (codon wheel, translate & mutate)
function toolHeader(titleKey, subtitleKey) {
  return h("header", { class: "top" },
    h("div", { class: "toolbar" },
      h("button", { class: "icon-btn", "aria-label": t("back"), onclick: backHome }, icon("back", 20)),
      h("div", {}, h("b", {}, t(titleKey)), h("span", { class: "muted" }, t(subtitleKey)))),
    h("div", { class: "tools" }, langSwitch(), themeButton(), aiSettingsButton()));
}

// --- home ----------------------------------------------------------------------------------------------
function goalCard() {
  const goal = store.get().goal, today = store.todayXp();
  const frac = Math.min(1, today / goal), C = 2 * Math.PI * 34;
  const ring = h("div", { class: "ring" });
  ring.innerHTML = `<svg viewBox="0 0 80 80" width="84" height="84"><circle cx="40" cy="40" r="34" class="track"/>
    <circle cx="40" cy="40" r="34" class="fill" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - frac)}" transform="rotate(-90 40 40)"/></svg>`;
  ring.append(h("b", {}, `${Math.min(today, goal)}`));
  const { pool, due, any } = reviewPool();
  const lesson = nextLesson();
  return h("section", { class: "card goal" },
    ring,
    h("div", { class: "goal-text" },
      h("h2", {}, today >= goal ? t("goalDone") : t("goal")),
      h("p", { class: "muted" }, `${today} / ${goal} ${t("xp")}`)),
    h("div", { class: "goal-actions" },
      h("button", { class: "btn primary", onclick: () => startSession(lesson) }, `${t("cont")} · ${t(lesson.title)}`),
      h("button", { class: "btn", disabled: !any, onclick: () => startSession({ id: "review", title: "review", plan: isGenetic() ? "codonreview" : "review", pool }) },
        any ? (due ? `${t("review")} · ${due}` : t("review")) : t("reviewNone"))));
}

function collection() {
  const tiles = tileOrder().map(a => {
    const s = store.strength(a.one);
    return h("button", {
      class: `tile${s === 0 ? " dim" : ""}`, style: `--c: var(--c-${a.imgt_chemical})`, onclick: () => openCard(a),
      "aria-label": `${nameOf(a)} (${a.three}, ${a.one})`,
    }, store.isDue(a.one) ? h("i", { class: "due" }) : null, h("span", { class: "tl-one" }, a.one), h("span", { class: "tl-three" }, a.three), pips(s));
  });
  const legend = CHEM.map(c => h("span", { class: "key", style: `--c: var(--c-${c})` }, h("i"), t("chem_" + c)));
  return h("section", { class: "block" },
    h("h2", {}, t("collection")), h("p", { class: "muted" }, t("collectionHint")),
    h("div", { class: "tiles" }, tiles), h("div", { class: "legend" }, legend));
}

function lessonNode(unit, lesson, i) {
  const open = unlocked(unit, i), done = store.lessonDone(lesson.id), stars = store.lessonStars(lesson.id);
  const isNext = !done && open && nextLesson().id === lesson.id;
  return h("button", {
    class: `node ${done ? "done" : open ? "open" : "locked"}${isNext ? " next" : ""}`, style: `--off:${NODE_OFFSETS[i % NODE_OFFSETS.length]}px`,
    disabled: !open, title: open ? t(lesson.title) : t("locked"), onclick: () => startSession(lesson),
  }, h("span", { class: "circle" }, done ? icon("check", 26) : open ? String(i + 1) : icon("lock", 22)),
  h("span", { class: "nlabel" }, t(lesson.title)),
  done ? h("span", { class: "stars" }, [1, 2, 3].map(n => h("span", { class: n <= stars ? "on" : "" }, icon("star", 13)))) : null);
}

function path() {
  return h("section", { class: "block" }, h("h2", {}, t("path")),
    unitsOf().map((unit, n) => {
      const doneCount = unit.lessons.filter(l => store.lessonDone(l.id)).length;
      return h("div", { class: "unit" },
        h("div", { class: "unit-head" }, h("span", { class: "unit-n" }, String(n + 1)),
          h("div", {}, h("b", {}, t(unit.id)), h("p", { class: "muted" }, t(unit.id + "d"))),
          h("span", { class: "unit-count" }, `${doneCount}/${unit.lessons.length}`)),
        h("div", { class: "nodes" }, unit.lessons.map((l, i) => lessonNode(unit, l, i))));
    }));
}

// entry points to the interactive tools of the active module
function toolsBlock() {
  const card = (iconName, titleKey, descKey, onClick) => h("button", { class: "toolcard", onclick: onClick },
    h("span", { class: "toolcard-icon" }, icon(iconName, 22)),
    h("div", {}, h("b", {}, t(titleKey)), h("span", { class: "muted" }, t(descKey))));
  return h("section", { class: "block" }, h("h2", {}, t("tools")),
    h("div", { class: "toolcards" }, isGenetic()
      ? [card("wheel", "tool_wheel", "tool_wheel_d", openWheel), card("dna", "tool_translate", "tool_translate_d", openTranslate)]
      : card("bolt", "tool_sprint", "tool_sprint_d", openSprint)));
}

// --- tailored practice queue (opt-in) ----------------------------------------------------------
// The AI saves plain data; questions.js turns it into the shape the renderer already knows, with the
// stable keys a mixed round and "do not ask again" need.
function startAiQueue(items) {
  const questions = items.map(aiQueueQuestion).filter(q => !store.isQuestionMuted(q.muteKey));
  if (!questions.length) return;
  startSession({ id: "ai-queue", title: "aiQueueTitle", plan: "aiqueue", questions });
}

function aiQueueBlock() {
  const queue = store.aiQuestions();
  if (!queue.length) return null;
  const row = item => h("div", { class: "queue-item" },
    h("div", { class: "queue-text" },
      h("b", { class: "queue-tag" }, item.topicTag),
      h("p", {}, item.prompt),
      item.big ? h("span", { class: "queue-big" }, item.big) : null),
    h("div", { class: "queue-actions" },
      h("button", { class: "btn ai-small", type: "button", onclick: () => startAiQueue([item]) }, t("aiQueuePractise")),
      h("button", {
        class: "link queue-skip", type: "button", title: t("aiQueueSkipHint"),
        onclick: () => { store.removeAiQuestion(item.id); render(); },
      }, t("aiQueueSkip"))));
  return h("section", { class: "block ai-queue" },
    h("div", { class: "queue-head" },
      h("div", {}, h("h2", {}, t("aiQueueTitle")), h("p", { class: "muted" }, t("aiQueueHint", { n: queue.length }))),
      h("button", {
        class: "btn ai-small", type: "button",
        onclick: () => { if (confirm(t("aiQueueClearConfirm"))) { store.clearAiQueue(); render(); } },
      }, t("aiQueueClear"))),
    // newest first, so the question from the latest chat is the one on top
    h("div", { class: "queue-list" }, queue.slice().reverse().map(row)),
    h("button", { class: "btn primary", type: "button", onclick: () => startAiQueue(queue) }, t("aiQueuePractiseAll")));
}

// --- mixed practice (Anki SRS): home card and Practice Menu -------------------------------------
function startAnki() {
  if (!enabledTopics().length) return;
  startSession({ id: "anki", title: "ankiTitle", plan: "anki" });
}

function ankiBlock() {
  const topics = practiceTopics();
  const enabled = enabledTopics();
  const due = ankiDueCount(enabled);
  return h("section", { class: "card anki" },
    h("span", { class: "anki-icon" }, icon("shuffle", 22)),
    h("div", { class: "anki-text" },
      h("h2", {}, t("ankiTitle")),
      h("p", { class: "muted" }, t("ankiHint", { due, n: enabled.length }))),
    h("div", { class: "anki-actions" },
      h("button", {
        class: "btn primary", type: "button", disabled: !topics.length || !enabled.length, onclick: startAnki,
      }, t("startPractice")),
      h("button", { class: "btn", type: "button", onclick: openPracticeMenu }, t("ankiTopics"))));
}

// Turns the stored list of enabled topics into a checkbox list; every click is saved immediately.
function openPracticeMenu() {
  const topics = practiceTopics();
  const enabled = new Set(enabledTopics());
  const previousFocus = document.activeElement;
  let overlay;
  const close = (rerender = true) => {
    overlay.remove();
    document.removeEventListener("keydown", onEsc);
    if (previousFocus?.isConnected) previousFocus.focus();
    if (rerender) render();
  };
  const onEsc = e => { if (e.key === "Escape") { e.preventDefault(); close(); } };

  const persist = () => store.set("srsTopics", topics.filter(topic => enabled.has(topic.id)).map(topic => topic.id));
  const startButton = h("button", {
    class: "btn primary big", type: "button", disabled: enabled.size === 0,
    onclick: () => { close(false); startAnki(); },
  }, t("startPractice"));

  const rows = [];
  const topicRow = topic => {
    const id = `topic-${topic.id.replace(/[^a-z0-9-]/gi, "-")}`;
    const box = h("input", {
      class: "ai-checkbox", type: "checkbox", id,
      onchange: () => {
        box.checked ? enabled.add(topic.id) : enabled.delete(topic.id);
        persist();
        startButton.disabled = enabled.size === 0;
      },
    });
    box.checked = enabled.has(topic.id);
    rows.push({ box, topic });
    return h("label", { class: "practice-topic", for: id }, box,
      h("span", { class: "practice-name" }, t(topic.label)),
      topic.count ? h("span", { class: "practice-count muted" }, String(topic.count)) : null);
  };

  const group = (titleKey, list) => (list.length
    ? h("div", { class: "practice-group" }, h("h3", {}, titleKey), list.map(topicRow))
    : null);

  const setAll = on => () => {
    enabled.clear();
    if (on) topics.forEach(topic => enabled.add(topic.id));
    rows.forEach(({ box }) => { box.checked = on; });
    persist();
    startButton.disabled = enabled.size === 0;
  };

  const muted = store.get().mutedQuestions ?? [];
  const restore = muted.length
    ? h("button", {
      class: "link practice-restore", type: "button",
      onclick: () => { if (confirm(t("restoreMutedConfirm"))) { store.clearMutedQuestions(); close(); } },
    }, t("restoreMuted", { n: muted.length }))
    : null;

  overlay = h("div", { class: "overlay", onclick: e => { if (e.target === overlay) close(); } },
    h("div", { class: "sheet practice-sheet", role: "dialog", "aria-modal": "true", "aria-labelledby": "practice-title" },
      h("button", { class: "icon-btn close", type: "button", "aria-label": t("close"), onclick: () => close() }, icon("x", 20)),
      h("div", { class: "sheet-head" }, h("div", {},
        h("h2", { id: "practice-title" }, t("ankiMenuTitle")), h("p", { class: "muted" }, t("ankiMenuIntro")))),
      h("div", { class: "practice-bulk" },
        h("button", { class: "btn ai-small", type: "button", onclick: setAll(true) }, t("selectAll")),
        h("button", { class: "btn ai-small", type: "button", onclick: setAll(false) }, t("deselectAll"))),
      h("div", { class: "practice-groups" },
        group(t("mod_amino"), topics.filter(topic => topic.group === "amino")),
        group(t("mod_genetic"), topics.filter(topic => topic.group === "genetic")),
        group(t("ankiGroupAi"), topics.filter(topic => topic.group === "ai"))),
      h("div", { class: "practice-foot" }, restore, startButton)));
  document.addEventListener("keydown", onEsc);
  document.body.append(overlay);
  startButton.focus();
}

function renderHome() {
  window.scrollTo(0, 0);
  const muted = store.get().mutedQuestions ?? [];
  app.replaceChildren(h("div", { class: "page" }, header(), goalCard(), ankiBlock(), aiQueueBlock(),
    toolsBlock(), isGenetic() ? null : collection(), path(),
    h("footer", { class: "foot" }, h("p", { class: "muted" }, t(isGenetic() ? "sourcesGenetic" : "sources")),
      h("div", { class: "foot-links" },
        h("button", { class: "link", onclick: () => { if (confirm(t("resetConfirm"))) { store.reset(); render(); } } }, t("reset")),
        muted.length
          ? h("button", {
            class: "link", onclick: () => { if (confirm(t("restoreMutedConfirm"))) { store.clearMutedQuestions(); render(); } },
          }, t("restoreMuted", { n: muted.length }))
          : null))));
}

// --- amino acid card ---------------------------------------------------------------------------------------
function openCard(a) {
  const close = () => { overlay.remove(); document.removeEventListener("keydown", onEsc); };
  const onEsc = e => { if (e.key === "Escape") close(); };
  const row = (k, v) => h("div", { class: "kv" }, h("span", { class: "muted" }, t(k)), h("b", {}, v));
  const pka = a.side_chain_pka;
  const host = h("div", { class: "structure-host" });
  const others = ["en", "cs", "sk"].filter(l => l !== getLang()).map(l => (l === "en" ? a.name : l === "cs" ? a.name_cs : a.name_sk));
  const overlay = h("div", { class: "overlay", onclick: e => { if (e.target === overlay) close(); } },
    h("div", { class: "sheet", role: "dialog", "aria-modal": "true", style: `--c: var(--c-${a.imgt_chemical})` },
      h("button", { class: "icon-btn close", "aria-label": t("close"), onclick: close }, icon("x", 20)),
      h("div", { class: "sheet-head" }, h("span", { class: "badge" }, a.one),
        h("div", {}, h("h2", {}, nameOf(a)), h("p", { class: "muted" }, `${a.three} · ${others.join(" · ")}`))),
      host,
      h("div", { class: "kvs" },
        row("cardFormula", prettyFormula(a.formula)), row("cardMass", `${a.mass.toFixed(2)} g/mol`),
        row("cardKd", String(a.kyte_doolittle).replace("-", "−")), row("cardChem", t("chem_" + a.imgt_chemical)),
        row("cardHydro", t("hydro_" + a.imgt_hydropathy)), row("cardCharge", t("charge_" + a.imgt_charge)),
        row("cardPka", pka ? String(pka.value) : t("cardNone")), row("cardNutrition", t("nutrition_" + a.nutrition))),
      h("div", { class: "kv" }, h("span", { class: "muted" }, t("cardStrength")), pips(store.strength(a.one))),
      h("a", { class: "pubchem", href: `https://pubchem.ncbi.nlm.nih.gov/compound/${a.pubchem_cid}`, target: "_blank", rel: "noopener" }, "PubChem CID " + a.pubchem_cid)));
  document.addEventListener("keydown", onEsc);
  document.body.append(overlay);
  drawStructure(host, a.smiles);
}

// --- lesson ----------------------------------------------------------------------------------------------------
function startSession(lesson) {
  stopTutorChat();
  // a lesson builds its questions from the generator, a mixed round mixes every enabled topic, and the
  // tailored-practice queue hands them in ready-made
  const questions = Array.isArray(lesson.questions)
    ? lesson.questions
    : lesson.plan === "anki"
      ? buildAnkiRound({
        aas, progress: progressOf(), enabledTopicIds: enabledTopics(), aiQueue: store.aiQuestions(),
        srsState: store.get().srs, muted: isMuted, n: ROUND_SIZE,
      })
      : makeGen().buildRound(lesson, ROUND_SIZE);
  // every question of the round may have been hidden: there is nothing to practise, so stay home
  if (!questions.length) { session = null; ui = null; view = "home"; render(); return; }
  session = { lesson, queue: questions, total: questions.length, done: 0, firstTotal: 0, firstCorrect: 0, xp: 0 };
  view = "lesson";
  render();
}

function quit() {
  if (!confirm(t("quitConfirm"))) return;
  stopTutorChat();
  session = null; ui = null; view = "home"; render();
}

function recordResult(q, correct, wrongIds = new Set()) {
  // q.keys are the spaced-repetition keys: one-letter codes for amino acids, codons in the genetic module
  const keys = q.keys ?? q.aas ?? [];
  if (!q.retry) {
    session.firstTotal += 1;
    if (correct) session.firstCorrect += 1;
  }
  // A mixed round has its own scheduler: XP comes from the 4-button rating and the old per-letter
  // strength would only fight with the SM-2 intervals, so it is left alone there.
  if (session.lesson.plan === "anki") return;
  if (!q.retry) {
    if (q.type === "match") keys.forEach(id => store.recordAnswer([id], !wrongIds.has(id)));
    else store.recordAnswer(keys, correct);
  }
  if (correct) {
    const gain = q.retry ? XP_RETRY : XP_CORRECT;
    session.xp += gain;
    store.addXp(gain);
  }
}

// --- tutor prompts ---------------------------------------------------------------------------------
// The lesson chat and the chats inside the interactive tools share the language, the style and the
// custom instructions; what changes is the material the tutor is allowed to rely on. Every prompt is
// rebuilt for each request, so a setting changed mid-conversation applies to the next answer.
const TUTOR_LANGUAGES = { en: "English", cs: "Czech", sk: "Slovak" };
const TUTOR_STYLES = {
  concise: "Give short, punchy explanations in 2-3 sentences unless the student explicitly asks for more detail.",
  detailed: "Give thorough biochemical or genomic breakdowns, connecting mechanisms and relevant details.",
  socratic: "Guide the student's reasoning with follow-up hints and questions rather than only stating conclusions.",
};
const tutorLanguage = () => TUTOR_LANGUAGES[getLang()] ?? TUTOR_LANGUAGES.en;
const tutorStyle = () => TUTOR_STYLES[store.get().aiStyle] ?? TUTOR_STYLES.concise;
const tutorCustom = () => {
  const custom = String(store.get().aiCustomPrompt ?? "").trim();
  return custom ? `Additional user instructions: ${custom}` : "";
};

function tutorSystemPrompt() {
  return [
    "You are a bioinformatics tutor helping a university student prepare for Master's state examinations.",
    `Reply entirely in ${tutorLanguage()}. ${tutorStyle()}`,
    "Use the official answer and reference explanation as ground truth and never contradict them.",
    "Format cleanly with short paragraphs and occasional lists only when useful. Avoid filler and repeated praise.",
    tutorCustom(),
    "Give personalized feedback on the initial answer, then respond to follow-up questions using the full conversation.",
  ].filter(Boolean).join("\n");
}

// What the learner can do in each interactive tool, so the tutor can take a lost student by the hand.
// The guides are English because they are instructions to the model; the answer follows the UI language.
export const TOOL_GUIDES = {
  tool_wheel: [
    "The screen is the codon wheel: three concentric rings of bases (U, C, A, G) with a readout in the middle.",
    "Clicking a base in a ring sets that position of the codon; the buttons under the wheel list the 20 amino acids, and clicking one shows every codon of that amino acid, which can be clicked to load it into the rings.",
    "The learner is building intuition for the code here, so explain its patterns: which position varies, how many codons an amino acid has, why several codons can share one amino acid.",
  ].join(" "),
  tool_translate: [
    "The screen is the Translate & mutate tool: a real human mRNA loaded from Ensembl by gene symbol (or a FASTA the learner pasted or uploaded), drawn as a wild-type reference track stacked above a mutated track with one column per base.",
    "Clicking any nucleotide opens a menu that substitutes that base, inserts a base before or after it, or deletes it; the +1/+2/+3 pills change the reading frame, the arrow buttons and the length selector move the visible window, Undo steps back one edit and Reset to wild type removes every edit.",
    "A banner above the grid names the consequence (wild type, silent, missense, nonsense with the codon number, frameshift, in-frame indel) and the two peptide strips show where the chains part company.",
  ].join(" "),
};

/**
 * The system prompt of a tool chat: the tutor's rules and what the student can do in the tool, then the
 * live snapshot of the screen. The snapshot is appended again on every request (see createTutorChat).
 * Exported so js/tests.js can check that a changed screen really reaches the model.
 */
export function toolTutorSystemPrompt(toolKey, guide, context) {
  return [
    "You are a bioinformatics tutor sitting next to a university student who is preparing for Master's state examinations and is working in an interactive tool right now.",
    `Reply entirely in ${tutorLanguage()}. ${tutorStyle()}`,
    `The student is using the "${t(toolKey)}" tool. ${guide}`,
    "Below is a live snapshot of the student's screen. It is rebuilt for every message, so it always describes what is on screen at this moment: when it differs from what you saw before, answer from the new state and say briefly what changed.",
    "Ground every explanation in that snapshot: name the codon, base, position, codon number and consequence that are actually on screen instead of talking in general terms.",
    "If the student seems lost or asks how to use the tool, describe their state in one short sentence and then give the single next click that helps.",
    "Never invent a base, position or number that the snapshot does not contain; if something is not visible, say so and tell the student how to reach it.",
    "Format cleanly with short paragraphs and occasional lists only when useful. Avoid filler and repeated praise.",
    tutorCustom(),
    "",
    "--- Live snapshot of the student's screen (rebuilt with every message) ---",
    context,
  ].join("\n");
}

function tutorQuestionContext(q, submittedAnswer, correct) {
  const options = q.options?.map((option, i) => `${i + 1}. ${option.label}`).join("\n");
  const official = q.correctLabel ?? q.pairs?.map(pair => `${pair.left} → ${pair.right}`).join("\n") ?? "";
  return [
    `Question prompt: ${q.prompt}`,
    `Question stimulus: ${q.big || q.kind}`,
    `Question type/kind: ${q.type} / ${q.kind}`,
    options ? `Multiple-choice options:\n${options}` : "",
    `The student's exact submitted answer or match result:\n${submittedAnswer || "(no answer text)"}`,
    `Result: ${correct ? "CORRECT" : "WRONG"}`,
    `Official correct answer:\n${official || "See the matched pairs and reference explanation."}`,
    `Official static explanation:\n${q.explain || "Not provided."}`,
    "Explain why this specific answer was right or wrong. Address misconceptions shown by the submitted answer, and do not merely repeat the static explanation.",
  ].filter(Boolean).join("\n\n");
}

// --- the tutor chat panel --------------------------------------------------------------------------
/**
 * One tutor chat. `system` is called before *every* request, so the caller can hand in a fresh snapshot
 * of what the learner sees: inside the interactive tools the screen changes between two messages, and
 * the tutor has to answer from the state that is on screen now, not from the one it saw first.
 *
 * @param {object} options
 * @param {() => string} options.system      the whole system prompt, rebuilt for every request
 * @param {() => string} [options.opening]   a first learner message, sent (not shown) when the chat starts
 * @param {boolean} [options.practice]       turn a follow-up question into tailored practice (lessons only)
 * @param {string} [options.titleKey]        heading of the panel
 * @param {string} [options.placeholderKey]  placeholder and label of the composer
 * @returns {{ element: HTMLElement, start: () => void, cancel: () => void, dispose: () => void }}
 */
function createTutorChat({
  system, opening = null, practice = false, titleKey = "aiChatTitle", placeholderKey = "aiFollowUpPlaceholder",
}) {
  const config = { ...store.get() };
  const history = [];         // learner and tutor messages only; the system prompt is rebuilt per request
  let controller = null;      // the reply request in flight
  let queueController = null; // the tailored-practice request in flight
  let disposed = false;

  const log = h("div", { class: "ai-chat-log", role: "log", "aria-live": "polite", "aria-relevant": "additions" });
  const followUp = h("input", {
    class: "ai-follow-up", type: "text", placeholder: t(placeholderKey),
    autocomplete: "off", "aria-label": t(placeholderKey),
    onkeydown: e => {
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        sendFollowUp();
      }
    },
  });
  const sendButton = h("button", { class: "btn ai-send", type: "button", onclick: sendFollowUp }, t("aiSend"));
  // The effort can be changed in the middle of a conversation: every request reads the saved value,
  // so the next answer is the first one to use the new level.
  const reasoningSelect = h("select", {
    class: "ai-reasoning", "aria-label": t("aiReasoningEffort"), title: t("aiReasoningEffort"),
    onchange: () => store.set("aiReasoningEffort", reasoningSelect.value),
  }, effortOptions(config.aiReasoningEffort));
  const element = h("section", { class: "ai-chat", "aria-label": t(titleKey) },
    h("div", { class: "ai-chat-head" }, icon("ai", 17), h("b", {}, t(titleKey)),
      h("label", { class: "ai-reasoning-field" }, h("span", {}, t("aiReasoningChat")), reasoningSelect)),
    log, h("div", { class: "ai-composer" }, followUp, sendButton));

  // The tutor answers in Markdown: it is rendered as HTML for the assistant, while everything the
  // learner types (and every error message) stays plain, escaped text.
  function appendMessage(role, text) {
    const bubble = h("div", { class: `ai-message ${role}` });
    if (role === "assistant") bubble.innerHTML = renderMarkdown(text);
    else bubble.textContent = text;
    log.append(bubble);
    log.scrollTop = log.scrollHeight;
    return bubble;
  }
  function setBusy(busy) {
    log.setAttribute("aria-busy", String(busy));
    followUp.disabled = busy;
    sendButton.disabled = busy || !followUp.value.trim();
  }

  async function requestTutor(followUpRequest = false) {
    if (disposed) return;
    controller?.abort();
    const request = new AbortController();
    controller = request;
    // rebuilt now: in a tool the learner may have clicked something since the previous answer
    const messages = [{ role: "system", content: system() }, ...history.map(message => ({ ...message }))];
    const loading = h("div", { class: "ai-loading", role: "status" },
      h("span", { class: "ai-spinner", "aria-hidden": "true" }), t("aiThinking"));
    log.append(loading);
    setBusy(true);
    try {
      const content = await sendChat({
        apiKey: config.aiKey, baseUrl: config.aiBaseUrl, model: config.aiModel,
        reasoningEffort: store.get().aiReasoningEffort, messages, signal: request.signal,
      });
      if (disposed || request.signal.aborted) return;
      history.push({ role: "assistant", content });
      appendMessage("assistant", content);
      if (followUpRequest) maybeGeneratePractice();
    } catch (error) {
      if (disposed || error?.name === "AbortError") return;
      const bubble = appendMessage("error", error.message);
      bubble.append(h("button", { class: "link ai-error-settings", type: "button", onclick: openAiSettings }, t("aiOpenSettings")));
    } finally {
      loading.remove();
      if (controller === request) controller = null;
      // a chat that was only cancelled (the learner left the tool) stays usable when they come back
      if (!disposed) setBusy(Boolean(controller));
    }
  }

  // Opt-in and only on an explicit follow-up: the concept the student just asked about becomes a
  // question in their own practice queue. Failure is silent apart from a short note — the tutor
  // answer above it must never be affected.
  async function maybeGeneratePractice() {
    const settings = store.get();
    if (disposed || !practice || !settings.aiAdaptiveQueue || !settings.aiKey || !settings.aiModel) return;
    queueController?.abort();
    const request = new AbortController();
    queueController = request;
    const note = h("div", { class: "ai-queue-note", role: "status", "aria-live": "polite" },
      h("span", { class: "ai-spinner", "aria-hidden": "true" }), t("aiQueueGenerating"));
    log.append(note);
    log.scrollTop = log.scrollHeight;
    try {
      const questions = await generateTailoredQuestions({
        apiKey: settings.aiKey, baseUrl: settings.aiBaseUrl, model: settings.aiModel,
        reasoningEffort: settings.aiReasoningEffort,
        lang: getLang(), chatHistory: history, signal: request.signal,
      });
      if (disposed || request.signal.aborted) return;
      const added = store.enqueueAiQuestions(questions);
      note.replaceChildren(h("span", {}, t("aiQueueAdded", { n: added })),
        h("span", { class: "muted" }, ` ${t("aiQueueOpen")}`));
    } catch (error) {
      if (disposed || error?.name === "AbortError") return;
      note.textContent = t("aiQueueFailed");
      note.classList.add("error");
    } finally {
      if (queueController === request) queueController = null;
    }
  }

  function sendFollowUp() {
    const text = followUp.value.trim();
    if (!text || controller || disposed) return;
    history.push({ role: "user", content: text });
    appendMessage("user", text);
    followUp.value = "";
    requestTutor(true);
  }
  followUp.addEventListener("input", () => { sendButton.disabled = !followUp.value.trim() || Boolean(controller); });
  setBusy(false);

  return {
    element,
    /** Sends the hidden opening message (if any) and asks the tutor for its first answer. */
    start() {
      if (disposed) return;
      const text = opening?.();
      if (text) history.push({ role: "user", content: text });
      requestTutor(false);
    },
    /** Aborts a request in flight; the conversation survives, so a tool can show the panel again. */
    cancel() {
      controller?.abort();
      controller = null;
      queueController?.abort();
      queueController = null;
    },
    /** Aborts everything and freezes the panel: the view it belonged to is gone for good. */
    dispose() {
      disposed = true;
      controller?.abort();
      controller = null;
      queueController?.abort();
      queueController = null;
    },
  };
}

// --- the tutor chat under an interactive tool -------------------------------------------------------
// The panel is built once per tool and re-attached on every re-render: the tools redraw their whole page
// when a sequence is loaded or the language changes, and the conversation must not vanish underneath it.
const toolChats = new Map();

function resetToolChats() {
  for (const chat of toolChats.values()) chat.dispose();
  toolChats.clear();
}

/**
 * The tutor of one interactive tool, appended under it. Without an API key the same place offers the
 * button that opens the settings, and the panel appears as soon as a key is entered.
 */
function toolTutor(toolKey) {
  if (!store.get().aiKey) {
    return h("section", { class: "block tutor-block" },
      h("p", { class: "tutor-intro muted" }, t("aiToolIntro")),
      h("button", {
        class: "btn ai-setup", type: "button",
        onclick: () => openAiSettings(() => { if (store.get().aiKey) render(); }),
      }, t("aiSetup")));
  }
  const cached = toolChats.get(toolKey);
  if (cached) {
    cancelTutorChat = cached.cancel;   // a request in flight must still die when the tool is left
    return cached.element;
  }
  // the context function reads the live module state, so the snapshot is current for every message
  const context = toolKey === "tool_wheel" ? wheelTutorContext : translateTutorContext;
  const chat = createTutorChat({
    titleKey: "aiToolTitle",
    placeholderKey: toolKey === "tool_wheel" ? "aiWheelAsk" : "aiTranslateAsk",
    system: () => toolTutorSystemPrompt(toolKey, TOOL_GUIDES[toolKey], context()),
  });
  const element = h("section", { class: "block tutor-block" },
    h("p", { class: "tutor-intro muted" }, t("aiToolIntro")),
    chat.element);
  toolChats.set(toolKey, { element, cancel: chat.cancel, dispose: chat.dispose });
  cancelTutorChat = chat.cancel;
  return element;
}


function renderLesson() {
  stopTutorChat();
  window.scrollTo(0, 0);
  const q = session.queue[0];
  const anki = session.lesson.plan === "anki";
  const state = { selected: null, locked: false, mode: "check" };
  const footer = h("footer", { class: "lfoot" });
  const checkBtn = h("button", { class: "btn primary big", disabled: true, onclick: () => submit() }, t("check"));
  footer.append(checkBtn);
  let body, options = [], input = null;
  let submittedAnswer = "";
  const matchAttempts = [];

  // The 4 Anki buttons: each shows the interval the scheduler would set, so the choice is informed.
  function ankiRatings(correct) {
    const preview = store.previewSrs(q.srsKey);
    const row = h("div", { class: "anki-ratings", role: "group", "aria-label": t("ankiTitle") },
      ["again", "hard", "good", "easy"].map((rating, i) => h("button", {
        class: `btn rating ${rating}${!correct && rating === "again" ? " suggested" : ""}`, type: "button",
        "data-rating": rating, "aria-label": `${t(rating)} – ${preview[rating]}`,
        onclick: () => rateAnki(rating),
      }, h("span", { class: "rating-key" }, String(i + 1)),
      h("span", { class: "rating-label" }, t(rating)),
      h("span", { class: "rating-next" }, preview[rating]))));
    return row;
  }

  // A rating is the only thing that moves an item: it schedules it, pays the XP and moves on.
  function rateAnki(rating) {
    stopTutorChat();
    const gain = rating === "good" || rating === "easy" ? XP_CORRECT : rating === "hard" ? XP_RETRY : 0;
    store.rateSrs(q.srsKey, rating);
    if (gain) { session.xp += gain; store.addXp(gain); }
    session.queue.shift();
    if (rating === "again") {
      // re-inserted later in this very round, so a lapse is practised again before the session ends
      session.queue.push({ ...q, retry: true, __correct: undefined });
    } else {
      session.done += 1;
    }
    if (!session.queue.length) return finishLesson();
    render();
  }

  // "Do not ask this question again": hides the question everywhere, drops it from this round (and any
  // queued retry copy of it) and moves straight on, so the progress bar stays honest.
  function muteCurrent() {
    const current = session?.queue[0];
    if (!current) return;
    stopTutorChat();
    const key = current.muteKey ?? current.srsKey;
    if (key) store.muteQuestion(key);
    if (current.aiQueueId) store.removeAiQuestion(current.aiQueueId);
    // the current question and every queued retry copy of it leave the round
    session.queue = key
      ? session.queue.filter(item => (item.muteKey ?? item.srsKey) !== key)
      : session.queue.slice(1);
    session.total = Math.max(session.done, session.total - 1);
    if (!session.queue.length) {
      if (session.done > 0) return finishLesson();
      session = null; ui = null; view = "home"; render();
      return;
    }
    render();
  }

  function showFeedback(correct) {
    state.locked = true; state.mode = "feedback";
    footer.className = "lfoot " + (correct ? "good" : "bad");
    // Deterministic grading and the trusted explanation always render before any optional AI content.
    const feedback = h("div", { class: "fb", role: "status", "aria-live": "polite" },
      h("div", { class: "fb-title" }, icon(correct ? "check" : "x", 22), correct ? t("correct") : t("wrong")),
      !correct && q.correctLabel ? h("div", { class: "fb-answer" }, t("answerIs", { a: q.correctLabel })) : null,
      q.explain ? h("div", { class: "fb-explain" },
        h("b", { class: "fb-why" }, t("why")), h("span", { class: "fb-text" }, q.explain)) : null);
    // A mixed round rates the item instead of continuing: no single Next button there.
    const nextButton = anki
      ? null
      : h("button", { class: `btn big ${correct ? "primary" : "danger"}`, type: "button", onclick: advance }, t("next"));
    const ratings = anki ? ankiRatings(correct) : null;
    footer.replaceChildren(feedback, ...(ratings ? [ratings] : [nextButton]));
    // the AI panel is appended after the answer action, so the first .btn of the footer stays the answer action
    if (!store.get().aiKey) {
      footer.append(h("button", { class: "btn ai-setup", type: "button", onclick: openAiSettings }, t("aiSetup")));
    } else {
      // A question does not change while it is on screen, so the lesson chat keeps one static context
      // message; the tools rebuild theirs for every message (see toolTutor).
      const tutor = createTutorChat({
        system: tutorSystemPrompt,
        opening: () => tutorQuestionContext(q, submittedAnswer, correct),
        practice: true,
      });
      cancelTutorChat = tutor.dispose;
      footer.append(tutor.element);
      tutor.start();
    }
    // a wrong answer suggests "Again", a right one leads with "Good"; any of the four stays available
    const focusTarget = ratings
      ? ratings.querySelector(".suggested") ?? ratings.querySelector(".rating.good") ?? ratings.firstChild
      : nextButton;
    focusTarget.focus();
  }

  function advance() {
    stopTutorChat();
    session.queue.shift();
    if (q.__correct) session.done += 1;
    else session.queue.push({ ...q, retry: true, __correct: undefined });
    if (!session.queue.length) return finishLesson();
    render();
  }

  function submit() {
    if (state.locked) return;
    let correct;
    if (q.type === "choice") {
      correct = q.isCorrect(state.selected);
      submittedAnswer = q.options.find(option => option.id === state.selected)?.label ?? state.selected ?? "";
      options.forEach(b => {
        if (b.dataset.id === state.selected) b.classList.add(correct ? "good" : "bad");
        else if (!correct && q.isCorrect(b.dataset.id)) b.classList.add("good");
        b.disabled = true;
      });
    } else {
      correct = q.isCorrect(input.value);
      submittedAnswer = input.value;
      input.classList.add(correct ? "good" : "bad");
      input.disabled = true;
    }
    q.__correct = correct;
    recordResult(q, correct);
    showFeedback(correct);
  }

  // A mixed round shows where the item comes from and how well it is already known.
  function ankiBadge() {
    const entry = store.srsEntry(q.srsKey);
    const stateKey = entry.reps === 0 ? "badgeNew" : entry.intervalDays < 1 ? "badgeLearning" : "badgeReview";
    const stateClass = entry.reps === 0 ? "is-new" : entry.intervalDays < 1 ? "is-learning" : "is-review";
    return h("div", { class: "q-badge" },
      h("span", { class: "q-topic" }, q.topicLabel ?? t("ankiTitle")),
      h("span", { class: `q-state ${stateClass}` }, t(stateKey)),
      entry.reps > 0 ? h("span", { class: "q-interval" }, intervalText(entry.intervalDays)) : null);
  }

  const heading = h("div", { class: "q-head" },
    anki ? ankiBadge() : null,
    h("p", { class: "q-prompt" }, q.prompt),
    q.big ? h("div", { class: `q-big ${q.bigStyle ?? "word"}` }, q.big) : null);

  const structureHost = q.smiles ? h("div", { class: "structure-host q-structure" }) : null;

  if (q.type === "choice") {
    options = q.options.map((o, i) => h("button", {
      class: `opt ${q.optStyle ?? "word"}`, "data-id": o.id,
      onclick: () => {
        if (state.locked) return;
        state.selected = o.id;
        options.forEach(b => b.classList.toggle("sel", b === options[i]));
        checkBtn.disabled = false;
      },
    }, h("span", { class: "key-hint" }, String(i + 1)), o.label));
    body = h("div", { class: `opts n${options.length}${q.wide ? " wide" : ""}` }, options);
  } else if (q.type === "type") {
    // one-letter answers: press a key and it is checked at once (the pad is for touch screens)
    input = h("input", {
      type: "text", class: q.single ? "answer single" : "answer", placeholder: q.single ? "?" : t("typeHere"),
      autocomplete: "off", autocapitalize: "off", autocorrect: "off", spellcheck: "false",
      maxlength: q.single ? "1" : null, inputmode: q.single ? "none" : null,
      oninput: () => {
        if (!q.single) { checkBtn.disabled = !input.value.trim(); return; }
        if (/^[A-Za-z]$/.test(input.value)) submit();
        else input.value = "";
      },
    });
    const pad = q.single ? h("div", { class: "pad" }, [...aas].sort((a, b) => a.one.localeCompare(b.one)).map(a =>
      h("button", { class: "padkey", onclick: () => { if (!state.locked) { input.value = a.one; submit(); } } }, a.one))) : null;
    body = h("div", { class: "typebox" }, input, pad);
    if (q.single) footer.replaceChildren(h("span", { class: "muted hint" }, t("pressKey")));
  } else {
    body = buildMatch();
    footer.replaceChildren();               // a match round has no Check button; it ends when all pairs are joined
  }

  function buildMatch() {
    const wrong = new Set(), matched = new Set();
    let left = null;
    const rights = [...q.pairs].sort(() => Math.random() - 0.5);
    const mk = (side, pair) => h("button", { class: "opt match", "data-id": pair.id, onclick: e => click(side, pair, e.currentTarget) }, side === "l" ? pair.left : pair.right);
    const lefts = q.pairs.map(p => mk("l", p)), rbtn = rights.map(p => mk("r", p));
    function click(side, pair, el) {
      if (state.locked || matched.has(pair.id)) return;
      if (side === "l") {
        lefts.forEach(b => b.classList.remove("sel"));
        left = pair; el.classList.add("sel");
        return;
      }
      if (!left) return;
      if (left.id === pair.id) {
        matchAttempts.push(`${left.left} → ${pair.right} (correct)`);
        matched.add(pair.id);
        [...lefts, ...rbtn].filter(b => b.dataset.id === pair.id).forEach(b => { b.classList.remove("sel"); b.classList.add("good"); b.disabled = true; });
        left = null;
        if (matched.size === q.pairs.length) {
          submittedAnswer = matchAttempts.join("\n");
          q.__correct = wrong.size === 0;
          recordResult(q, q.__correct, wrong);
          showFeedback(q.__correct);
        }
      } else {
        matchAttempts.push(`${left.left} → ${pair.right} (incorrect match)`);
        wrong.add(left.id);
        el.classList.add("bad");
        setTimeout(() => el.classList.remove("bad"), 450);
      }
    }
    return h("div", { class: "matchgrid" }, h("div", {}, lefts), h("div", {}, rbtn));
  }

  const screen = h("div", { class: "lesson" },
    h("div", { class: "ltop" },
      h("button", { class: "icon-btn", "aria-label": t("quit"), onclick: quit }, icon("x", 22)),
      h("div", { class: "bar" }, h("i", { style: `width:${100 * session.done / session.total}%` })),
      // every mode (normal lessons and mixed rounds alike) can hide the question on screen for good
      h("button", {
        class: "icon-btn dont-ask", "aria-label": t("dontAskAgain"), title: t("dontAskAgain"), onclick: muteCurrent,
      }, icon("eyeOff", 20))),
    h("main", { class: "lmain" }, heading, structureHost, body),
    footer);
  app.replaceChildren(screen);
  if (structureHost) drawStructure(structureHost, q.smiles);
  if (input) input.focus();

  ui = {
    enter() {
      // in a mixed round Enter/Space mean the Anki default: Good
      if (state.mode === "feedback") (anki ? rateAnki("good") : advance());
      else if (!checkBtn.disabled && q.type !== "match") submit();
    },
    digit(n) {
      // 1-4 rate the item in a mixed round; in every other lesson they pick a multiple-choice option
      if (anki && state.mode === "feedback") {
        const rating = ["again", "hard", "good", "easy"][n - 1];
        if (rating) rateAnki(rating);
        return;
      }
      if (q.type === "choice" && !state.locked && options[n - 1]) options[n - 1].click();
    },
  };
}

function finishLesson() {
  const accuracy = session.firstTotal ? session.firstCorrect / session.firstTotal : 1;
  const stars = accuracy >= 0.9 ? 3 : accuracy >= 0.7 ? 2 : 1;
  // scaled by the round length: a tailored-practice round can hold a single question, and it must not
  // pay the full lesson bonus
  const bonus = Math.round((20 + (accuracy === 1 ? 10 : 0)) * Math.min(1, session.total / ROUND_SIZE));
  store.addXp(bonus);                       // also updates the daily streak
  session.xp += bonus;
  // a mixed round is not a lesson of the path, so it must not unlock the next node
  if (!["review", "codonreview", "aiqueue", "anki"].includes(session.lesson.plan)) store.completeLesson(session.lesson.id, stars);
  session.result = { accuracy, stars };
  view = "result";
  ui = null;
  render();
}

function renderResult() {
  window.scrollTo(0, 0);
  const { accuracy, stars } = session.result;
  const lesson = session.lesson;
  app.replaceChildren(h("div", { class: "result" },
    h("div", { class: "trophy" }, [1, 2, 3].map(n => h("span", { class: n <= stars ? "on" : "" }, icon("star", 54)))),
    h("h1", {}, t("complete")),
    h("div", { class: "result-stats" },
      h("div", {}, h("b", {}, `${Math.round(accuracy * 100)}%`), h("span", { class: "muted" }, t("accuracy"))),
      h("div", {}, h("b", {}, `+${session.xp}`), h("span", { class: "muted" }, t("xpEarned"))),
      h("div", {}, h("b", {}, String(store.currentStreak())), h("span", { class: "muted" }, t("days")))),
    h("div", { class: "result-actions" },
      h("button", { class: "btn primary big", onclick: () => { session = null; view = "home"; render(); } }, t("toPath")),
      h("button", { class: "btn big", onclick: () => startSession(lesson) }, t("practiseAgain")))));
}

// --- genetic code: codon wheel ---------------------------------------------------------------------
const wheel = { bases: ["A", "U", "G"], aa: null };   // picked bases (1st, 2nd, 3rd) and an amino acid to list
const RING_RADII = [0.4, 0.3, 0.19];

function openWheel() { view = "wheel"; render(); }
// The snapshot the tutor is given on every message. The wheel changes with every click, so it is rebuilt
// on each request instead of being sent once when the chat opens.
// the amino acid as the learner sees it on screen, with the one-letter code as a fallback
const aaName = one => (byOne[one] ? `${nameOf(byOne[one])} (${one})` : one);

/**
 * The codon wheel as it is right now.
 * @param {{ bases: string[], aa: string|null }} state  the wheel (module state unless a test passes its own)
 */
export function wheelTutorContext(state = wheel) {
  const bases = [...(state.bases ?? [])];
  const codon = bases.join("");
  const one = GENETIC_CODE[codon];
  const picked = state.aa ? codonsOf(state.aa) : [];
  return [
    `Tool: ${t("tool_wheel")} — an interactive genetic-code wheel.`,
    `The three rings are set to ${bases.map((base, i) => `${i + 1}. ${base}`).join(", ")} (first, second and third base of the codon).`,
    `The codon in the middle reads ${codon} = ${one === "*" ? t("aa_stop") : aaName(one)}${codon === START_CODON ? `, which is the ${t("wheel_start")}` : ""}.`,
    state.aa
      ? `The learner also picked ${aaName(state.aa)} in the amino-acid list, so the tool lists its ${picked.length} codons: ${picked.join(", ")}.`
      : "No amino acid is picked in the chip list, so no codon list is shown under the wheel.",
    "What the learner can do here: click a base in any of the three rings to set that position of the codon (U, C, A and G sit around each ring); click an amino-acid chip to list every codon of that amino acid, and click one of those codons to load it into the rings.",
  ].join("\n");
}

function renderWheel() {
  const codon = wheel.bases.join("");
  const one = GENETIC_CODE[codon];
  const stop = one === "*";
  const name = stop ? t("aa_stop") : nameOf(byOne[one]);
  const picked = wheel.aa ? codonsOf(wheel.aa) : [];

  const ring = (radius, index) => [
    h("div", { class: "band", style: `width:calc(var(--u) * ${2 * radius + 0.13});height:calc(var(--u) * ${2 * radius + 0.13})` }),
    ...BASES.map((b, i) => h("button", {
      class: `base${wheel.bases[index] === b ? " on" : ""}`, style: `--i:${i};--r:${radius}`,
      "aria-label": `${t("codon")} ${index + 1}: ${b}`,
      onclick: () => { wheel.bases[index] = b; wheel.aa = null; render(); },
    }, b)),
  ];

  app.replaceChildren(h("div", { class: "page" },
    toolHeader("tool_wheel", "wheel_hint"),
    h("section", { class: "block" },
      h("div", { class: "readout" },
        h("span", { class: "rd-codon" }, codon),
        h("span", { class: "rd-arrow" }, "→"),
        h("div", { class: "rd-aa" },
          h("b", { class: stop ? "stop" : "" }, name),
          h("span", { class: "muted" }, stop ? "*" : one)),
        codon === START_CODON ? h("span", { class: "tag" }, t("wheel_start")) : null),
      h("div", { class: "wheel" },
        RING_RADII.flatMap((r, i) => ring(r, i)),
        h("div", { class: "wheel-center" }, h("b", { class: stop ? "stop" : "" }, stop ? "*" : one))),
      h("p", { class: "muted center" }, t("wheel_hint")),
      h("div", { class: "aapick" }, Object.keys(byOne).sort().map(o => h("button", {
        class: `aa-chip${wheel.aa === o ? " on" : ""}`, title: nameOf(byOne[o]),
        onclick: () => { wheel.aa = wheel.aa === o ? null : o; render(); },
      }, o))),
      wheel.aa ? h("div", { class: "codonlist" },
        h("p", { class: "muted" }, `${nameOf(byOne[wheel.aa])} · ${t("wheel_ncodons", { n: picked.length })}`),
        h("div", { class: "codonchips" }, picked.map(c => h("button", {
          class: `codonchip${codon === c ? " on" : ""}`,
          onclick: () => { wheel.bases = c.split(""); render(); },
        }, c)))) : h("p", { class: "muted center" }, t("wheel_pick"))),
    toolTutor("tool_wheel")));
}

// --- genetic code: translate & mutate (Ensembl / FASTA / file) --------------------------------------
// The learner loads a real transcript (Ensembl gene symbol) or any sequence of their own (paste or
// file). Only the visible window is drawn, because a full human cDNA is thousands of bases long; the
// alignment itself always covers the whole sequence, so shifting the window or changing the reading
// frame never loses an edit.
const TR_PRESETS = ["TP53", "HBB", "CFTR"];
const TR_HISTORY_MAX = 40;

const freshTranscript = () => ({
  status: "idle",          // idle | ready: there is a sequence to show
  busy: false,             // a load is in flight
  attempted: false,
  source: null,            // "ensembl" | "paste" | "file"
  symbol: null,
  transcriptId: null,
  wild: "",                // the untouched mRNA (U, not T)
  columns: [],             // the alignment: one slot per base, plus inserted slots
  frame: 0,                // 0, 1, 2 -> the pills +1, +2, +3
  orfStart: null,          // index of the first AUG, or null when the sequence has none
  windowStart: 0,
  windowLength: DEFAULT_WINDOW,
  history: [],             // snapshots of `columns`, newest last
  loadError: null,         // { key, params }
  geneInput: "",
  pasteDraft: "",
  pasteOpen: false,
});

let transcript = freshTranscript();
let trDom = null;          // the rendered grid and its parts, rebuilt by renderTranslate
let trPopover = null;      // { el, off, close }
let trScrollLeft = 0;      // kept across re-renders so the grid never jumps under the cursor
let trFocus = null;        // the cell that opened the popover

const transcriptView = () => analyze(transcript.columns, { frame: transcript.frame, orfStart: transcript.orfStart });
const maxWindowStart = () => Math.max(0, transcript.wild.length - transcript.windowLength);
// three-letter label used by the amino acid badges ("Met", "STOP")
const trLabel = one => (one === "*" ? "STOP" : byOne[one]?.three ?? one);

function openTranslate() {
  view = "translate";
  closeTranslatePopover();
  // the tool still opens on real data; the loader stays available for everything else
  if (transcript.status === "idle" && !transcript.attempted) loadGene("TP53");
  else render();
}

function applySequence(sequence, meta = {}) {
  const orfStart = sequence.indexOf(START_CODON);
  transcript.status = "ready";
  transcript.busy = false;
  transcript.loadError = null;
  transcript.source = meta.source ?? "paste";
  transcript.symbol = meta.symbol ?? null;
  transcript.transcriptId = meta.transcriptId ?? null;
  transcript.wild = sequence;
  transcript.columns = createAlignment(sequence);
  transcript.orfStart = orfStart < 0 ? null : orfStart;
  // the reading frame starts on the first AUG, and the window opens a little upstream of it
  transcript.frame = 0;
  transcript.windowStart = defaultWindowStart(transcript.orfStart);
  transcript.windowLength = DEFAULT_WINDOW;
  transcript.history = [];
  transcript.pasteDraft = "";
  transcript.pasteOpen = false;
  trScrollLeft = 0;
  closeTranslatePopover();
  render();
}

async function loadGene(symbol) {
  const wanted = String(symbol ?? transcript.geneInput ?? "").trim();
  transcript.attempted = true;
  if (!wanted) {
    transcript.loadError = { key: "tr_err_empty", params: {} };
    render();
    return;
  }
  transcript.geneInput = wanted;
  transcript.busy = true;
  transcript.loadError = null;
  render();
  try {
    const gene = await fetchGeneSequence(wanted);
    applySequence(gene.sequence, { source: "ensembl", symbol: gene.symbol, transcriptId: gene.transcriptId });
  } catch (e) {
    transcript.busy = false;
    transcript.loadError = {
      key: e?.code === "notfound" ? "tr_err_notfound" : e?.code === "empty" ? "tr_err_empty" : "tr_err_network",
      params: { symbol: wanted },
    };
    if (view === "translate") render();
  }
}

function loadFromText(text, meta = {}) {
  const cleaned = sanitizeSequence(text);
  if (!cleaned.ok) {
    transcript.loadError = {
      key: cleaned.error === "empty" ? "tr_err_empty" : "tr_err_invalid",
      params: { chars: cleaned.invalid.join(" ") },
    };
    transcript.busy = false;
    transcript.pasteOpen = meta.source === "paste" || Boolean(transcript.pasteDraft);
    if (view === "translate") render();
    return false;
  }
  applySequence(cleaned.sequence, meta);
  return true;
}

function loadFromFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => loadFromText(String(reader.result ?? ""), {
    source: "file",
    symbol: file.name.replace(/\.[^.]+$/, ""),
  });
  reader.onerror = () => {
    transcript.loadError = { key: "tr_err_file", params: { name: file.name } };
    transcript.busy = false;
    if (view === "translate") render();
  };
  reader.readAsText(file);
}

// --- editing the alignment -------------------------------------------------------------------------
// Every action replaces `columns` with a new array of (mostly shared) column objects, so the previous
// array is a valid undo snapshot and nothing in the DOM can ever see a half-applied edit.
function commitColumns(next) {
  if (!next || next === transcript.columns) return;
  transcript.history.push(transcript.columns);
  if (transcript.history.length > TR_HISTORY_MAX) transcript.history.shift();
  transcript.columns = next;
  updateTranslate();
}

const substituteAt = (index, base) => commitColumns(substituteColumn(transcript.columns, index, base));
const insertAt = (index, side, base) => commitColumns(insertColumn(transcript.columns, index, side, base));
const deleteAt = index => commitColumns(deleteColumn(transcript.columns, index));

function undoTranslate() {
  if (!transcript.history.length) return;
  transcript.columns = transcript.history.pop();
  updateTranslate();
}

function resetTranslate() {
  if (!editCount(transcript.columns)) return;
  transcript.columns = createAlignment(transcript.wild);
  transcript.history = [];
  updateTranslate();
}

// --- the sequence loader ---------------------------------------------------------------------------
function translateLoader() {
  const geneInput = h("input", {
    id: "tr-gene", class: "tr-input", type: "text", value: transcript.geneInput,
    placeholder: t("tr_symbol_placeholder"), autocomplete: "off", autocapitalize: "off", spellcheck: "false",
    "aria-label": t("tr_ensembl"),
    oninput: e => { transcript.geneInput = e.target.value; },
  });
  const form = h("form", {
    class: "tr-ens",
    onsubmit: e => { e.preventDefault(); loadGene(geneInput.value); },
  },
    h("label", { class: "tr-field" },
      h("span", { class: "tr-field-label" }, t("tr_ensembl")), geneInput),
    h("button", { class: "btn primary", type: "submit", disabled: transcript.busy }, t("tr_fetch")));

  const presets = h("div", { class: "tr-presets" },
    h("span", { class: "muted" }, t("tr_presets")),
    TR_PRESETS.map(symbol => h("button", {
      class: "tr-preset", type: "button", disabled: transcript.busy, onclick: () => loadGene(symbol),
    }, symbol)));

  const paste = h("details", {
    class: "tr-paste",
    open: transcript.pasteOpen,
    ontoggle: e => { transcript.pasteOpen = e.target.open; },
  },
    h("summary", {}, t("tr_paste_summary")),
    h("textarea", {
      class: "tr-textarea", rows: "4", spellcheck: "false",
      placeholder: t("tr_paste_placeholder"), "aria-label": t("tr_paste_summary"),
      oninput: e => { transcript.pasteDraft = e.target.value; },
    }, transcript.pasteDraft),
    h("div", { class: "tr-paste-actions" },
      h("button", {
        class: "btn primary", type: "button",
        onclick: () => loadFromText(transcript.pasteDraft, { source: "paste" }),
      }, t("tr_load_btn")),
      h("label", { class: "btn tr-file" }, t("tr_upload"),
        h("input", {
          type: "file", accept: ".fasta,.fa,.fna,.txt,text/plain",
          onchange: e => { loadFromFile(e.target.files?.[0]); e.target.value = ""; },
        })),
      h("span", { class: "muted tr-file-hint" }, t("tr_upload_hint"))));

  let status;
  if (transcript.loadError) {
    status = h("p", { class: "tr-note bad", role: "alert" }, t(transcript.loadError.key, transcript.loadError.params));
  } else if (transcript.busy) {
    status = h("p", { class: "tr-note", role: "status" }, t("tr_looking_up", { symbol: transcript.geneInput }));
  } else if (transcript.status === "ready") {
    status = h("p", { class: "tr-note ok", role: "status" }, t("tr_source_ready", { what: sourceLabel() }));
  } else {
    status = h("p", { class: "tr-note muted" }, t("tr_source_hint"));
  }

  return h("section", { class: "block tr-loader" }, form, presets, paste, status);
}

function sourceLabel() {
  const name = transcript.symbol ?? t("tr_source_" + (transcript.source ?? "paste"));
  return [name, transcript.transcriptId, `${transcript.wild.length} nt`].filter(Boolean).join(" · ");
}

// The snapshot the tutor is given on every message. The learner mutates the sequence between two
// answers, so the whole alignment is read again for each request instead of being sent once.
// the codons of one track that reach into the visible window, in triplet notation
function windowCodons(codons, mark, win) {
  return codons
    .filter(codon => codon.endCol >= win.start && codon.startCol <= win.end - 1)
    .map(codon => (mark ? mark(codon) : codon.bases))
    .join(" ");
}

// a short window of one peptide around the residue where the two chains part company
function peptideAround(protein, at, span = 12) {
  if (!protein) return "(empty)";
  if (at == null) return `${protein.slice(0, span * 2)}${protein.length > span * 2 ? "…" : ""} (the chains are identical here)`;
  const from = Math.max(0, at - span), to = Math.min(protein.length, at + span + 1);
  return `${from > 0 ? "…" : ""}${protein.slice(from, to)}${to < protein.length ? "…" : ""} (residues ${from + 1}-${to} of ${protein.length})`;
}

/**
 * Translate & mutate as it is right now: the loaded source, the reading frame, the visible window with
 * its codons, every edit and the consequence the banner reports.
 * @param {object} meta  the transcript state (module state unless a test passes its own)
 */
export function translateTutorContext(meta = transcript) {
  const lines = [`Tool: ${t("tool_translate")} — an interactive mRNA alignment the learner can mutate.`];
  if (meta.status !== "ready") {
    lines.push("No sequence is loaded yet; the screen shows the loader: an Ensembl gene-symbol field (TP53, HBB, CFTR…), a box for pasted FASTA or raw RNA/DNA, and a file input (.fasta, .fa, .fna, .txt).");
    if (meta.busy) lines.push("A lookup is running at this moment.");
    else if (meta.loadError) lines.push(`The last load failed: ${t(meta.loadError.key, meta.loadError.params)}`);
    return lines.join("\n");
  }

  const state = analyze(meta.columns, { frame: meta.frame, orfStart: meta.orfStart });
  const win = windowSlice(state.cells, meta.windowStart, meta.windowLength);
  const source = meta.symbol ?? t("tr_source_" + (meta.source ?? "paste"));
  const consequence = state.consequence;
  const edits = state.cells.map((cell, index) => ({ cell, index })).filter(entry => entry.cell.edited);

  lines.push(
    `Loaded source: ${source}${meta.transcriptId ? ` (transcript ${meta.transcriptId})` : ""}, ${meta.wild.length} nucleotides, stored as RNA (U instead of T).`,
    `Edits applied to the sequence: ${state.edits}.`,
    `Reading frame: +${meta.frame + 1}${meta.orfStart == null
      ? ", the sequence has no AUG, so codon 1 starts at the first base"
      : `, translation starts at the AUG at nucleotide ${meta.orfStart + 1}`}; codon numbers count from the first base of that frame.`,
    `On screen: nucleotides ${win.from + 1}-${win.to + 1} of ${meta.wild.length}, the wild-type reference above the mutated track.`,
  );
  const upstream = win.cells.filter(cell => cell.wt != null && cell.wtCodon == null).map(cell => cell.wt).join("");
  if (upstream) lines.push(`Bases in the window upstream of the first codon (not translated): ${upstream}`);
  lines.push(
    `Wild-type codons in the window: ${windowCodons(state.codons.wt, null, win) || "(none)"}`,
    `Mutated codons in the window (* marks a codon that differs from the wild type): ${windowCodons(state.codons.mut, codon => (state.changed.mut.has(codon.index) ? `${codon.bases}(${codon.aa ? trLabel(codon.aa) : "?"}*)` : codon.bases), win) || "(none)"}`,
  );
  if (edits.length) {
    const describe = ({ cell, index }) => {
      if (cell.ins) {
        const before = state.cells.slice(0, index).reverse().find(other => other.wtPos != null);
        return `${cell.mut} inserted after nucleotide ${before ? before.wtPos + 1 : 1}`;
      }
      if (cell.mut == null) return `${cell.wt} deleted at nucleotide ${cell.wtPos + 1}`;
      return `${cell.wt} -> ${cell.mut} at nucleotide ${cell.wtPos + 1}`;
    };
    const listed = edits.slice(0, 8).map(describe).join("; ");
    lines.push(`The edits, one by one: ${listed}${edits.length > 8 ? `; and ${edits.length - 8} more` : ""}.`);
  }
  lines.push(
    `The banner reports: ${consequence.status === "nonsense"
      ? t("tr_c_nonsense", { n: consequence.codon ?? "?" })
      : t("tr_c_" + consequence.status)} — ${verdictNote(state)}`,
    `Peptides: wild type ${state.wtProtein.length} aa, mutated ${state.mutProtein.length} aa.`,
    `Wild-type peptide around the change: ${peptideAround(state.wtProtein, consequence.divergeAt)}`,
    `Mutated peptide around the change: ${peptideAround(state.mutProtein, consequence.divergeAt)}`,
    "What the learner can do here: click any nucleotide to open the mutation menu (substitute a base, insert a base before or after, delete it); the +1/+2/+3 pills switch the reading frame; the arrow buttons and the length selector move the visible window; Undo steps back one edit and Reset to wild type removes them all; the loader can fetch another gene or load another FASTA.",
  );
  return lines.join("\n");
}


function renderTranslate() {
  closeTranslatePopover();
  trScrollLeft = trDom?.grid?.scrollLeft ?? trScrollLeft;   // the view must not jump when the page is rebuilt
  trDom = null;
  app.replaceChildren(h("div", { class: "page" },
    toolHeader("tool_translate", "tr_summary"),
    translateLoader(),
    transcript.status === "ready" ? translateWorkspace() : null,
    toolTutor("tool_translate")));
  if (trDom?.grid) trDom.grid.scrollLeft = trScrollLeft;
}

const shiftWindow = direction => {
  const step = Math.max(3, Math.round(transcript.windowLength / 3));
  transcript.windowStart = Math.max(0, Math.min(maxWindowStart(), transcript.windowStart + direction * step));
  updateTranslate();
};

function translateControls() {
  const pills = [0, 1, 2].map(frame => h("button", {
    class: "tr-pill", type: "button", "aria-pressed": "false",
    onclick: () => { transcript.frame = frame; updateTranslate(); },
  }, `+${frame + 1}`));
  const windowLabel = h("span", { class: "tr-window-label" });
  const prev = h("button", { class: "btn tr-small", type: "button", "aria-label": t("tr_prev"), onclick: () => shiftWindow(-1) }, "◀");
  const next = h("button", { class: "btn tr-small", type: "button", "aria-label": t("tr_next"), onclick: () => shiftWindow(1) }, "▶");
  const lengths = h("select", {
    class: "tr-select", "aria-label": t("tr_window_len"),
    onchange: e => { transcript.windowLength = Number(e.target.value); updateTranslate(); },
  }, WINDOW_SIZES.map(size => h("option", { value: size, selected: size === transcript.windowLength }, t("tr_nt", { n: size }))));
  const undoBtn = h("button", { class: "btn", type: "button", onclick: undoTranslate }, t("tr_undo"));
  const resetBtn = h("button", { class: "btn", type: "button", onclick: resetTranslate }, t("tr_reset"));

  const el = h("div", { class: "tr-controls" },
    h("div", { class: "tr-control" },
      h("span", { class: "tr-control-label" }, t("tr_frames")),
      h("div", { class: "tr-pills", role: "group", "aria-label": t("tr_frames") }, pills)),
    h("div", { class: "tr-control" },
      h("span", { class: "tr-control-label" }, t("tr_window_len")),
      h("div", { class: "tr-window-nav" }, prev, windowLabel, next, lengths)),
    h("div", { class: "tr-control tr-actions" }, undoBtn, resetBtn));
  return { el, pills, windowLabel, prev, next, lengths, undoBtn, resetBtn };
}

function translateWorkspace() {
  const wtRow = h("div", { class: "tr-row tr-nt-row wt" });
  const wtAaRow = h("div", { class: "tr-row tr-aa-row wt" });
  const mutRow = h("div", { class: "tr-row tr-nt-row mut" });
  const mutAaRow = h("div", { class: "tr-row tr-aa-row mut" });
  const grid = h("div", {
    class: "tr-grid", tabindex: "0", role: "group", "aria-label": t("tr_grid_label"),
    onscroll: e => { trScrollLeft = e.currentTarget.scrollLeft; },
  },
    h("div", { class: "tr-grid-inner" },
      h("div", { class: "tr-track-tag wt" }, t("tr_track_wt")),
      wtRow, wtAaRow,
      h("div", { class: "tr-track-tag mut" }, t("tr_track_mut")),
      mutRow, mutAaRow));
  const meta = h("div", { class: "chips tr-meta" });
  const banner = h("div", { class: "tr-banner", role: "status", "aria-live": "polite" });
  const controls = translateControls();

  trDom = {
    grid, wtRow, wtAaRow, mutRow, mutAaRow, meta, banner, controls,
    wtCells: new Map(), mutCells: new Map(), wtAaCells: new Map(), mutAaCells: new Map(),
  };
  patchTranslate();

  return h("section", { class: "block tr-tool" },
    controls.el, meta, banner, grid,
    h("p", { class: "muted tr-hint" }, t("tr_hint")));
}

// --- patching the grid in place (no re-mount, so the transitions can play) --------------------------
function updateTranslate() {
  if (view !== "translate" || !trDom || transcript.status !== "ready") return renderTranslate();
  const left = trDom.grid.scrollLeft;
  patchTranslate();
  trDom.grid.scrollLeft = left;
  trScrollLeft = left;
}

function patchTranslate() {
  const state = transcriptView();
  const win = windowSlice(state.cells, transcript.windowStart, transcript.windowLength);
  const visible = win.cells;

  trDom.grid.style.setProperty("--tr-cols", String(Math.max(1, visible.length)));
  patchNucleotideRow(trDom.wtRow, trDom.wtCells, visible, "wt", state);
  patchNucleotideRow(trDom.mutRow, trDom.mutCells, visible, "mut", state);
  patchAminoRow(trDom.wtAaRow, trDom.wtAaCells, "wt", state, win);
  patchAminoRow(trDom.mutAaRow, trDom.mutAaCells, "mut", state, win);

  trDom.meta.replaceChildren(...translateChips(state));
  trDom.banner.replaceChildren(...translateBanner(state));

  trDom.controls.pills.forEach((pill, frame) => {
    pill.classList.toggle("on", transcript.frame === frame);
    pill.setAttribute("aria-pressed", transcript.frame === frame ? "true" : "false");
  });
  trDom.controls.windowLabel.textContent = t("tr_window", {
    from: win.from + 1, to: win.to + 1, len: transcript.wild.length,
  });
  trDom.controls.prev.disabled = transcript.windowStart <= 0;
  trDom.controls.next.disabled = transcript.windowStart >= maxWindowStart();
  trDom.controls.undoBtn.disabled = transcript.history.length === 0;
  trDom.controls.resetBtn.disabled = state.edits === 0;
}

// keyed reconciliation: a cell that keeps its column keeps its element, so a changed class animates
function syncChildren(parent, nodes) {
  let cursor = parent.firstChild;
  for (const node of nodes) {
    if (node === cursor) cursor = cursor.nextSibling;
    else parent.insertBefore(node, cursor);
  }
  while (cursor) {
    const next = cursor.nextSibling;
    cursor.remove();
    cursor = next;
  }
}

function patchNucleotideRow(rowEl, cache, visible, track, state) {
  const keep = new Set(visible.map(cell => cell.id));
  const wanted = [];
  for (const cell of visible) {
    let el = cache.get(cell.id);
    if (!el) {
      el = h("button", {
        class: "tr-nt", type: "button",
        onclick: e => openMutationPopover(Number(e.currentTarget.dataset.col), e.currentTarget),
      });
      cache.set(cell.id, el);
    }
    const base = track === "wt" ? cell.wt : cell.mut;
    const text = base ?? "–";
    if (el.textContent !== text) el.textContent = text;
    const cls = nucleotideClass(cell, track, state);
    if (el.className !== cls) el.className = cls;
    const title = t("tr_cell_title", { pos: cell.wtPos == null ? "–" : cell.wtPos + 1, base: text });
    if (el.title !== title) el.title = title;
    el.dataset.col = String(cell.col);
    wanted.push(el);
  }
  for (const id of [...cache.keys()]) if (!keep.has(id)) cache.delete(id);
  syncChildren(rowEl, wanted);
}

function nucleotideClass(cell, track, state) {
  const classes = ["tr-nt", track];
  const base = track === "wt" ? cell.wt : cell.mut;
  const codon = track === "wt" ? cell.wtCodon : cell.mutCodon;
  const offset = track === "wt" ? cell.wtPosInCodon : cell.mutPosInCodon;
  const aa = track === "wt" ? cell.wtAa : cell.mutAa;
  if (base == null) classes.push("gap");
  if (codon == null) classes.push("outside");
  else {
    classes.push(`p${offset}`);
    if (offset === 0) classes.push("c-start");
    if (offset === 2) classes.push("c-end");
    if (codon === 0 && aa === "M") classes.push("start");
    if (aa === "*") classes.push("stop");
  }
  if (track === "wt") {
    if (cell.ins) classes.push("spacer");
    if (cell.edited) classes.push("ref-edit");
    if (cell.wtCodon != null && state.changed.wt.has(cell.wtCodon)) classes.push("hit");
  } else if (cell.ins) classes.push("ins");
  else if (cell.mut == null) classes.push("del");
  else if (cell.edited) classes.push("sub");
  if (cell.mutCodon != null && state.changed.mut.has(cell.mutCodon)) classes.push("hit");
  return classes.join(" ");
}

function patchAminoRow(rowEl, cache, track, state, win) {
  const codons = track === "wt" ? state.codons.wt : state.codons.mut;
  const wanted = [];
  const keep = new Set();
  for (const codon of codons) {
    const from = Math.max(codon.startCol, win.start);
    const to = Math.min(codon.endCol, win.end - 1);
    if (to < from) continue;
    const label = codon.aa == null ? "…" : trLabel(codon.aa);
    let badge = cache.get(codon.index);
    if (!badge) {
      badge = h("span", { class: "tr-aa" });
      cache.set(codon.index, badge);
    }
    if (badge.textContent !== label) badge.textContent = label;
    const cls = aminoClass(codon, track, state);
    if (badge.className !== cls) badge.className = cls;
    const column = `grid-column:${from - win.start + 1} / span ${to - from + 1}`;
    if (badge.getAttribute("style") !== column) badge.setAttribute("style", column);
    const title = t("tr_codon_title", { n: codon.index + 1, bases: codon.bases, aa: label });
    if (badge.title !== title) badge.title = title;
    badge.dataset.codon = String(codon.index);
    keep.add(codon.index);
    wanted.push(badge);
  }
  for (const index of [...cache.keys()]) if (!keep.has(index)) cache.delete(index);
  syncChildren(rowEl, wanted);
}

function aminoClass(codon, track, state) {
  const classes = ["tr-aa", track];
  const consequence = state.consequence;
  if (codon.aa === "*") classes.push("stop");
  if (codon.bases.length < 3) classes.push("partial");
  if (track === "wt") {
    if (state.changed.wt.has(codon.index)) classes.push("hit");
  } else {
    const reason = state.changed.mut.get(codon.index);
    if (reason) classes.push("hit", reason);
  }
  if (track === "mut" && consequence.stopCodon === codon.index) classes.push("premature");
  return classes.join(" ");
}

// --- live consequence and peptide diff ---------------------------------------------------------------
function translateChips(state) {
  const source = transcript.symbol ?? t("tr_source_" + (transcript.source ?? "paste"));
  const chips = [
    h("span", { class: "chip" },
      h("b", {}, source),
      transcript.transcriptId ? h("span", { class: "muted" }, transcript.transcriptId) : null),
    h("span", { class: "chip" }, h("b", {}, String(transcript.wild.length)), h("span", { class: "muted" }, "nt")),
    h("span", { class: "chip" }, h("b", {}, String(state.edits)), h("span", { class: "muted" }, t("tr_changes"))),
    h("span", { class: "chip" }, h("span", { class: "muted" }, t("tr_protein_len", { n: state.wtProtein.length }))),
  ];
  const consequence = state.consequence;
  if (consequence.status === "nonsense" || (consequence.status === "frameshift" && state.mutStop != null)) {
    // the number belongs to the stop codon, which after a frameshift sits far behind the first edit
    const stopAt = consequence.status === "nonsense" ? consequence.codon
      : state.mutStop != null ? state.mutStop + 1 : null;
    chips.push(h("span", { class: "chip bad" }, t("tr_premature"),
      stopAt ? h("span", { class: "muted" }, `#${stopAt}`) : null));
  }
  return chips;
}

function translateBanner(state) {
  const consequence = state.consequence;
  const label = consequence.status === "nonsense"
    ? t("tr_c_nonsense", { n: consequence.codon ?? "?" })
    : t("tr_c_" + consequence.status);
  return [
    h("div", { class: "tr-verdict" },
      h("span", { class: `tr-badge ${consequence.status}` }, label),
      h("span", { class: "tr-verdict-note" }, verdictNote(state))),
    peptideStrip(state),
  ];
}

function verdictNote(state) {
  const consequence = state.consequence;
  if (consequence.status === "wild") return t("tr_verdict_none");
  if (consequence.outsideOrf) return t("tr_verdict_outside");
  const index = consequence.hitCodon ?? (consequence.codon == null ? null : consequence.codon - 1);
  if (consequence.status === "frameshift") return t("tr_verdict_codon", { n: index == null ? "?" : index + 1 });
  const wtCodon = state.codons.wt.find(codon => codon.index === index);
  const mutCodon = state.codons.mut.find(codon => codon.index === index);
  const from = wtCodon?.aa ? trLabel(wtCodon.aa) : "?";
  const to = consequence.status === "nonsense" ? "STOP" : mutCodon?.aa ? trLabel(mutCodon.aa) : "?";
  return t("tr_verdict_change", { n: index == null ? "?" : index + 1, from, to });
}
// a compact window of both chains around the residue where they part company
function peptideStrip(state) {
  const { wtProtein, mutProtein, consequence, wtStop, mutStop } = state;
  const longest = Math.max(wtProtein.length, mutProtein.length);
  const at = consequence.divergeAt;
  let from = 0;
  let to = Math.min(longest, 24);
  if (at != null) {
    from = Math.max(0, Math.min(at - 9, longest - 22));
    to = Math.min(longest, from + 22);
    if (to < at + 3) {
      to = Math.min(longest, at + 3);
      from = Math.max(0, to - 22);
    }
  }

  const row = (protein, stop, kind) => {
    const parts = [];
    if (from > 0) parts.push(h("span", { class: "tr-pep-ellipsis" }, "…"));
    let stopped = false;
    for (let i = from; i < to; i += 1) {
      const aa = protein[i];
      const isStop = stop != null && i === stop;
      const hit = kind === "mut" && at != null && i === at;
      parts.push(h("span", {
        class: `tr-pep-aa${hit ? ` hit ${consequence.status}` : ""}${aa ? "" : " empty"}${isStop ? " stop" : ""}`,
      }, isStop ? "*" : aa ?? "·"));
      if (isStop) { stopped = true; break; }
    }
    if (!stopped && to < protein.length) parts.push(h("span", { class: "tr-pep-ellipsis" }, "…"));
    return h("div", { class: `tr-pep-row ${kind}` },
      h("span", { class: "tr-pep-tag" }, kind === "wt" ? t("tr_pep_wt") : t("tr_pep_mut")),
      h("span", { class: "tr-pep-seq" }, parts));
  };

  return h("div", { class: "tr-peptide" },
    row(wtProtein, wtStop, "wt"),
    row(mutProtein, mutStop, "mut"),
    h("details", { class: "tr-fullprot" },
      h("summary", {}, t("tr_full_wt", { n: wtProtein.length })),
      h("div", { class: "prot-seq" }, wtProtein)));
}

// --- the click-to-mutate popover ---------------------------------------------------------------------
function openMutationPopover(colIndex, anchorEl) {
  closeTranslatePopover();
  const state = transcriptView();
  const cell = state.cells[colIndex];
  if (!cell) return;
  trFocus = anchorEl;

  const run = action => { closeTranslatePopover(); action(); };
  const substituteButton = base => h("button", {
    class: `tr-pop-btn${cell.mut === base ? " on" : ""}`, type: "button",
    disabled: cell.mut === base, "aria-label": `${t("tr_substitute")} ${base}`,
    onclick: () => run(() => substituteAt(colIndex, base)),
  }, base);
  const insertButton = (base, side) => h("button", {
    class: "tr-pop-btn", type: "button", "aria-label": `${t("tr_insert_" + side)} ${base}`,
    onclick: () => run(() => insertAt(colIndex, side, base)),
  }, `+${base}`);

  const pop = h("div", { class: "tr-popover", role: "dialog", "aria-label": t("tr_mutate") },
    h("div", { class: "tr-pop-head" },
      h("b", {}, cell.wtPos == null ? t("tr_inserted") : t("tr_pos", { n: cell.wtPos + 1 })),
      h("span", { class: "muted" }, cell.mut == null ? t("tr_deleted_short")
        : cell.edited ? `${cell.wt ?? "–"} → ${cell.mut}` : t("tr_base", { base: cell.mut }))),
    h("div", { class: "tr-pop-sec" },
      h("b", { class: "tr-pop-label" }, t("tr_substitute")),
      h("div", { class: "tr-pop-row" }, TR_BASES.map(substituteButton))),
    h("div", { class: "tr-pop-sec" },
      h("b", { class: "tr-pop-label" }, t("tr_insert_before")),
      h("div", { class: "tr-pop-row" }, TR_BASES.map(base => insertButton(base, "before")))),
    h("div", { class: "tr-pop-sec" },
      h("b", { class: "tr-pop-label" }, t("tr_insert_after")),
      h("div", { class: "tr-pop-row" }, TR_BASES.map(base => insertButton(base, "after")))),
    h("button", {
      class: "tr-pop-del", type: "button", disabled: cell.mut == null,
      onclick: () => run(() => deleteAt(colIndex)),
    }, t("tr_delete")));

  document.body.append(pop);
  // anchored to the clicked base: it follows that base while the grid scrolls and never covers it
  const place = () => {
    const rect = anchorEl.getBoundingClientRect();
    const width = pop.offsetWidth;
    const height = pop.offsetHeight;
    const left = Math.min(window.innerWidth - width - 8, Math.max(8, rect.left + rect.width / 2 - width / 2));
    const below = rect.bottom + 8;
    const top = below + height > window.innerHeight - 8 ? Math.max(8, rect.top - height - 8) : below;
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  };
  place();

  const onPointer = e => { if (!pop.contains(e.target)) closeTranslatePopover(); };
  const onKey = e => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();     // the first Escape closes the menu, the next one leaves the tool
    closeTranslatePopover();
  };
  const onViewport = () => {
    if (!anchorEl.isConnected) return closeTranslatePopover();
    place();
  };
  document.addEventListener("pointerdown", onPointer, true);
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("resize", onViewport);
  window.addEventListener("scroll", onViewport, true);

  trPopover = {
    el: pop,
    off: () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onViewport);
      window.removeEventListener("scroll", onViewport, true);
    },
  };
  pop.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
}

function closeTranslatePopover() {
  if (!trPopover) return false;
  const { el, off } = trPopover;
  off();
  el.remove();
  trPopover = null;
  if (trFocus?.isConnected) trFocus.focus({ preventScroll: true });
  trFocus = null;
  return true;
}

// --- amino acids: letter sprint ----------------------------------------------------------------------
let sprint = null;                     // { game, started, time, flash, record }
let sprintTimer = null;

const formatTime = ms => {
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
};
const stopSprintTimer = () => { clearInterval(sprintTimer); sprintTimer = null; };

function openSprint() {
  stopSprintTimer();
  const game = createSprint({ letters: aas.map(a => a.one) });
  sprint = { game, started: performance.now(), time: null, flash: false, record: false };
  sprintTimer = setInterval(() => {
    const el = document.getElementById("sp-time");
    if (el) el.textContent = formatTime(performance.now() - sprint.started);
  }, 100);
  view = "sprint";
  window.scrollTo(0, 0);
  render();
}

function pressSprint(key) {
  const { game } = sprint;
  const res = game.answer(key);
  if (!res) return;
  if (res.first) {
    const correct = res.result === "correct";
    store.recordAnswer([res.target], correct);
    if (correct) store.addXp(XP_SPRINT);
  }
  sprint.flash = res.result === "correct";
  if (game.finished()) {
    stopSprintTimer();
    sprint.time = performance.now() - sprint.started;
    sprint.record = store.finishSprint(sprint.time);
  }
  render();
}

function renderSprint() {
  const { game } = sprint;
  const head = toolHeader("tool_sprint", "sprint_sub");
  const best = store.get().sprint.best;

  if (game.finished()) {
    const missed = game.missed();
    const stat = (value, label) => h("div", {}, h("b", {}, value), h("span", { class: "muted" }, t(label)));
    return app.replaceChildren(h("div", { class: "page" }, head,
      h("section", { class: "block sp-end" },
        h("h2", {}, sprint.record ? t("sprint_record") : t("sprint_done")),
        h("div", { class: "result-stats" },
          stat(formatTime(sprint.time), "sprint_time"), stat(formatTime(best), "sprint_best"),
          stat(`${Math.round(100 * game.firstTryCorrect() / game.total)}%`, "accuracy")),
        missed.length
          ? h("div", { class: "block" }, h("p", { class: "muted" }, t("sprint_missed")),
            h("div", { class: "codonchips" }, missed.map(one => h("span", { class: "codonchip" }, `${one} · ${nameOf(byOne[one])}`))))
          : h("p", {}, t("sprint_clean")),
        h("div", { class: "result-actions" },
          h("button", { class: "btn primary big", onclick: openSprint }, t("practiseAgain")),
          h("button", { class: "btn big", onclick: backHome }, t("toPath"))))));
  }

  const a = byOne[game.current()];
  const wrong = game.correcting();
  app.replaceChildren(h("div", { class: "page" }, head,
    h("section", { class: "block" },
      h("div", { class: "chips sp-stats" },
        h("span", { class: "chip" }, h("b", {}, `${game.done()} / ${game.total}`)),
        h("span", { class: "chip" }, h("b", {}, String(game.mistakes())), h("span", { class: "muted" }, t("sprint_mistakes"))),
        best ? h("span", { class: "chip" }, h("span", { class: "muted" }, t("sprint_best")), h("b", {}, formatTime(best))) : null),
      h("div", { class: "bar sp-bar" }, h("i", { style: `width:${100 * game.done() / game.total}%` })),
      h("div", { class: "sp-time", id: "sp-time", role: "timer", "aria-label": t("sprint_time") }, formatTime(performance.now() - sprint.started)),
      h("div", { class: `sp-card${wrong ? " bad" : sprint.flash ? " good" : ""}`, role: "status", "aria-live": "polite" },
        h("b", { class: "sp-name" }, nameOf(a)),
        wrong ? h("span", { class: "sp-fix" }, t("sprint_fix", { one: a.one, three: a.three }))
          : h("span", { class: "muted" }, t("pressKey"))),
      h("div", { class: "pad" }, Object.keys(byOne).sort().map(one => h("button", { class: "padkey", onclick: () => pressSprint(one) }, one))))));
}

// --- main -----------------------------------------------------------------------------------------------------
function render() {
  if (view !== "sprint") stopSprintTimer();
  if (view !== "translate") closeTranslatePopover();   // the menu belongs to the tool, not the page
  if (view === "lesson" && session) renderLesson();
  else if (view === "result" && session) renderResult();
  else if (view === "wheel") renderWheel();
  else if (view === "translate") renderTranslate();
  else if (view === "sprint") renderSprint();
  else renderHome();
}

// a form field or a dialog owns the keyboard: digits there are text, not answers
const isTypingTarget = el => Boolean(el) && ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);

function onKey(e) {
  // an open dialog owns the keyboard, and a handler that already acted (the AI chat composer) stops here
  if (document.querySelector(".overlay") || e.defaultPrevented) return;
  if (view === "wheel" || view === "translate") { if (e.key === "Escape") backHome(); return; }
  if (view === "sprint") {
    if (e.key === "Escape") backHome();
    else if (!e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat && /^[a-z]$/i.test(e.key)) pressSprint(e.key.toUpperCase());
    return;
  }
  if (view !== "lesson" || !ui || e.metaKey || e.ctrlKey) return;
  // Enter must also work while the answer input has the focus (typed amino acid names are submitted this way)
  if (e.key === "Enter") { e.preventDefault(); ui.enter(); }
  // 1-4 also rate an item in a mixed round, unless the learner is typing in the tutor chat
  else if (/^[1-9]$/.test(e.key) && !isTypingTarget(e.target)) ui.digit(Number(e.key));
}

async function init() {
  store.load();
  setLang(store.get().lang);
  applyTheme();
  try {
    const res = await fetch("data/amino_acids.json");
    if (!res.ok) throw new Error(res.status);
    aas = await res.json();
    byOne = Object.fromEntries(aas.map(a => [a.one, a]));
  } catch (e) {
    app.textContent = t("dataError");
    return;
  }
  document.addEventListener("keydown", onKey);
  render();
}

// js/tests.js imports renderMarkdown from this module; without the app shell there is nothing to start
if (app) init();
