import subprocess
from pathlib import Path
from types import SimpleNamespace

import pytest

from app import terminal_supervisor as supervisor


class FakeOwnedProcess:
    def __init__(self, exit_code=None, timeout_on_wait=False):
        self.exit_code = exit_code
        self.timeout_on_wait = timeout_on_wait
        self.terminated = 0
        self.killed = 0
        self.waited = 0
        self.closed = 0

    def poll(self):
        return self.exit_code

    def terminate(self):
        self.terminated += 1
        self.exit_code = 1

    def kill(self):
        self.killed += 1
        self.exit_code = 1

    def wait(self, timeout=None):
        self.waited += 1
        if self.timeout_on_wait and self.waited == 1:
            raise subprocess.TimeoutExpired("fake", timeout)
        return self.exit_code

    def close(self):
        self.closed += 1


def test_launch_rejects_missing_terminal(tmp_path):
    missing = tmp_path / "terminal64.exe"
    with pytest.raises(RuntimeError, match="missing or invalid"):
        supervisor.launch_owned_terminal(str(missing))


def test_launch_uses_windows_job_launcher_and_checks_startup(tmp_path, monkeypatch):
    executable = tmp_path / "terminal64.exe"
    executable.write_bytes(b"test-only")

    fake = FakeOwnedProcess()
    captured = {}

    def fake_launcher(path):
        captured["path"] = path
        return fake

    monkeypatch.setattr(supervisor, "_launch_windows_job_process", fake_launcher)
    monkeypatch.setattr(supervisor.time, "sleep", lambda seconds: None)

    result = supervisor.launch_owned_terminal(str(executable))

    assert result is fake
    assert captured["path"] == executable.resolve()
    assert fake.closed == 0


def test_launch_cleans_up_if_process_exits_during_startup(tmp_path, monkeypatch):
    executable = tmp_path / "terminal64.exe"
    executable.write_bytes(b"test-only")

    fake = FakeOwnedProcess(exit_code=7)
    monkeypatch.setattr(
        supervisor, "_launch_windows_job_process", lambda path: fake
    )
    monkeypatch.setattr(supervisor.time, "sleep", lambda seconds: None)

    with pytest.raises(RuntimeError, match="exited during startup"):
        supervisor.launch_owned_terminal(str(executable))

    assert fake.closed == 1
    assert fake.terminated == 0


def test_stop_terminates_and_closes_owned_job():
    fake = FakeOwnedProcess()
    supervisor.stop_owned_terminal(fake)

    assert fake.terminated == 1
    assert fake.waited == 1
    assert fake.closed == 1


def test_stop_closes_already_exited_job_without_terminating():
    fake = FakeOwnedProcess(exit_code=0)
    supervisor.stop_owned_terminal(fake)

    assert fake.terminated == 0
    assert fake.waited == 1
    assert fake.closed == 1


def test_stop_uses_kill_fallback_after_timeout():
    fake = FakeOwnedProcess(timeout_on_wait=True)
    supervisor.stop_owned_terminal(fake)

    assert fake.terminated == 1
    assert fake.killed == 1
    assert fake.waited == 2
    assert fake.closed == 1
