"""Signature detail for a room (P74, docs/DESIGN.md section 7 and 8.3 "Surface detail meshes").

``decals`` projects the label, print and wear decals of
``public/maps/<map>/decals/index.json`` onto the assembled props as thin offset
quads; ``scatter`` places the seeded, instanced small props (lint, dust bunnies,
socks, a clothespin, detergent granules). ``add`` runs both inside the scene
assembly (``rooms/laundry_scene.py``), and ``export`` writes them as GLBs.
"""

from __future__ import annotations

from . import decals, scatter  # noqa: F401
from .common import add, export  # noqa: F401
