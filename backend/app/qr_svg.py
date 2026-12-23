from decimal import Decimal
from html import escape

import qrcode
from qrcode.constants import ERROR_CORRECT_H


def build_qr_svg(payload: str, width_mm: Decimal, height_mm: Decimal) -> str:
    qr = qrcode.QRCode(
        version=None,
        error_correction=ERROR_CORRECT_H,
        box_size=1,
        border=4,
    )
    qr.add_data(payload)
    qr.make(fit=True)
    matrix = qr.get_matrix()

    width = Decimal(width_mm)
    height = Decimal(height_mm)
    qr_side = min(width, height)
    module_size = qr_side / Decimal(len(matrix))
    left = (width - qr_side) / Decimal(2)
    top = (height - qr_side) / Decimal(2)
    rectangles = []

    for row_index, row in enumerate(matrix):
        run_start = None
        for column_index, dark in enumerate(row + [False]):
            if dark and run_start is None:
                run_start = column_index
            elif not dark and run_start is not None:
                x = left + module_size * run_start
                y = top + module_size * row_index
                run_width = module_size * (column_index - run_start)
                rectangles.append(
                    '<rect x="{}" y="{}" width="{}" height="{}"/>'.format(
                        x, y, run_width, module_size
                    )
                )
                run_start = None

    view_width = format(width, "f")
    view_height = format(height, "f")
    label = escape(f"QR code {payload}")
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" '
        f'width="{view_width}mm" height="{view_height}mm" '
        f'viewBox="0 0 {view_width} {view_height}" role="img" '
        f'aria-label="{label}" shape-rendering="crispEdges">'
        f'<rect width="{view_width}" height="{view_height}" fill="#fff"/>'
        f'<g fill="#000">{"".join(rectangles)}</g></svg>'
    )
