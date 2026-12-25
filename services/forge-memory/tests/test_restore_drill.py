from forge_memory.restore_drill import lost


def test_a_whole_copy_is_fine_even_when_the_original_went_on():
    assert lost({"page": 3000, "piece": 90000}, {"page": 2900, "piece": 40000}) == []


def test_missing_papers_are_named():
    assert lost({"page": 3000}, {"page": 12}) == ["page: 12 of 3000 rows"]


def test_a_copy_without_tables_is_not_a_backup():
    assert lost({"page": 0}, {}) == ["no table came back"]


def test_a_young_database_with_few_papers_is_not_blamed():
    assert lost({"page": 20}, {"page": 0}) == []
