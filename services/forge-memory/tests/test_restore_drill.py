from forge_memory.restore_drill import lost


def test_a_whole_copy_is_fine_even_when_more_came_in_while_it_ran():
    assert lost({"page": 3000, "piece": 90000}, {"page": 3010, "piece": 90000, "young": 5}) == []


def test_every_table_that_lost_rows_is_named():
    assert lost({"page": 3000, "piece": 100, "same": 7}, {"page": 12, "same": 7}) == ["page: 12 of 3000 rows", "piece: 0 of 100 rows"]


def test_a_copy_without_tables_is_not_a_backup():
    assert lost({"page": 0}, {}) == ["no table came back"]
    assert lost({}, {}) == []
