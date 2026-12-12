from datetime import UTC, datetime

from app.repositories.ranges import rows_for_events, style_key
from app.repositories.ranges_js import epoch_ms, iso_date, js_parse_day, js_trim
from app.repositories.ranges_people import caregiver_background


def test_iso_date_matches_javascript_validation():
    assert iso_date("2024-02-29")
    assert not iso_date("2023-02-29")
    assert not iso_date("0099-01-01")  # Date.UTC maps years 0-99 to 1900+
    assert not iso_date("2024-01-01\n")
    assert not iso_date("２０２４-01-01")


def test_js_parse_day_allows_day_overflow_like_v8():
    assert js_parse_day("2024-02-31") == js_parse_day("2024-03-02")
    assert js_parse_day("2024-02-32") is None
    assert js_parse_day("2024-13-01") is None


def test_js_trim_uses_javascript_whitespace():
    assert js_trim("\ufeff a \u2028") == "a"
    assert js_trim("\x1ca\x1c") == "\x1ca\x1c"


def test_epoch_ms_truncates_microseconds_like_node_postgres():
    value = datetime(2026, 8, 1, 20, 42, 32, 489562, tzinfo=UTC)
    assert epoch_ms(value) == 1785616952489


def test_rows_for_events_merges_touching_days_with_equal_style():
    base = {"groupId": "g", "type": "t", "issuer": "a", "name": "", "description": ""}
    events = [
        {**base, "date": "2027-01-02", "style": {"color": "#fff", "background": "#000"}},
        {**base, "date": "2027-01-01", "style": {"background": "#000", "color": "#fff"}},
        {**base, "date": "2027-01-04", "style": None},
    ]
    ranges = rows_for_events(events)
    assert [(r["date"], r["endDate"]) for r in ranges] == [
        ("2027-01-01", "2027-01-03"),
        ("2027-01-04", "2027-01-05"),
    ]
    assert style_key({}) == style_key(None) == "null"


def test_caregiver_background_hashes_utf16_code_units():
    assert caregiver_background("CARE:other:x~ward") == "#eadfcc"
    assert caregiver_background("caregiver:a") == caregiver_background("CARE:caregiver:a~w")
    # charCodeAt(0) of an astral character is its high surrogate (0xD83D for U+1F600).
    expected = ["#8b6f9f", "#b06f65", "#6f8b78", "#8c7a55", "#5f8796"][0xD83D % 5]
    assert caregiver_background("\U0001f600") == expected
