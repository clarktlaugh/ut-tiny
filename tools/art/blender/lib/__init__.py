"""Shared helpers for the headless Blender prop scripts (docs/ART.md, "The prop pattern").

Import from a prop script after putting ``tools/art/blender`` on ``sys.path``::

    from lib import brushes, export, materials, mesh, units, uv

Everything models in real meters, Blender Z-up, origin at the prop's footprint
center on the floor, front facing -Y. ``export`` applies the x40 game scale and
the Y-up swap once, at the end.
"""
