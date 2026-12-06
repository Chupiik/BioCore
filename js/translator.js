// Sequence sources (Ensembl, pasted FASTA, files) and the anchored alignment engine behind the
// "Translate & mutate" tool.
//
// Everything except the two fetch helpers is pure data in, data out: the view in js/app.js only
// renders what these functions return, and js/tests.js can exercise the mutation logic without a
// browser UI. See the note on `analyze` for how the two tracks stay column-aligned.
import { GENETIC_CODE, translate } from "./questions.js?v=20261206m";

export const RNA_BASES = ["A", "U", "G", "C"];
// the lengths the window selector offers; multiples of three keep codon brackets tidy
export const WINDOW_SIZES = [90, 120, 150, 180, 240];
export const DEFAULT_WINDOW = 150;
// context shown upstream of the first AUG, so the start codon is never glued to the left edge
export const LEAD_BASES = 18;

const ENSEMBL_MIRRORS = ["https://rest.ensembl.org", "https://useast.ensembl.org"];

// ENST00000269305.12 -> ENST00000269305
const stripVersion = id => String(id ?? "").replace(/\.\d+$/, "");

/** A load failed for a reason the UI can explain (an i18n key is chosen from `code`). */
export class SequenceSourceError extends Error {
  constructor(code) {
    super(code);
    this.name = "SequenceSourceError";
    this.code = code;   // "empty" | "notfound" | "network" | "invalid"
  }
}

// --- pasted text and files -------------------------------------------------------------------------
/**
 * Clean a FASTA record or a raw sequence into uppercase RNA.
 * FASTA header lines (">...") disappear with the digits and the whitespace, T becomes U.
 * @returns {{ ok: true, sequence: string, invalid: string[] } |
 *           { ok: false, error: "empty"|"invalid", sequence: string, invalid: string[] }}
 */
export function sanitizeSequence(raw) {
  const text = String(raw ?? "");
  const body = text.split(/\r?\n/).filter(line => !line.trimStart().startsWith(">")).join("");
  const cleaned = body.replace(/[\s\d]/g, "").toUpperCase().replace(/T/g, "U");
  if (!cleaned) return { ok: false, error: "empty", sequence: "", invalid: [] };
  const invalid = [...new Set([...cleaned].filter(base => !RNA_BASES.includes(base)))];
  if (invalid.length) return { ok: false, error: "invalid", sequence: cleaned, invalid };
  return { ok: true, sequence: cleaned, invalid: [] };
}

// --- Ensembl REST ----------------------------------------------------------------------------------
async function request(path, kind = "text") {
  let last;
  for (const base of ENSEMBL_MIRRORS) {
    try {
      const res = await fetch(base + path, {
        headers: { Accept: kind === "text" ? "text/plain" : "application/json" },
      });
      // Ensembl answers an unknown symbol with 400 and a missing id with 404; both are "not found"
      if (res.status === 404 || res.status === 400) throw new SequenceSourceError("notfound");
      if (!res.ok) throw new SequenceSourceError("network");
      return kind === "text" ? await res.text() : await res.json();
    } catch (e) {
      last = e;
      // "not found" is a real answer; asking the mirror the same question cannot change it
      if (e instanceof SequenceSourceError && e.code === "notfound") break;
    }
  }
  throw last instanceof SequenceSourceError ? last : new SequenceSourceError("network");
}

/**
 * Look a human gene symbol up in Ensembl and download the cDNA of its canonical (or first
 * protein-coding) transcript. The Ensembl CDN sometimes answers without a CORS header, so the US
 * mirror is tried as well before giving up.
 * @returns {Promise<{ symbol: string, transcriptId: string, sequence: string, description: string }>}
 */
export async function fetchGeneSequence(symbol) {
  const wanted = String(symbol ?? "").trim();
  if (!wanted) throw new SequenceSourceError("empty");

  const gene = await request(
    `/lookup/symbol/homo_sapiens/${encodeURIComponent(wanted)}?expand=1;content-type=application/json`, "json");
  const transcripts = Array.isArray(gene?.Transcript) ? gene.Transcript : [];
  const coding = transcripts.filter(tr => tr?.biotype === "protein_coding");
  // the canonical transcript is announced with a version suffix ("ENST00000269305.12"); the sequence
  // endpoint wants it without, and the Transcript list only carries the unversioned ids
  const canonical = stripVersion(gene?.canonical_transcript);
  const chosen = canonical || coding[0]?.id || transcripts.find(tr => tr?.is_canonical)?.id || transcripts[0]?.id;
  if (!chosen) throw new SequenceSourceError("notfound");

  const transcriptId = stripVersion(chosen);
  const cdna = await request(
    `/sequence/id/${encodeURIComponent(transcriptId)}?type=cdna;content-type=text/plain`, "text");
  const cleaned = sanitizeSequence(cdna);
  if (!cleaned.ok) throw new SequenceSourceError("invalid");

  return {
    symbol: String(gene?.display_name ?? wanted),
    transcriptId,
    sequence: cleaned.sequence,
    description: String(gene?.description ?? ""),
  };
}

// --- the anchored alignment ------------------------------------------------------------------------
// A column is one alignment slot: `wt` is the wild-type base (null for an inserted slot), `mut` is
// the base shown on the mutated track (null for a deleted slot). Columns are never reordered and a
// deletion keeps its slot, which is what keeps the two tracks vertically aligned and the layout still.
let insertCounter = 0;

/** One untouched column per wild-type base. */
export const createAlignment = sequence =>
  [...String(sequence)].map((base, i) => ({ id: `wt${i}`, wt: base, mut: base, wtPos: i, ins: false }));

export const wildSequence = columns => columns.map(c => c.wt ?? "").join("");
export const mutatedSequence = columns => columns.map(c => c.mut ?? "").join("");
export const editCount = columns => columns.filter(c => c.mut !== c.wt).length;

/** Replace the mutated base of one column (a deleted column is restored this way). */
export function substituteColumn(columns, index, base) {
  const column = columns[index];
  if (!column || !RNA_BASES.includes(base) || column.mut === base) return columns;
  const next = columns.slice();
  next[index] = { ...column, mut: base };
  return next;
}

/** Delete one nucleotide: an inserted slot disappears, a wild-type slot becomes a gap. */
export function deleteColumn(columns, index) {
  const column = columns[index];
  if (!column) return columns;
  if (column.ins) {
    const next = columns.slice();
    next.splice(index, 1);
    return next;
  }
  if (column.mut == null) return columns;
  const next = columns.slice();
  next[index] = { ...column, mut: null };
  return next;
}

/** Insert one base before or after a column; the wild-type track shows a spacer in its slot. */
export function insertColumn(columns, index, side, base) {
  if (!columns[index] || !RNA_BASES.includes(base)) return columns;
  insertCounter += 1;
  const next = columns.slice();
  next.splice(side === "after" ? index + 1 : index, 0,
    { id: `ins${insertCounter}`, wt: null, mut: base, wtPos: null, ins: true });
  return next;
}

// --- codons and peptides ---------------------------------------------------------------------------
const collectCodons = (cells, indexField, baseField) => {
  const map = new Map();
  for (const cell of cells) {
    const index = cell[indexField];
    if (index == null) continue;
    let entry = map.get(index);
    if (!entry) {
      entry = { index, startCol: cell.col, endCol: cell.col, bases: "", aa: null };
      map.set(index, entry);
    }
    entry.endCol = cell.col;
    entry.bases += cell[baseField];
  }
  return [...map.values()].sort((a, b) => a.index - b.index);
};

// a ribosome stops at the first stop codon: codons behind it are not translated and not shown
function trimAtStop(codons, cells, indexField) {
  const stopAt = codons.findIndex(codon => codon.bases.length === 3 && GENETIC_CODE[codon.bases] === "*");
  if (stopAt < 0) return codons;
  const kept = codons.slice(0, stopAt + 1);
  const last = kept[kept.length - 1].index;
  for (const cell of cells) if (cell[indexField] != null && cell[indexField] > last) cell[indexField] = null;
  return kept;
}

const firstEditedCol = cells => cells.findIndex(cell => cell.edited);
/**
 * Codon grouping of both tracks, the translated peptides and the consequence of the edits.
 *
 * The two tracks are read from the same anchor: the codon origin is the wild-type position of the
 * first base of codon +1 (the first AUG, or the start of the sequence when there is none). The
 * mutated track starts from the mutated base that sits in that same column. Deleting a base upstream
 * of the start codon therefore does not disturb the codons behind it, while a deletion inside the
 * open reading frame re-groups every downstream codon — exactly the frameshift the tool teaches.
 */
export function analyze(columns, { frame = 0, orfStart = null } = {}) {
  const wild = wildSequence(columns);
  const mutated = mutatedSequence(columns);
  const wtOrigin = (orfStart == null ? 0 : orfStart) + frame;

  const cells = columns.map((column, col) => ({
    id: column.id, col, wt: column.wt, mut: column.mut, ins: Boolean(column.ins),
    wtPos: column.wtPos,
    wtCodon: null, wtPosInCodon: 0, wtAa: null,
    mutCodon: null, mutPosInCodon: 0, mutAa: null,
    edited: column.mut !== column.wt,
  }));

  // wild-type codons: counted in wild-type coordinates from the codon origin
  for (const cell of cells) {
    if (cell.wtPos == null) continue;
    const offset = cell.wtPos - wtOrigin;
    if (offset < 0) continue;
    cell.wtCodon = Math.floor(offset / 3);
    cell.wtPosInCodon = offset % 3;
  }

  // mutated codons: counted from the mutated base aligned with the codon origin
  let originCol = cells.findIndex(cell => cell.wtPos === wtOrigin);
  if (originCol < 0) originCol = cells.findIndex(cell => cell.mut != null);
  let mutIndex = 0;
  if (originCol >= 0) {
    for (let i = originCol; i < cells.length; i += 1) {
      if (cells[i].mut == null) continue;
      cells[i].mutCodon = Math.floor(mutIndex / 3);
      cells[i].mutPosInCodon = mutIndex % 3;
      mutIndex += 1;
    }
  }

  // how many mutated bases precede the anchor: where the mutated peptide starts
  let mutOriginIndex = 0;
  for (let i = 0; i < originCol; i += 1) if (cells[i].mut != null) mutOriginIndex += 1;

  const wtCodons = trimAtStop(collectCodons(cells, "wtCodon", "wt"), cells, "wtCodon");
  const mutCodons = trimAtStop(collectCodons(cells, "mutCodon", "mut"), cells, "mutCodon");
  for (const codon of [...wtCodons, ...mutCodons]) {
    codon.aa = codon.bases.length === 3 ? (GENETIC_CODE[codon.bases] ?? null) : null;
  }
  const wtAas = new Map(wtCodons.map(codon => [codon.index, codon.aa]));
  const mutAas = new Map(mutCodons.map(codon => [codon.index, codon.aa]));
  for (const cell of cells) {
    cell.wtAa = cell.wtCodon == null ? null : wtAas.get(cell.wtCodon) ?? null;
    cell.mutAa = cell.mutCodon == null ? null : mutAas.get(cell.mutCodon) ?? null;
  }

  const wtResult = translate(wild.slice(wtOrigin));
  const mutResult = translate(mutated.slice(mutOriginIndex));
  const wtStop = wtResult.stop == null ? null : Math.floor(wtResult.stop / 3);
  const mutStop = mutResult.stop == null ? null : Math.floor(mutResult.stop / 3);

  const consequence = classify({
    cells, wild, mutated,
    // only the coding part counts: a base lost in the 5' UTR cannot shift the reading frame,
    // because the ribosome starts at the AUG again
    lengthDiff: Math.max(0, mutated.length - mutOriginIndex) - Math.max(0, wild.length - wtOrigin),
    wtProtein: wtResult.protein, mutProtein: mutResult.protein, wtStop, mutStop,
  });

  // which codons carry a change, and why: a substitution keeps its own (silent/missense) colour even
  // when a frameshift further down the sequence paints everything behind it
  const changed = { wt: new Set(), mut: new Map() };
  const wtByIndex = new Map(wtCodons.map(codon => [codon.index, codon]));
  for (const cell of cells) {
    if (!cell.edited) continue;
    if (cell.wtCodon != null) changed.wt.add(cell.wtCodon);
    if (cell.mutCodon == null || changed.mut.has(cell.mutCodon)) continue;
    const codon = mutCodons.find(entry => entry.index === cell.mutCodon);
    const reference = wtByIndex.get(cell.mutCodon);
    const kind = codon?.aa && reference?.aa
      ? (codon.aa === reference.aa ? "silent" : "missense")
      : "missense";
    changed.mut.set(cell.mutCodon, kind);
  }
  const hit = consequence.hitCodon;
  if (hit != null) {
    const hitWt = cells[consequence.hitCol]?.wtCodon;
    if (hitWt != null) changed.wt.add(hitWt);
    if (consequence.status === "frameshift") {
      for (const codon of mutCodons) if (codon.index >= hit) changed.mut.set(codon.index, "frameshift");
    } else if (consequence.status === "inframe") {
      changed.mut.set(hit, "inframe");
    } else if (consequence.status === "silent") {
      changed.mut.set(hit, "silent");
    }
  }
  if (consequence.stopCodon != null) changed.mut.set(consequence.stopCodon, "nonsense");

  return {
    wild, mutated, cells, wtOrigin, originCol, mutOriginIndex,
    codons: { wt: wtCodons, mut: mutCodons },
    wtProtein: wtResult.protein, mutProtein: mutResult.protein,
    wtStop, mutStop,
    consequence, changed,
    edits: editCount(columns),
  };
}


function classify({ cells, lengthDiff, wtProtein, mutProtein, mutStop }) {
  const edits = cells.filter(cell => cell.edited);
  if (!edits.length) return { status: "wild", codon: null, divergeAt: null, stopCodon: null, hitCodon: null, hitCol: null };

  // an edit outside the open reading frame (in the 5' UTR the window shows) cannot change the peptide
  const firstCoding = edits.find(cell => cell.wtCodon != null || cell.mutCodon != null);
  if (!firstCoding) {
    return { status: "silent", codon: null, divergeAt: null, stopCodon: null, hitCodon: null, hitCol: null, outsideOrf: true };
  }

  let status;
  if (lengthDiff % 3 !== 0) status = "frameshift";
  // a premature stop cuts the peptide where it was identical so far: the mutated chain is a strict
  // prefix of the wild-type one. Comparing the chains (not just the codon index) keeps an in-frame
  // deletion that happens to move the real stop codon nearer from being called a nonsense mutation.
  else if (mutProtein.length < wtProtein.length && wtProtein.startsWith(mutProtein)) status = "nonsense";
  else if (lengthDiff !== 0) status = "inframe";
  else if (wtProtein === mutProtein) status = "silent";
  else status = "missense";

  // where the read changes: after a frameshift everything behind the first inserted/deleted base is
  // regrouped, so that base — not an earlier substitution — decides which codons count as changed
  const anchor = status === "frameshift"
    ? edits.find(cell => cell.ins || cell.mut == null) ?? firstCoding
    : firstCoding;
  const hitCell = cells.slice(anchor.col).find(cell => cell.mutCodon != null);
  const hitCodon = hitCell ? hitCell.mutCodon : null;

  // the first residue where the two peptides part company (a truncation counts as one)
  let divergeAt = null;
  const shared = Math.min(wtProtein.length, mutProtein.length);
  for (let i = 0; i < shared; i += 1) {
    if (wtProtein[i] !== mutProtein[i]) { divergeAt = i; break; }
  }
  if (divergeAt == null && wtProtein.length !== mutProtein.length) divergeAt = shared;

  // codon numbers are 1-based from the start codon, so they read like the literature (R175H ...)
  const codon = status === "nonsense" && mutStop != null ? mutStop + 1
    : hitCodon != null ? hitCodon + 1 : null;
  return {
    status, codon, divergeAt,
    stopCodon: status === "nonsense" ? mutStop : null,
    hitCodon, hitCol: anchor.col,
  };
}

/**
 * The slice of columns the grid shows: `length` wild-type bases from `start`, plus the insertion
 * slots that sit next to them. Insertions have no wild-type position, so they travel with the
 * neighbouring column instead of dropping out of the window.
 */
export function windowSlice(cells, start, length) {
  const positions = cells.filter(cell => cell.wtPos != null).map(cell => cell.wtPos);
  const first = positions.length ? positions[0] : 0;
  const last = positions.length ? positions[positions.length - 1] : 0;
  const from = Math.max(first, Math.min(Math.floor(Number(start) || 0), last));
  const to = Math.min(last + 1, from + Math.max(9, Math.floor(Number(length) || DEFAULT_WINDOW)));

  let begin = cells.findIndex(cell => cell.wtPos != null && cell.wtPos >= from);
  if (begin < 0) begin = cells.length;
  while (begin > 0 && cells[begin - 1].wtPos == null) begin -= 1;
  let end = begin;
  while (end < cells.length && (cells[end].wtPos == null || cells[end].wtPos < to)) end += 1;

  return { start: begin, end, cells: cells.slice(begin, end), from, to: Math.max(from, to - 1) };
}

/** Default window: a little upstream context, then ~150 bases from the start codon. */
export const defaultWindowStart = orfStart => Math.max(0, (orfStart == null ? 0 : orfStart) - LEAD_BASES);

