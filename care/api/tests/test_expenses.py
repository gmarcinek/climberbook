from datetime import UTC, datetime

import pytest

from app.repositories.expenses import (
    CareExpenseError,
    confirmable_from,
    normalize_expense,
    series_entry_date,
    series_months,
)
from app.repositories.expenses_js import js_slice, parse_js_date


def test_series_months_clamps_horizon_and_skips():
    series = {"startMonth": "2026-11", "endMonth": None, "skippedMonths": ["2027-01"]}
    months = series_months(series, "2026-12")
    assert months[:3] == ["2026-11", "2026-12", "2027-02"]
    assert months[-1] == "2027-12"
    bounded = {"startMonth": "2026-11", "endMonth": "2027-02", "skippedMonths": []}
    assert series_months(bounded, "2030-01") == ["2026-11", "2026-12", "2027-01", "2027-02"]


def test_series_entry_date_uses_last_day_of_short_months():
    assert series_entry_date("2027-02", 31) == "2027-02-28"
    assert series_entry_date("2028-02", 30) == "2028-02-29"
    assert series_entry_date("2026-11", 31) == "2026-11-30"


def test_confirmable_from_goes_back_one_month_with_clamping():
    assert confirmable_from("2027-03-31") == "2027-02-28"
    assert confirmable_from("2027-01-15") == "2026-12-15"


def test_parse_js_date_follows_date_parse():
    assert parse_js_date("2026-12-01") == datetime(2026, 12, 1, tzinfo=UTC)
    assert parse_js_date("2026-12-11T12:30:00+02:00") == datetime(2026, 12, 11, 10, 30, tzinfo=UTC)
    assert parse_js_date("2026-02-30") is None
    assert parse_js_date("wczoraj") is None


def test_normalize_expense_rounds_like_math_round_and_trims_utf16():
    expense = normalize_expense({"amount": 12.345, "date": "2026-12-01", "time": 60.0})
    assert expense["amount"] == 12.35
    assert expense["time"] == 60
    assert js_slice("a😀b", 2) == "a\ufffd"
    with pytest.raises(CareExpenseError, match="Godzina wydatku wymaga daty."):
        normalize_expense({"amount": 1, "groupId": "g", "time": 5})
