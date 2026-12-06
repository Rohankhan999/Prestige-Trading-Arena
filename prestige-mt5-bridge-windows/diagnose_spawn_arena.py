import multiprocessing
import queue
import uuid
from getpass import getpass

from app.mt5_client import _worker_process_main

def main():
    password = getpass("XM investor password: ")

    ctx = multiprocessing.get_context("spawn")
    requests = ctx.Queue()
    responses = ctx.Queue()

    process = ctx.Process(
        target=_worker_process_main,
        args=(requests, responses),
        name="prestige-diagnostic-worker"
    )

    process.start()

    request_id = uuid.uuid4().hex

    requests.put({
        "request_id": request_id,
        "account": {
            "accountId": "diagnostic",
            "login": "336702751",
            "server": "XMGLOBAL-MT5 9",
            "password": password,
        }
    })

    try:
        result = responses.get(timeout=100)

        print("Worker response received:", result.get("request_id") == request_id)
        print("Worker success:", result.get("ok"))

        if result.get("ok"):
            snapshot = result["result"]
            print("Account:", snapshot.get("accountLogin"))
            print("Server:", snapshot.get("server"))
            print("Balance:", snapshot.get("balance"))
        else:
            print("Worker error:", result.get("error"))

    except queue.Empty:
        print("RESULT: Worker timed out after 100 seconds")

    finally:
        if process.is_alive():
            requests.put(None)
            process.join(timeout=10)

        if process.is_alive():
            process.terminate()
            process.join(timeout=5)

        requests.close()
        responses.close()

if __name__ == "__main__":
    main()
