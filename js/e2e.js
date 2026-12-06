// Clicks through the whole app in an iframe, the way a learner would, and checks what appears on screen.
import { AMINO_UNITS, GENETIC_UNITS, BASES, CODONS, GENETIC_CODE, codonsOf } from "./questions.js?v=20261206o";
import { setLang, LANGS, t } from "./i18n.js?v=20261206o";

const KEY = "biocore.aminoacids.v2";
const BACKUP = "biocore.e2e.backup";
const UNIPROT_TP53 = "https://rest.uniprot.org/uniprotkb/P04637.fasta";

const aas = await (await fetch("data/amino_acids.json")).json();
const frame = document.getElementById("app-frame");
const out = document.getElementById("out");
const failures = [];
const log = [];
let checks = 0;
let where = "start";

const check = (ok, message) => {
  checks += 1;
  if (!ok && failures.length < 30) failures.push(`[${where}] ${message}`);
};
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(test, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (test()) return true; await wait(20); }
  return false;
}

const win = () => frame.contentWindow;
const doc = () => frame.contentDocument;
const $ = sel => doc().querySelector(sel);
const $$ = sel => [...doc().querySelectorAll(sel)];
const click = (el, what) => { if (!el) throw new Error(`nothing to click: ${what}`); el.click(); };
const press = key => doc().body.dispatchEvent(new (win().KeyboardEvent)("keydown", { key, bubbles: true }));
const saved = () => JSON.parse(win().localStorage.getItem(KEY) ?? "null");

async function loadApp() {
  await new Promise(resolve => { frame.onload = resolve; frame.src = `index.html?run=${Math.random()}`; });
  const w = win();
  w.addEventListener("error", e => check(false, `page error: ${e.message}`));
  w.addEventListener("unhandledrejection", e => check(false, `unhandled rejection: ${e.reason}`));
  w.console.error = (...a) => check(false, `console.error: ${a.join(" ")}`);
  w.confirm = () => true;
  if (!await until(() => $(".page"))) throw new Error("the app did not render");
}

// no unfilled placeholder, no "undefined"/"NaN", no sideways scrolling
function checkScreen(label) {
  const text = $("#app").innerText;
  const bad = text.match(/\{\w+\}|undefined|NaN|\[object/);
  check(!bad, `${label}: broken text "${bad?.[0]}"`);
  const wide = doc().documentElement.scrollWidth - doc().documentElement.clientWidth;
  const edge = doc().documentElement.clientWidth;
  const culprit = wide > 1 ? $$("#app *").find(el => el.getBoundingClientRect().right > edge + 1) : null;
  check(wide <= 1, `${label}: the page scrolls sideways by ${wide}px (first element too wide: ${culprit?.tagName} class="${culprit?.className}")`);
}

const chooseLang = async lang => { click($$(".seg:not(.mods) button")[LANGS.indexOf(lang)], "language"); setLang(lang); await wait(0); };
const chooseModule = async id => { click($$(".seg.mods button")[id === "amino" ? 0 : 1], "module"); await wait(0); };
const goHome = async () => { if ($(".toolbar .icon-btn")) click($(".toolbar .icon-btn"), "back"); await wait(0); };

// --- lessons ------------------------------------------------------------------------------------
// The test cannot see the answers. It guesses, reads the correction the app shows, and must then be
// accepted when the question comes back — so right and wrong answers are both exercised.
const memory = new Map();
const stats = { right: 0, wrong: 0, types: new Set() };

function signature() {
  // the drawing is recognised by its geometry and atom labels: the SVG's internal ids change on every render
  const structure = $$(".q-structure svg line, .q-structure svg text")
    .map(el => ["x1", "y1", "x2", "y2", "x", "y"].map(a => el.getAttribute(a)).join(",") + el.textContent).join(";");
  const options = $$(".opt").map(o => o.dataset.id).sort().join("|");
  return [$(".q-prompt").textContent, $(".q-big")?.textContent ?? "", options, structure].join("#");
}

function answerFromFeedback() {
  const text = $(".fb-answer")?.textContent;
  if (!text) return null;
  const [before, after] = t("answerIs", { a: "\u0000" }).split("\u0000");
  return text.slice(before.length, text.length - after.length);
}

async function answerQuestion() {
  const sig = signature();
  if ($(".matchgrid")) {
    stats.types.add("match");
    const [left, right] = $$(".matchgrid > div").map(col => [...col.children]);
    // the right column is reshuffled when the question comes back, so the pairs found are remembered
    const known = memory.get(sig), found = new Map();
    for (const l of left) {
      click(l, "left side of a pair");
      const partner = right.find(r => r.textContent === known?.get(l.textContent));
      for (const r of partner ? [partner, ...right] : right) { if (l.classList.contains("good")) break; if (!r.disabled) r.click(); }
      check(l.classList.contains("good"), `no partner accepted for "${l.textContent}"`);
      found.set(l.textContent, right.find(r => r.dataset.id === l.dataset.id)?.textContent);
    }
    memory.set(sig, found);
  } else if ($(".answer")) {
    stats.types.add($(".answer.single") ? "key" : "type");
    const input = $(".answer"), single = input.classList.contains("single");
    const known = memory.get(sig);
    input.value = known ?? (single ? "z" : "zzzz");
    input.dispatchEvent(new (win().Event)("input", { bubbles: true }));
    if (!single) press("Enter");
  } else {
    stats.types.add("choice");
    const options = $$(".opt");
    check(options.length >= 2, `only ${options.length} options`);
    const known = memory.get(sig);
    const index = Math.max(0, options.findIndex(o => o.dataset.id === known));
    click(options[index], "option");
    click($(".lfoot .btn.primary"), "check");
  }
  check(await until(() => $(".fb")), "no feedback after answering");
  const good = $(".lfoot").classList.contains("good");
  good ? stats.right++ : stats.wrong++;
  check(Boolean($(".fb-explain")?.textContent.trim()), "feedback without an explanation");
  checkScreen("feedback");
  if (!good && !$(".matchgrid")) {
    const correct = $(".opt.good")?.dataset.id ?? answerFromFeedback();
    check(Boolean(correct), "a wrong answer does not show the correct one");
    check(!memory.has(sig), `the answer shown as correct was rejected later: ${$(".q-prompt").textContent}`);
    memory.set(sig, correct);
  }
}

async function playRound(label) {
  where = label;
  let n = 0;
  const asked = [];
  while ($(".lesson") && n < 60) {
    checkScreen("question");
    const question = `${$(".q-prompt").textContent} ${$(".q-big")?.textContent ?? ""} ${$$(".opt").map(o => o.dataset.id).join("|")}`;
    await answerQuestion();
    asked.push(`${question} => ${$(".lfoot").classList.contains("good") ? "accepted" : `rejected, shown: ${$(".opt.good")?.dataset.id ?? $(".fb-answer")?.textContent}`}`);
    click($(".lfoot .btn"), "continue");
    await wait(0);
    n += 1;
  }
  check(Boolean($(".result")), `the round did not reach the result screen after ${n} questions`);
  if (!$(".result")) throw new Error(`round stuck; last questions:\n    ${asked.slice(-6).join("\n    ")}`);
  checkScreen("result");
  click($(".result-actions .btn.primary"), "back to path");
  await wait(0);
}

async function lessons(moduleId, units) {
  where = moduleId;
  await chooseModule(moduleId);
  const total = units.flatMap(u => u.lessons).length;
  check($$(".node").length === total, `expected ${total} lessons on the path`);
  for (let i = 0; i < total; i++) {
    const node = $$(".node")[i];
    check(!node.disabled, `lesson ${i + 1} is still locked after finishing the one before`);
    click(node, "lesson");
    await wait(0);
    await playRound(`${moduleId} lesson ${i + 1}`);
    check($$(".node")[i].classList.contains("done"), `lesson ${i + 1} is not marked as done`);
  }
  where = `${moduleId} review`;
  const review = $$(".goal-actions .btn")[1];
  check(!review.disabled, "review is not available after the lessons");
  click(review, "review");
  await wait(0);
  await playRound(`${moduleId} review`);
  log.push(`${moduleId}: ${total} lessons and a review`);
}

// --- tools ---------------------------------------------------------------------------------------
async function aminoCards() {
  where = "amino acid cards";
  await chooseModule("amino");
  check($$(".tile").length === 20, "there must be 20 tiles");
  for (let i = 0; i < 20; i++) {
    click($$(".tile")[i], "tile");
    check(Boolean($(".sheet")), "the card did not open");
    check(await until(() => $(".structure-host svg path, .structure-host svg line"), 3000), `no 2D structure on card ${i + 1}`);
    check(!/undefined|NaN|\{/.test($(".sheet").innerText), "broken text on a card");
    click($(".sheet .close"), "close card");
    check(!$(".sheet"), "the card did not close");
  }
}

async function sprint() {
  where = "letter sprint";
  await chooseModule("amino");
  click($(".toolcard"), "letter sprint");
  const nameKey = { en: "name", cs: "name_cs", sk: "name_sk" }[saved()?.lang ?? "en"];
  const target = () => aas.find(a => a[nameKey] === $(".sp-name")?.textContent)?.one;
  const first = target();
  check(Boolean(first), "the sprint does not show an amino acid name");
  press(first === "A" ? "g" : "a");
  check(Boolean($(".sp-card.bad")), "a wrong letter is not reported");
  press(first.toLowerCase());
  const solved = new Set();
  for (let n = 0; $(".sp-name") && n < 40; n++) { solved.add(target()); press(target().toLowerCase()); }
  check(Boolean($(".sp-end")) && solved.size === 20, `the sprint did not go through all 20 (${solved.size})`);
  check(saved().sprint.best > 0, "the best time was not saved");
  checkScreen("sprint result");
  press("Escape");
  check(Boolean($(".tiles")), "Esc does not return home");
}

async function wheel() {
  where = "codon wheel";
  await chooseModule("genetic");
  click($$(".toolcard")[0], "codon wheel");
  for (const codon of CODONS) {
    [...codon].forEach((base, ring) => click($$(".wheel .base")[ring * 4 + BASES.indexOf(base)], "base"));
    const shown = `${$(".rd-codon").textContent}>${$(".wheel-center").textContent}`;
    check(shown === `${codon}>${GENETIC_CODE[codon]}`, `wheel shows ${shown}, expected ${codon}>${GENETIC_CODE[codon]}`);
  }
  for (let i = 0; i < 20; i++) {
    const chip = $$(".aa-chip")[i], one = chip.textContent;
    click(chip, "amino acid");
    check($$(".codonchip").map(c => c.textContent).join() === codonsOf(one).join(), `wrong codon list for ${one}`);
    click($$(".aa-chip")[i], "amino acid");
  }
  checkScreen("codon wheel");
  await goHome();
}

async function translateTool() {
  where = "translate & mutate (internet)";
  await chooseModule("genetic");
  click($$(".toolcard")[1], "translate");
  // the tool opens on the canonical TP53 transcript; the loader offers paste and file as well
  if (!await until(() => $(".tr-grid"), 30000)) {
    check(false, "the TP53 mRNA did not load from Ensembl");
    return goHome();
  }
  checkScreen("translate");
  check($(".tr-meta").textContent.includes("ENST"), "the resolved transcript id is shown next to the gene");
  const protein = $(".prot-seq")?.textContent ?? "";
  try {
    const fasta = await (await fetch(UNIPROT_TP53)).text();
    const reference = fasta.split("\n").slice(1).join("").trim();
    check(protein === reference, `translation (${protein.length} aa) differs from UniProt P04637 (${reference.length} aa)`);
  } catch (e) {
    check(false, `could not load the UniProt reference: ${e.message}`);
  }

  // a short pasted sequence, so every rule below can be checked by eye
  const pasteSummary = $(".tr-paste > summary");
  click(pasteSummary, "paste a sequence");
  const textarea = $(".tr-textarea");
  const loadButton = $(".tr-paste .btn.primary");
  textarea.value = ">demo\nAUG GCU AAA UGG UAA";
  textarea.dispatchEvent(new (win().Event)("input", { bubbles: true }));
  click(loadButton, "load the pasted sequence");
  check(await until(() => $$(".tr-row.wt .tr-nt").length === 15), "the pasted sequence did not reach the grid");
  checkScreen("translate pasted");

  const wtRow = () => $$(".tr-row.wt .tr-nt");
  const mutRow = () => $$(".tr-row.mut .tr-nt");
  const wtText = () => wtRow().map(b => b.textContent).join("");
  const mutText = () => mutRow().map(b => b.textContent).join("");
  const gridHeight = () => Math.round($(".tr-grid").getBoundingClientRect().height);
  const badge = () => $(".tr-badge")?.textContent ?? "";
  const pick = text => [...$$(".tr-popover .tr-pop-btn")].find(b => b.textContent === text);

  check(wtText() === "AUGGCUAAAUGGUAA" && mutText() === "AUGGCUAAAUGGUAA", "both tracks show the same untouched sequence");
  check($$(".tr-row.wt .tr-aa").length === 5, "every codon gets an amino acid badge, including the stop");

  // substitution through the popover: AAA -> AGA, Lys -> Arg
  const height = gridHeight();
  click(wtRow()[7], "the second base of codon 3");
  check(Boolean($(".tr-popover")), "clicking a nucleotide opens the mutation menu");
  click(pick("G"), "substitute with G");
  check(!$(".tr-popover"), "the menu closes after a mutation");
  check(badge().includes("Missense"), `a Lys -> Arg change should be a missense mutation, banner says "${badge()}"`);
  check(mutRow()[7].textContent === "G" && mutRow()[7].classList.contains("sub"), "the substituted base is highlighted");
  check(wtRow()[7].textContent === "A", "the wild-type reference still shows the original base");
  check(gridHeight() === height, `the grid changed height after a substitution (${height} -> ${gridHeight()})`);
  check($(".tr-row").children.length === 15, "a substitution adds no column");

  // deletion: the gap stays in its own column and the downstream bases keep their pairing
  const beforeDelete = wtText();
  click(mutRow()[7], "the mutated base");
  click($(".tr-popover .tr-pop-del"), "delete the base");
  check(mutRow()[7].textContent.trim() === "–" && mutRow()[7].classList.contains("del"),
    "a deletion leaves a gap placeholder in the mutated track");
  check(wtRow()[7].textContent === "A", "the deleted column still shows the wild-type base above the gap");
  check(wtText() === beforeDelete, "a deletion must not move the wild-type reference");
  check(mutRow().filter(b => !b.classList.contains("gap")).length === 14, "the mutated track is one base shorter");
  check(badge().includes("Frameshift"), `deleting one base is a frameshift, banner says "${badge()}"`);

  // undo brings the substituted base back, reset returns to the wild type
  click($$(".tr-actions .btn")[0], "undo");
  check(mutRow()[7].textContent === "G", "undo brings the substituted base back");
  click($$(".tr-actions .btn")[1], "reset to wild type");
  check(mutText() === "AUGGCUAAAUGGUAA", "reset restores the wild type");
  check(badge().includes("Wild-Type"), `reset should report the wild type, banner says "${badge()}"`);

  // insertion: the wild-type track gets a spacer so nothing downstream shifts sideways
  click(wtRow()[4], "a base in codon 2");
  click(pick("+A"), "insert A before this base");
  check(mutRow().length === 16, "an insertion adds one column");
  check($$(".tr-row.wt .tr-nt.gap").length === 1, "the wild-type track shows a spacer beside the insertion");
  check(badge().includes("Frameshift"), `inserting one base is a frameshift, banner says "${badge()}"`);
  click($$(".tr-actions .btn")[1], "reset to wild type");

  // an invalid pasted sequence is refused without losing the loaded one
  const area = $(".tr-textarea");
  area.value = "AUG?C";
  area.dispatchEvent(new (win().Event)("input", { bubbles: true }));
  click($(".tr-paste .btn.primary"), "load an invalid sequence");
  check(Boolean($(".tr-note.bad")), "an invalid sequence is refused with a message");
  check(wtRow().length === 15, "a refused sequence leaves the loaded one in place");
  checkScreen("translate refused");

  await goHome();
}

// --- settings, persistence, small screen -----------------------------------------------------------
async function settings() {
  for (const lang of LANGS) {
    where = `language ${lang}`;
    await chooseLang(lang);
    for (const id of ["amino", "genetic"]) { await chooseModule(id); checkScreen(`home ${id}`); }
    await chooseModule("amino");
    click($(".tile"), "tile"); check(!/undefined|\{/.test($(".sheet").innerText), "broken card"); click($(".sheet .close"), "close");
    await sprint();
    for (const [id, units] of [["amino", AMINO_UNITS], ["genetic", GENETIC_UNITS]]) {
      await chooseModule(id);
      click($(".node"), "lesson"); await wait(0);
      await playRound(`${lang} ${units[0].lessons[0].id}`);
    }
  }
  await chooseLang("sk");
  where = "persistence";
  const theme = () => doc().documentElement.dataset.theme;
  const before = theme();
  click($(".top .tools .icon-btn"), "theme");
  check(theme() !== before, "the theme did not change");
  const state = saved(), chosen = theme();
  await loadApp();
  check(saved().xp === state.xp && theme() === chosen && saved().lang === "sk", "progress or settings were lost on reload");
  check($(".chip.bolt b").textContent === String(state.xp), "XP shown after reload does not match");
  where = "reset";
  click($(".foot .link"), "reset progress");
  check(saved().xp === 0 && saved().lang === "sk" && saved().sprint.best === null, "reset must clear progress and keep the language");
  check($(".chip.bolt b").textContent === "0", "XP is still shown after reset");
}

async function smallScreen() {
  frame.style.width = "390px";
  await chooseLang("sk");
  for (const id of ["amino", "genetic"]) {
    where = `390px ${id}`;
    await chooseModule(id);
    checkScreen("home");
    for (let i = 0; i < $$(".toolcard").length; i++) {
      click($$(".toolcard")[i], "tool");
      await until(() => !$(".toolcard") && ($(".tr-grid") || $(".wheel") || $(".sp-card")), 30000);
      checkScreen(`tool ${i + 1}`);
      await goHome();
    }
    click($(".node"), "lesson"); await wait(0);
    await playRound(`390px ${id} lesson`);
  }
  frame.style.width = "";
}

// --- mixed practice (Anki SRS) and hidden questions -----------------------------------------------
async function practiceMenu() {
  where = "practice menu";
  await chooseModule("amino");
  check(Boolean($(".anki")), "the Mixed Practice card is missing on the home screen");
  click($$(".anki-actions .btn")[1], "topics");
  check(Boolean($(".practice-sheet")), "the practice menu did not open");
  const boxes = () => $$(".practice-topic input");
  check(boxes().length >= 16, `the practice menu lists only ${boxes().length} topics`);
  check(boxes().every(b => b.checked), "every topic is enabled by default");
  check($$(".practice-group").length >= 2, "the practice menu does not group the topics by module");
  click($$(".practice-bulk .btn")[1], "deselect all");
  check(boxes().every(b => !b.checked), "deselect all did not clear the boxes");
  check(Boolean($(".practice-foot .btn").disabled), "Start Practice is enabled with no topic selected");
  click($$(".practice-bulk .btn")[0], "select all");
  check(boxes().every(b => b.checked), "select all did not check every topic");
  click($(".practice-sheet .close"), "close the practice menu");
  check(!$(".practice-sheet"), "the practice menu did not close");
  checkScreen("home after the practice menu");
}

async function playAnkiRound(label) {
  where = label;
  let n = 0;
  while ($(".lesson") && n < 80) {
    checkScreen("mixed practice question");
    check(Boolean($(".q-badge")), "a mixed-practice question shows no topic/state badge");
    await answerQuestion();
    check(Boolean($(".lfoot .ai-setup")), "the AI tutor is not offered inside a mixed round");
    const ratings = $$(".anki-ratings .rating");
    check(ratings.length === 4, `expected 4 rating buttons, found ${ratings.length}`);
    check(ratings.every(b => /\d/.test(b.querySelector(".rating-next")?.textContent ?? "")),
      "a rating button does not show its next interval");
    if (!$(".lfoot").classList.contains("good"))
      check(Boolean($(".rating.suggested")), "Again is not suggested after a wrong answer");
    click(ratings[2], "Good");                        // always Good, so the round always ends
    await wait(0);
    n += 1;
  }
  check(Boolean($(".result")), `the mixed round did not reach the result screen after ${n} questions`);
  checkScreen("mixed practice result");
  click($(".result-actions .btn.primary"), "back to path");
  await wait(0);
}

async function hideQuestion() {
  where = "hide a question";
  await chooseModule("amino");
  click($(".node"), "lesson");
  await wait(0);
  const shown = () => `${$(".q-prompt")?.textContent} ${$(".q-big")?.textContent ?? ""}`;
  const before = shown();
  click($(".dont-ask"), "do not ask this question again");
  await wait(0);
  check((saved().mutedQuestions ?? []).length === 1, "the question was not hidden");
  check(Boolean($(".lesson")) || Boolean($(".result")), "hiding a question left the screen empty");
  check(shown() !== before, "hiding a question did not move on to another one");
  click($(".ltop .icon-btn"), "quit");
  await wait(0);
  check(Boolean($(".page")), "quitting the lesson did not return home");
  const links = $$(".foot-links .link");
  check(links.length === 2, "the Restore hidden questions link is missing in the footer");
  click(links[1], "restore hidden questions");
  await wait(0);
  check((saved().mutedQuestions ?? []).length === 0, "the hidden questions were not restored");
  check($$(".foot-links .link").length === 1, "the restore link is still shown after restoring");
  where = "mixed practice round";
  click($(".anki-actions .btn.primary"), "start practice");
  await wait(0);
  check(Boolean($(".lesson")), "the mixed practice round did not start");
  await playAnkiRound("mixed practice round");
}

// --- run -------------------------------------------------------------------------------------------
const store = window.localStorage;
// an interrupted earlier run left the learner's progress in the backup: keep that one
if (store.getItem(BACKUP) === null) store.setItem(BACKUP, JSON.stringify(store.getItem(KEY)));
try {
  store.removeItem(KEY);
  setLang("en");
  await loadApp();
  for (const step of [aminoCards, () => lessons("amino", AMINO_UNITS), () => lessons("genetic", GENETIC_UNITS),
    sprint, wheel, translateTool, settings, smallScreen, practiceMenu, hideQuestion]) {
    try {
      await step();
    } catch (e) {
      check(false, `stopped: ${e.message}`);
      await loadApp();
      setLang(saved()?.lang ?? "en");
    }
    out.textContent = `running… ${checks} checks so far (${where})`;
  }
} catch (e) {
  check(false, `stopped: ${e.message}`);
} finally {
  frame.src = "about:blank";
  const original = JSON.parse(store.getItem(BACKUP));
  original === null ? store.removeItem(KEY) : store.setItem(KEY, original);
  store.removeItem(BACKUP);
}

const summary = `${failures.length ? "FAIL" : "PASS"}: ${checks} click-through checks; ${stats.right} answers accepted, ${stats.wrong} rejected; question types: ${[...stats.types].sort().join(", ")}`;
out.textContent = [summary, ...log, ...failures].join("\n");
document.title = failures.length ? "FAIL" : "PASS";
// run_tests.py listens for this; on a plain web server the request is simply refused
if (new URLSearchParams(location.search).has("report")) fetch("/report", { method: "POST", body: out.textContent });
