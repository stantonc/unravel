#!/usr/bin/env python3
"""
Builds a curated two-tier English dictionary for Unravel:
  - common: everyday, smart-generalist English words (4-14 letters)
  - obscure: other valid dictionary words excluded from common, used by the
    puzzle generator to reject grids that accidentally form unfamiliar words.

Outputs:
  - public/data/common-words.txt (one uppercase word per line)
  - public/data/obscure-words.txt (one uppercase word per line)
"""

import re
import json
from pathlib import Path
from wordfreq import zipf_frequency

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "data"
DICT_PATH = Path("/usr/share/dict/american-english")

# Length-aware Zipf frequency thresholds (calibrated so short words are ultra-clean
# and longer starred words still have rich variety while remaining well-known).
def min_zipf_for_length(length: int) -> float:
    if length == 4:
        return 3.60
    if length == 5:
        return 3.45
    if length == 6:
        return 3.35
    return 3.15

# Blocklist: profanity, slurs, crude slang, abbreviations, contractions without apostrophes,
# interjections, and non-English loanwords that slip through lowercase wamerican.
BLOCKLIST = {
    # Profanity / crude / NSFW
    "anal", "anus", "arse", "asses", "bitch", "bitches", "bitching", "bitchy", "boob", "boobs",
    "bong", "bongs", "boner", "boners", "butt", "butts", "clit", "cock", "cocks",
    "coon", "crap", "crappy", "cunt", "cunts", "damn", "damned", "dick", "dicks",
    "dildo", "dildos", "dyke", "fags", "faggot", "fuck", "fucked", "fucker", "fuckers",
    "fucking", "fucks", "horny", "jizz", "kike", "milf", "milfs", "nigger", "niggers",
    "orgy", "penis", "penises", "pimp", "pimps", "piss", "pissed", "pisses", "pissing",
    "porn", "porno", "prick", "pricks", "pube", "pubes", "pubic", "pussy", "pussies",
    "rape", "raped", "rapes", "raping", "rapist", "rapists", "rectal", "rectum",
    "scat", "semen", "shag", "shit", "shits", "shitty", "shitting", "skank", "slut",
    "sluts", "slutty", "smut", "sperm", "spic", "tits", "titty", "titties", "turd",
    "turds", "twat", "vagina", "vaginal", "vaginas", "vulva", "wank", "wanker",
    "whore", "whores", "whoring",
    # Contractions without apostrophes / informal typos / abbreviations / filler
    "aint", "cant", "dont", "wont", "isnt", "arent", "wasnt", "werent", "hasnt",
    "havent", "hadnt", "doesnt", "didnt", "shouldnt", "wouldnt", "couldnt",
    "shes", "hes", "theyre", "youre", "were", "weve", "ive", "youve", "theyve",
    "thats", "whats", "heres", "theres", "whos", "lets", "im", "id", "ill", "yall",
    "abbr", "acct", "admin", "approx", "asap", "assn", "asst", "attn", "auth",
    "bldg", "blvd", "bros", "cert", "chem", "conf", "cong", "cont", "corp",
    "dept", "dist", "docs", "econ", "elec", "engr", "equiv", "exec", "figs",
    "govt", "grad", "hwy", "ibid", "incl", "info", "inst", "intl", "intro",
    "isbn", "issn", "jpeg", "lang", "libs", "lite", "loco", "math", "maxi",
    "memo", "mgmt", "mini", "misc", "mpeg", "natl", "orig", "para", "perf",
    "phys", "poly", "porn", "pref", "prep", "pres", "prev", "proc", "prod",
    "prof", "prog", "proj", "prop", "prov", "psych", "publ", "quad", "ques",
    "recs", "refs", "repo", "reps", "reqs", "resp", "revs", "secs", "sect",
    "spec", "stat", "subd", "subj", "supp", "supt", "sync", "tech", "temp",
    "terr", "trig", "univ", "util", "vars", "vers", "vert", "vols", "wkly",
    # Interjections / overly informal / foreign snippets
    "aahh", "ahem", "ahoy", "alack", "alas", "amen", "argh", "blah", "brrr",
    "ciao", "dang", "darn", "dogg", "duff", "egad", "ergo", "gosh", "haha",
    "hahaha", "heck", "hehe", "hmmm", "huzzah", "jeez", "kinda", "lmao", "lulz",
    "mama", "meh", "mmmm", "nahh", "nope", "oohh", "oops", "ouch", "papa",
    "phew", "phooey", "pfft", "psst", "quid", "rofl", "shhh", "sorta", "tada",
    "uhhh", "viva", "wanna", "whaa", "whoa", "woah", "wuss", "yeah", "yuck",
    "yumm", "zestful",
    # Weird Roman numerals or non-word strings
    "iiii", "viii", "xiii", "xvii", "xxii",
    # British spellings / ultra-niche proper-like lowercase
    "wellington", "labour", "colour", "flavour", "honour", "humour", "favour",
    "neighbour", "centre", "theatre", "defence", "offence", "licence", "practise",
    "analyse", "organise", "realise", "recognise", "programme", "cheque", "tyre",
    "grey", "jewellery", "plough", "sceptic", "sulphur", "aluminium",
}

# Keep "were" (real English past tense of be!) and "cant" -> remove "were" from blocklist
BLOCKLIST.discard("were")
BLOCKLIST.discard("cant")  # actually "cant" is obscure without apostrophe, keep blocked!
BLOCKLIST.add("cant")
BLOCKLIST.discard("grey")  # grey is completely standard in US too

VOWEL_RE = re.compile(r"[aeiouy]")
WORD_RE = re.compile(r"^[a-z]{4,14}$")


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    raw = set()
    with DICT_PATH.open("r", encoding="utf-8") as f:
        for line in f:
            w = line.strip()
            if WORD_RE.fullmatch(w) and VOWEL_RE.search(w):
                raw.add(w)

    common = []
    obscure = []

    for w in sorted(raw):
        if w in BLOCKLIST:
            obscure.append(w.upper())
            continue
        z = zipf_frequency(w, "en")
        if z >= min_zipf_for_length(len(w)):
            common.append(w.upper())
        else:
            obscure.append(w.upper())

    common_path = OUT_DIR / "common-words.txt"
    obscure_path = OUT_DIR / "obscure-words.txt"

    common_path.write_text("\n".join(common) + "\n", encoding="utf-8")
    obscure_path.write_text("\n".join(obscure) + "\n", encoding="utf-8")

    by_len = {}
    for w in common:
        by_len[len(w)] = by_len.get(len(w), 0) + 1

    print(f"Curated common words: {len(common)} -> {common_path}")
    print(f"Obscure/excluded guard words: {len(obscure)} -> {obscure_path}")
    print("Common words by length:", json.dumps(dict(sorted(by_len.items()))))


if __name__ == "__main__":
    main()
