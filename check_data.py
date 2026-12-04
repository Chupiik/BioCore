"""Compare data/amino_acids.json with its sources. Reads only, writes nothing.

Run:  .venv/bin/python check_data.py      (needs internet)
"""
import json
import sys
from pathlib import Path

from Bio.SeqUtils import IUPACData
from Bio.SeqUtils.ProtParamData import kd

import build_data as src

rows = json.loads((Path(__file__).parent / "data" / "amino_acids.json").read_text(encoding="utf-8"))
failures = []
checks = 0


def check(ok, message):
    global checks
    checks += 1
    if not ok:
        failures.append(message)


check(len(rows) == 20, f"expected 20 amino acids, found {len(rows)}")
for key in ("name", "name_cs", "name_sk", "three", "one"):
    check(len({r[key] for r in rows}) == len(rows), f"{key} values are not unique")

props = {p["CID"]: p for p in src.fetch([r["pubchem_cid"] for r in rows])}
english = [r["name"] for r in rows]
wiki = {lang: src.fetch_wikipedia_titles(english, lang) for lang in ("cs", "sk")}

for r in rows:
    one, p = r["one"], props[r["pubchem_cid"]]
    check(IUPACData.protein_letters_3to1[r["three"]] == one, f"{r['name']}: codes do not match IUPAC")
    check(r["formula"] == p["MolecularFormula"], f"{one}: formula {r['formula']} != PubChem {p['MolecularFormula']}")
    check(abs(r["mass"] - float(p["MolecularWeight"])) < 0.005, f"{one}: mass {r['mass']} != PubChem {p['MolecularWeight']}")
    smiles = p.get("IsomericSMILES") or p.get("SMILES")
    check(r["smiles"] == smiles, f"{one}: SMILES {r['smiles']} != PubChem {smiles}")
    check(r["kyte_doolittle"] == kd[one], f"{one}: Kyte-Doolittle differs from Biopython")
    check(r["side_chain_pka"] == src.side_chain_pka(one), f"{one}: side-chain pKa differs from Biopython")
    for lang in ("cs", "sk"):
        check(r[f"name_{lang}"] == wiki[lang][r["name"]],
              f"{one}: {lang} name {r[f'name_{lang}']} != Wikipedia {wiki[lang][r['name']]}")

# charge at pH 7 (README, "Correct means")
charge = {r["one"]: r["imgt_charge"] for r in rows}
pka = {r["one"]: r["side_chain_pka"] for r in rows}
for one in "DE":
    check(charge[one] == "negative" and pka[one]["value"] < 7, f"{one} must be negative at pH 7")
for one in "KR":
    check(charge[one] == "positive" and pka[one]["value"] > 7, f"{one} must be positive at pH 7")

print(f"{'FAIL' if failures else 'PASS'}: {checks} data checks")
print("\n".join(failures))
sys.exit(1 if failures else 0)
