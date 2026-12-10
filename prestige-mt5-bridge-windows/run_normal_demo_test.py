"""Run the two-account Windows test with locally entered investor passwords."""
import getpass
import warnings
from pathlib import Path

import uvicorn

from app import main


def run():
    settings = main.settings
    logins = settings.normal_demo_logins
    if settings.normal_demo_login or len(logins) != 2 or len(set(logins)) != 2:
        raise SystemExit("Set MT5_NORMAL_DEMO_LOGINS to two distinct demo logins and unset MT5_NORMAL_DEMO_LOGIN.")

    terminal = Path(settings.mt5_path)
    if not terminal.is_absolute() or terminal.name.lower() != "terminal64.exe" or not terminal.is_file():
        raise SystemExit("Set MT5_PATH to the installed normal terminal64.exe.")

    passwords = {}
    with warnings.catch_warnings():
        # Fail closed if the console cannot turn password echo off.
        warnings.simplefilter("error", getpass.GetPassWarning)
        for login in logins:
            password = getpass.getpass(f"XM demo investor password for {login}: ")
            if not password:
                raise SystemExit("Both investor passwords are required for this diagnostic.")
            passwords[login] = password

    main._normal_test_passwords.update(passwords)
    uvicorn.run(main.app, host="127.0.0.1", port=8000)


if __name__ == "__main__":
    run()
