"""Shape-preserving raster enhancement for print output."""

import argparse
import io
import math
import sys

from PIL import Image, ImageChops, ImageCms, ImageFilter, ImageOps, UnidentifiedImageError


MAX_SIDE = 8192
MAX_PIXELS = 24_000_000
MAX_SOURCE_SIDE = 16384
MAX_SOURCE_PIXELS = 64_000_000
Image.MAX_IMAGE_PIXELS = MAX_SOURCE_PIXELS


class PrintError(Exception):
    pass


def target_size(width, height, scale, print_width, ppi):
    target_width = math.floor(print_width * ppi / 25.4 + 0.5) if scale == "width" else width * int(scale)
    target_width = max(1, target_width)
    target_height = max(1, math.floor(height * target_width / width + 0.5))
    if max(target_width, target_height) > MAX_SIDE or target_width * target_height > MAX_PIXELS:
        raise PrintError("Output exceeds 8,192 pixels on one side or 24 megapixels. Reduce the size or PPI.")
    return target_width, target_height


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


def read_source(args):
    with Image.open(args.source, formats=("PNG", "JPEG", "WEBP")) as original:
        width, height = original.size
        if max(width, height) > MAX_SOURCE_SIDE or width * height > MAX_SOURCE_PIXELS:
            raise PrintError("The source image is limited to 16,384 pixels on its longest side and 64 megapixels.")
        if getattr(original, "is_animated", False):
            raise PrintError("Choose a still image for printing.")
        rotated = original.getexif().get(274) in (5, 6, 7, 8)
        source_size = (height, width) if rotated else (width, height)
        size = target_size(*source_size, args.scale, args.print_width, args.ppi)
        image = original
        if size[0] < source_size[0]:
            # Downsize large inputs before running the pixel filters.
            bounds = size[::-1] if rotated else size
            if image.mode in ("1", "P"):
                image = image.convert("RGBA" if "transparency" in image.info else "RGB")
            image.thumbnail(bounds, Image.Resampling.LANCZOS, reducing_gap=2.0)
        return ImageOps.exif_transpose(image), size


def enhance(args):
    source, size = read_source(args)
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
    options = {"dpi": (args.ppi, args.ppi), "icc_profile": srgb.tobytes()}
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
    args = parser.parse_args()
    try:
        enhance(args)
    except PrintError as error:
        parser.exit(2, f"print: {error}\n")
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError):
        parser.exit(2, "print: Could not decode or save the image. Try a still PNG or JPEG.\n")


if __name__ == "__main__":
    sys.exit(main())
