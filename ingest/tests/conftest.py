from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
INGEST_DIR = ROOT / "ingest"

for path_entry in (str(ROOT), str(INGEST_DIR)):
    if path_entry not in sys.path:
        sys.path.insert(0, path_entry)
