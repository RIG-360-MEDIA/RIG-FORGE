"""Which of the app's fixed questions a message asks, by program. No model writes the request.

The numbers are those of lib/rag/forge-door/facts/ask.ts. Names of projects and people are not looked for here: the app
matches them against what the readers may see. Words that are not understood go along, so the app can say that it knows
no such name instead of counting something else.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field, replace
from typing import Any

PROJECTS, PROJECT, TASKS, TICKETS, PEOPLE, PAYMENTS = 1, 2, 3, 4, 5, 6
CALENDAR, MAIL = 8, 9  # 7 is the project list, asked without a person

MEETING = r"\b(?:meetings?|calendar|appointments?)\b|मीटिंग"
LETTERS = r"\b(?:inbox|(?:my|unread|new|latest) e?-?mails?|e?-?mails? (?:from|aaye?|aayi))\b"
TASK = r"\btasks?\b|\bkaam\b|\bto ?dos?\b|काम|टास्क"
TICKET = r"\btickets?\b|टिकट"
MANY_PROJECTS = r"\bprojects\b|प्रोजेक्ट्स|\b(?:kitne|kaunse|konse) project\b|कितने प्रोजेक्ट"
ONE_PROJECT = r"\bproject\b|प्रोजेक्ट"
ABOUT_ONE = r"\b(?:status|progress|details?|summary|update|about|leads?|leading|head|deadline|client|site|haal)\b|स्थिति"
WHO = r"\b(?:who|kaun|kon)\b|कौन"
PEOPLE_WORDS = r"\b(?:members?|team|people|staff|log)\b|सदस्य|लोग"
MONEY = r"\b(?:payments?|outstanding|receivables?|invoices?|bakaya|bhugtan|paisa|paise)\b|भुगतान|बकाया"
FEE = r"\bfees?\b|\bfees? (?:received|pending|due)\b"
AUTHORITY = r"\b(?:sanction|scrutiny|compounding|authority|municipal|permit|approval|development charges?|licen[cs]e)\b"
PAPERS = (r"\b(?:rules?|bye ?-?laws?|setbacks?|far|fsi|ground coverage|height|zoning|code|nbc|regulations?|drawings?|files?|documents?|reports?|photos?|plans?|letters?)\b"
          r"|नियम|उपनियम|नक्श")
CHANGE = r"^\W*(?:please |pls |can you |could you )?(?:create|make|add|assign|mark|set|update|change|delete|remove|archive|close|cancel|raise|send|remind|log|draft|write)\b|\b(?:bana ?do|kar ?do|daal ?do|hata ?do)\b"
MINE = r"\b(?:my|mine|me|i|mera|mere|meri|mujhe)\b|मेरे|मेरी|मेरा|मुझे"

LATE = r"\b(?:late|over ?due|delayed|behind|pending past|missed)\b|देर|लेट"
WHEN = {"tomorrow": r"\btomorrow\b", "today": r"\btoday\b|\baaj\b|आज", "week": r"\bthis week\b|\bis (?:week|hafte)\b|इस हफ्ते|इस सप्ताह", "month": r"\bthis month\b|\bis (?:month|mahine)\b|इस महीने"}
PRIORITY = {"CRITICAL": r"\bcritical\b", "HIGH": r"\bhigh(?: |-)?(?:priority)?\b", "MEDIUM": r"\bmedium\b", "LOW": r"\blow(?: |-)?(?:priority)?\b"}
NOT_DONE = r"\bnot (?:yet )?(?:done|finished|completed|over)\b"
TASK_STATUS = {"TODO": r"\bnot (?:yet )?started\b|\btodo\b|\bto ?do status\b|\bshuru nahi\b", "IN_PROGRESS": r"\bin[ -]progress\b|\bongoing\b|\bunder ?way\b|\bchal (?:raha|rahe|rahi)\b|\bbeing worked\b",
               "DONE": r"\b(?:done|completed|finished|complete ho|khatam|ho ga(?:ye|ya|yi))\b|पूरे|पूरा",
               "OPEN": r"\b(?:pending|open|remaining|left|unfinished|incomplete|not done|not finished|not completed|outstanding|baki|baaki|bacha|bache)\b|बाकी|बचे"}
PROJECT_STATUS = {"ON_HOLD": r"\bon[ -]hold\b|\bpaused\b|\bruke\b", "ARCHIVED": r"\barchived\b", "COMPLETED": r"\b(?:completed|finished|done|khatam)\b|पूरे",
                  "ACTIVE": r"\b(?:active|ongoing|running|current|chal (?:raha|rahe|rahi))\b|चालू"}
TICKET_STATUS = {"ACCEPTED": r"(?<!open or )(?<!open and )(?<!open ya )\baccepted\b|\bpicked up\b", "CANCELLED": r"\bcancell?ed\b", "COMPLETED": r"\b(?:completed|resolved|closed|done|solved|complete ho)\b",
                 "PENDING": r"\b(?:open (?:or|and|ya) accepted|active|pending|unresolved|unsolved|not resolved|not closed|baki|baaki)\b|बाकी", "OPEN": r"\bopen\b|\bnot (?:yet )?(?:accepted|picked)\b"}

# Words that say nothing about which project or person is meant.
KNOWN = set("""
a an the of in on at to for from by with and or is are was were be been do does did have has had am i me my mine we our us you your it its this that these those there their they them he she his her
what which who whom whose how many much when where why list show give tell me get find see count number total all any every each still yet now currently right today tonight tomorrow yesterday week month year
please pls kindly can could would will shall should may might let know about status progress details detail summary update lead leads leading head deadline client site
task tasks todo to-do work works job jobs ticket tickets project projects member members team people person staff payment payments fee fees invoice invoices amount money outstanding receivable receivables
received due overdue over late delayed behind missed pending open remaining left unfinished incomplete done completed complete finished not started progress ongoing underway under way being worked resolved
unresolved unsolved closed accepted picked up solved cancelled canceled active running current hold on-hold paused archived critical urgent high medium low priority priorities assigned assignee working
assign given owns owned handle handles handling involved part belong belongs across overall entire whole firm company office forge app some no none only also just more than one ones item items raised helping helper
meeting meetings calendar appointment appointments mail mails email emails e-mail inbox unread new latest read check aaye aaya aayi मीटिंग
kitne kitna kitni kaun kon konse kaunse kya hai hain ho ka ke ki ko se me mein mai par pe aur abhi tak wale wala wali batao bata dikhao dikha do mera mere meri mujhe humare hamare sab sabhi aaj is hafte mahine
kaam baki baaki bacha bache khatam gaye gaya gayi chal raha rahe rahi shuru nahi ruke haal paisa paise bakaya bhugtan log pura poora kab kahan liye gya hua hue
कितने कितना कौन क्या है हैं का के की को से में पर और अभी तक वाले बताओ दिखाओ मेरे मेरी मेरा मुझे सब आज इस हफ्ते सप्ताह महीने काम टास्क टिकट प्रोजेक्ट प्रोजेक्ट्स भुगतान बकाया बाकी बचे पूरे पूरा
देर लेट स्थिति नियम सदस्य लोग चालू
""".split())


def _has(pattern: str, text: str) -> bool:
    return re.search(pattern, text, re.I) is not None


def _first(table: dict[str, str], text: str) -> str | None:
    return next((key for key, pattern in table.items() if _has(pattern, text)), None)


def unknown_words(question: str) -> list[str]:
    words = (word.strip("'-").removesuffix("'s") for word in re.split(r"[\s,.?!;:()\[\]{}\"“”/।]+", question.lower().replace("’", "'")))
    return [word[:60] for word in words if word and word not in KNOWN and not word.isdigit()][:20]


@dataclass(frozen=True)
class Ask:
    number: int
    args: dict[str, Any] = field(default_factory=dict)
    unexplained: tuple[str, ...] = ()  # words of the message that nothing accounts for: the answer then says what was understood


@dataclass(frozen=True)
class Picked:
    asks: tuple[Ask, ...] = ()
    papers: bool = False  # it also asks about rules or files: answer those as always too
    unsure: tuple[Ask, ...] = ()  # read by the rules from words that are not plain: ask the person, look nothing up


def pick(question: str) -> Picked:
    text = re.sub(r"\s+", " ", question).strip()
    if not text or len(text) > 600 or _has(CHANGE, text):
        return Picked()
    papers = _has(PAPERS, text)
    base = {"text": text, "unknown": unknown_words(text), "mine": _has(MINE, re.sub(r"\b(?:show|give|tell|send|let) me\b|\b(?:can i see|i can see)\b", "", text, flags=re.I))}
    when, priority = _first(WHEN, text), _first(PRIORITY, text) or ("CRITICAL" if _has(r"\burgent\b", text) else None)  # a named priority beats "urgent"
    late = _has(LATE, text)

    def args(**more: Any) -> dict[str, Any]:
        return {**base, **{key: value for key, value in more.items() if value is not None and value is not False}}

    asks: list[Ask] = []
    money = (_has(MONEY, text) or (_has(FEE, text) and _has(r"\b(?:project|client|received|pending|billed)\b", text))) and not _has(AUTHORITY, text)
    if money:
        asks.append(Ask(PAYMENTS, args()))
    tickets = _has(TICKET, text)
    if tickets:
        if not priority:  # a ticket has no priority in the app: better not answered than counted without it
            asks.append(Ask(TICKETS, args(status=_first(TICKET_STATUS, text))))
    if _has(TASK, text) or (late and not money and not tickets and not papers and not _has(MANY_PROJECTS, text)):
        status = None if late else "OPEN" if _has(NOT_DONE, text) else _first(TASK_STATUS, text)
        due = when if status != "DONE" and not late and _has(r"\bdue\b|\bdeadline\b|\baaj\b|आज|\btoday\b|\bthis (?:week|month)\b", text) else None
        asks.append(Ask(TASKS, args(status=status, priority=priority, late=late, due=due, done=when if status == "DONE" else None)))
    if _has(MEETING, text) and not papers:
        asks.append(Ask(CALENDAR, args(due=when)))
    if _has(LETTERS, text) and not papers:
        asks.append(Ask(MAIL, args(status="UNREAD" if _has(r"\bunread\b", text) else None)))
    if not asks and not papers:  # "project" and "team" also stand in questions about rules and files
        who = _has(WHO, text)
        if _has(MANY_PROJECTS, text):
            asks.append(Ask(PROJECTS, args(status=_first(PROJECT_STATUS, text), priority=priority)))
        elif (who and not _has(r"\bleads?\b|\bleading\b|\bhead\b|\bclient\b", text)) or _has(r"\bhow many (?:people|members)\b|\bteam ?members\b|\bmembers of\b", text):
            if who or _has(PEOPLE_WORDS, text):
                working = False if _has(r"\bnot working\b", text) else True if _has(r"\bworking (?:now|today|right)\b|\bis working\b|\bare working\b", text) else None
                person = args()
                if working is not None:
                    person["working"] = working
                asks.append(Ask(PEOPLE, person))
        elif _has(ONE_PROJECT, text) and _has(ABOUT_ONE, text) or _has(r"\bwho (?:leads|is leading|heads)\b|\bstatus of\b|\bprogress of\b", text):
            asks.append(Ask(PROJECT, args()))
    return Picked(tuple(replace(ask, unexplained=tuple(base["unknown"])) for ask in asks[:3]), papers)
