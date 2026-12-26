from forge_memory.read.numbers import Line, inside, is_hindi, mark, numbers, settle


def never() -> str:
    raise AssertionError("a third look was not needed")


def test_numbers_are_compared_as_plain_digits():
    assert numbers("३.५ m and 1,500 sqm, 12,00,000 people, 2.40") == ["3.5", "1500", "1200000", "2.40"]


def test_when_two_readers_agree_nothing_is_marked():
    assert settle("1.5 m", "1.5m", never) == "1.5 m"
    assert mark("Front 3.0 m, rear 2 m", "front 3.0 m rear 2 m") == "Front 3.0 m, rear 2 m"


def test_a_lost_point_is_mended_only_when_a_different_reader_said_so():
    assert settle("15", "1.5", lambda: "1.5") == "1.5"


def test_the_first_reader_can_not_confirm_itself():
    assert settle("15", "1.5", lambda: "15") == "15 or 1.5 (unclear)"


def test_a_number_only_one_reader_saw_is_marked():
    assert settle("4.5", "", lambda: "4.5") == "4.5 (unclear)"
    assert settle("NA", "4.5", lambda: "NA") == "NA or 4.5 (unclear)"


def test_in_a_clause_only_the_doubtful_number_is_marked():
    assert mark("Rear 15 m for plots over 300 sqm", "Rear 1.5 m for plots over 300 sqm") == "Rear 15 (unclear) m for plots over 300 sqm"
    assert mark("3 or 3", "3") == "3 or 3 (unclear)"


def test_only_lines_in_the_same_place_count_as_a_second_reading():
    lines = [Line("height 12", (0.1, 0.1, 0.9, 0.12)), Line("width 15", (0.1, 0.5, 0.9, 0.52))]
    assert inside(lines, (0.1, 0.09, 0.9, 0.13)) == "height 12"


def test_a_page_with_some_hindi_is_read_by_the_reader_that_knows_hindi():
    assert is_hindi("भवन के चारों ओर खुला स्थान 3 m") and not is_hindi("Open spaces around a building 3 m")
