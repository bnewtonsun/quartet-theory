"""The stand-in reader must follow the contract, and a service that breaks it must be caught."""
import pathlib, threading

import pytest

import stub_reader
from check_service import check_service


@pytest.fixture
def pdf(tmp_path):
    (tmp_path / "tag.pdf").write_bytes(b"%PDF-1.4 stand-in")
    return tmp_path / "tag.pdf"


@pytest.fixture
def address():
    server = stub_reader.serve(0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()


def test_the_stand_in_follows_the_contract(address, pdf):
    assert check_service(address, pdf, pause=0) == []


@pytest.mark.parametrize("name, value, problem", [
    ("is_local", lambda self: True, "another website: answered 202, not 403"),
    ("do_DELETE", lambda self: self.answer(204), "a deleted job: answered 200, not 404"),
    ("ACCEPTS", {"application/pdf": b"", "text/plain": b""}, "a text file: answered 202, not 415"),
])
def test_a_careless_service_is_caught(address, pdf, monkeypatch, name, value, problem):
    monkeypatch.setattr(stub_reader if name == "ACCEPTS" else stub_reader.Handler, name, value)
    assert problem in check_service(address, pdf, pause=0)
