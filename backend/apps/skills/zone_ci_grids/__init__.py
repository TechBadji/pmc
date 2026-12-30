"""Grilles 1 à 5 propres à chaque compétence métier des référentiels de démonstration SUNU ZONE CI."""
from .part1 import GRIDS as G1
from .part2 import GRIDS as G2
from .part3 import GRIDS as G3
from .part4 import GRIDS as G4

HARD_GRIDS = {**G1, **G2, **G3, **G4}
