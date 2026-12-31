#!/usr/bin/env python3
"""
Builds a curated two-tier English dictionary for Unravel:
  - common: everyday, family-friendly, smart-generalist English words (4-14 letters)
  - obscure: lesser-known dictionary words + ALL offensive/profane/slur guard words,
    used by the puzzle generator so grids NEVER form obscure or offensive words.

Outputs:
  - data/common-words.txt (one uppercase word per line)
  - data/obscure-words.txt (one uppercase word per line)
"""

import re
import json
import inspect
from pathlib import Path
from wordfreq import zipf_frequency

try:
    import better_profanity
except ImportError:
    better_profanity = None

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "data"
DICT_PATH = Path("/usr/share/dict/american-english")


def min_zipf_for_length(length: int) -> float:
    if length == 4:
        return 3.60
    if length == 5:
        return 3.45
    if length == 6:
        return 3.35
    return 3.15


# Harmless everyday English words that third-party profanity lists sometimes over-flag
# (plus harmless 4-letter substrings that would otherwise break valid words like PARENT/PROJECT).
ALLOW_INNOCENT = {
    "assess", "assessed", "assessing", "assessment", "assessments",
    "breast", "drunk", "drunken", "dummy", "enlargement",
    "erect", "erected", "facial", "hell", "jerk",
    "kill", "killed", "killer", "killers", "killing", "killings", "kills",
    "organ", "organs", "penetrate", "penetration",
    "screw", "screws", "slope", "slopes", "sniper", "snipers",
    "spaced", "spaces", "spacing", "spices", "spicy", "spikes",
    "strip", "striped", "stripes", "strips", "stroke", "strokes",
    "stupid", "stupidest", "stupidity", "sucker", "suckers",
    "thrust", "thugs", "ugly", "virgin", "virgins", "vodka",
    "weed", "weeds", "womb", "woody",
    # Harmless fragments in better_profanity that appear as substrings inside ordinary words
    "cipa", "lech", "terd", "teste", "testee", "titi",
}

# Offensive, profane, slur, explicit sexual, crude bodily-fluid, hate/atrocity & self-harm terms.
# Every word here is excluded from common-words.txt AND forced into obscure-words.txt so the
# generator rejects any grid that even incidentally spells one along connected edges.
OFFENSIVE_BLOCKLIST = {
    # Racial, ethnic, homophobic, ableist slurs & offensive labels
    "beaner", "beaners", "chink", "chinks", "coon", "coons", "cripple", "crippled", "crippling",
    "dago", "dyke", "dykes", "eskimo", "fagg", "fag", "fags", "faggot", "faggots", "gook", "gooks",
    "gypsy", "gypsies", "honky", "homo", "injun", "kike", "kikes", "kraut", "midget", "midgets",
    "negro", "negroes", "nigg", "nigga", "niggas", "niggah", "nigger", "niggers", "oriental",
    "paddy", "paki", "polack", "queer", "retard", "retards", "retarded", "spaz", "spic", "spics",
    "squaw", "tranny", "trannies", "wetback", "wetbacks", "wop", "yid",
    # Profanity & crude swearing
    "arse", "arsehole", "asses", "asshole", "assholes", "badass", "bastard", "bastards",
    "bitch", "bitches", "bitching", "bitchy", "bollocks", "bugger", "bullshit", "cnut", "cock",
    "cocks", "cocksucker", "crap", "crappy", "cunt", "cunts", "damn", "damned", "damning", "dick",
    "dicks", "dipshit", "dong", "douche", "douchebag", "dumbass", "fuck", "fucked", "fucker",
    "fuckers", "fucking", "fucks", "goddamn", "hoer", "hooker", "hookers", "horseshit", "jackass",
    "motherfucker", "motherfuckers", "motherfucking", "pimp", "pimps", "piss", "pissed", "pisses",
    "pissing", "prick", "pricks", "screwed", "screwing", "scum", "scumbag", "shag", "shit",
    "shits", "shitting", "shitty", "skank", "slut", "sluts", "slutty", "suck", "sucked",
    "sucking", "sucks", "twat", "twats", "wank", "wanker", "whore", "whores", "whoring",
    # Sexual, explicit, pornographic, crude anatomical & bodily-fluid terms
    "anal", "anus", "aroused", "bondage", "boner", "boners", "boob", "boobs", "booty", "breasts",
    "brothel", "butt", "buttocks", "butts", "chlamydia", "circumcision", "cleavage", "clit",
    "clitoris", "condom", "condoms", "crotch", "cumming", "diarrhea", "dildo", "dildos",
    "erection", "erotic", "erotica", "fanny", "fecal", "feces", "fetish", "gays", "genital",
    "genitals", "gonorrhea", "groin", "herpes", "homosexual", "homosexuals", "homosexuality",
    "horny", "incest", "indecent", "intercourse", "jerking", "jizz", "lesbian", "lesbians",
    "lingerie", "lust", "masturbate", "masturbating", "masturbation", "menstrual", "milf", "milfs",
    "molested", "naked", "nipple", "nipples", "nude", "nudity", "obscene", "oral", "orgasm",
    "orgasms", "orgy", "ovarian", "ovaries", "panties", "pedophile", "penis", "penises", "pervert",
    "perverted", "playboy", "poop", "porn", "porno", "pornographic", "pornography", "prostitute",
    "prostitutes", "prostitution", "pube", "pubes", "pubic", "pussy", "pussies", "rape", "raped",
    "rapes", "raping", "rapist", "rapists", "rectal", "rectum", "scat", "scrotum", "semen",
    "sexiest", "sexual", "sexuality", "sexually", "sexy", "smut", "snatch", "snatched", "sodomy",
    "sperm", "stripper", "strippers", "syphilis", "testicle", "testicles", "threesome", "tits",
    "titties", "titty", "turd", "turds", "urinary", "urine", "uterus", "vagina", "vaginal",
    "vaginas", "vomit", "vomiting", "vulgar", "vulva",
    # Grim hate, atrocity, self-harm, hard drugs & insults unsuitable for casual puzzles
    "aborted", "abortion", "abortions", "anorexia", "autopsy", "beheaded", "bigotry", "bong",
    "bongs", "booze", "cannabis", "cocaine", "corpse", "corpses", "dope", "enslaved", "fascism",
    "fascist", "fascists", "genocide", "ghetto", "heroin", "holocaust", "homicide", "homophobia",
    "homophobic", "idiot", "idiotic", "idiots", "jihad", "loser", "losers", "lynch",
    "manslaughter", "marijuana", "massacre", "misogyny", "moron", "morons", "murder", "murdered",
    "murderer", "murderers", "murdering", "murderous", "murders", "mutilated", "mutilation",
    "nazi", "nazis", "opium", "overdose", "racism", "racist", "racists", "sexism", "sexist",
    "slaughter", "slaughtered", "slave", "slavery", "slaves", "stoned", "strangled", "suicidal",
    "suicide", "suicides", "terrorism", "terrorist", "terrorists", "torture", "tortured",
    "torturing",
}

# Non-offensive exclusions: abbreviations, contractions without apostrophes, web brands,
# interjections, British variants. Excluded from common-words.txt (not forced into obscure guard
# unless already in wamerican, so prefixes like PROJ/ECON/INST don't ban PROJECT/ECONOMY/INSTANCE).
NON_WORD_EXCLUSIONS = {
    "aint", "cant", "dont", "wont", "isnt", "arent", "wasnt", "werent", "hasnt",
    "havent", "hadnt", "doesnt", "didnt", "shouldnt", "wouldnt", "couldnt",
    "shes", "hes", "theyre", "youre", "weve", "ive", "youve", "theyve",
    "thats", "whats", "heres", "theres", "whos", "lets", "yall",
    "abbr", "acct", "admin", "approx", "asap", "assn", "asst", "attn", "auth",
    "bldg", "blvd", "bros", "cert", "chem", "conf", "cong", "cont", "corp",
    "dept", "dist", "docs", "econ", "elec", "engr", "equiv", "exec", "figs",
    "govt", "grad", "hwy", "ibid", "incl", "info", "inst", "intl", "intro",
    "isbn", "issn", "jpeg", "lang", "libs", "lite", "loco", "math", "maxi",
    "memo", "mgmt", "mini", "misc", "mpeg", "natl", "orig", "para", "perf",
    "phys", "poly", "pref", "prep", "pres", "prev", "proc", "prod",
    "prof", "prog", "proj", "prop", "prov", "psych", "publ", "quad", "ques",
    "recs", "refs", "repo", "reps", "reqs", "resp", "revs", "secs", "sect",
    "spec", "stat", "subd", "subj", "supp", "supt", "sync", "tech", "temp",
    "terr", "trig", "univ", "util", "vars", "vers", "vert", "vols", "wkly",
    "aahh", "ahem", "ahoy", "alack", "alas", "amen", "argh", "blah", "brrr",
    "ciao", "dang", "darn", "dogg", "duff", "egad", "ergo", "gosh", "haha",
    "hahaha", "heck", "hehe", "hmmm", "huzzah", "jeez", "kinda", "lmao", "lulz",
    "mama", "meh", "mmmm", "nahh", "nope", "oohh", "oops", "ouch", "papa",
    "phew", "phooey", "pfft", "psst", "quid", "rofl", "shhh", "sorta", "tada",
    "twitter", "uhhh", "viva", "wanna", "whaa", "whoa", "wiki", "woah", "wuss",
    "yeah", "yuck", "yumm",
    "iiii", "viii", "xiii", "xvii", "xxii",
    "wellington", "labour", "colour", "flavour", "honour", "humour", "favour",
    "neighbour", "centre", "theatre", "defence", "offence", "licence", "practise",
    "analyse", "organise", "realise", "recognise", "programme", "cheque", "tyre",
    "jewellery", "plough", "sceptic", "sulphur", "aluminium",
}


def load_offensive_guard() -> set[str]:
    offensive = set(OFFENSIVE_BLOCKLIST)
    if better_profanity is not None:
        bp_file = Path(inspect.getfile(better_profanity)).parent / "profanity_wordlist.txt"
        if bp_file.exists():
            for line in bp_file.read_text(encoding="utf-8").splitlines():
                w = line.strip().lower()
                if w.isalpha() and len(w) >= 4 and w not in ALLOW_INNOCENT:
                    offensive.add(w)
    offensive -= ALLOW_INNOCENT
    return offensive


VOWEL_RE = re.compile(r"[aeiouy]")
WORD_RE = re.compile(r"^[a-z]{4,14}$")


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    offensive = load_offensive_guard()
    all_excluded = offensive | NON_WORD_EXCLUSIONS

    raw = set()
    with DICT_PATH.open("r", encoding="utf-8") as f:
        for line in f:
            w = line.strip()
            if WORD_RE.fullmatch(w) and VOWEL_RE.search(w):
                raw.add(w)

    common = []
    obscure_set = set()

    for w in sorted(raw):
        if w in all_excluded:
            obscure_set.add(w.upper())
            continue
        z = zipf_frequency(w, "en")
        if z >= min_zipf_for_length(len(w)):
            common.append(w.upper())
        else:
            obscure_set.add(w.upper())

    # Force every offensive/slur/profanity guard word into obscure-words.txt even if absent from
    # wamerican, so the generator strictly rejects any board that even incidentally spells it.
    for b in offensive:
        if WORD_RE.fullmatch(b):
            obscure_set.add(b.upper())

    obscure = sorted(obscure_set - set(common))

    common_path = OUT_DIR / "common-words.txt"
    obscure_path = OUT_DIR / "obscure-words.txt"

    common_path.write_text("\n".join(common) + "\n", encoding="utf-8")
    obscure_path.write_text("\n".join(obscure) + "\n", encoding="utf-8")

    by_len = {}
    for w in common:
        by_len[len(w)] = by_len.get(len(w), 0) + 1

    print(f"Offensive guard terms: {len(offensive)}")
    print(f"Curated common words: {len(common)} -> {common_path}")
    print(f"Obscure/offensive guard words: {len(obscure)} -> {obscure_path}")
    print("Common words by length:", json.dumps(dict(sorted(by_len.items()))))


if __name__ == "__main__":
    main()
