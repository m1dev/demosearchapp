"""Python helpers the route library runs: the planner's own route check, and route thumbnails.

The app's server calls this file with the Python that can import the planner (PLANNER_PYTHON),
so a route JSON is checked by exactly the code the planner API runs on every plan request.

Usage:
    python library_tools.py validate PLANNER_DIR < route.json
        Prints {"ok": true, "warnings": [...]} or {"ok": false, "error": "..."}.
    python library_tools.py thumbnail SOURCE TARGET LEFT TOP RIGHT BOTTOM WIDTH
        Crops SOURCE to the box (pixels), scales it to WIDTH pixels wide and writes a JPEG.
        Prints {"ok": true, "width": W, "height": H}.
"""

import json
import sys


def validate(planner_dir: str) -> dict:
    """
    Check a route JSON from standard input with the planner's validate_route_dict.

    Args:
        planner_dir (str): the planner checkout, whose planner package is imported.

    Returns:
        dict: {"ok": True, "warnings": [...]} when the route passes, else {"ok": False, "error": message}.
    """
    # Read the planner's code without writing __pycache__ into its checkout.
    sys.dont_write_bytecode = True
    sys.path.insert(0, planner_dir)
    from planner.schema import RouteFormatError, validate_route_dict

    data = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    try:
        _, warnings = validate_route_dict(data, "route JSON")
    except RouteFormatError as error:
        return {"ok": False, "error": str(error)}
    return {"ok": True, "warnings": list(warnings)}


def thumbnail(source: str, target: str, box: list[float], width: int) -> dict:
    """
    Write a JPEG thumbnail of part of a photo.

    Args:
        source (str): the photo (any format Pillow reads).
        target (str): the JPEG to write.
        box (list[float]): left, top, right and bottom in the photo's pixels; clamped to the photo.
        width (int): the thumbnail's width in pixels; the height keeps the box's aspect.

    Returns:
        dict: {"ok": True, "width": ..., "height": ...}.
    """
    from PIL import Image, ImageOps

    with Image.open(source) as image:
        image = ImageOps.exif_transpose(image).convert("RGB")
        left, top = max(0, int(box[0])), max(0, int(box[1]))
        right, bottom = min(image.width, int(round(box[2]))), min(image.height, int(round(box[3])))
        if right - left < 2 or bottom - top < 2:
            left, top, right, bottom = 0, 0, image.width, image.height
        crop = image.crop((left, top, right, bottom))
        height = max(1, round(crop.height * width / crop.width))
        crop = crop.resize((width, height), Image.LANCZOS)
        crop.save(target, "JPEG", quality=82, optimize=True)
    return {"ok": True, "width": width, "height": height}


def main(arguments: list[str]) -> int:
    """
    Run one command and print its JSON result.

    Args:
        arguments (list[str]): the command and its arguments, without the script name.

    Returns:
        int: the exit code, 0 when the command ran (even when a route fails the check), 2 for bad usage.
    """
    if len(arguments) == 2 and arguments[0] == "validate":
        result = validate(arguments[1])
    elif len(arguments) == 8 and arguments[0] == "thumbnail":
        result = thumbnail(arguments[1], arguments[2], [float(value) for value in arguments[3:7]], int(arguments[7]))
    else:
        print(__doc__, file=sys.stderr)
        return 2
    sys.stdout.write(json.dumps(result))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
