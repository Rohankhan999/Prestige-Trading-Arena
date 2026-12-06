import MetaTrader5 as mt5
from getpass import getpass

password = getpass("XM investor password: ")

ok = mt5.initialize(
    path=r"C:\Program Files\MetaTrader 5\terminal64.exe",
    login=336702751,
    password=password,
    server="XMGlobal-MT5 9",
    timeout=60000
)

print("Initialize with credentials:", ok)
print("MT5 result:", mt5.last_error())

if ok:
    info = mt5.account_info()
    print("Account:", info.login if info else None)
    mt5.shutdown()
