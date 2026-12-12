"""Server-side re-encoding of uploaded photos (Pillow port of the former sharp pipeline).

Stored photos are always JPEG <= 1024px at quality 65, auto-rotated from EXIF and without any
metadata (EXIF location, ICC profile, ...), regardless of what the client sent.
"""

import warnings
from io import BytesIO

import pillow_heif
from PIL import Image, ImageCms, ImageOps

from app.errors import CareError

pillow_heif.register_heif_opener()

MAX_SIDE = 1024
JPEG_QUALITY = 65
# sharp's default limitInputPixels (0x3FFF * 0x3FFF); larger inputs are rejected.
MAX_INPUT_PIXELS = 0x3FFF * 0x3FFF
UNSUPPORTED_IMAGE = "Plik nie jest obsługiwanym obrazem."

# mozjpeg quantisation table 3 (N. Robidoux), used for luma and chroma by sharp with
# mozjpeg: true; Pillow scales it by `quality` like libjpeg does.
_MOZJPEG_QTABLE = [
    16, 16, 16, 18, 25, 37, 56, 85,
    16, 17, 20, 27, 34, 40, 53, 75,
    16, 20, 24, 31, 43, 62, 91, 135,
    18, 27, 31, 40, 53, 74, 106, 156,
    25, 34, 43, 53, 69, 94, 131, 189,
    37, 40, 62, 74, 94, 124, 169, 238,
    56, 53, 91, 106, 131, 169, 226, 311,
    85, 75, 135, 156, 189, 238, 311, 418,
]  # fmt: skip
_SRGB = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB"))


def fit_inside(width: int, height: int, max_side: int = MAX_SIDE) -> tuple[int, int]:
    """sharp resize(max, max, {fit: "inside", withoutEnlargement: true}) target size."""
    if width <= max_side and height <= max_side:
        return width, height
    # Half-up rounding like sharp (e.g. 2048x1025 -> 1024x513).
    if width >= height:
        return max_side, max(1, (2 * height * max_side + width) // (2 * width))
    return max(1, (2 * width * max_side + height) // (2 * height)), max_side


def _to_srgb(image: Image.Image) -> Image.Image:
    icc = image.info.get("icc_profile")
    if not icc or image.mode not in ("RGB", "RGBA", "CMYK"):
        return image
    try:
        source = ImageCms.ImageCmsProfile(BytesIO(icc))
        output_mode = "RGBA" if image.mode == "RGBA" else "RGB"
        converted = ImageCms.profileToProfile(image, source, _SRGB, outputMode=output_mode)
        return converted or image
    except (ImageCms.PyCMSError, OSError, ValueError):
        return image


def _flatten(image: Image.Image) -> Image.Image:
    """Normalises to L or RGB, compositing any transparency onto white (sharp flatten)."""
    if image.mode in ("I;16", "I;16L", "I;16B", "I;16N", "I", "F"):
        scale = 1 / 256 if image.mode.startswith("I;16") or image.mode == "I" else 255
        image = image.convert("F").point(lambda value: value * scale).convert("L")
    if image.mode == "1":
        image = image.convert("L")
    if image.mode == "P":
        image = image.convert("RGBA" if "transparency" in image.info else "RGB")
    if image.mode in ("LA", "La"):
        image = image.convert("RGBA")
        background = Image.new("RGBA", image.size, (255, 255, 255, 255))
        return Image.alpha_composite(background, image).convert("L")
    if image.mode in ("RGBA", "RGBa", "PA"):
        image = image.convert("RGBA")
        background = Image.new("RGBA", image.size, (255, 255, 255, 255))
        return Image.alpha_composite(background, image).convert("RGB")
    if image.mode not in ("L", "RGB"):
        image = image.convert("RGB")
    return image


def to_stored_jpeg(data: bytes) -> tuple[bytes, int, int]:
    """Returns (jpeg bytes, width, height); CareError for anything that is not a decodable image."""
    try:
        # Pillow's own bomb check still errors above 2 * Image.MAX_IMAGE_PIXELS.
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", Image.DecompressionBombWarning)
            with Image.open(BytesIO(data)) as source:
                if source.width * source.height > MAX_INPUT_PIXELS:
                    raise ValueError("image too large")
                source.load()
                image = ImageOps.exif_transpose(source)
                image.load()
        image = _flatten(_to_srgb(image))
        size = fit_inside(*image.size)
        if size != image.size:
            image = image.resize(size, Image.Resampling.LANCZOS)
        image.info = {}
        output = BytesIO()
        image.save(
            output,
            "JPEG",
            quality=JPEG_QUALITY,
            qtables=[_MOZJPEG_QTABLE, _MOZJPEG_QTABLE],
            subsampling="4:2:0",
            optimize=True,
            progressive=True,
        )
        return output.getvalue(), image.width, image.height
    except Exception as error:
        raise CareError(UNSUPPORTED_IMAGE) from error
