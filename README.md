# BioCore

An interactive web app for learning biology with real data, built with a coding agent for the course
C3790 AI-Assisted Bioinformatics Data Analysis. It is also specifically designed to help students prepare for the Master's state exams (Státní závěrečná zkouška).

BioCore is made of modules. We start with the following core topics, and we might add more modules in the future as the project grows:

* **Amino acids:** names, one- and three-letter codes, structures, and charge, with active-recall flashcards, quizzes, and visualisations.

* **Genetic code and frameshifts:** codons, reading frames, and translating real human mRNA, including interactive frameshift mutations.

* **Protein Function:** deducing function from 3D active sites.

* **Unified Exam Engine:** a flexible spaced-repetition system for other state exam topics.

## 1. Problem

Students learn amino acids and the genetic code from static tables and memorise them without seeing why they matter.
Flashcard apps stop at memorising, and professional tools (ExPASy, UniProt) calculate results but don't explain them.
BioCore connects the two using modern learning science (spaced repetition, active recall, interleaving): it lets you learn the basics with flashcards and quizzes, see them in interactive charts, and then use them on real human proteins and genes.

**Amino acids module**

* Spaced Repetition Quizzes: type the one-letter or three-letter code instead of just clicking multiple choice.

* Letter sprint: a name appears and you press its one-letter code against the clock. A round goes through all 20; the order is random, and a missed one comes back a few questions later. The best time is saved in the browser.

* Visualisations & Structures: "Spot the difference" drills for highly similar chemical structures using dynamic 2D drawings.

* Conservative Mutation Challenge: users must swap an amino acid for one with identical biochemical properties (aliphatic, aromatic, acidic, etc.) to maintain protein stability.

**Genetic code and translation module (ORFs & Frameshifts)**

* Codon wheel: click a codon to see its amino acid, and the other way round.

* Concept quiz instead of memorising all 64 codons: only the start codon (AUG) and the three stop codons are drilled. Everything else is taught from first principles — the degenerate ("wobble") third base, the four classes of mutation (silent, missense, nonsense, frameshift), the properties of the code (degenerate but unambiguous, read in non-overlapping triplets, nearly universal) and how the ribosome finds the reading frame and the open reading frame in an mRNA.

* Whenever a question needs the meaning of a sense codon, the prompt states it (`GCA = Alanine (A)`), so the learner applies the code to a sequence instead of recalling a table. Only AUG and UAA/UAG/UGA are ever expected from memory.

* A lesson is applied, not recited. Ten questions about "AUG" would be ten definitions, so every lesson declares a mix of formats: find the codon in a short sequence (`GAUGCA` vs `GCAUGC`), trap the DNA spelling (`ATG` is not an mRNA start codon), translate a three-codon ORF into a peptide (`AUG GCA UAG` → Met–Ala–Stop, picked or typed), read a sequence after a one-base deletion, and pick which change creates a premature stop or leaves the protein untouched. No two questions of the same format ever follow each other.

* Every answer comes with a written explanation of *why*, shown whether the answer was right or wrong.

* Translate & Mutate it: load a real human transcript by gene symbol from Ensembl (TP53, HBB, CFTR…) or paste/upload your own FASTA. The tool opens on the start codon and stacks a wild-type reference track above a mutated track, column by column (one fixed-width column per base), so clicking any nucleotide can substitute, insert or delete it without the view jumping. The re-grouped codons, the amino acid badges and a wild-type-vs-mutant peptide strip show at once whether the edit was silent, missense, nonsense, a frameshift or an in-frame indel.

**AI tutor (bring your own e-INFRA AI key)**

* After every answer, an optional AI tutor explains why the answer was right or wrong and answers follow-up questions, in English, Czech or Slovak. The settings start on the e-INFRA AI endpoint `https://llm.ai.e-infra.cz/v1/`; anyone whose key lives on another OpenAI-compatible service can change the endpoint (and the model) there.

* **Reasoning effort:** for reasoning models, *AI Tutor Settings* offers a **Reasoning effort** choice (Model default, Low, Medium, High). The same control sits in the header of the tutor chat, so the level can be changed in the middle of a conversation — the next answer uses the new one, and the choice is saved in this browser. *Model default* sends no `reasoning_effort` field at all, so a model without reasoning keeps working exactly as before.

* Opt-in tailored practice: when the setting is on and an API key is configured, a follow-up question in the tutor chat is turned into 1–2 multiple-choice questions about exactly that concept. They are stored in a personal practice queue in this browser, where they can be practised, skipped or deleted one by one, or cleared. The queue is capped at 30 items and is cleared when learning progress is reset; the AI settings and the opt-in choice are kept.

* **A tutor inside the interactive tools:** the codon wheel and Translate & Mutate carry their own tutor chat under the tool. It is not a separate assistant — a snapshot of the screen is rebuilt and sent with *every* message: the codon and the picked amino acid for the wheel, and for the alignment the loaded source, the reading frame, the visible window with its codon grouping, every edit with its position, the consequence named in the banner and both peptides. When the learner clicks another base between two answers, the next answer is about the new state. The same prompt explains what the learner can click, so someone who is lost can ask "what now?" and be guided step by step. Without an API key the same place offers the setup button, and the panel appears as soon as a key is entered.

* The tutor's answers are rendered as formatted Markdown (bold, italic, inline code for codons and sequences, lists, code blocks). The text is HTML-escaped before anything is formatted, so a model can never inject a tag or a script into the page.

**Protein Function from 3D Active Sites module**

* Embedded 3D viewer (e.g., 3Dmol.js) loading real PDB structures.

* Users inspect highlighted catalytic triads and spatial geometry to logically deduce the protein's overall biochemical function.

**Unified Spaced-Repetition Engine (For State Exams)**

* A universal flashcard engine to cover the breadth of remaining exam topics (Data Management, Epistemology, etc.).

* Dynamically mixes topics to simulate the rapid context-switching of an oral exam, with mandatory explanatory feedback if a question is answered incorrectly.

* **Mixed Practice (Anki SRS):** one round draws from every module at once — amino acid lessons, genetic-code lessons and your personal AI practice queue — using an Anki-style 4-button self-rating (`Again`, `Hard`, `Good`, `Easy`) on top of an SM-2 scheduler. Each button shows the interval it would set, `Again` puts the item back into the current round, and repeated `Easy` answers push an item exponentially further into the future (4 d → 10 d → weeks → months). Due items come first, then unseen ones. A **Practice Menu** decides which topics take part, and the choice is saved in this browser.

* **"Do not ask this question again":** any question, in a lesson or in a mixed round, can be hidden for good with one click — even before answering. Hidden questions never come back; the home page and the Practice Menu offer *Restore hidden questions (n)* when you change your mind.

**Gamification and progress (all modules)**

* No account needed: progress is saved in your browser, so it is still there next time you open the app on the same device.

* Points for correct answers, streaks, levels and badges for finishing a topic.

* The app remembers which questions you get wrong and asks them again more often until you know them, while things you already know come back less often (spaced repetition).

* A progress page shows your score, what you have mastered and what you still need to practise.

## 2. Data

All data is public reference data with no personal or patient information, so it is safe to send to an AI model.
Everything is free and needs no API key.

### Amino acids module

| Source | What we take from it | Link / access | 
| ----- | ----- | ----- | 
| **PubChem** (NCBI) | name, formula, molecular weight, SMILES (for drawing the structure) of each of the 20 amino acids | Website: https://pubchem.ncbi.nlm.nih.gov/ · API docs: https://pubchem.ncbi.nlm.nih.gov/docs/pug-rest · Example: `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/leucine/property/MolecularFormula,MolecularWeight,IsomericSMILES/JSON` | 
| **Side-chain pKa values** | charge of each amino acid at a given pH, isoelectric point | The ExPASy Compute pI/Mw tool uses the pK set of Bjellqvist et al. (named on its documentation page): https://web.expasy.org/compute_pi/ · https://web.expasy.org/compute_pi/pi_tool-doc.html · The same pK values are available in code in Biopython's `Bio.SeqUtils.IsoelectricPoint` module: https://biopython.org/ | 
| **UniProt** | real human protein sequences and ground-truth functional annotations | Website: https://www.uniprot.org/ · API help: https://www.uniprot.org/help/api · Example (rhodopsin, 348 aa): `https://rest.uniprot.org/uniprotkb/P08100.fasta` · with annotations: `https://rest.uniprot.org/uniprotkb/P08100.json` | 
| **RCSB PDB** | 3D coordinate data of protein structures and active sites | Website: https://www.rcsb.org/ · API: `https://data.rcsb.org/rest/v1/core/entry/1CRN` | 

### Genetic code and translation module

| Source | What we take from it | Link / access | 
| ----- | ----- | ----- | 
| **NCBI genetic codes** | the standard genetic code (table 1): which codon codes for which amino acid, start and stop codons | https://www.ncbi.nlm.nih.gov/Taxonomy/Utils/wprintgc.cgi | 
| **Ensembl REST API** | real human genes, their main transcript and its mRNA / coding sequence (GRCh38) | Docs: https://rest.ensembl.org/ · Find a gene: `https://rest.ensembl.org/lookup/symbol/homo_sapiens/TP53?content-type=application/json` · Coding sequence only (starts at the ATG): `https://rest.ensembl.org/sequence/id/ENST00000269305?type=cds;content-type=text/plain` · Full mRNA sequence including the untranslated 5′ part (needed for the "find the start codon" game): `https://rest.ensembl.org/sequence/id/ENST00000269305?type=cdna;content-type=text/plain` · Ensembl returns DNA letters (T), so we replace T with U to show mRNA | 
| **MANE Select (NCBI + Ensembl)** | the one agreed "main" transcript per human gene, so we always translate the right one | https://www.ncbi.nlm.nih.gov/refseq/MANE/ · downloads: https://ftp.ncbi.nlm.nih.gov/refseq/MANE/MANE_human/current/ | 

### Tools we use to check our results

| Tool | What we compare against | Link | 
| ----- | ----- | ----- | 
| **ExPASy ProtParam** | molecular weight, isoelectric point, amino acid composition | https://web.expasy.org/protparam/ | 
| **Biopython** | translation of DNA/RNA to protein, protein properties (`ProteinAnalysis`) | https://biopython.org/ | 
| **UniProt protein sequence** | our translation of a coding sequence must be identical to it | https://www.uniprot.org/ | 

Scores and progress are stored only in the user's own browser (local storage),
so the app keeps no personal data and nothing about users is sent to an AI model.

## 3. Correct means

We know the output is right when it matches trusted references:

* Exactly 20 standard amino acids, each with a correct and unique one- and three-letter code.

* Masses and formulas match PubChem.

* Charge at pH 7: aspartate and glutamate negative, lysine and arginine positive.

* Genetic code: 64 codons, 61 code for the 20 amino acids and 3 are stops (UAA, UAG, UGA); methionine has one codon, leucine, serine and arginine have six.

* The genetic-code quiz never asks for an arbitrary codon → amino acid mapping: only AUG and the three stops are recalled, and every other answer (wobble, mutation class, reading frame, ORF length) is re-derived from NCBI table 1 by the test suite.

* Our translation of a real coding sequence (and simulated frameshifts) is identical to the protein sequence in UniProt, starts with methionine and ends at a stop codon.

* Inferred protein functions from the 3D module match real-world UniProt/PDB annotations.

* Every quiz answer comes from the data table, never written by hand or by the AI.

* Scoring and relearning are tested: a correct answer adds the right points, a wrong answer puts the question back
  into the "practise more" group, and a question answered correctly several times in a row moves to "mastered".

* Progress is saved: after closing and reopening the app in the same browser, the score and progress are unchanged, and a "reset progress" button clears them.

## 4. First step

A table of the 20 amino acids (name, codes, class, charge, codons) checked against the references above,
and a simple command-line quiz: "one-letter code → name".

## Testing

Run all automatic tests (needs Google Chrome and internet): `.venv/bin/python run_tests.py`.
What they cover, and a checklist for testing by hand, is in [TESTING.md](TESTING.md).

## Running locally

Serve the folder over HTTP (ES modules do not load from `file://`), for example `python -m http.server 8000`, then open
`http://localhost:8000/`.

The app has no build step, so the browser must be told when a module changed: every local module import, the
`<script type="module">` tag in `index.html`, `tests.html` and `e2e.html`, and the stylesheet link in `index.html`
carry the same cache-busting tag (`?v=...`). **Bump that string in all of them at once** when you edit any file in
`js/` or `css/style.css`. If only some of the URLs change, the browser can mix a new entry file with a stale cached
module and refuse to start with an error such as `does not provide an export named ...`. A one-off hard reload
(Ctrl+Shift+R) clears an older page that was opened before the change.
