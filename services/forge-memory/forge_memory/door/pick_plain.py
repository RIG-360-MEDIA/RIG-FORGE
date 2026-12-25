"""When the model is not there, only a plainly worded question is answered; anything else is asked back.

The rules of ./pick read single words, so they can take a sentence the wrong way and count the wrong thing with full
confidence. A plain question is one whose every word is accounted for by one of the shapes below.
"""

from __future__ import annotations

import re

from .pick import CALENDAR, MAIL, PAYMENTS, PEOPLE, PROJECTS, TASKS, TICKETS, Ask

_LEAD = r"(?:(?:how many|show me|show|list|any|give me) )?(?:(?:all|the) )?(?:my )?"
_PRIORITY = r"(?:(?:critical|high|medium|low)(?:[ -]priority)? )?"
_WHEN = r"(?:today|this week|this month)"
_SHAPES = tuple(re.compile(shape) for shape in (
    # projects
    _LEAD + r"(?:(?:active|ongoing|on hold|completed|archived) )?" + _PRIORITY + r"projects(?: are there| do we have)?",
    _LEAD + _PRIORITY + r"projects are (?:active|on hold|completed|archived)",
    # tasks: one filter in front, or one behind, never one that would push the other aside
    _LEAD + r"(?:(?:late|overdue|open|pending) )?" + _PRIORITY + r"tasks",
    _LEAD + _PRIORITY + r"tasks (?:are )?(?:late|overdue|pending|open|due " + _WHEN + r")",
    _LEAD + _PRIORITY + r"tasks (?:(?:finished|completed|done) " + _WHEN + r"|in progress)",
    _LEAD + r"(?:finished|completed|done) " + _PRIORITY + r"tasks(?: " + _WHEN + r")?",
    # tickets
    _LEAD + r"(?:(?:open|pending|accepted|completed|cancelled|resolved) )?(?:help )?tickets",
    _LEAD + r"tickets are (?:open|pending|accepted|completed|cancelled|resolved)",
    # money, people, calendar, mail
    _LEAD + r"(?:(?:pending|outstanding) )?payments(?: pending)?",
    r"who is (?:not )?working(?: now| today| right now)?",
    _LEAD + r"(?:meetings|appointments)(?: today| tomorrow| this week| this month)",
    r"(?:any |show )?(?:my )?unread (?:e-?mails|mails)",
    r"(?:mere|meri) (?:(?:late|pending) )?(?:tasks|tickets)(?: dikhao| batao)?",
))


def plain(question: str) -> bool:
    text = re.sub(r"\s+", " ", question).strip().lower().rstrip("?.! ")
    text = re.sub(r"^(?:please |pls |can you |could you )", "", text).removesuffix(" please")
    return any(shape.fullmatch(text) for shape in _SHAPES)


def suggestion(ask: Ask) -> str:
    """The plain wording of what the rules read, for the person to take or leave."""
    args = ask.args
    mine = "my " if args.get("mine") else ""
    priority = f"{args['priority'].lower()} priority " if "priority" in args else ""
    status = str(args.get("status", "")).lower().replace("_", " ")
    if ask.number == PROJECTS:
        return f"{mine}{status + ' ' if status else ''}{priority}projects"
    if ask.number == TASKS:
        if args.get("late"):
            return f"{mine}late {priority}tasks"
        if "done" in args:
            return f"{mine}{priority}tasks finished {'today' if args['done'] == 'today' else 'this ' + args['done']}"
        if "due" in args:
            return f"{mine}{priority}tasks due {'today' if args['due'] == 'today' else 'this ' + args['due']}"
        if status == "done":
            return f"{mine}finished {priority}tasks"
        if status == "in progress":
            return f"{mine}{priority}tasks in progress"
        return f"{mine}{'open ' if status else ''}{priority}tasks"
    if ask.number == TICKETS:
        return f"{mine}{status + ' ' if status else ''}tickets"
    if ask.number == PAYMENTS:
        return "pending payments"
    if ask.number == PEOPLE:
        return "who is not working now" if args.get("working") is False else "who is working now"
    if ask.number == CALENDAR:
        due = args.get("due", "week")
        return f"{mine}meetings {due if due in ('today', 'tomorrow') else 'this ' + due}"
    if ask.number == MAIL:
        return f"{mine}unread mails"
    return ""
