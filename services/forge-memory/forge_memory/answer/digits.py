"""Figures that are written as words."""

from __future__ import annotations

import re

NUMBER_WORDS = {
    "one": "1", "two": "2", "three": "3", "four": "4", "five": "5", "six": "6", "seven": "7", "eight": "8", "nine": "9", "ten": "10", "twelve": "12",
    "fifteen": "15", "twenty": "20", "thirty": "30", "sixty": "60", "ninety": "90", "एक": "1", "दो": "2", "तीन": "3", "चार": "4", "पाँच": "5",
    "पांच": "5", "छह": "6", "सात": "7", "आठ": "8", "नौ": "9", "दस": "10", "half": "0.5", "one-third": "1/3",
    "forty": "40", "fifty": "50", "seventy": "70", "eighty": "80",
}
TIMES = {"hundred": 100, "thousand": 1000, "lakh": 100000, "lakhs": 100000, "crore": 10000000, "hazaar": 1000, "hazar": 1000, "सौ": 100, "हजार": 1000,
         "हज़ार": 1000, "लाख": 100000, "करोड़": 10000000}
_COUNT = "|".join(sorted((re.escape(w) for w, n in NUMBER_WORDS.items() if n.isdigit()), key=len, reverse=True))
_TENS = re.compile(r"\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[\s-](one|two|three|four|five|six|seven|eight|nine)\b", re.I)
_TIMES = re.compile(rf"(?<![\w.])({_COUNT}|\d[\d,]*(?:\.\d+)?)\s+({'|'.join(sorted(map(re.escape, TIMES), key=len, reverse=True))})(?!\w)", re.I)


def in_digits(text: str) -> str:
    """"three thousand" as 3000 and "twenty-six" as 26, so that a figure in words is checked like any other."""
    def tens(match: re.Match[str]) -> str:
        return str(int(NUMBER_WORDS[match[1].lower()]) + int(NUMBER_WORDS[match[2].lower()]))

    def times(match: re.Match[str]) -> str:
        count = NUMBER_WORDS.get(match[1].lower(), match[1]).replace(",", "")
        return f"{float(count) * TIMES[match[2].lower()]:.0f}"

    text = _TENS.sub(tens, text)
    for _ in range(2):  # "two hundred thousand"
        text = _TIMES.sub(times, text)
    return text
