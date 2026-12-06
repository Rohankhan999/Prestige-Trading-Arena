import asyncio
import MetaTrader5 as mt5
from getpass import getpass

password = getpass("XM investor password: ")

def test_worker():
    mt5.shutdown()

    ok = mt5.initialize(
        path=r"C:\Program Files\MetaTrader 5\terminal64.exe",
        login=336702751,
        password=password,
        server="XMGlobal-MT5 9",
        timeout=60000
    )

    print("Worker Initialize:", ok)
    print("Worker Error:", mt5.last_error())

    if ok:
        info = mt5.account_info()
        print("Worker Account:", info.login if info else None)
        mt5.shutdown()

async def main():
    await asyncio.to_thread(test_worker)

asyncio.run(main())
