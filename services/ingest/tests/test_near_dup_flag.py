"""RT-B-03: the near-duplicate skip changes what production indexes (state
copies of the BIS text get 0 points), so it is behind FORGE_NEAR_DUP_SKIP,
default off. Off: run_file reads every PDF and never touches the
fingerprint registry."""
from forge_ingest import pipeline
from forge_ingest.config import Settings, flag


def test_flag_grammar(monkeypatch):
    for v, want in (("1", True), ("true", True), (" TRUE ", True), ("0", False), ("false", False), ("", False)):
        monkeypatch.setenv("X_FLAG", v)
        assert flag("X_FLAG") is want, v
    monkeypatch.delenv("X_FLAG")
    assert flag("X_FLAG") is False
    monkeypatch.setenv("X_FLAG", "on")
    try:
        flag("X_FLAG")
        raise AssertionError("'on' must be refused")
    except ValueError:
        pass


def test_near_dup_skip_is_off_by_default(monkeypatch):
    monkeypatch.delenv("FORGE_NEAR_DUP_SKIP", raising=False)
    assert Settings().near_dup_skip is False
    monkeypatch.setenv("FORGE_NEAR_DUP_SKIP", "1")
    assert Settings().near_dup_skip is True


def test_page_hook_only_with_the_flag():
    class S:
        near_dup_skip = False
    assert pipeline.near_dup_hook(S(), state=None, server="WD", path="/a.pdf") is None
    S.near_dup_skip = True
    assert callable(pipeline.near_dup_hook(S(), state=None, server="WD", path="/a.pdf"))
