"""One town, one name, and which place lies in which.

Papers call one town by many names: "Greater Mumbai", "Bombay", "Brihanmumbai". Filed under each of them, its rules fall apart: whoever asks for Mumbai misses
those of Greater Mumbai, and a change is not tied to its rule. So every card and every question goes to the first name of its line here.
LIES_IN is for places that are held apart but count for each other: the rules of the district count in its town."""

from __future__ import annotations

import re
from collections.abc import Mapping

ONE_NAME = {  # state: name used here: all others
    "Andaman and Nicobar Islands": "Port Blair: Sri Vijaya Puram",
    "Andhra Pradesh": "Visakhapatnam: Vizag, Vishakhapatnam, Waltair; Rajamahendravaram: Rajahmundry; Kadapa: Cuddapah; Eluru: Ellore",
    "Assam": "Guwahati: Gauhati",
    "Bihar": "Rajauli: Rajauli Nawada; Chhapra: Chapra",
    "Chhattisgarh": "Nava Raipur: Nava Raipur Atal Nagar, Naya Raipur, Atal Nagar, New Raipur",
    "Dadra and Nagar Haveli and Daman and Diu": "Silvassa: Amli (Silvassa), Amli-Silvassa, Amli; Daman: Nani Daman, Moti Daman",
    "Goa": "Panaji: Panjim; Margao: Madgaon; Reis Magos: Reis Magos Bardez Goa",
    "Gujarat": "Vadodara: Baroda; GIFT: GIFT City, Gujarat International Finance Tec-City; Ahmedabad Urban Development Authority: AUDA; Somnath: Veraval, Veraval-Patan",
    "Haryana": "Gurugram: Gurgaon, Manesar, Gurgaon Manesar, Gurugram Manesar, Gurgaon-Manesar Urban Complex, Gurugram-Manesar Urban Complex; "
               "Sonipat-Kundli: Sonipat-Kundli Multifunctional Urban Complex, Sonipat, Sonepat, Kundli; Panchkula: Panchkula district; Gohana: Gohana district Sonipat; "
               "Indri: Indri district Karnal; Julana: Julana Jind district; Ferozepur Jhirka: Ferozpur Jhirka",
    "Himachal Pradesh": "Shimla: Simla",
    "Jharkhand": "Medininagar: Daltonganj; Jhumri Telaiya: Jhumritilaiya, Jhumritelaiya",
    "Karnataka": "Bengaluru: Bangalore, Greater Bengaluru, Greater Bangalore, Bruhat Bengaluru, BBMP; Mysuru: Mysore; Mangaluru: Mangalore; Belagavi: Belgaum; Kalaburagi: Gulbarga; "
                 "Hubballi-Dharwad: Hubli-Dharwad, Hubli, Hubballi, Dharwad; Ballari: Bellary; Shivamogga: Shimoga; Tumakuru: Tumkur; Vijayapura: Bijapur",
    "Kerala": "Thiruvananthapuram: Trivandrum; Kochi: Cochin; Central Kochi: Kochi central; Kozhikode: Calicut; Thalassery: Tellicherry, Tellicherry (Thalassery); "
              "Alappuzha: Alleppey; Kollam: Quilon; Thrissur: Trichur; Palakkad: Palghat; Kannur: Cannanore",
    "Maharashtra": "Mumbai: Greater Mumbai, Bombay, Greater Bombay, Brihanmumbai, Brihan Mumbai, MCGM; Pune: Poona; Nashik: Nasik; Vasai-Virar: Vasai-Virar Sub-region, Vasai, Virar; "
                   "Mira-Bhayander: Mira Bhayandar, Mira-Bhayandar, Mira Road; Pimpri-Chinchwad: Pimpri Chinchwad, Pimpri, Chinchwad, PCMC; Bandra Kurla Complex: BKC, Bandra-Kurla Complex; "
                   "Chhatrapati Sambhajinagar: Aurangabad, Sambhajinagar; Ahilyanagar: Ahmednagar; Dharashiv: Osmanabad; Lohagaon: Lohagaon Pune, Lohegaon; "
                   "Oshiwara: Oshiwara District Centre Mumbai, Oshiwara District Centre; Ulhasnagar: Ulhas Nagar",
    "Meghalaya": "Greater Shillong: Shillong Agglomeration",
    "Odisha": "Brahmapur: Berhampur; Puri-Konark: Puri Konark, Puri, Konark",
    "Punjab": "Mohali: GMADA, SAS Nagar, S.A.S. Nagar, Sahibzada Ajit Singh Nagar, Greater Mohali, New Chandigarh, Mullanpur; Anandpur Sahib: Sri Anandpur Sahib",
    "Rajasthan": "Bhiwadi: Greater Bhiwadi",
    "Tamil Nadu": "Chennai: Madras; Tiruchirappalli: Trichy, Tiruchi, Trichinopoly; Thoothukudi: Tuticorin; Coimbatore: Kovai; Udhagamandalam: Ooty",
    "Telangana": "GHMC: Greater Hyderabad; Hyderabad: Secunderabad; Outer Ring Road Growth Corridor: Hyderabad Outer Ring Road Growth Corridor, Outer Ring Road, ORR; "
                 "Yadagirigutta: Yadadri",
    "Uttar Pradesh": "Prayagraj: Allahabad; Ayodhya: Faizabad; Varanasi: Banaras, Benares, Kashi; Kanpur: Cawnpore; Mathura: Vrindavan, Mathura-Vrindavan; Rataul: Ratoul Baghpat, Ratoul; "
                     "Iglas: Iglas Aligarh; Chiraiyakot: Chiraiyakot Mau; Risia: Risia Bahraich; Noida: New Okhla; Raebareli: Rae Bareli",
    "West Bengal": "Kolkata: Calcutta; New Town Kolkata: New Kolkata, New Town, Newtown, Newtown Kolkata, Rajarhat, NKDA; Bidhannagar: Salt Lake, Salt Lake (Bidhannagar); Burdwan: Bardhaman, Barddhaman; "
                   "Asansol-Durgapur: Asansol Durgapur, Asansol, Durgapur; Digha-Sankarpur: Digha Sankarpur, Digha; Sriniketan-Santiniketan: Sriniketan Santiniketan, Santiniketan, Shantiniketan, Bolpur; "
                   "Tarapith-Rampurhat: Tarapith Rampurhat, Tarapith, Rampurhat; Siliguri-Jalpaiguri: Siliguri Jalpaiguri, Jalpaiguri",
}
LIES_IN = {  # state: the wider place: those in it
    "Assam": "State Capital Region: Guwahati; Guwahati: Kharghuli",
    "Dadra and Nagar Haveli and Daman and Diu": "Dadra and Nagar Haveli: Silvassa; Daman and Diu: Daman, Diu",
    "Gujarat": "Ahmedabad Urban Development Authority: Ahmedabad; Ahmedabad: Ahmedabad Walled",
    "Haryana": "Gurugram: Gual Pahari",
    "Jharkhand": "Ranchi: Ranchi Smart",
    "Karnataka": "Bengaluru: Bengaluru Central",
    "Kerala": "Kochi: Central Kochi",
    "Maharashtra": "Mumbai: Bandra Kurla Complex, Wadala, Oshiwara, K/East S and G/South wards Mumbai; Pune district: Pune, PMRDA, Baramati, Mulshi, Lohagaon, Pimpri-Chinchwad; "
                   "Nagpur district: Nagpur; Nagpur: Nagpur Metro Rail Corridor; Kolhapur district: Kolhapur, Ichalkaranji, Jaysingpur, Kurundwad, Gadhinglaj; Satara district: Satara; "
                   "Nashik district: Nashik; Sangli district: Sangli; Thane-Palghar-Raigad: Thane, Vasai-Virar, Dahanu, Ulhasnagar, Mira-Bhayander, Matheran, Mangaon, Palghar new",
    "Manipur": "Greater Imphal: Imphal",
    "Meghalaya": "Greater Shillong: Shillong, New Shillong Township; Shillong: Shillong corridors",
    "Punjab": "Amritsar: Amritsar walled",
    "Telangana": "Hyderabad: GHMC, HMDA, Cyberabad, Outer Ring Road Growth Corridor, Himayat Sagar and Osman Sagar Lakes catchment, Kokapet, Musi and Esa Rivers, Hakimpet",
    "Uttar Pradesh": "Kashi-Vindhya: Varanasi",
    "Uttarakhand": "Mussoorie Dehradun Development Authority: Mussoorie, Dehradun; Haridwar-Roorkee: Haridwar; Tehri Garhwal: Tehri",
    "West Bengal": "Kolkata: Kolkata Ward 45, Kolkata Ward 63; Asansol-Durgapur: Asansol Subdivision, Durgapur subdivision; Siliguri-Jalpaiguri: Siliguri",
}
# Rules made for several towns in one sentence. No single town has this name: they are kept for the state, with the words for whom they are made.
SEVERAL = frozenset(name.lower() for name in (
    "Nagpur and Pune", "Ajmer Jodhpur and Kota", "Naya Raipur and Raipur", "Alirajpur and Sidhi", "Patiala and Rajpura", "Panaji South Goa and Vasco planning", "Sawali and Pomburna",
    "Rolep Maniram Bhanjyang Uttarey and Yuksam", "Bawal and IMT Manesar residential sectors"))


def _lines(table: Mapping[str, str]) -> dict[str, dict[str, tuple[str, ...]]]:
    return {state: {first.strip(): tuple(name.strip() for name in rest.split(",")) for first, _, rest in (line.partition(":") for line in text.split(";"))} for state, text in table.items()}


NEEDS_CAPITALS = frozenset({"new town", "newtown", "orr", "puri", "kashi", "digha", "amli", "kundli"})  # words that mean other things too
ALIASES = {state: {other.lower(): first for first, others in lines.items() for other in others} for state, lines in _lines(ONE_NAME).items()}
INSIDE_OF = {state: {inner: wider for wider, inners in lines.items() for inner in inners} for state, lines in _lines(LIES_IN).items()}


def one_name(name: str, state: str) -> str:
    """The name under which this town of this state is held. A name that is not in the list stays as it is."""
    return ALIASES.get(state, {}).get(" ".join(name.lower().split()), name)


def everywhere(name: str) -> tuple[tuple[str, str], ...]:
    """The same without a state: every (town, state) that has this other name."""
    wanted = " ".join(name.lower().split())
    return tuple((others[wanted], state) for state, others in ALIASES.items() if wanted in others)


def short_forms(place: str) -> tuple[str, ...]:
    """How people say the name of a place that is held under a longer one: "Nellore (NUDA)", "Hapur-Pilkhua", "Pune district"."""
    bare = re.sub(r"\s*\(.*?\)", "", place).strip()
    halves = [half.strip() for half in re.split(r"\s*-\s*", bare)] if "-" in bare else []
    district = re.sub(r"\s+district$", "", bare, flags=re.I)
    return tuple(dict.fromkeys(form.lower() for form in (bare, district, *halves) if len(form) > 3 and form.lower() != place.lower()))
