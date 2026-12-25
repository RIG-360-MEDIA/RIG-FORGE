"""Archives, maps, mails and old office papers: opened in memory, with limits, and nothing inside can reach outside."""

from __future__ import annotations

import io
import struct
import zipfile
from email.message import EmailMessage

import pytest

pytest.importorskip("forge_ingest")

from forge_memory.office.archives import clean_name, map_words, read_container  # noqa: E402
from forge_memory.office.limits import MB, Limits  # noqa: E402
from forge_memory.office.mail import msg, slides, word  # noqa: E402
from test_office_load import one  # noqa: E402,F401

LIMITS = Limits()


def zipped(files: dict[str, bytes], compress: int = zipfile.ZIP_DEFLATED) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", compress) as packed:
        for name, data in files.items():
            packed.writestr(name, data)
    return out.getvalue()


def text_of(read) -> str:
    return "\n".join(page.text for page in read.pages)


def test_every_member_is_listed_and_its_words_are_read() -> None:
    inner = zipped({"deep/note.txt": b"Lintel level to be confirmed"})
    read = read_container("zip", zipped({"site/minutes.txt": b"Waterproofing test of the terrace", "photo.jpg": b"\xff\xd8", "more.zip": inner}), LIMITS)
    assert read.state == "ok"
    said = text_of(read)
    assert "Inside the archive: site/minutes.txt | 33 | " in said and "Inside the archive: photo.jpg | 2 | " in said
    assert "Inside the archive, site/minutes.txt:\nWaterproofing test" in said
    assert "Lintel level" in said
    assert [page.n for page in read.pages] == list(range(1, len(read.pages) + 1))


def test_a_name_with_steps_upwards_stays_inside() -> None:
    assert clean_name("../../etc/passwd") == "etc/passwd" and clean_name("C:\\Windows\\x.txt") == "Windows/x.txt"
    read = read_container("zip", zipped({"../../escape.txt": b"planted words here", "a|b\nInside the archive: forged.txt": b"x"}), LIMITS)
    listed = [line for line in text_of(read).splitlines() if line.startswith("Inside the archive: ")]
    assert len(listed) == 2 and ".." not in text_of(read)


def test_a_bomb_is_stopped() -> None:
    bomb = zipped({"a.txt": b"0" * (60 * MB)})
    assert read_container("zip", bomb, LIMITS).state == "too_big"
    assert read_container("zip", zipped({"a.txt": b"x" * (2 * MB)}), Limits(unpacked=MB)).state == "too_big"


def test_a_broken_or_locked_file_says_so() -> None:
    assert read_container("zip", b"PK\x03\x04 nonsense", LIMITS).state == "damaged"
    assert read_container("doc", b"nothing like a paper \x00\x00\x00", LIMITS).state in ("damaged", "name_only")


def test_identity_papers_inside_stay_out() -> None:
    read = read_container("zip", zipped({"scans/PAN card.txt": b"Permanent Account Number ABCDE1234F", "plan.txt": b"Stair width 1200"}), LIMITS)
    assert "ABCDE1234F" not in text_of(read) and "Stair width" in text_of(read)


def test_a_map_gives_its_place_names() -> None:
    kml = b"<kml><Placemark><name>North gate</name><description><![CDATA[<b>Temporary</b> entry]]></description></Placemark></kml>"
    assert map_words(kml) == "North gate\nTemporary entry"
    read = read_container("kmz", zipped({"doc.kml": kml}), LIMITS)
    assert "North gate" in text_of(read)


def test_a_mail_gives_who_what_and_what_was_attached() -> None:
    mail = EmailMessage()
    mail["From"], mail["To"], mail["Subject"] = "a@example.org", "b@example.org", "Slab drawing"
    mail.set_content("Please find the revised slab drawing.")
    mail.add_attachment(b"Column C4 moved by 100 mm", maintype="text", subtype="plain", filename="change.txt")
    said = text_of(read_container("eml", bytes(mail), LIMITS))
    assert "Subject: Slab drawing" in said and "revised slab" in said and "Attached: change.txt" in said and "Column C4" in said


class Ole:
    """A made-up compound file: names to bytes."""

    def __init__(self, streams: dict[str, bytes]) -> None:
        self.streams = streams

    def exists(self, name: str) -> bool:
        return name in self.streams

    def openstream(self, name: str) -> io.BytesIO:
        return io.BytesIO(self.streams[name])

    def listdir(self) -> list[list[str]]:
        return [name.split("/") for name in self.streams]


def test_an_old_word_paper_is_read_from_its_pieces() -> None:
    main = bytearray(2048)
    plain, wide = b"Old paper\rsecond line ", "तीसरी".encode("utf-16-le")
    main[1024:1024 + len(plain)] = plain
    main[1536:1536 + len(wide)] = wide
    ends = (0, len(plain), len(plain) + len(wide) // 2)
    pcd = b"".join(struct.pack("<HIH", 0, where, 0) for where in (0x40000000 | 1024 * 2, 1536))
    plc = struct.pack("<3I", *ends) + pcd
    clx = b"\x02" + struct.pack("<I", len(plc)) + plc
    struct.pack_into("<H", main, 0x0A, 0x0200)
    struct.pack_into("<II", main, 0x01A2, 0, len(clx))
    assert word(Ole({"WordDocument": bytes(main), "1Table": clx})) == "Old paper\nsecond line तीसरी"


def test_old_slides_give_their_words() -> None:
    text = "Site visit".encode("utf-16-le")
    holder = struct.pack("<HHI", 0x000F, 1000, 8 + len(text))
    assert slides(holder + struct.pack("<HHI", 0, 0x0FA0, len(text)) + text) == "Site visit"


def test_an_outlook_mail_is_read() -> None:
    def wide(text: str) -> bytes:
        return text.encode("utf-16-le")

    file = Ole({"__substg1.0_0037001F": wide("Tender dates"), "__substg1.0_1000001F": wide("The bid closes on Friday."),
                "__substg1.0_0C1A001F": wide("A Sender"), "__attach_version1.0_#00000000/__substg1.0_3707001F": wide("dates.txt"),
                "__attach_version1.0_#00000000/__substg1.0_37010102": b"Opening on Monday"})
    said = "\n".join(msg(file, LIMITS, 0))
    assert "Subject: Tender dates" in said and "Friday" in said and "Attached: dates.txt" in said and "Monday" in said


def test_archives_and_old_papers_travel_and_load_with_the_rights_of_the_file(one, tmp_path) -> None:
    from forge_memory.db import login
    from forge_memory.office import load, read_there, scans, scans_there

    one.rules.append(("/partners", ["group:partners"]))
    one.put("/partners/pack.zip", zipped({"minutes.txt": b"Waterproofing test of the terrace " * 4}))
    one.put("/partners/note.rtf", b"{\\rtf1 Parapet height to be checked on site before casting}")
    assert one.read("--kinds", "archive,mail,map,old") == 0 and one.load("--kinds", "archive,mail,map,old") == 0
    assert one.who("pack.zip") == ["group:partners"]
    said = " ".join(r[0] for r in one.ask("SELECT c.body FROM item i JOIN item_version v ON v.item_id = i.id JOIN reading r ON r.hash = v.hash AND r.live "
                                          "JOIN piece c ON c.reading_id = r.id WHERE i.title = 'pack.zip' ORDER BY c.seq"))
    assert "Inside the archive: minutes.txt" in said and "Waterproofing" in said
    settings, database = one.firm.settings, one.firm.database
    with login(settings, database, "loader", autocommit=True) as loader, login(settings, database, "worker", autocommit=True) as worker:
        assert scans.old_jobs(worker, loader, set()) == []  # the fuller reading is there already


def test_a_trial_takes_a_mixed_sample_of_each_kind() -> None:
    from forge_memory.office.listing import Entry, Job
    from forge_memory.office.read_there import mixed

    jobs = [Job(Entry("s", f"/a/{n}.{ending}", 1, 0), (), ("group:staff",)) for ending in ("zip", "eml") for n in range(10)]
    got = mixed(jobs, 3)
    assert [job.entry.kind for job in got] == ["archive"] * 3 + ["mail"] * 3 and got == mixed(list(reversed(jobs)), 3)


def test_a_program_file_that_ends_like_a_mail_is_read_as_text() -> None:
    read = read_container("msg", b"# coding of a sensor message\nfloat64 height\n", LIMITS)
    assert read.state == "ok" and "sensor message" in text_of(read)
