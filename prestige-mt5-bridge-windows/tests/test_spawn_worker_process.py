import multiprocessing
import queue
import sys
from pathlib import Path
from types import SimpleNamespace

PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT))

from app import mt5_client


class FakeMT5:
    DEAL_ENTRY_OUT = 1
    DEAL_ENTRY_OUT_BY = 3

    def __init__(self):
        self.initialize_calls = 0
        self.shutdown_calls = 0

    def shutdown(self):
        self.shutdown_calls += 1
        return True

    def initialize(self, *args, **kwargs):
        assert kwargs["portable"] is True
        self.initialize_calls += 1
        return True

    def account_info(self):
        return SimpleNamespace(
            login=12345678,
            server="XMGlobal-MT5 9",
            balance=1000.0,
            equity=1012.5,
            profit=12.5,
            margin=20.0,
            margin_free=992.5,
            leverage=1000,
            currency="USD",
            company="XM",
        )

    def terminal_info(self):
        return SimpleNamespace(connected=True)

    def positions_get(self):
        return []

    def history_deals_get(self, start, end):
        return [
            SimpleNamespace(
                entry=1,
                profit=12.5,
                commission=0.0,
                swap=0.0,
            )
        ]

    def last_error(self):
        return (0, "ok")


def spawned_worker_entry(request_queue, response_queue, metrics_queue):
    fake = FakeMT5()

    # These replacements happen inside the spawned child process.
    # No real MT5 terminal is launched by this test.
    mt5_client._library = lambda: fake

    fake_terminal = SimpleNamespace(poll=lambda: None)
    mt5_client.launch_owned_terminal = lambda path: fake_terminal
    mt5_client.stop_owned_terminal = lambda process: None

    mt5_client._worker_process_main(
        request_queue,
        response_queue,
    )

    metrics_queue.put({
        "initialize_calls": fake.initialize_calls,
        "shutdown_calls": fake.shutdown_calls,
    })


def main():
    ctx = multiprocessing.get_context("spawn")

    requests = ctx.Queue()
    responses = ctx.Queue()
    metrics = ctx.Queue()

    account = {
        "accountId": "spawn-test-only",
        "login": "12345678",
        "server": "XMGlobal-MT5 9",
        "password": "TEST-ONLY-NOT-A-REAL-PASSWORD",
        "terminalPath": r"C:\FAKE-TEST-ONLY\terminal64.exe",
    }

    process = ctx.Process(
        target=spawned_worker_entry,
        args=(requests, responses, metrics),
        name="prestige-spawn-test",
    )

    try:
        process.start()

        requests.put({
            "request_id": "spawn-poll-1",
            "account": account,
        })
        requests.put({
            "request_id": "spawn-poll-2",
            "account": account,
        })
        requests.put(None)

        first = responses.get(timeout=30)
        second = responses.get(timeout=30)

        process.join(timeout=30)

        if process.is_alive():
            process.terminate()
            process.join(timeout=5)
            raise RuntimeError("Spawned worker did not stop in time.")

        if process.exitcode != 0:
            raise RuntimeError(
                f"Spawned worker exited with code {process.exitcode}"
            )

        stats = metrics.get(timeout=5)

        assert first["request_id"] == "spawn-poll-1"
        assert second["request_id"] == "spawn-poll-2"
        assert first["ok"] is True, first
        assert second["ok"] is True, second

        assert first["result"]["accountId"] == "spawn-test-only"
        assert second["result"]["accountId"] == "spawn-test-only"

        assert stats["initialize_calls"] == 1, stats
        assert stats["shutdown_calls"] == 2, stats

        print("SPAWNED WORKER TEST: PASSED")
        print("Independent child process: PASS")
        print("Two requests handled: PASS")
        print("Persistent MT5 session reused: PASS")
        print("Single initialization:", stats["initialize_calls"])
        print("Clean shutdown:", stats["shutdown_calls"])
        print("Child process exit code:", process.exitcode)

    finally:
        for channel in (requests, responses, metrics):
            channel.close()
            channel.join_thread()


if __name__ == "__main__":
    multiprocessing.freeze_support()
    main()
