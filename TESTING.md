# Testing BioCore

## Automatic tests

```
.venv/bin/python run_tests.py
```

Needs Google Chrome and an internet connection, and takes a few minutes. It runs three things:

| Part | Files | What it checks |
|---|---|---|
| Logic | `tests.html`, `js/tests.js` | questions, genetic code, Letter sprint, points, day streak, saved progress |
| Click-through | `e2e.html`, `js/e2e.js` | all lessons, tools, cards, languages, theme, reset, 390 px width, TP53 against UniProt, the sequence loader (Ensembl, paste, invalid input) and the mutation popover (substitute, insert, delete, undo, reset) |
| Data | `check_data.py` | `data/amino_acids.json` against PubChem, Biopython and Wikipedia |

The pages can also be opened by hand: run `python3 -m http.server`, then go to `/tests.html` or `/e2e.html`.

The automatic tests cannot judge the look of the app, the translations, or whether an explanation is easy to
understand. The click-through test also only checks that the app is consistent with itself (an answer it shows
as correct is accepted afterwards); whether the facts are right is checked by the Logic and Data parts.

## Manual checklist

For every bug, note what you did, what happened, what should have happened, and which browser you used.

### Computer
- [ ] Complete at least one lesson from every unit in both modules.
- [ ] Answer with the keyboard: numbers 1–4, letters, Enter, Esc.
- [ ] Letter sprint: is a mistake clearly visible, and is there time to read the correction?
- [ ] Light and dark theme: is everything readable?
- [ ] Try Safari or Firefox as well.
- [ ] Close the browser and open the app again: the progress is still there.

### Phone
With the computer and the phone on the same Wi-Fi, open `http://<computer's IP address>:8000` on the phone.
- [ ] The letter keyboard appears for one-letter questions and in Letter sprint.
- [ ] Nothing needs to be scrolled sideways.
- [ ] Buttons are easy to hit with a finger.

### Languages (Czech and Slovak)
- [ ] Read the buttons, questions and explanations: grammar, declension, technical terms.
- [ ] Compare the amino acid names with a biochemistry textbook (their source is Wikipedia).

### Content
- [ ] Are the wrong options similar enough to be challenging, but clearly wrong?
- [ ] Does the explanation after an answer help you understand why?

### Test with a classmate
- [ ] Give the app to someone who has not seen it, without explaining anything. Watch where they get stuck and what they do not understand.

## Not implemented yet (not tested)

Described in the README but not in the app yet: the protein function 3D module, the exam engine, badges,
the progress page, the conservative mutation challenge and the "spot the difference" drills.
