"""The places papers are for: the country, its states, and every town or authority an official paper names."""

from __future__ import annotations

import re

import psycopg
from rapidfuzz import fuzz

from .town_names import one_name

COUNTRY = "India"
STATES = (
    "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand",
    "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Punjab", "Rajasthan",
    "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal", "Andaman and Nicobar Islands", "Chandigarh",
    "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Jammu and Kashmir", "Ladakh", "Lakshadweep", "Puducherry",
)

# Old, short and part names that people use, in small letters. "AP" is left out: two states are called that.
ALSO_CALLED = {
    "orissa": "Odisha", "uttaranchal": "Uttarakhand", "uk": "Uttarakhand", "pondicherry": "Puducherry", "pondy": "Puducherry",
    "up": "Uttar Pradesh", "mp": "Madhya Pradesh", "hp": "Himachal Pradesh", "himachal": "Himachal Pradesh", "tn": "Tamil Nadu", "tamilnadu": "Tamil Nadu",
    "wb": "West Bengal", "bengal": "West Bengal", "cg": "Chhattisgarh", "chattisgarh": "Chhattisgarh", "ts": "Telangana", "andhra": "Andhra Pradesh",
    "arunachal": "Arunachal Pradesh", "new delhi": "Delhi", "nct of delhi": "Delhi", "nct delhi": "Delhi", "j&k": "Jammu and Kashmir", "jammu & kashmir": "Jammu and Kashmir",
    "kashmir": "Jammu and Kashmir", "andaman": "Andaman and Nicobar Islands", "andaman and nicobar": "Andaman and Nicobar Islands",
    "andaman & nicobar": "Andaman and Nicobar Islands", "andaman & nicobar islands": "Andaman and Nicobar Islands",
    **dict.fromkeys(("dadra and nagar haveli", "dadra & nagar haveli", "daman and diu", "daman & diu", "daman", "diu", "silvassa", "dnh", "dnhdd"),
                    "Dadra and Nagar Haveli and Daman and Diu"),
    **dict.fromkeys(("yanam", "mahe", "karaikal"), "Puducherry"),  # its parts that lie inside other states
}
SAID_IN = "list of states and union territories, Government of India"
TOWN_WORDS = re.compile(r"\b(?:municipal|corporation|council|committee|city|town|area|areas|limits|within|the|of|nagar\s+nigam|nagar\s+parishad)\b", re.I)

KIND_WORDS = frozenset("""a an and any area areas authority board body bodies cantonment certain city concerned controlled core corporation council development district districts gram local master metropolitan municipal municipality nagar
    office our my outside in inside limits of old outer panchayat parishad plan planning region regional rural state the this town township under urban village within""".split())


def names_no_place(name: str) -> bool:
    """ "development authority" or "our gram panchayat" says what kind of place it is, not which one."""
    return all(word in KIND_WORDS for word in re.findall(r"[^\W_]+", name.lower()))


def add_states(con: psycopg.Connection) -> dict[str, int]:
    """Safe to run again: a place that is known is given back, not made twice."""
    country = con.execute("SELECT add_place(%s, NULL, %s)", (COUNTRY, SAID_IN)).fetchone()[0]
    return {name: con.execute("SELECT add_place(%s, %s, %s)", (name, country, SAID_IN)).fetchone()[0] for name in STATES}


def short_name(place: str) -> str:
    """ "Aizawl Municipal Corporation area" and "Aizawl" are one place. A development authority is a place of its own."""
    return " ".join(TOWN_WORDS.sub(" ", place).replace(",", " ").split()).strip(" .-") or place.strip()


def same_place(one: str, two: str) -> bool:
    return short_name(one).lower() == short_name(two).lower()


def find_place(name: str, state: str, known: dict[str, int]) -> tuple[int | None, str]:
    """The known place with this name, or no number and the short name to add. An empty name is the whole state."""
    short, listed = short_name(name), one_name(name.strip(), state)
    wanted = listed if listed != name.strip() else one_name(short, state)  # the one name under which this town is held
    if not wanted or wanted.lower() in (state.lower(), f"state {state.lower()}", f"whole state {state.lower()}", "whole state", "all towns"):
        return known[state], state
    for spelt in dict.fromkeys((wanted, short)):  # by its other name too, for a library whose cards were made before the list of names
        for there, number in known.items():
            if there.lower() == spelt.lower() or (len(spelt) > 5 and fuzz.ratio(there.lower(), spelt.lower()) >= 90):
                return number, there
    return None, wanted
