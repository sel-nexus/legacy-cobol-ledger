"""Launch the portable single-process browser server."""

import argparse
import logging

from waitress import serve

from scripts.demo import seed_data
from web.app import create_app


def main() -> None:
    """Initialize first-run data and serve the authenticated web application."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", default=8088, type=int)
    options = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    seed_data()
    app = create_app()
    logging.getLogger(__name__).info("Serving Ledger at http://%s:%s", options.host, options.port)
    serve(app, host=options.host, port=options.port, threads=4, max_request_body_size=4096, max_request_header_size=16384, channel_timeout=30)


if __name__ == "__main__":
    main()
