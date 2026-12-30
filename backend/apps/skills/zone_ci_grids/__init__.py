"""Grilles 1 à 5 propres à chaque compétence métier des référentiels de démonstration SUNU ZONE CI."""
from .part1 import GRIDS as G1
from .part2 import GRIDS as G2
from .part3 import GRIDS as G3
from .part4 import GRIDS as G4
from .upper_a import UPPER as U1
from .upper_b import UPPER as U2
from .upper_c import UPPER as U3

# Première version (niveaux 4 et 5 parfois trop brefs), gardée pour la reconnaître en base.
BASE_GRIDS = {**G1, **G2, **G3, **G4}
UPPER = {**U1, **U2, **U3}
HARD_GRIDS = {name: (levels[:3] + list(UPPER[name])) if name in UPPER else levels
              for name, levels in BASE_GRIDS.items()}
