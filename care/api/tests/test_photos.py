from io import BytesIO

import httpx
import pillow_heif
import pytest
from PIL import Image

from app.errors import CareError
from app.repositories import photos_geocode
from app.repositories.photos import _js_date_parse, _now_ms, normalize_metadata
from app.repositories.photos_image import UNSUPPORTED_IMAGE, fit_inside, to_stored_jpeg


def _encode(image: Image.Image, fmt: str = "JPEG", **kwargs) -> bytes:
    output = BytesIO()
    image.save(output, fmt, **kwargs)
    return output.getvalue()


def _decode(data: bytes) -> Image.Image:
    image = Image.open(BytesIO(data))
    image.load()
    return image


@pytest.mark.parametrize(
    ("size", "expected"),
    [
        # Values produced by sharp 0.34 (resize 1024x1024, fit inside, without enlargement).
        ((2048, 1536), (1024, 768)),
        ((1001, 1500), (683, 1024)),
        ((1025, 1024), (1024, 1023)),
        ((2048, 1023), (1024, 512)),
        ((2048, 1025), (1024, 513)),
        ((1025, 2048), (513, 1024)),
        ((4000, 3), (1024, 1)),
        ((800, 600), (800, 600)),
    ],
)
def test_fit_inside_matches_sharp(size, expected):
    assert fit_inside(*size) == expected


def test_large_photo_is_resized_to_jpeg_without_metadata():
    exif = Image.Exif()
    exif[0x010F] = "Camera"
    exif.get_ifd(0x8825)[2] = (50.0, 3.0, 0.0)
    source = _encode(Image.new("RGB", (3000, 2000), (200, 30, 30)), exif=exif)

    data, width, height = to_stored_jpeg(source)

    image = _decode(data)
    assert image.format == "JPEG"
    assert (width, height) == image.size == (1024, 683)
    assert not image.getexif()
    assert "icc_profile" not in image.info
    # sharp mozjpeg table 3 at quality 65.
    assert list(image.quantization[0])[:4] == [11, 11, 11, 13]


def test_small_photo_is_not_enlarged():
    _, width, height = to_stored_jpeg(_encode(Image.new("RGB", (320, 240), "blue")))
    assert (width, height) == (320, 240)


def test_exif_orientation_is_applied():
    image = Image.new("RGB", (400, 200), (0, 0, 255))
    image.paste((255, 0, 0), (0, 0, 100, 100))  # red block top-left of the stored pixels
    exif = Image.Exif()
    exif[0x0112] = 6  # display rotated 90 degrees clockwise

    data, width, height = to_stored_jpeg(_encode(image, exif=exif, quality=95))

    assert (width, height) == (200, 400)
    rotated = _decode(data).convert("RGB")
    red, _, blue = rotated.getpixel((175, 25))
    assert red > 200 and blue < 60
    assert rotated.getpixel((25, 25))[2] > 200


def test_transparency_is_flattened_on_white():
    image = Image.new("RGBA", (50, 50), (0, 0, 0, 0))
    data, *_ = to_stored_jpeg(_encode(image, "PNG"))
    decoded = _decode(data)
    assert decoded.mode == "RGB"
    assert min(decoded.getpixel((25, 25))) > 245


def test_grayscale_stays_grayscale():
    data, *_ = to_stored_jpeg(_encode(Image.new("L", (60, 40), 90), "PNG"))
    assert _decode(data).mode == "L"


def test_heic_is_accepted():
    heif = pillow_heif.from_pillow(Image.new("RGB", (1600, 1200), (20, 160, 20)))
    output = BytesIO()
    heif.save(output, quality=50)

    data, width, height = to_stored_jpeg(output.getvalue())

    assert (width, height) == (1024, 768)
    assert _decode(data).format == "JPEG"


@pytest.mark.parametrize("data", [b"", b"not an image", _encode(Image.new("RGB", (64, 64)))[:200]])
def test_invalid_images_are_rejected(data):
    with pytest.raises(CareError) as error:
        to_stored_jpeg(data)
    assert error.value.message == UNSUPPORTED_IMAGE
    assert error.value.status == 400


def test_normalize_metadata_filters_like_the_ts_version():
    metadata = normalize_metadata(
        '{"takenAt": "2026-11-20T09:15:00.000Z", "latitude": 50.5, "longitude": 200,'
        ' "altitude": "1", "camera": "  Cam  ", "exif": {"ISO": 100, "FNumber": 2.0,'
        ' "bad key": 1, "Flash": true, "Software": "' + "x" * 130 + '"}}'
    )
    assert metadata == {
        "takenAt": 1795166100000,
        "latitude": 50.5,
        "longitude": None,
        "altitude": None,
        "camera": "Cam",
        "exif": {"ISO": 100, "FNumber": 2, "Software": "x" * 120},
    }


def test_normalize_metadata_rejects_future_and_invalid_input():
    future = normalize_metadata('{"takenAt": "2099-01-01T00:00:00Z"}')
    assert future["takenAt"] is None
    for value in ("{broken", "[1]", None, "NaN"):
        assert normalize_metadata(value) == {
            "takenAt": None,
            "latitude": None,
            "longitude": None,
            "altitude": None,
            "camera": "",
            "exif": {},
        }


def test_js_date_parse():
    assert _js_date_parse("2026-11-20T09:15:00.123456Z") == 1795166100123
    assert _js_date_parse("2026-11-20") == 1795132800000
    assert _js_date_parse("2026-11-20T10:15:00+01:00") == 1795166100000
    assert _js_date_parse("2026-02-31T00:00:00Z") == _js_date_parse("2026-03-03T00:00:00Z")
    assert _js_date_parse("2026:11:20 09:15:00") is None
    assert _js_date_parse("2026-13-01") is None
    assert 0 < _now_ms()


@pytest.fixture
def nominatim(monkeypatch):
    calls: list[httpx.Request] = []
    responses: list[httpx.Response] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return responses.pop(0)

    monkeypatch.setattr(photos_geocode, "transport", httpx.MockTransport(handler))
    monkeypatch.setattr(photos_geocode, "MIN_INTERVAL_SECONDS", 0)
    monkeypatch.setattr(photos_geocode, "_cache", {})
    return calls, responses


def test_reverse_geocode_resolves_and_caches(nominatim):
    calls, responses = nominatim
    responses.append(
        httpx.Response(
            200,
            json={
                "address": {
                    "village": "Wola",
                    "county": "powiat",
                    "country": "Polska",
                    "country_code": "pl",
                }
            },
        )
    )

    first = photos_geocode.reverse_geocode(50.0612, 19.9)
    second = photos_geocode.reverse_geocode(50.0614, 19.9001)

    assert first == photos_geocode.GeoPlace("Wola", "Polska", "PL")
    assert second == first
    assert len(calls) == 1
    assert calls[0].url.params["lat"] == "50.0612"
    assert calls[0].url.params["lon"] == "19.9"
    assert calls[0].headers["User-Agent"].startswith("climberbook-personal-platform")


def test_reverse_geocode_failures_are_retried(nominatim):
    calls, responses = nominatim
    responses.extend([httpx.Response(503), httpx.Response(200, json={"error": "none"})])

    assert photos_geocode.reverse_geocode(10, 20) is None
    assert photos_geocode.reverse_geocode(10, 20) == photos_geocode.GeoPlace("", "", "")
    assert len(calls) == 2
    assert calls[0].url.params["lat"] == "10"
