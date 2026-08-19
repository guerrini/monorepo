from pathlib import Path
from uuid import uuid4

import pytest
from pytest_django.fixtures import SettingsWrapper
from test_utils.vcr_config import scrubbed_vcr


@pytest.fixture(scope="session")
def cache_key_prefix() -> str:
    """A prefix no other run will reuse."""
    return uuid4().hex


@pytest.fixture(autouse=True)
def _isolated_cache(settings: SettingsWrapper, request: pytest.FixtureRequest, cache_key_prefix: str) -> None:
    """Give every test its own key space in the cache.

    ``CACHES`` points at a Redis instance shared by every run on the machine,
    so allauth's login-code rate limits accumulated across runs and later runs
    failed on limits earlier ones had consumed.  Prefixing by run and test
    isolates them without flushing a cache another run may be using, and keeps
    the Redis backend the tests already exercise.
    """
    settings.CACHES = {
        **settings.CACHES,
        "default": {
            **settings.CACHES["default"],
            "KEY_PREFIX": f"{cache_key_prefix}:{request.node.nodeid}",
        },
    }


@pytest.fixture(autouse=True)
def _set_relative_vcr_dir(request: pytest.FixtureRequest) -> None:
    """Always override cassette path to module-relative directory."""
    test_file = Path(request.path)
    scrubbed_vcr.cassette_library_dir = str(test_file.parent / "cassettes")
