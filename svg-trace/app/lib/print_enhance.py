"""Shape-preserving raster enhancement for print output."""

import argparse
import io
import json
import math
import os
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageChops, ImageCms, ImageFilter, ImageOps, UnidentifiedImageError


MAX_SIDE = 8192
MAX_PIXELS = 24_000_000
MAX_SOURCE_SIDE = 65535
MAX_SOURCE_PIXELS = 256_000_000
Image.MAX_IMAGE_PIXELS = MAX_SOURCE_PIXELS


class PrintError(Exception):
    pass


def target_size(width, height, scale, print_width, ppi):
    def rounded_height(w):
        return max(1, min(MAX_SIDE, math.floor(height * w / width + 0.5)))

    requested = max(1, math.floor(print_width * ppi / 25.4 + 0.5)) if scale == "width" else width * int(scale)
    fit = max(1, math.floor(min(MAX_SIDE, MAX_SIDE * width / height, math.sqrt(MAX_PIXELS * width / height))))
    fit = min(fit, requested)
    while fit * rounded_height(fit) > MAX_PIXELS:
        fit -= 1
    if scale == "width" and fit < requested:
        # Keep the physical print width by writing the usable pixel density.
        ppi = max(1, math.floor(fit * 25.4 / print_width))
        fit = min(fit, max(1, math.floor(print_width * ppi / 25.4 + 0.5)))
    return (fit, rounded_height(fit)), ppi


def clean_noise(rgb, alpha, strength):
    # Apply a small median filter only where the original has little edge detail.
    # Use the largest channel difference so even equal-luminance colour edges survive.
    difference = ImageChops.difference(rgb, rgb.filter(ImageFilter.GaussianBlur(1.1)))
    red, green, blue = difference.split()
    activity = ImageChops.lighter(ImageChops.lighter(red, green), blue)
    if alpha is not None:
        activity = ImageChops.lighter(activity, ImageChops.difference(alpha, alpha.filter(ImageFilter.GaussianBlur(1.1))))
    mask = activity.point([round(2.55 * strength * max(0, 1 - value / 24)) for value in range(256)])
    return Image.composite(rgb.filter(ImageFilter.MedianFilter(3)), rgb, mask)


def print_size(width, height, rotated, args):
    source_size = (height, width) if rotated else (width, height)
    size, ppi = target_size(*source_size, args.scale, args.print_width, args.ppi)
    return source_size, size, ppi


def read_large_source(args, width, height):
    # Use the streaming loader so filters never allocate the original giant bitmap.
    try:
        orientation = subprocess.run(["vipsheader", "-f", "orientation", args.source],
                                     capture_output=True, text=True, timeout=5)
        rotated = orientation.stdout.strip() in ("5", "6", "7", "8")
        source_size, size, ppi = print_size(width, height, rotated, args)
        with tempfile.TemporaryDirectory(dir=Path(args.output).parent) as directory:
            bounded = str(Path(directory) / "resized.png")
            subprocess.run(["vipsthumbnail", args.source, "--size", f"{size[0]}x{size[1]}>",
                            "--output", bounded, "--vips-concurrency=2"], check=True, timeout=27,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                           env={**os.environ, "TMPDIR": directory})
            with Image.open(bounded) as image:
                return image.copy(), source_size, size, ppi
    except (subprocess.SubprocessError, OSError) as error:
        raise PrintError("This large image could not be resized. Try exporting it as a still PNG or JPEG.") from error


def read_source(args):
    with Image.open(args.source, formats=("PNG", "JPEG", "WEBP")) as original:
        width, height = original.size
        if max(width, height) > MAX_SOURCE_SIDE or width * height > MAX_SOURCE_PIXELS:
            raise PrintError("The source exceeds the safety limit of 65,535 pixels on one side or 256 megapixels.")
        if getattr(original, "is_animated", False):
            raise PrintError("Choose a still image for printing.")
        if max(width, height) > 16384 or width * height > 32_000_000:
            return read_large_source(args, width, height)
        rotated = original.getexif().get(274) in (5, 6, 7, 8)
        source_size, size, ppi = print_size(width, height, rotated, args)
        image = original
        if size[0] < source_size[0]:
            # Downsize large inputs before running the pixel filters.
            bounds = size[::-1] if rotated else size
            if image.mode in ("1", "P"):
                image = image.convert("RGBA" if "transparency" in image.info else "RGB")
            image.thumbnail(bounds, Image.Resampling.LANCZOS, reducing_gap=2.0)
        return ImageOps.exif_transpose(image), source_size, size, ppi


def enhance(args):
    source, source_size, size, ppi = read_source(args)
    profile = source.info.get("icc_profile")
    srgb = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB"))
    alpha = source.convert("RGBA").getchannel("A") if "A" in source.getbands() or "transparency" in source.info else None
    rgb = source.convert("RGB")
    if profile:
        try:
            colour_source = source if source.mode in ("CMYK", "L") else rgb
            rgb = ImageCms.profileToProfile(colour_source, ImageCms.ImageCmsProfile(io.BytesIO(profile)), srgb, outputMode="RGB")
        except (OSError, ValueError, ImageCms.PyCMSError):
            pass  # Keep the decoded RGB when the source has an invalid profile.
    source.close()
    if args.cleanup:
        rgb = clean_noise(rgb, alpha, args.cleanup)
    if alpha is not None:
        rgb.putalpha(alpha)
    result = rgb.resize(size, Image.Resampling.LANCZOS) if size != rgb.size else rgb
    options = {"dpi": (ppi, ppi), "icc_profile": srgb.tobytes()}
    if args.format == "jpeg" and result.mode == "RGBA":
        background = Image.new("RGB", size, "white")
        background.paste(result, mask=result.getchannel("A"))
        result = background
    if args.sharpen:
        coverage = result.getchannel("A") if result.mode == "RGBA" else None
        pixels = result.convert("RGB")
        sharpened = pixels.filter(ImageFilter.UnsharpMask(radius=1.1, percent=round(1.35 * args.sharpen), threshold=3))
        if coverage is not None:
            # Keep sharpening away from partially transparent boundaries to avoid dark halos.
            protect = coverage.filter(ImageFilter.MinFilter(3))
            sharpened = Image.composite(sharpened, pixels, protect)
            sharpened.putalpha(coverage)
        result = sharpened
    if args.format == "png":
        result.save(args.output, "PNG", compress_level=3, **options)
    else:
        result.save(args.output, "JPEG", quality=95, subsampling=0, **options)
    if args.metadata:
        Path(args.metadata).write_text(json.dumps({"width": source_size[0], "height": source_size[1], "ppi": ppi}), encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source")
    parser.add_argument("output")
    parser.add_argument("scale", choices=("1", "2", "3", "4", "width"))
    parser.add_argument("print_width", type=float)
    parser.add_argument("ppi", type=int, choices=range(72, 601), metavar="PPI")
    parser.add_argument("cleanup", type=int, choices=range(101), metavar="CLEANUP")
    parser.add_argument("sharpen", type=int, choices=range(101), metavar="SHARPEN")
    parser.add_argument("format", choices=("png", "jpeg"))
    parser.add_argument("--metadata")
    args = parser.parse_args()
    try:
        enhance(args)
    except PrintError as error:
        parser.exit(2, f"print: {error}\n")
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError):
        parser.exit(2, "print: Could not decode or save the image. Try a still PNG or JPEG.\n")


if __name__ == "__main__":
    sys.exit(main())
