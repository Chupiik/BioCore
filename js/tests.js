// Generates many rounds in every language and checks the invariants a quiz must have:
// exactly one correct option, no duplicate options, answers that match the data table.
import {
  AMINO_UNITS, GENETIC_UNITS, CODONS, GENETIC_CODE, PROPERTY_IDS, STOP_CODONS, START_CODON,
  aaOfCodon, buildAnkiRound, codonsOf, createGenerator, getPracticeTopics, translate,
} from "./questions.js?v=20261206o";
import { setLang, LANGS, t } from "./i18n.js?v=20261206o";
import { completionBody, parseTailoredQuestions, REASONING_EFFORTS } from "./ai.js?v=20261206o";
import { createSprint } from "./sprint.js?v=20261206o";
import { renderMarkdown, TOOL_GUIDES, toolTutorSystemPrompt, translateTutorContext, wheelTutorContext } from "./app.js?v=20261206o";
import * as store from "./store.js?v=20261206o";
import {
  analyze, createAlignment, deleteColumn, insertColumn, mutatedSequence, sanitizeSequence,
  substituteColumn, windowSlice,
} from "./translator.js?v=20261206o";

const aas = await (await fetch("data/amino_acids.json")).json();
const out = document.getElementById("out");
const failures = [];
let checks = 0;
const kinds = new Set();

const check = (ok, message, q) => {
  checks += 1;
  if (!ok && failures.length < 25) failures.push(`${message}  [${q?.kind ?? ""} ${JSON.stringify(q?.big ?? q?.prompt ?? "")}]`);
};

function checkQuestion(q) {
  kinds.add(q.kind);
  check(Boolean(q.prompt) && !q.prompt.includes("{"), "prompt missing or has an unfilled placeholder", q);
  check(Boolean(q.explain) && !q.explain.includes("{"), "explanation missing or has an unfilled placeholder", q);
  // spaced repetition needs a key: a one-letter amino acid code, or a three-letter codon
  const keys = q.keys ?? q.aas;
  check(keys.length > 0 && keys.every(k => typeof k === "string" && k.length >= 1 && k.length <= 3), "question has no progress key", q);
  check((q.aas ?? []).every(l => aas.some(a => a.one === l)), "question refers to an unknown amino acid", q);

  if (q.type === "choice") {
    const ids = q.options.map(o => o.id), labels = q.options.map(o => o.label);
    check(q.options.length >= 2 && q.options.length <= 4, "unexpected number of options", q);
    check(new Set(ids).size === ids.length, "duplicate option ids", q);
    check(new Set(labels).size === labels.length, "duplicate option labels", q);
    check(labels.every(l => l && !String(l).includes("undefined") && !String(l).includes("{")), "bad option label", q);
    const right = q.options.filter(o => q.isCorrect(o.id));
    check(right.length === 1, `expected exactly 1 correct option, found ${right.length}`, q);
    check(right[0]?.label === q.correctLabel, "correctLabel does not match the correct option", q);
    if (q.smiles) check(aas.some(a => a.smiles === q.smiles), "structure is not from the data table", q);
  } else if (q.type === "type") {
    check(!q.single || q.correctLabel.length === 1, "a single-key question must have a one-letter answer", q);
    check(q.isCorrect(q.correctLabel), "the correct label is not accepted", q);
    check(!q.isCorrect("") && !q.isCorrect("zzzz"), "garbage accepted as correct", q);
  } else if (q.type === "match") {
    const lefts = q.pairs.map(p => p.left), rights = q.pairs.map(p => p.right);
    check(q.pairs.length >= 3, "too few pairs", q);
    check(new Set(lefts).size === lefts.length && new Set(rights).size === rights.length, "duplicate match entries", q);
  } else {
    check(false, `unknown question type ${q.type}`, q);
  }
}

// every amino acid is in exactly one unit-1 lesson
const unit1 = AMINO_UNITS[0].lessons.flatMap(l => [...l.aas]).sort().join("");
check(unit1 === aas.map(a => a.one).sort().join(""), "unit 1 lessons must cover the 20 amino acids exactly once");

// wrong options are chosen to be confusable: Gln must always come with Glu and Gly (same first letter and
// start of code), Pro with Phe; they are not random letters
setLang("en");
const lookalikes = { Q: ["E", "G"], P: ["F"], W: ["T", "Y"] };
for (const [target, expected] of Object.entries(lookalikes)) {
  const g = createGenerator({ aas, progress: { strength: () => 0, due: () => false } });
  const asked = Array.from({ length: 60 }, () => g.buildRound({ id: "x", plan: "codes", aas: target }, 10)).flat()
    .filter(q => q.type === "choice");
  check(asked.length > 0, `no choice questions generated for ${target}`);
  asked.forEach(q => check(expected.every(l => q.options.some(o => o.id === l)),
    `${target} should be offered together with ${expected.join(", ")}`, q));
}

// accents are optional when typing Czech / Slovak names
setLang("cs");
const gen = createGenerator({ aas, progress: { strength: () => 3, due: () => false } });
const typed = Array.from({ length: 300 }, () => gen.buildRound(AMINO_UNITS[0].lessons[0], 10)).flat().find(q => q.type === "type" && q.kind.endsWith(">name"));
if (typed) {
  const plain = typed.correctLabel.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
  check(typed.isCorrect(plain), "accent-free, upper-case Czech name should be accepted", typed);
}

for (const lang of LANGS) {
  setLang(lang);
  for (let run = 0; run < 40; run++) {
    // vary the learner's progress so weighted picking is exercised
    const strengths = Object.fromEntries(aas.map(a => [a.one, Math.floor(Math.random() * 6)]));
    const progress = { strength: l => strengths[l], due: () => Math.random() < 0.3 };
    const generator = createGenerator({ aas, progress });
    for (const unit of AMINO_UNITS) for (const lesson of unit.lessons)
      generator.buildRound(lesson, 10).forEach(checkQuestion);
    const pool = aas.filter(() => Math.random() < 0.4).concat(aas.slice(0, 4));
    generator.buildRound({ id: "review", plan: "review", pool: [...new Set(pool)] }, 10).forEach(checkQuestion);
  }
}

// --- genetic code: the table itself must match NCBI table 1 ------------------------------------
setLang("en");
check(CODONS.length === 64, `the standard code has 64 codons, found ${CODONS.length}`);
check(new Set(CODONS).size === 64, "duplicate codons");
check(CODONS.every(c => /^[UCAG]{3}$/.test(c)), "codons must be three RNA bases");
check(new Set(Object.values(GENETIC_CODE)).size === 21, "there must be 20 amino acids and the stop symbol");
check([...STOP_CODONS].sort().join(",") === "UAA,UAG,UGA", `the stop codons are UAA, UAG and UGA, found ${STOP_CODONS.join(",")}`);
check(CODONS.filter(c => GENETIC_CODE[c] !== "*").length === 61, "61 codons code for amino acids");
check(GENETIC_CODE[START_CODON] === "M", "AUG is the start codon and codes for methionine");
for (const [one, n] of Object.entries({ M: 1, W: 1, L: 6, S: 6, R: 6, A: 4, G: 4, V: 4, T: 4, P: 4 }))
  check(codonsOf(one).length === n, `${one} should have ${n} codons, found ${codonsOf(one).length}`);
check(aaOfCodon("atg") === "M" && aaOfCodon("TGA") === "*", "DNA codons (T) must be accepted as well");

const tr1 = translate("AUGGCUUAAGGG");
check(tr1.protein === "MA" && tr1.stop === 6, "AUGGCUUAAGGG must translate to MA and stop at nucleotide 6");
check(translate("CAUGGCUUAA", 0).protein === "HGL" && translate("CAUGGCUUAA", 1).protein === "MA",
  "the same sequence in frame +1 and +2 must give different proteins");
check(translate("AUG").stop === null, "a sequence without a stop codon must report stop = null");

// --- genetic code: the anchored alignment engine (js/translator.js) ---------------------------
// The mutation visualiser stands or falls with these rules, so they are checked without a DOM.
{
  const seq = "AUGGCUAAAUGGUAA";                       // Met Ala Lys Trp Stop
  const base = createAlignment(seq);
  const wild = analyze(base, { orfStart: 0 });
  check(wild.consequence.status === "wild" && wild.wtProtein === "MAKW", "an untouched sequence is wild type with the peptide MAKW");
  check(wild.codons.wt.length === 5 && wild.codons.wt[4].aa === "*", "the wild-type track shows four codons and the stop");
  check(wild.cells.length === seq.length && wild.cells.every((cell, i) => cell.wtPos === i),
    "a fresh alignment has one column per base, in order");

  const silent = analyze(substituteColumn(base, 8, "G"), { orfStart: 0 });
  check(silent.consequence.status === "silent" && silent.mutProtein === "MAKW" && silent.consequence.codon === 3,
    "AAA -> AAG keeps lysine: a silent mutation of codon 3");

  const missense = analyze(substituteColumn(base, 7, "G"), { orfStart: 0 });
  check(missense.consequence.status === "missense" && missense.mutProtein === "MARW",
    "AAA -> AGA turns Lys into Arg: a missense mutation");

  const nonsense = analyze(substituteColumn(base, 11, "A"), { orfStart: 0 });
  check(nonsense.consequence.status === "nonsense" && nonsense.mutProtein === "MAK" && nonsense.consequence.codon === 4,
    "UGG -> UGA truncates the peptide at codon 4: a nonsense mutation");

  // zero layout jitter: a deletion keeps its own column, so nothing to its right moves
  const deleted = deleteColumn(base, 4);
  const aligned = analyze(deleted, { orfStart: 0 });
  check(deleted.length === seq.length && deleted[4].mut === null && deleted[4].wtPos === 4,
    "a deletion leaves a fixed-width gap in its own column");
  check(aligned.cells.every((cell, i) => cell.wtPos === i), "no wild-type column moves after a deletion");
  check(aligned.consequence.status === "frameshift" && mutatedSequence(deleted).length === seq.length - 1,
    "deleting one base shifts the reading frame");

  let inframe = base;
  for (const i of [5, 4, 3]) inframe = deleteColumn(inframe, i);        // exactly one codon (GCU)
  check(analyze(inframe, { orfStart: 0 }).consequence.status === "inframe",
    "removing one whole codon is an in-frame deletion");

  let inserted = insertColumn(base, 2, "after", "A");
  inserted = insertColumn(inserted, 3, "after", "G");
  inserted = insertColumn(inserted, 4, "after", "U");
  const insertion = analyze(inserted, { orfStart: 0 });
  check(inserted.length === seq.length + 3 && inserted[3].wt === null && inserted[3].ins === true,
    "an insertion adds a column with an empty wild-type slot");
  check(insertion.consequence.status === "inframe", "inserting three bases keeps the reading frame");
  const insertionWindow = windowSlice(insertion.cells, 0, 9);
  check(insertionWindow.cells.filter(cell => cell.ins).length === 3, "inserted columns travel with their window");

  // an edit in the 5' UTR of the window must not be called a frameshift
  const utr = createAlignment("GGGAUGGCUAAAUGGUAA");
  const outside = analyze(deleteColumn(utr, 0), { orfStart: 3 });
  check(outside.consequence.status === "silent" && outside.mutProtein === outside.wtProtein && outside.consequence.hitCodon === null,
    "a deletion upstream of the start codon leaves the peptide alone");

  // a substitution before a frameshift keeps its own colour, and the shift is reported where it starts
  const mixed = deleteColumn(substituteColumn(base, 7, "G"), 10);
  const mixedView = analyze(mixed, { orfStart: 0 });
  check(mixedView.consequence.status === "frameshift" && mixedView.consequence.codon === 4,
    `the frameshift should be reported at the first deleted base, not at the earlier substitution (got ${mixedView.consequence.codon})`);
  check(mixedView.changed.mut.get(2) === "missense" && mixedView.changed.mut.get(3) === "frameshift",
    "a substitution keeps its missense colour next to a frameshift");

  const windowed = windowSlice(wild.cells, 3, 9);
  check(windowed.cells.length === 9 && windowed.from === 3 && windowed.to === 11,
    "the window shows exactly the bases it was asked for");

  const cleaned = sanitizeSequence(">TP53 test\n1 aug gcu\nAAA tgg\n");
  check(cleaned.ok && cleaned.sequence === "AUGGCUAAAUGG", "a FASTA record is stripped of its header, digits and T");
  const bad = sanitizeSequence("AUG?C");
  check(!bad.ok && bad.error === "invalid" && bad.invalid.includes("?"), "an invalid base is reported");
  check(!sanitizeSequence("  \n>only a header\n").ok, "an empty record is reported as empty");
}

// --- genetic code: the quizzes follow the table and offer exactly one right answer -------------
// Every genetic lesson must teach a concept, and every answer must be derivable from the table.
const readsFromFirstAug = q => translate(q.big, q.big.indexOf(START_CODON));

const rightAnswer = {
  // the DNA spelling ATG is always offered next to AUG, so the U-vs-T trap is exercised
  start: q => q.correctLabel === START_CODON && q.options.some(o => o.id === "ATG"),
  stop: q => STOP_CODONS.includes(q.correctLabel),
  // mutation: the class must follow from the two codons the question is about
  mutation: q => {
    if (q.keys.length !== 2) return q.isCorrect("frameshift");     // frameshift has no codon pair
    const [from, to] = q.keys.map(c => GENETIC_CODE[c]);
    if (from === to) return q.isCorrect("silent");
    return to === "*" ? q.isCorrect("nonsense") : q.isCorrect("missense");
  },
  // reading frame: the first translated amino acid is methionine, read from the first AUG
  frame: q => q.isCorrect("M") && readsFromFirstAug(q).protein[0] === "M",
  // ORF: the length must match an independent translation of the same sequence
  orf: q => {
    const { protein, stop } = readsFromFirstAug(q);
    return stop !== null && q.isCorrect(String(protein.length)) && protein[0] === "M";
  },
  // sequence scan: exactly one window really contains the codon, all windows are equally long
  scan: q => {
    const ids = q.options.map(o => o.id);
    const withStart = ids.filter(s => s.includes(START_CODON));
    return withStart.length === 1 && q.isCorrect(withStart[0]) && new Set(ids.map(s => s.length)).size === 1;
  },
  stopScan: q => {
    const ids = q.options.map(o => o.id);
    const withStop = ids.filter(s => STOP_CODONS.some(c => s.includes(c)));
    return withStop.length === 1 && q.isCorrect(withStop[0]) && new Set(ids.map(s => s.length)).size === 1;
  },
  // DNA/RNA trap: the right answer is RNA, and the DNA spelling of it is always offered as bait
  dnatrap: q => {
    const right = q.options.map(o => o.id).filter(o => q.isCorrect(o));
    return right.length === 1 && /^[UCAG]{3}$/.test(right[0]) && !right[0].includes("T") &&
      q.options.some(o => o.id === right[0].replace(/U/g, "T"));
  },
  // mini-translation: the peptide must be the real translation of the ORF that is shown
  mini: q => {
    const { protein, stop } = translate(String(q.big).replace(/\s/g, ""));
    const three = o => aas.find(a => a.one === o).three;
    if (q.type === "type")
      return stop !== null && protein.length === 3 && q.correctLabel === protein && q.isCorrect(protein);
    const right = q.options.filter(o => q.isCorrect(o.id));
    if (right.length !== 1 || stop === null || protein.length !== 3) return false;
    let at = 0;
    const inOrder = [...protein].every(o => {
      const i = right[0].label.indexOf(three(o), at);
      if (i < 0) return false;
      at = i + three(o).length;
      return true;
    });
    return inOrder && right[0].label.endsWith(t("aa_stop"));
  },
  // frameshift: exactly one base deleted or inserted, and the answer is the real next codon
  shift: q => {
    const [seq, mutated] = String(q.big).split("→").map(s => s.trim());
    const oneDeleted = seq.length === mutated.length + 1 &&
      [...seq].some((_, k) => mutated === seq.slice(0, k) + seq.slice(k + 1));
    const oneInserted = mutated.length === seq.length + 1 &&
      [...mutated].some((_, k) => seq === mutated.slice(0, k) + mutated.slice(k + 1));
    const expected = mutated.slice(0, 3) === START_CODON ? mutated.slice(3, 6) : mutated.slice(0, 3);
    const right = q.options.filter(o => q.isCorrect(o.id));
    return (oneDeleted || oneInserted) && expected.length === 3 && right.length === 1 && right[0].id === expected;
  },
  // in-frame deletion: exactly three bases (one codon) disappear and the frame is untouched
  shift3: q => {
    const [seq, mutated] = String(q.big).split("→").map(s => s.trim());
    const cut = seq.length === mutated.length + 3
      ? [...seq].findIndex((_, k) => k % 3 === 0 && mutated === seq.slice(0, k) + seq.slice(k + 3))
      : -1;
    return cut >= 0 && q.isCorrect("preserved");
  },
  // every option is one base away from the same codon; exactly one of them creates a stop
  premature: q => {
    const from = String(q.big).split(" ")[0];
    const ids = q.options.map(o => o.id);
    const singleBase = c => c.length === 3 && [...c].filter((b, i) => b !== from[i]).length === 1;
    const stops = ids.filter(c => GENETIC_CODE[c] === "*");
    return stops.length === 1 && q.isCorrect(stops[0]) && ids.every(singleBase);
  },
  // ... and exactly one of them leaves the amino acid unchanged
  silentChange: q => {
    const from = String(q.big).split(" ")[0];
    const ids = q.options.map(o => o.id);
    const singleBase = c => c.length === 3 && [...c].filter((b, i) => b !== from[i]).length === 1;
    const same = ids.filter(c => GENETIC_CODE[c] === GENETIC_CODE[from]);
    return same.length === 1 && q.isCorrect(same[0]) && ids.every(singleBase);
  },
  // properties of the code: no sequence, one of the known concepts, one defensible answer
  property: q => PROPERTY_IDS.includes(q.property) && q.options.length === 4 &&
    q.options.filter(o => q.isCorrect(o.id)).length === 1 && Boolean(q.correctLabel),
};

// the formats a lesson asks for: `mix` (a weighted composition) or a plain `kinds` list
const lessonKinds = l => [...(l.kinds ?? []), ...Object.keys(l.mix ?? {})];
const geneticLessons = GENETIC_UNITS.flatMap(u => u.lessons);
const geneticKinds = new Set(geneticLessons.flatMap(lessonKinds));
check(geneticLessons.every(l => ["concept", "start_stop"].includes(l.plan)), "every genetic lesson must teach a concept");
check(geneticLessons.every(l => lessonKinds(l).length > 0), "every genetic lesson must name the question formats it asks");
check([...geneticKinds].every(k => rightAnswer[k]), "every lesson kind must have a correctness check",
  { kind: [...geneticKinds].find(k => !rightAnswer[k]) });
check(!geneticKinds.has("codon>aa") && !geneticKinds.has("aa>codon"),
  "the curriculum must not drill arbitrary codon memorisation");
// one format may not dominate a round, or "never twice in a row" could not be satisfied
for (const lesson of geneticLessons) {
  const mix = lesson.mix ?? {};
  const total = Object.values(mix).reduce((a, b) => a + b, 0);
  for (const [kind, w] of Object.entries(mix))
    check(w / total <= 0.5, `${lesson.id} gives ${kind} more than half of the round`);
}

const seenProperties = new Set();
for (const lang of LANGS) {
  setLang(lang);
  for (let run = 0; run < 12; run++) {
    const strengths = Object.fromEntries(CODONS.map(c => [c, Math.floor(Math.random() * 6)]));
    const generator = createGenerator({ aas, progress: { strength: c => strengths[c] ?? 0, due: () => Math.random() < 0.3 } });
    const ask = q => {
      checkQuestion(q);
      check(Boolean(rightAnswer[q.kind]), `unexpected genetic question kind ${q.kind}`, q);
      if (rightAnswer[q.kind]) check(rightAnswer[q.kind](q), "the answer does not match the genetic code", q);
      // the explanations are the teaching material: they must be a real sentence, not just the answer
      check(q.explain.length >= 60, "the explanation is too short to teach the concept", q);
      // nothing may depend on remembering what a sense codon means: the prompt has to spell it out
      // (a frameshift has no codon pair, so it needs no key)
      if (["mini", "premature", "silentChange"].includes(q.kind) || (q.kind === "mutation" && q.keys.length === 2))
        check(Boolean(q.codonKey) && q.prompt.includes(q.codonKey),
          "a question that uses codon meanings must state them in the prompt", q);
      // codon options are RNA — except the start question and the DNA/RNA trap, which offer the DNA spelling
      if (q.kind === "start")
        check(q.options.every(o => /^[UCAGT]{3}$/.test(o.id)) && q.options.some(o => o.id === "ATG"),
          "the start question must offer AUG and the DNA spelling ATG", q);
      if (["stop", "shift", "premature", "silentChange"].includes(q.kind))
        check(q.options.every(o => /^[UCAG]{3}$/.test(o.id)), "a DNA codon slipped into an RNA quiz", q);
      if (q.kind === "dnatrap")
        check(q.options.every(o => /^[UCAGT]{3}$/.test(o.id)), "the DNA/RNA question must offer codons only", q);
      if (["scan", "stopScan"].includes(q.kind))
        check(q.options.every(o => /^[UCAG]{6,8}$/.test(o.id)), "a scan window must be plain RNA", q);
      if (q.big && ["frame", "orf", "mutation", "shift", "shift3", "mini"].includes(q.kind))
        check(/^[UCAG→\s]+$/.test(q.big), "a sequence question must show RNA only", q);
      if (q.kind === "property") {
        seenProperties.add(q.property);
        check(q.big == null && q.options.length === 4, "a property question is conceptual: four answers, no sequence", q);
      }
    };
    for (const unit of GENETIC_UNITS) for (const lesson of unit.lessons)
      generator.buildRound(lesson, 10).forEach(ask);
    const pool = [...new Set(CODONS.filter(() => Math.random() < 0.3).concat(CODONS.slice(0, 4)))];
    generator.buildRound({ id: "review", plan: "codonreview", pool }, 10).forEach(ask);
  }
}
check(seenProperties.size === PROPERTY_IDS.length,
  `every property of the code must be asked, missing: ${PROPERTY_IDS.filter(id => !seenProperties.has(id)).join(", ")}`);
setLang("en");

// --- a small concept must be applied, not repeated -------------------------------------------
// Ten questions about "AUG" would be ten definitions without this: every round mixes formats,
// never asks the same format twice in a row, and keeps the promised composition.
const geneticGen = createGenerator({ aas, progress: { strength: () => 0, due: () => false } });
for (const lesson of geneticLessons) {
  const total = Object.values(lesson.mix ?? {}).reduce((a, b) => a + b, 0);
  for (let run = 0; run < 20; run++) {
    const round = geneticGen.buildRound(lesson, 10);
    check(round.length === 10, `${lesson.id} must ask 10 questions, got ${round.length}`);
    const repeat = round.find((q, i) => i > 0 && q.kind === round[i - 1].kind);
    check(!repeat, `${lesson.id}: two questions of the same format in a row`, repeat);
    for (const [kind, w] of Object.entries(lesson.mix ?? {})) {
      const expected = Math.round(10 * w / total);
      const got = round.filter(q => q.kind === kind).length;
      check(Math.abs(got - expected) <= 1, `${lesson.id}: expected about ${expected} × ${kind}, got ${got}`);
    }
  }
}

// the requirement in one assertion: the first lesson is a mix, not ten copies of "which codon starts?"
{
  const round = geneticGen.buildRound(GENETIC_UNITS[0].lessons[0], 10);
  const count = list => round.filter(q => list.includes(q.kind)).length;
  const definitions = count(["start"]);
  check(definitions >= 1 && definitions <= 2, `the start lesson should ask the definition 1-2 times, got ${definitions}`);
  check(count(["scan", "dnatrap"]) >= 3, `the start lesson should scan sequences at least 3 times, got ${count(["scan", "dnatrap"])}`);
  check(count(["mini", "shift"]) >= 3, `the start lesson should translate at least 3 times, got ${count(["mini", "shift"])}`);
  check(new Set(round.map(q => q.kind)).size >= 4, "a round of ten must use at least four formats");
}

// --- letter sprint: goes through every code, repeats mistakes later --------------------------
{
  const letters = aas.map(a => a.one);
  for (let run = 0; run < 200; run++) {
    const game = createSprint({ letters });
    const solved = new Set(), log = [];
    let missedAt = null, target = null;
    for (let step = 0; !game.finished() && step < 500; step++) {
      const now = game.current();
      log.push(now);
      if (step === 3) {
        target = now; missedAt = log.length;
        check(game.answer("?").result === "wrong", "a wrong key must be reported");
        check(game.answer("?").result === "still" && game.current() === now, "the sprint must wait for the right key");
        check(game.answer(now.toLowerCase()).result === "corrected", "the right key must release the question");
        check(game.current() !== now, "a mistake must not come back immediately");
      } else {
        check(game.answer(now).result === "correct", "the right key must be accepted");
        solved.add(now);
      }
    }
    check(game.finished() && solved.size === 20 && game.done() === 20, "a sprint must end with all 20 answered correctly");
    const gap = log.indexOf(target, missedAt) - missedAt;
    check(gap >= 2 && gap <= 4, `a mistake must come back after 2-4 questions, came after ${gap}`);
    check(game.mistakes() === 1 && game.missed().join() === target && game.firstTryCorrect() === 19, "mistakes must be counted");
  }
  const firsts = new Set(Array.from({ length: 200 }, () => createSprint({ letters }).current()));
  check(firsts.size > 10, `the order must be random, only ${firsts.size} different first questions`);
  for (const lang of LANGS) {
    setLang(lang);
    check(t("sprint_fix", { one: "A", three: "Ala" }).includes("Ala") && t("tool_sprint") !== "tool_sprint", `sprint texts missing in ${lang}`);
  }
  setLang("en");
}

// --- saved progress (js/store.js) -------------------------------------------------------------
{
  const KEY = "biocore.aminoacids.v2", DAY = 86400000;
  const original = localStorage.getItem(KEY), realNow = Date.now;
  try {
    store.reset();
    check(store.strength("A") === 0 && !store.seen("A") && !store.isDue("A"), "an unseen amino acid has no strength");
    for (let i = 0; i < 7; i++) store.recordAnswer(["A"], true);
    check(store.strength("A") === 5, "strength must stop at 5");
    store.recordAnswer(["A"], false);
    check(store.strength("A") === 4, "a wrong answer takes one point");
    for (let i = 0; i < 7; i++) store.recordAnswer(["A"], false);
    check(store.strength("A") === 0 && store.isDue("A"), "strength must stop at 0 and be due at once");
    store.recordAnswer(["W", "W"], true);
    check(store.strength("W") === 1, "one question counts an amino acid once");
    for (const [s, days] of [[1, 1], [2, 2], [3, 4], [4, 8], [5, 16]]) {
      while (store.strength("K") < s) store.recordAnswer(["K"], true);
      const answered = realNow();
      Date.now = () => answered + days * DAY - 60000;
      check(!store.isDue("K"), `strength ${s} must not be due before ${days} days`);
      Date.now = () => answered + days * DAY + 60000;
      check(store.isDue("K"), `strength ${s} must be due after ${days} days`);
      Date.now = realNow;
    }

    store.reset();
    store.addXp(150);
    check(store.level() === 1 && store.todayXp() === 150 && store.currentStreak() === 1, "XP, level and first streak day");
    store.addXp(50);
    check(store.level() === 2 && store.levelProgress() === 0 && store.currentStreak() === 1, "level 2 at 200 XP, one streak day per day");
    store.set("lastDay", store.dayKey(new Date(realNow() - DAY)));
    store.set("streak", 3);
    check(store.currentStreak() === 3, "a streak survives until the end of the next day");
    store.addXp(1);
    check(store.currentStreak() === 4, "practising the next day extends the streak");
    store.set("lastDay", store.dayKey(new Date(realNow() - 3 * DAY)));
    check(store.currentStreak() === 0, "a missed day ends the streak");

    store.completeLesson("x", 3);
    store.completeLesson("x", 1);
    check(store.lessonDone("x") && store.lessonStars("x") === 3, "the best number of stars is kept");
    check(store.finishSprint(30000) === false && store.finishSprint(40000) === false && store.get().sprint.best === 30000,
      "a slower round does not replace the best time");
    check(store.finishSprint(20000) === true && store.get().sprint.best === 20000, "a faster round is a new record");

    store.set("lang", "sk"); store.set("theme", "light"); store.setModule("genetic");
    store.reset();
    const st = store.get();
    check(st.xp === 0 && !store.lessonDone("x") && st.sprint.best === null && Object.keys(st.aa).length === 0, "reset clears progress");
    check(st.lang === "sk" && st.theme === "light" && store.getModule() === "genetic", "reset keeps the settings");

    store.addXp(70);
    const kept = localStorage.getItem(KEY);
    store.reset();
    localStorage.setItem(KEY, kept);
    store.load();
    check(store.get().xp === 70, "saved progress is read back");
    localStorage.setItem(KEY, JSON.stringify({ xp: 5, activeModule: "nonsense" }));
    store.load();
    check(store.get().xp === 5 && store.get().sprint.best === null && store.getModule() === "amino", "old or odd saved data is completed");
  check(store.get().aiReasoningEffort === "", "an old save gets the model-default reasoning effort");
  localStorage.setItem(KEY, JSON.stringify({ aiReasoningEffort: 7 }));
  store.load();
  check(store.get().aiReasoningEffort === "", "a damaged reasoning effort falls back to the model default");
    localStorage.setItem(KEY, "not json");
    let threw = false;
    try { store.load(); } catch (e) { threw = true; }
    check(!threw, "damaged saved data must not break the app");

    // --- the opt-in tailored practice queue ---------------------------------------------------
    store.reset();
    check(store.get().aiAdaptiveQueue === false && store.aiQuestions().length === 0,
      "tailored practice must be opt-in and start with an empty queue");
    check(store.get().aiReasoningEffort === "", "the reasoning effort starts on the model default");
    const sample = n => ({
      prompt: `Question ${n}?`, big: null, options: ["a", "b", "c", "d"], correctIndex: 1,
      explain: "Because option b is the only correct one.", topicTag: "wobble",
    });
    check(store.enqueueAiQuestions([sample(1), sample(2)]) === 2 && store.aiQuestions().length === 2,
      "two valid tailored questions are queued");
    check(store.enqueueAiQuestions([null, {}, { prompt: "" }, { ...sample(3), options: ["a"] },
      { ...sample(4), correctIndex: 9 }]) === 0 && store.aiQuestions().length === 2,
      "malformed tailored questions are rejected");
    const ids = store.aiQuestions().map(q => q.id);
    check(new Set(ids).size === 2 && ids.every(id => typeof id === "string" && id.length > 0),
      "every queued question gets a unique id");
    check(store.aiQuestions().every(q => q.createdAt > 0 && q.correctIndex === 1 && q.topicTag === "wobble"),
      "queued questions keep their answer, topic and a timestamp");
    check(store.removeAiQuestion(ids[0]) && store.aiQuestions().length === 1, "a single question can be skipped");
    check(store.removeAiQuestion("missing") === false, "removing an unknown id changes nothing");
    for (let i = 0; i < 40; i++) store.enqueueAiQuestions([sample(i)]);
    check(store.aiQuestions().length === store.AI_QUEUE_MAX, "the queue is capped at 30 questions");
    check(store.aiQuestions().at(-1).prompt === "Question 39?" && !store.aiQuestions().some(q => q.prompt === "Question 0?"),
      "the newest questions are kept and the oldest are dropped");
    store.clearAiQueue();
    check(store.aiQuestions().length === 0, "the whole queue can be cleared");
    store.set("aiKey", "key"); store.set("aiAdaptiveQueue", true); store.set("aiReasoningEffort", "high");
    store.enqueueAiQuestions([sample(1)]);
    store.reset();
    check(store.get().aiKey === "key" && store.get().aiAdaptiveQueue === true
      && store.get().aiReasoningEffort === "high" && store.aiQuestions().length === 0,
      "reset clears the queue but keeps the AI settings and the opt-in choice");
  } finally {
    Date.now = realNow;
    original === null ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, original);
  }
}

// --- the AI reply parser (js/ai.js): a model that wraps its JSON still yields usable questions ----
{
  const one = {
    topicTag: "reading frame", prompt: "Where does translation start?",
    big: "GCAUGCCUUAG", options: ["AUG", "ATG", "UAA", "GCA"], correctIndex: 0,
    explain: "The first AUG sets the reading frame.",
  };
  const fenced = "```json\n" + JSON.stringify({ questions: [one] }) + "\n```";
  const parsed = parseTailoredQuestions(fenced);
  check(parsed.length === 1 && parsed[0].correctIndex === 0 && parsed[0].big === "GCAUGCCUUAG",
    "JSON inside a markdown fence is still parsed");
  check(parseTailoredQuestions(JSON.stringify({ questions: [one, one, one] })).length === 2,
    "at most two tailored questions are accepted");
  check(parseTailoredQuestions(JSON.stringify([one])).length === 1, "a bare array of questions is accepted too");
  const bad = [
    "no json at all",
    JSON.stringify({ questions: [{ ...one, options: ["only one"] }] }),
    JSON.stringify({ questions: [{ ...one, correctIndex: 7 }] }),
    JSON.stringify({ questions: [{ ...one, explain: "" }] }),
    JSON.stringify({ questions: [{ ...one, options: ["same", "same", "a", "b"] }] }),
  ];
  for (const text of bad) {
    let failed = false;
    try { parseTailoredQuestions(text); } catch (e) { failed = true; }
    check(failed, `an unusable AI reply must be rejected: ${text.slice(0, 40)}`);
  }
}

// --- reasoning effort in the request body (js/ai.js) ----------------------------------------------
// The field must be absent unless the learner picked a level: an unsupported model would reject the
// whole request otherwise.
{
  const messages = [{ role: "user", content: "Why is AUG the start codon?" }];
  check(REASONING_EFFORTS.join(",") === "low,medium,high",
    `only the levels every reasoning model accepts are offered, got ${REASONING_EFFORTS.join(",")}`);
  const plain = completionBody(" llama ", messages, "");
  check(plain.model === "llama" && !("reasoning_effort" in plain),
    "the model default sends no reasoning_effort and still trims the model id");
  check(!("reasoning_effort" in completionBody("m", messages, "ultra")),
    "a level the client does not offer is never sent");
  check(!("reasoning_effort" in completionBody("m", messages, undefined)),
    "a missing setting sends no reasoning_effort");
  for (const level of REASONING_EFFORTS) {
    const body = completionBody("m", messages, level);
    check(body.reasoning_effort === level && body.messages === messages,
      `the chosen reasoning effort is sent with the conversation: ${level}`);
  }
}

// --- mixed practice: the SM-2 scheduler (js/store.js) ------------------------------------------
{
  const KEY = "biocore.aminoacids.v2", DAY = 86400000, realNow = Date.now;
  const original = localStorage.getItem(KEY), item = "aa:one>name:K";
  try {
    store.reset();
    const entry = () => store.get().srs[item];
    check(store.srsEntry(item).reps === 0 && store.srsEntry(item).ease === 2.5,
      "an unseen item starts at reps 0 and ease 2.5");
    check(store.isSrsDue(item), "an unseen item counts as due");

    // Easy is the exponential one: 4d -> 10d -> interval * ease * 1.3, with the ease itself growing
    const easy = [];
    for (let i = 0; i < 5; i++) { store.rateSrs(item, "easy"); easy.push(entry().intervalDays); }
    check(easy[0] === 4 && easy[1] === 10, `the first two Easy intervals must be 4d and 10d, got ${easy.join(" -> ")}`);
    check(easy[2] > easy[1] * 2 && easy[3] > easy[2] * 2 && easy[4] > easy[3] * 2,
      `repeated Easy must grow the interval exponentially, got ${easy.join(" -> ")}`);
    check(entry().ease > 2.5 && entry().ease <= 3.5, `Easy raises the ease factor, capped at 3.5 (got ${entry().ease})`);
    check(!store.isSrsDue(item) && entry().dueAt > realNow() + 500 * DAY, "a well-known item is not due for a long time");

    // Again is a lapse: back to the start of the ladder, due at once so it is re-queued in the session
    store.rateSrs(item, "again");
    check(entry().reps === 0 && entry().intervalDays === 0 && entry().dueAt <= realNow(),
      "Again resets reps and interval and makes the item due at once");
    check(store.isSrsDue(item), "a lapsed item is due again");

    store.reset();
    store.rateSrs(item, "hard");
    check(entry().intervalDays === 0.5 && entry().reps === 1, "the first Hard is 12 hours");
    store.reset();
    store.rateSrs(item, "good");
    check(entry().intervalDays === 1 && entry().reps === 1, "the first Good is 1 day");
    store.rateSrs(item, "good");
    check(entry().intervalDays === 4 && entry().reps === 2, "the second Good is 4 days");
    const before = entry().intervalDays;
    store.rateSrs(item, "good");
    check(entry().intervalDays >= before * 2, "a later Good multiplies the interval by the ease");

    // the preview must show what each button would do, and change nothing
    store.reset();
    const preview = store.previewSrs(item);
    check(preview.again === "< 10m" && preview.hard === "12h" && preview.good === "1d" && preview.easy === "4d",
      `unexpected interval previews: ${JSON.stringify(preview)}`);
    check(Object.keys(store.get().srs).length === 0, "previewSrs must not schedule anything");

    // hidden questions and the chosen topics are settings: reset keeps them, progress it clears
    check(!store.isQuestionMuted("aa:x"), "nothing is hidden at the start");
    check(store.muteQuestion("aa:x") && store.isQuestionMuted("aa:x"), "a question can be hidden");
    check(!store.muteQuestion("aa:x") && store.get().mutedQuestions.length === 1, "hiding twice keeps one entry");
    store.set("srsTopics", ["amino:u1-aliph"]);
    store.rateSrs(item, "good");
    store.reset();
    check(store.isQuestionMuted("aa:x") && store.get().srsTopics.join() === "amino:u1-aliph",
      "reset keeps the hidden questions and the chosen topics");
    check(Object.keys(store.get().srs).length === 0, "reset clears the scheduler");
    store.clearMutedQuestions();
    check(!store.isQuestionMuted("aa:x") && store.get().mutedQuestions.length === 0,
      "hidden questions can be restored");
  } finally {
    Date.now = realNow;
    original === null ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, original);
  }
}

// --- mixed practice: deterministic keys, muting and the round builder (js/questions.js) --------
{
  setLang("en");
  const progress = { strength: () => 0, due: () => false };
  const lesson = { id: "x", plan: "codes", aas: "GAVLIP" };

  // the keys are built from the question itself, so a reload finds the same item again
  const kq = createGenerator({ aas, progress }).buildRound({ id: "x", plan: "codes", aas: "K" }, 1)[0];
  check(kq.srsKey === `aa:${kq.kind}:K`, `unexpected amino acid srsKey: ${kq.srsKey}`);
  check(kq.muteKey === `aa:${kq.kind}:K:${kq.big ?? kq.correctLabel}`, `unexpected amino acid muteKey: ${kq.muteKey}`);
  const gq = createGenerator({ aas, progress }).buildRound(GENETIC_UNITS[0].lessons[0], 1)[0];
  const tail = `${gq.kind}:${gq.big ?? gq.correctLabel}`;
  check(gq.muteKey === `gc:${tail}` && gq.srsKey === `gc:g1-start:${tail}`,
    `unexpected genetic keys: ${gq.muteKey} / ${gq.srsKey}`);
  check(createGenerator({ aas, progress }).buildRound(lesson, 10).every(q => q.muteKey && q.srsKey),
    "every question of a round carries both keys");

  // a hidden question is replaced by another one, never simply shown again
  const sample = createGenerator({ aas, progress }).buildRound(lesson, 10)[0];
  const withMute = createGenerator({ aas, progress, muted: key => key === sample.muteKey });
  const rounds = Array.from({ length: 30 }, () => withMute.buildRound(lesson, 10)).flat();
  check(rounds.length > 0 && rounds.every(q => q.muteKey !== sample.muteKey),
    "a hidden question is never generated again");
  check(rounds.every(q => Boolean(q.prompt && q.explain)), "the replacement questions are complete");

  // everything hidden: the generator returns an empty round instead of looping forever
  const allMuted = createGenerator({ aas, progress, muted: () => true });
  check(allMuted.buildRound(lesson, 10).length === 0, "a fully hidden lesson yields no questions and does not hang");
  check(allMuted.buildRound(GENETIC_UNITS[0].lessons[0], 5).length === 0, "the same holds for the genetic module");
}

// --- the practice catalogue and the mixed Anki round --------------------------------------------
{
  const progress = { strength: () => 0, due: () => false };
  const aiQueue = [{
    id: "ai-test-1", prompt: "Which codon starts translation?", big: null, options: ["AUG", "UAA"],
    correctIndex: 0, explain: "AUG is the start codon.", topicTag: "start", createdAt: 1,
  }];
  const topics = getPracticeTopics(aiQueue.length);
  check(topics.some(topic => topic.group === "amino") && topics.some(topic => topic.group === "genetic"),
    "the practice menu lists both modules");
  check(topics.filter(topic => topic.group === "ai").length === 1 &&
    topics.find(topic => topic.group === "ai").count === 1, "the personal AI queue is offered with its item count");
  check(getPracticeTopics(0).every(topic => topic.group !== "ai"), "an empty AI queue is not offered");

  const aminoOnly = buildAnkiRound({
    aas, progress, enabledTopicIds: ["amino:u1-aliph"], aiQueue, srsState: {}, n: 8,
  });
  check(aminoOnly.length >= 4 && aminoOnly.every(q => q.srsKey.startsWith("aa:")),
    `a mixed round must stay inside the enabled amino acid topic (got ${aminoOnly.map(q => q.srsKey).join(", ")})`);
  check(aminoOnly.every(q => q.muteKey && q.topicLabel), "a mixed-round question carries its keys and its topic label");
  check(new Set(aminoOnly.map(q => q.srsKey)).size === aminoOnly.length, "a mixed round never repeats an item");
  check(!aminoOnly.some(q => q.srsKey.startsWith("ai:")), "the AI queue is left out when its topic is not enabled");

  const geneticOnly = buildAnkiRound({
    aas, progress, enabledTopicIds: ["genetic:g1-start"], srsState: {}, n: 6,
  });
  check(geneticOnly.length >= 3 && geneticOnly.every(q => q.srsKey.startsWith("gc:g1-start:")),
    "a mixed round must stay inside the enabled genetic topic");

  const aiOnly = buildAnkiRound({ aas, progress, enabledTopicIds: ["ai-queue"], aiQueue, srsState: {}, n: 10 });
  check(aiOnly.length === 1 && aiOnly[0].srsKey === "ai:ai-test-1" && aiOnly[0].muteKey === "ai:ai-test-1",
    "the personal AI queue is a topic and keeps stable keys");
  check(aiOnly[0].correctLabel === "AUG" && aiOnly[0].aiQueueId === "ai-test-1",
    "a queued question keeps its answer and its queue id");

  const mutedAi = buildAnkiRound({
    aas, progress, enabledTopicIds: ["ai-queue"], aiQueue, srsState: {}, muted: key => key === "ai:ai-test-1", n: 10,
  });
  check(mutedAi.length === 0, "a hidden question is left out of a mixed round too");
  const allMutedAnki = buildAnkiRound({
    aas, progress, enabledTopicIds: ["amino:u1-aliph", "genetic:g1-start"], aiQueue,
    srsState: {}, muted: () => true, n: 2,
  });
  check(allMutedAnki.length === 0, "a fully hidden mixed round is empty and does not hang");

  // a due item is scheduled before unseen ones (the item is searched for, because a round is random)
  const startKey = "gc:g1-start:start:AUG";
  const dueState = new Proxy({}, {
    get: (_, key) => (String(key) === startKey ? { reps: 1, intervalDays: 1, ease: 2.5, dueAt: 0 } : undefined),
  });
  let found = false, first = false;
  for (let run = 0; run < 40 && !found; run++) {
    const round = buildAnkiRound({ aas, progress, enabledTopicIds: ["genetic:g1-start"], srsState: dueState, n: 8 });
    const at = round.findIndex(q => q.srsKey === startKey);
    if (at >= 0) { found = true; first = at === 0; }
  }
  check(found && first, "an item that is due comes before the unseen ones");

  // items that are not due yet are only used when nothing better is left
  const future = new Proxy({}, { get: () => ({ reps: 2, intervalDays: 9, ease: 2.5, dueAt: 4102444800000 }) });
  const later = buildAnkiRound({ aas, progress, enabledTopicIds: ["amino:u1-aliph"], srsState: future, n: 3 });
  check(later.length === 3, "a round is still filled when every candidate is scheduled for the future");
}

// --- the AI tutor's Markdown (js/app.js) ------------------------------------------------------
{
  const md = renderMarkdown;
  check(md("**AUG** starts translation").includes("<strong>AUG</strong>"), "bold text becomes <strong>");
  check(md("the codon `AUG` is the start").includes("<code>AUG</code>"),
    "inline code (codons, sequences, formulas) becomes <code>");
  const list = md("Things to know:\n- wobble base pairing\n- degeneracy of the code");
  check(list.includes("<ul>") && list.includes("<li>wobble base pairing</li>") && list.includes("<li>degeneracy of the code</li>"),
    "consecutive bullet lines become a <ul>");
  const numbered = md("1. find the AUG\n2. read the triplets");
  check(numbered.includes("<ol>") && numbered.includes("<li>find the AUG</li>"), "numbered lines become an <ol>");
  check(md("one\n\ntwo") === "<p>one</p><p>two</p>", `a blank line starts a new paragraph, got ${md("one\n\ntwo")}`);
  check(md("line one\nline two") === "<p>line one<br>line two</p>", "a single newline becomes a <br>");
  check(md("### Reading frame").includes("<h4>Reading frame</h4>"), "a heading becomes a heading block");
  check(md("```\nAUG GCU\n```").includes("<pre><code>AUG GCU</code></pre>"), "a fenced block becomes <pre><code>");
  check(md("_faster_").includes("<em>faster</em>"), "an underscore pair is italic");
  check(!md("set e_INFRA_api now").includes("<em>"), "an underscore inside a word is not italic");
  // model output is untrusted: it can never inject HTML
  check(!md("<script>alert(1)</script>").includes("<script"), "a <script> tag is never rendered as HTML");
  check(md("<script>alert(1)</script>").includes("&lt;script&gt;"), "HTML in the answer is escaped, not dropped");
  check(md("**`<b>`**").includes("&lt;b&gt;"), "HTML inside inline code is escaped too");
  check(md("**a** <img src=x onerror=alert(1)>").includes("&lt;img"), "an image tag with onerror is escaped");
}

// --- the tutor's live context in the interactive tools (js/app.js) ------------------------------
// The wheel and the alignment change with every click, so the snapshot is rebuilt for every message.
{
  setLang("en");

  // the codon wheel: which codon is on screen, and what the learner can click
  const wheelCtx = wheelTutorContext({ bases: ["A", "U", "G"], aa: null });
  check(wheelCtx.includes("AUG") && wheelCtx.includes(t("wheel_start")),
    "the wheel context names the codon on screen (AUG, the start codon)");
  check(/1\. A\b.*2\. U\b.*3\. G\b/.test(wheelCtx), "the wheel context lists the three ring positions");
  check(wheelCtx.includes("No amino acid is picked"), "an empty amino-acid list is reported as such");
  const leuCtx = wheelTutorContext({ bases: ["C", "U", "G"], aa: "L" });
  check(leuCtx.includes("CUG") && leuCtx.includes(`its ${codonsOf("L").length} codons`) && leuCtx.includes(codonsOf("L").join(", ")),
    "a picked amino acid brings its whole codon list into the context");
  check(wheelTutorContext({ bases: ["U", "A", "A"], aa: null }).includes(t("aa_stop")),
    "a stop codon is named as a stop");

  // translate & mutate: with nothing loaded the tutor is told what the loader offers
  const idle = translateTutorContext({ status: "idle", busy: false, attempted: false, loadError: null });
  check(idle.includes("No sequence") && idle.includes("TP53"), "an empty tool describes the loader to the tutor");

  const wild = "AUGGCUAAAUGGUAA";
  const base = {
    status: "ready", busy: false, attempted: true, source: "paste", symbol: null, transcriptId: null,
    wild, columns: createAlignment(wild), frame: 0, orfStart: 0, windowStart: 0, windowLength: 150,
    history: [], loadError: null,
  };
  const untouched = translateTutorContext(base);
  const protein = translate(wild).protein;
  check(untouched.includes("AUG GCU AAA UGG UAA"), "the context shows the codon-grouped window as it is drawn");
  check(untouched.includes(`wild type ${protein.length} aa`), "the context reports the wild-type peptide length");
  check(untouched.includes(t("tr_c_wild")), "an untouched sequence is reported as wild type");
  check(untouched.includes("click any nucleotide"), "the tutor is told what the learner can do in the tool");

  // the same chat one click later: the mutation and its consequence must reach the model
  const mutated = translateTutorContext({ ...base, columns: substituteColumn(base.columns, 7, "G") });
  check(mutated.includes("A -> G at nucleotide 8"), "the edit is described with its exact position");
  check(mutated.includes(t("tr_c_missense")), "the consequence shown in the banner reaches the tutor");
  check(mutated !== untouched, "a mutation between two messages changes what the tutor is told");
  check(translateTutorContext({ ...base, columns: deleteColumn(base.columns, 7) }).includes(t("tr_c_frameshift")),
    "a deleted base is reported as the frameshift it is");

  // the system prompt carries the guide and the fresh snapshot, and is rebuilt on every request
  const prompt = toolTutorSystemPrompt("tool_wheel", TOOL_GUIDES.tool_wheel, wheelCtx);
  check(prompt.includes(TOOL_GUIDES.tool_wheel), "the tool chat explains to the tutor what the learner can do");
  check(prompt.trimEnd().endsWith(wheelCtx), "the live snapshot is the last thing the tutor reads");
  check(toolTutorSystemPrompt("tool_wheel", TOOL_GUIDES.tool_wheel, leuCtx).includes(leuCtx),
    "the next message carries the screen as it is then, not the one the chat started with");
  setLang("cs");
  check(toolTutorSystemPrompt("tool_wheel", TOOL_GUIDES.tool_wheel, wheelCtx).includes("Czech"),
    "the tutor answers in the language of the UI");
  setLang("en");
}

const summary = `${failures.length ? "FAIL" : "PASS"}: ${checks} checks, ${kinds.size} question kinds (${[...kinds].sort().join(", ")})`;
out.textContent = [summary, ...failures].join("\n");
document.title = failures.length ? "FAIL" : "PASS";
