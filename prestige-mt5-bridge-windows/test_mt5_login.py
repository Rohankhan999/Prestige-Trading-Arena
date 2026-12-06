import MetaTrader5 as mt5
from getpass import getpass

login = 336702751
server = "XMGLOBAL-MT5 9"
password = getpass("XM investor password: ")

ok = mt5.initialize(
    path=r"C:\Program Files\MetaTrader 5\terminal64.exe",
    timeout=60000
)
print("Initialize:", ok, mt5.last_error())

if ok:
    result = mt5.login(login, password=password, server=server, timeout=60000)
    print("Login:", result)
    print("Result:", mt5.last_error())

    info = mt5.account_info()
    if info:
        print("Account:", info.login)
        print("Server:", info.server)

    mt5.shutdown()
