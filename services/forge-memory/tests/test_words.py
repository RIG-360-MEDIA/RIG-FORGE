from forge_memory.index.words import sparse_passage, sparse_question, stem, tokens


def test_hindi_and_english_numbers_are_one():
    assert tokens("५ मीटर") == tokens("5 मीटर")
    assert tokens("10,000 sqm") == tokens("10000 sqm")


def test_dotted_letters_do_not_split_a_word():
    assert tokens("सड़क") == tokens("सडक")
    assert tokens("ज़ोन") == tokens("जोन")


def test_plain_endings_are_cut():
    assert stem("setbacks") == stem("setback")
    assert stem("storeys") == stem("storey")
    assert stem("भवनों") == stem("भवन")
    assert stem("glass") == "glass"


def test_a_question_and_its_passage_share_words():
    passage = sparse_passage("The front setback for plots above 300 sqm shall be 4.5 m")
    question = sparse_question("front setback 300 sqm plot")
    assert len(set(passage) & set(question)) == 5


def test_an_empty_text_is_safe():
    assert sparse_passage("") == {}
    assert sparse_question("।।") == {}
