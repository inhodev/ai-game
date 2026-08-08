#!/usr/bin/env python3
from __future__ import annotations

import argparse
import math
from pathlib import Path

from PIL import Image


ASSET_HEIGHT_RATIOS: dict[str, float] = {
    "car_sedan_red.png": 0.55,
    "car_sedan_blue.png": 0.55,
    "car_sedan_yellow.png": 0.55,
    "car_sedan_mint.png": 0.55,
    "car_taxi.png": 0.55,
    "car_truck.png": 0.72,
    "car_bus.png": 0.85,
    "car_sports.png": 0.50,
    "car_police.png": 0.55,
    "car_ambulance.png": 0.65,
    "car_tow.png": 0.65,
    "car_crashed_overlay.png": 0.55,
}


def is_green_dominant(red: int, green: int, blue: int) -> bool:
    return (
        green >= 100
        and green > red * 1.15 + 10
        and green > blue * 1.15 + 10
    )


def chroma_distance(red: int, green: int, blue: int, key: tuple[int, int, int]) -> float:
    return math.sqrt(
        (red - key[0]) ** 2
        + (green - key[1]) ** 2
        + (blue - key[2]) ** 2
    )


def remove_chroma(
    image: Image.Image,
    *,
    key: tuple[int, int, int] = (0, 255, 0),
    hard_threshold: float = 58.0,
    soft_threshold: float = 112.0,
) -> Image.Image:
    if not hard_threshold < soft_threshold:
        raise ValueError("hard threshold must be lower than soft threshold")

    result = image.convert("RGBA")

    for y in range(result.height):
        for x in range(result.width):
            raw_pixel = result.getpixel((x, y))
            if not isinstance(raw_pixel, tuple) or len(raw_pixel) != 4:
                raise RuntimeError("expected RGBA pixels")
            red, green, blue, source_alpha = (int(value) for value in raw_pixel)
            if source_alpha == 0 or not is_green_dominant(red, green, blue):
                continue

            distance = chroma_distance(red, green, blue, key)
            if distance >= soft_threshold:
                continue

            if distance <= hard_threshold:
                result.putpixel((x, y), (0, 0, 0, 0))
                continue

            edge_alpha = int(
                round(255 * (distance - hard_threshold) / (soft_threshold - hard_threshold))
            )
            final_alpha = min(source_alpha, edge_alpha)
            if final_alpha <= 0:
                result.putpixel((x, y), (0, 0, 0, 0))
                continue

            alpha_ratio = final_alpha / 255
            if alpha_ratio < 0.15:
                result.putpixel((x, y), (0, 0, 0, 0))
                continue

            foreground_red = max(
                0,
                min(255, round((red - key[0] * (1 - alpha_ratio)) / alpha_ratio)),
            )
            foreground_green = max(
                0,
                min(255, round((green - key[1] * (1 - alpha_ratio)) / alpha_ratio)),
            )
            foreground_blue = max(
                0,
                min(255, round((blue - key[2] * (1 - alpha_ratio)) / alpha_ratio)),
            )
            result.putpixel((x, y), (foreground_red, foreground_green, foreground_blue, final_alpha))

    return result


def normalize_sprite(
    image: Image.Image,
    *,
    canvas_size: int,
    target_height_ratio: float,
) -> tuple[Image.Image, tuple[int, int, int, int], int]:
    alpha_bbox = image.getchannel("A").getbbox()
    if alpha_bbox is None:
        raise ValueError("no visible pixels remain after chroma removal")

    if (
        alpha_bbox[0] <= 1
        or alpha_bbox[1] <= 1
        or alpha_bbox[2] >= image.width - 1
        or alpha_bbox[3] >= image.height - 1
    ):
        raise ValueError(f"chroma background remains at the canvas edge: {alpha_bbox}")

    cropped = image.crop(alpha_bbox)
    target_height = round(canvas_size * target_height_ratio)
    if cropped.height < target_height:
        raise ValueError(
            f"would upscale visible content from {cropped.height}px to {target_height}px"
        )

    scale = target_height / cropped.height
    target_width = max(1, round(cropped.width * scale))
    if target_width > canvas_size:
        scale = canvas_size / cropped.width
        target_width = canvas_size
        target_height = max(1, round(cropped.height * scale))

    resized = cropped.resize((target_width, target_height), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (canvas_size, canvas_size), (0, 0, 0, 0))
    offset = ((canvas_size - target_width) // 2, (canvas_size - target_height) // 2)
    canvas.alpha_composite(resized, offset)
    return canvas, alpha_bbox, target_height


def clear_visible_key_residue(
    image: Image.Image,
    *,
    preserve_green: bool,
    threshold: float = 58.0,
) -> Image.Image:
    result = image.convert("RGBA")
    for y in range(result.height):
        for x in range(result.width):
            raw_pixel = result.getpixel((x, y))
            if not isinstance(raw_pixel, tuple) or len(raw_pixel) != 4:
                raise RuntimeError("expected RGBA pixels")
            red, green, blue, alpha = (int(value) for value in raw_pixel)
            distance = chroma_distance(red, green, blue, (0, 255, 0))
            if (
                alpha > 0
                and is_green_dominant(red, green, blue)
                and (not preserve_green or alpha < 220 or distance < threshold)
            ):
                result.putpixel((x, y), (0, 0, 0, 0))
    return result


def count_visible_key_pixels(image: Image.Image, *, preserve_green: bool) -> int:
    rgba = image.convert("RGBA")
    count = 0
    for y in range(rgba.height):
        for x in range(rgba.width):
            raw_pixel = rgba.getpixel((x, y))
            if not isinstance(raw_pixel, tuple) or len(raw_pixel) != 4:
                raise RuntimeError("expected RGBA pixels")
            red, green, blue, alpha = (int(value) for value in raw_pixel)
            distance = chroma_distance(red, green, blue, (0, 255, 0))
            if (
                alpha > 0
                and is_green_dominant(red, green, blue)
                and (not preserve_green or alpha < 220 or distance < 58)
            ):
                count += 1
    return count


def convert_assets(
    input_dir: Path,
    output_dir: Path,
    *,
    canvas_size: int,
    force: bool,
) -> None:
    output_dir.mkdir(parents=True, exist_ok=True)

    for filename, target_ratio in ASSET_HEIGHT_RATIOS.items():
        source_path = input_dir / filename
        output_path = output_dir / filename
        if not source_path.is_file():
            raise FileNotFoundError(f"missing source asset: {source_path}")
        if output_path.exists() and not force:
            raise FileExistsError(f"refusing to overwrite existing asset: {output_path}")

        source = Image.open(source_path).convert("RGBA")
        if source.width < canvas_size or source.height < canvas_size:
            raise ValueError(
                f"source is smaller than {canvas_size}x{canvas_size}: "
                f"{source_path} ({source.width}x{source.height})"
            )
        if source.size != (canvas_size, canvas_size):
            source = source.resize((canvas_size, canvas_size), Image.Resampling.LANCZOS)

        keyed = remove_chroma(source)
        sprite, alpha_bbox, visible_height = normalize_sprite(
            keyed,
            canvas_size=canvas_size,
            target_height_ratio=target_ratio,
        )
        preserve_green = filename in {"car_sedan_mint.png", "car_bus.png"}
        sprite = clear_visible_key_residue(sprite, preserve_green=preserve_green)
        residue = count_visible_key_pixels(sprite, preserve_green=preserve_green)
        if residue:
            raise ValueError(f"visible chroma residue remains in {filename}: {residue} pixels")

        sprite.save(output_path, format="PNG", optimize=True)
        print(
            f"{filename}: source={source_path.name} {source.size[0]}x{source.size[1]}, "
            f"source_bbox={alpha_bbox}, output={canvas_size}x{canvas_size}, "
            f"visible_height={visible_height}px ({target_ratio:.0%})"
        )


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Batch-remove #00FF00 backgrounds from Traffic King vehicle sprites."
    )
    parser.add_argument("input_dir", type=Path, help="directory containing the named green-screen PNGs")
    parser.add_argument("output_dir", type=Path, help="directory for transparent normalized PNGs")
    parser.add_argument("--size", type=int, default=512, help="square output size, default: 512")
    parser.add_argument("--force", action="store_true", help="allow replacing existing output files")
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    if args.size != 512:
        raise SystemExit("Traffic King P0 vehicle contracts require --size 512")
    convert_assets(
        args.input_dir,
        args.output_dir,
        canvas_size=args.size,
        force=args.force,
    )


if __name__ == "__main__":
    main()
