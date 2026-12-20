"""The repository launcher and CLI must load the same backend from the root."""

import subprocess
import sys
import unittest
from pathlib import Path


class EntryPointTests(unittest.TestCase):
    def test_root_launchers_use_the_market_api(self):
        root = Path(__file__).resolve().parents[1]
        check = (
            "import main, backend.cli; "
            "assert backend.cli.api.app is main.app; "
            "assert any(r.path == '/intraday/{symbol}' for r in main.app.routes)"
        )
        # A clean interpreter reproduces root-level module resolution. The
        # discovery runner already has backend/ at the front of its path.
        subprocess.run([sys.executable, "-B", "-c", check], cwd=root, check=True)
