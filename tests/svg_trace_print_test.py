import io
import random
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from unittest import TestCase, main, skipUnless

from PIL import Image, ImageChops, ImageCms, ImageDraw, ImageStat


ENGINE = Path(__file__).resolve().parents[1] / "svg-trace" / "app" / "lib" / "print_enhance.py"


class PrintEnhanceTest(TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)

    def run_engine(self, source, output, *settings, check=True):
        return subprocess.run([sys.executable, str(ENGINE), str(source), str(output), *settings],
                              check=check, capture_output=True, text=True)

    def test_png_upscale_preserves_alpha_and_sets_print_metadata(self):
        source = self.directory / "original.png"
        output = self.directory / "print.png"
        icon = Image.new("RGBA", (72, 48))
        ImageDraw.Draw(icon).rectangle((16, 8, 55, 39), fill=(14, 54, 113, 255))
        icon.save(source)
        self.run_engine(source, output, "4", "0", "300", "45", "40", "png")
        with Image.open(output) as result:
            self.assertEqual(result.size, (288, 192))
            self.assertEqual(result.mode, "RGBA")
            self.assertEqual(result.getpixel((0, 0))[3], 0)
            self.assertEqual(result.getpixel((144, 96)), (14, 54, 113, 255))
            self.assertAlmostEqual(result.info["dpi"][0], 300, places=1)
            profile = ImageCms.ImageCmsProfile(io.BytesIO(result.info["icc_profile"]))
            self.assertIn("sRGB", ImageCms.getProfileName(profile))

    def test_print_width_uses_oriented_dimensions(self):
        source = self.directory / "portrait.jpg"
        output = self.directory / "print.jpg"
        image = Image.new("RGB", (160, 80), "blue")
        exif = image.getexif()
        exif[274] = 6
        image.save(source, exif=exif)
        self.run_engine(source, output, "width", "25.4", "240", "0", "0", "jpeg")
        with Image.open(output) as result:
            self.assertEqual(result.size, (240, 480))
            self.assertEqual(result.info["dpi"], (240, 240))
            self.assertIsNone(result.getexif().get(274))
        self.run_engine(source, output, "width", "3000", "300", "0", "0", "jpeg")
        with Image.open(output) as result:
            self.assertEqual(result.size, (3425, 6850))
            self.assertEqual(result.info["dpi"], (29, 29))
            self.assertAlmostEqual(result.width * 25.4 / 29, 3000, delta=1)

    def test_noise_cleanup_preserves_thin_high_contrast_edges(self):
        source = self.directory / "noisy.png"
        output = self.directory / "clean.png"
        rng = random.Random(27)
        image = Image.new("RGB", (120, 80))
        image.putdata([(value,) * 3 for value in (182 + rng.randint(-12, 12) for _ in range(120 * 80))])
        ImageDraw.Draw(image).line((31, 10, 31, 70), fill=(25, 25, 25))
        image.save(source)
        self.run_engine(source, output, "1", "0", "300", "85", "0", "png")
        with Image.open(output) as result:
            region = (50, 5, 110, 75)
            reference = Image.new("RGB", (60, 70), (182, 182, 182))
            before = ImageStat.Stat(ImageChops.difference(image.crop(region), reference)).mean[0]
            after = ImageStat.Stat(ImageChops.difference(result.crop(region), reference)).mean[0]
            self.assertLess(after, before * 0.72)
            self.assertEqual(result.getpixel((31, 40)), (25, 25, 25))

    def test_large_source_can_be_resized_for_print(self):
        source = self.directory / "wide.png"
        output = self.directory / "smaller.png"
        image = Image.new("RGBA", (7000, 1400))
        ImageDraw.Draw(image).rectangle((500, 300, 6000, 1000), fill=(17, 83, 123, 255))
        image.save(source)
        self.run_engine(source, output, "width", "254", "300", "0", "0", "png")
        with Image.open(output) as result:
            self.assertEqual(result.size, (3000, 600))
            self.assertEqual(result.getpixel((0, 0))[3], 0)
            self.assertEqual(result.getpixel((1500, 300)), (17, 83, 123, 255))

    @skipUnless(shutil.which("vipsthumbnail") and shutil.which("vipsheader"), "libvips tools are not installed")
    def test_oversized_png_uses_streaming_resize(self):
        source = self.directory / "very-wide.png"
        output = self.directory / "print.png"
        image = Image.new("RGBA", (17000, 4000))
        ImageDraw.Draw(image).rectangle((2000, 1000, 15000, 3000), fill=(17, 83, 123, 255))
        image.save(source)
        image.close()
        self.run_engine(source, output, "width", "254", "300", "0", "0", "png")
        with Image.open(output) as result:
            self.assertEqual(result.size, (3000, 706))
            self.assertEqual(result.mode, "RGBA")
            self.assertEqual(result.getpixel((0, 0))[3], 0)
            self.assertEqual(result.getpixel((1500, 350)), (17, 83, 123, 255))


if __name__ == "__main__":
    main()
