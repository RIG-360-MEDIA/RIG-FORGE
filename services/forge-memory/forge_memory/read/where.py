"""What place does a name mean? A state, a town, a village, an authority, a part of a union territory inside another state, a kind of area, or nothing we know.
Nothing is guessed: a name in two states gives both, an unknown one gives none. The home state is never put in place of a name that was not understood.

    understand("Vizag")                  -> town in Andhra Pradesh
    understand("Yanam")                  -> town in Puducherry, although it lies inside Andhra Pradesh
    understand("development authority")  -> a kind of area, no place
    understand("AP")                     -> two states: ask which one
    understand("Xyzpur")                 -> unknown: say so and ask"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass

from rapidfuzz import fuzz

from .places import ALSO_CALLED, COUNTRY, STATES, names_no_place
from .towns import STATE_OF, TOWNS, TWICE

AP = ("Andhra Pradesh", "Arunachal Pradesh")
BY_NAME = {name.lower(): name for name in STATES}
# Union territories in pieces: the rules of the territory count, not those of the state around it.
INSIDE = {"yanam": "Andhra Pradesh", "mahe": "Kerala", "karaikal": "Tamil Nadu", "pondicherry": "Tamil Nadu", "daman": "Gujarat", "diu": "Gujarat", "silvassa": "Gujarat"}
AUTHORITIES = {  # short name: full name, state. Names by which people know them.
    "vmrda": ("Visakhapatnam Metropolitan Region Development Authority", "Andhra Pradesh"), "vuda": ("Visakhapatnam Urban Development Authority", "Andhra Pradesh"),
    "apcrda": ("Andhra Pradesh Capital Region Development Authority", "Andhra Pradesh"), "crda": ("Capital Region Development Authority", "Andhra Pradesh"), "gvmc": ("Greater Visakhapatnam Municipal Corporation", "Andhra Pradesh"),
    "tuda": ("Tirupati Urban Development Authority", "Andhra Pradesh"), "hmda": ("Hyderabad Metropolitan Development Authority", "Telangana"), "ghmc": ("Greater Hyderabad Municipal Corporation", "Telangana"),
    "gmda": ("Gurugram Metropolitan Development Authority|Guwahati Metropolitan Development Authority", "Haryana|Assam"), "cmda": ("Chennai Metropolitan Development Authority", "Tamil Nadu"),
    "dtcp": ("Directorate of Town and Country Planning", "Tamil Nadu|Andhra Pradesh|Telangana|Haryana|Puducherry"), "bda": ("Bangalore Development Authority|Bhubaneswar Development Authority|Bareilly Development Authority|Bathinda Development Authority", "Karnataka|Odisha|Uttar Pradesh|Punjab"),
    "bbmp": ("Bruhat Bengaluru Mahanagara Palike", "Karnataka"), "bmrda": ("Bangalore Metropolitan Region Development Authority", "Karnataka"), "muda": ("Mysore Urban Development Authority|Mangalore Urban Development Authority", "Karnataka"),
    "mmrda": ("Mumbai Metropolitan Region Development Authority", "Maharashtra"), "pmrda": ("Pune Metropolitan Region Development Authority", "Maharashtra"), "mcgm": ("Municipal Corporation of Greater Mumbai", "Maharashtra"),
    "bmc": ("Brihanmumbai Municipal Corporation|Bhubaneswar Municipal Corporation", "Maharashtra|Odisha"), "cidco": ("City and Industrial Development Corporation", "Maharashtra"), "mhada": ("Maharashtra Housing and Area Development Authority", "Maharashtra"),
    "midc": ("Maharashtra Industrial Development Corporation", "Maharashtra"), "pcmc": ("Pimpri-Chinchwad Municipal Corporation", "Maharashtra"), "pmc": ("Pune Municipal Corporation|Patna Municipal Corporation", "Maharashtra|Bihar"),
    "auda": ("Ahmedabad Urban Development Authority", "Gujarat"), "suda": ("Surat Urban Development Authority|State Urban Development Agency", "Gujarat|West Bengal"), "gidc": ("Gujarat Industrial Development Corporation", "Gujarat"),
    "kmda": ("Kolkata Metropolitan Development Authority", "West Bengal"), "kmc": ("Kolkata Municipal Corporation", "West Bengal"), "nkda": ("New Town Kolkata Development Authority", "West Bengal"),
    "gmada": ("Greater Mohali Area Development Authority", "Punjab"), "puda": ("Punjab Urban Planning and Development Authority", "Punjab"), "glada": ("Greater Ludhiana Area Development Authority", "Punjab"),
    "psiec": ("Punjab Small Industries and Export Corporation", "Punjab"), "hsvp": ("Haryana Shehri Vikas Pradhikaran", "Haryana"), "huda": ("Haryana Urban Development Authority|Hyderabad Urban Development Authority", "Haryana|Telangana"),
    "hsiidc": ("Haryana State Industrial and Infrastructure Development Corporation", "Haryana"), "fmda": ("Faridabad Metropolitan Development Authority", "Haryana"),
    "dda": ("Delhi Development Authority", "Delhi"), "ndmc": ("New Delhi Municipal Council", "Delhi"), "mdda": ("Mussoorie Dehradun Development Authority", "Uttarakhand"),
    "lda": ("Lucknow Development Authority", "Uttar Pradesh"), "gda": ("Ghaziabad Development Authority|Gorakhpur Development Authority", "Uttar Pradesh"), "gnida": ("Greater Noida Industrial Development Authority", "Uttar Pradesh"),
    "yeida": ("Yamuna Expressway Industrial Development Authority", "Uttar Pradesh"), "kda": ("Kanpur Development Authority|Kakinada Urban Development Authority", "Uttar Pradesh|Andhra Pradesh"), "vda": ("Varanasi Development Authority", "Uttar Pradesh"),
    "upsida": ("Uttar Pradesh State Industrial Development Authority", "Uttar Pradesh"), "jda": ("Jaipur Development Authority|Jammu Development Authority|Jodhpur Development Authority", "Rajasthan|Jammu and Kashmir"),
    "riico": ("Rajasthan State Industrial Development and Investment Corporation", "Rajasthan"), "sda": ("Srinagar Development Authority", "Jammu and Kashmir"), "lcma": ("Lakes Conservation and Management Authority", "Jammu and Kashmir"),
    "rrda": ("Ranchi Regional Development Authority", "Jharkhand"), "nrda": ("Nava Raipur Development Authority", "Chhattisgarh"), "ida": ("Indore Development Authority", "Madhya Pradesh"),
    "gcda": ("Greater Cochin Development Authority", "Kerala"), "trida": ("Thiruvananthapuram Development Authority", "Kerala"), "pda": ("Prayagraj Development Authority|Patiala Development Authority|Pondicherry Planning Authority", "Uttar Pradesh|Punjab|Puducherry"),
    "himuda": ("Himachal Pradesh Housing and Urban Development Authority", "Himachal Pradesh"), "sada": ("Special Area Development Authority", ""),
}
ONE_TOWN = tuple(tuple(names.split("/")) for names in (  # today's name first; the library may hold any of them
    "visakhapatnam/vizag/vishakhapatnam/waltair bengaluru/bangalore mysuru/mysore mangaluru/mangalore belagavi/belgaum hubballi/hubli gurugram/gurgaon mumbai/bombay kolkata/calcutta chennai/madras prayagraj/allahabad "
    "varanasi/banaras/benares/kashi ayodhya/faizabad kanpur/cawnpore thiruvananthapuram/trivandrum kochi/cochin kozhikode/calicut pune/poona vadodara/baroda panaji/panjim shimla/simla guwahati/gauhati "
    "rajamahendravaram/rajahmundry kadapa/cuddapah anantapur/ananthapuramu tiruchirappalli/trichy thoothukudi/tuticorin dharashiv/osmanabad yanam/yanaon").split())
ONE_TOWN += (("sri vijaya puram", "port blair"), ("sahibzada ajit singh nagar", "mohali", "sas nagar"), ("shahid bhagat singh nagar", "nawanshahr", "sbs nagar"))
STATE_BY_ANY_NAME = {"vizag": "Andhra Pradesh", "sri vijaya puram": "Andaman and Nicobar Islands", "sas nagar": "Punjab", "sahibzada ajit singh nagar": "Punjab", "sbs nagar": "Punjab"}
KIND = re.compile(r"\b(development authority|metropolitan (?:region )?(?:development )?authority|planning authority|municipal corporation|nagar nigam|municipality|municipal (?:council|committee)|nagar (?:palika|panchayat|parishad)|"
                  r"cantonment(?: board)?|improvement trust|housing board|industrial (?:area|development corporation))\b", re.I)
VILLAGE = re.compile(r"\b(?:village|gram(?:a)?(?: panchayat| sabha)?|gaon|gao?nv|tola|mouza|hamlet|dhani)\b", re.I)
DISTRICT = re.compile(r"\b(?:district|distt?\.?|city|town|tehsil|taluka?|mandal|zila|block|the|of|state|ut|union territory|in|near|at)\b", re.I)
CLOSE = 86  # so alike that a slip of the finger is likely; it is said back, not taken in silence


@dataclass(frozen=True)
class Named:
    said: str
    kind: str  # country | state | town | village | authority | kind of area | unknown
    name: str = ""
    states: tuple[str, ...] = ()  # one: understood. Several: ask which one. None: not understood.
    slip: bool = False  # spelt differently from any name we know; say which one is meant
    also: tuple[str, ...] = ()  # other names of the same town, to look for in the library
    around: str = ""  # the state that surrounds it and whose rules do NOT count here

    @property
    def understood(self) -> bool:
        return self.kind == "country" or len(self.states) == 1


def _tidy(text: str) -> str:
    return " ".join(re.findall(r"[^\W_]+(?:&[^\W_]+)?", text.lower()))


def _towns(known: Mapping[str, str]) -> dict[str, tuple[str, ...]]:
    """Every town name with all states that have it. The library's own towns come first."""
    out: dict[str, set[str]] = {}
    for state, names in TOWNS.items():
        for name in names.split(","):
            out.setdefault(_tidy(name), set()).add(state)
    for name, state in STATE_OF.items():
        out.setdefault(_tidy(name), set()).add(state)
    for name, state in [*STATE_BY_ANY_NAME.items(), *known.items()]:
        out.setdefault(_tidy(name), set()).add(state)
    for names in ONE_TOWN:
        states = {state for name in names for state in out.get(name, ())}
        if len(states) == 1:
            out |= {name: set(states) for name in names}
    return {name: tuple(sorted(states)) for name, states in out.items()}


def _names(bare: str, known: Mapping[str, str]) -> tuple[str, tuple[str, ...]]:
    """The name to use, and the others: the library's own one when it has any, else today's."""
    same = next((names for names in ONE_TOWN if bare in names), (bare,))
    held = {_tidy(name): name for name in known}
    first = next((name for name in same if name in held), same[0])
    return held.get(first, " ".join(w.capitalize() for w in first.split())), tuple(" ".join(w.capitalize() for w in name.split()) for name in same if name != first)


def _state(name: str) -> tuple[str, ...]:
    if name == "ap":
        return AP
    if name in BY_NAME:
        return (BY_NAME[name],)
    return (ALSO_CALLED[name],) if name in ALSO_CALLED and name not in INSIDE else ()


def _authority(said: str, name: str, towns: Mapping[str, tuple[str, ...]]) -> Named | None:
    first = name.split()[0] if name else ""
    if first in AUTHORITIES and (name == first or KIND.search(said) or len(name.split()) <= 2):
        full, states = AUTHORITIES[first]
        found = tuple(dict.fromkeys(filter(None, states.split("|"))))
        one = full.split("|")[0] if len(found) == 1 and "|" not in full else first.upper()
        more = _state(" ".join(name.split()[1:]))
        return Named(said, "authority", one, more if len(more) == 1 and more[0] in found else found)
    if not KIND.search(said):
        return None
    rest = _tidy(DISTRICT.sub(" ", KIND.sub(" ", said)))
    rest = _tidy(re.sub(r"\b(?:urban|metropolitan|regional?|area|areas|board|greater|new|municipal|development|authority|corporation|limits|jurisdiction|under|local)\b", " ", rest))
    states = _state(rest) or towns.get(rest, ())
    return Named(said, "authority" if rest else "kind of area", " ".join(said.split()) if rest else "", states)


def understand(said: str, known: Mapping[str, str] | None = None) -> Named:
    """known: towns the library itself has, with their state."""
    whole, _, wider = said.partition(",")
    if wider.strip() and (up := understand(wider, known)).states:
        there = understand(whole, known)
        if there.kind in ("state", "country") or up.kind != "state":
            return there if there.understood else up
        if there.states and not set(there.states) & set(up.states):
            return Named(said, there.kind, there.name, tuple(sorted({*there.states, *up.states})))  # "Vizag, Punjab": the two do not fit, ask
        kind = there.kind if there.kind != "unknown" else "town"
        return Named(said, kind, there.name or whole.strip(), up.states, there.slip, there.also, there.around)
    name = _tidy(said)
    if not name:
        return Named(said, "unknown")
    if name in (COUNTRY.lower(), "whole country", "all india", "bharat"):
        return Named(said, "country", COUNTRY)
    if states := _state(name) or _state(_tidy(DISTRICT.sub(" ", said))):
        return Named(said, "state", states[0] if len(states) == 1 else "", states)
    if names_no_place(name):
        return Named(said, "kind of area")
    towns = _towns(known or {})
    if (found := _authority(said, name, towns)) is not None:
        return found
    village = bool(VILLAGE.search(said))
    bare = _tidy(DISTRICT.sub(" ", VILLAGE.sub(" ", said)))
    if bare in towns and not village:
        states = towns[bare]
        doubt = bare in TWICE and len(states) == 1  # the list has it once, but another state has one too
        name, also = _names(bare, known or {})
        return Named(said, "town", name, () if doubt else states, also=also, around=INSIDE.get(bare, ""))
    if village:
        return Named(said, "village", bare)  # a village that bears a town's name is not that town
    near = sorted(((fuzz.ratio(bare, there), there) for there in towns if abs(len(there) - len(bare)) < 4 and there[:1] == bare[:1]), reverse=True)[:2] if len(bare) > 5 else []
    if near and near[0][0] >= CLOSE and (len(near) < 2 or near[1][0] < near[0][0] or towns[near[1][1]] == towns[near[0][1]]) and near[0][1] not in TWICE:
        return Named(said, "town", near[0][1].title(), towns[near[0][1]], slip=True, around=INSIDE.get(near[0][1], ""))
    return Named(said, "unknown", " ".join(said.split()))
