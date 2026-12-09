import os
import shutil
import threading
from pathlib import Path

from .config import settings


class TerminalProvisionError(RuntimeError):
    pass


_provision_lock = threading.RLock()


def _ignore_template_content(directory, names):
    current = Path(directory)
    ignored = set()

    if current.name.lower() == "config":
        for name in names:
            if name.lower() != "servers.dat":
                ignored.add(name)
        return ignored

    excluded_directories = {
        "bases",
        "logs",
        "tester",
        "llm-agent",
        "profiles",
        "sounds",
        "mql5",
    }

    for name in names:
        if name.lower() in excluded_directories:
            ignored.add(name)

    return ignored


def terminal_path_for_login(login: str) -> str:
    login = str(login).strip()

    if not login.isdigit() or not 5 <= len(login) <= 20:
        raise TerminalProvisionError("Invalid MT5 login for terminal mapping.")

    accounts_root = Path(settings.mt5_accounts_root).resolve()
    template = Path(settings.mt5_template_path).resolve()

    account_folder = accounts_root / login
    terminal_folder = account_folder / "Terminal"
    terminal_exe = terminal_folder / "terminal64.exe"

    with _provision_lock:
        if terminal_exe.is_file():
            return str(terminal_exe)

        if terminal_folder.exists():
            raise TerminalProvisionError(
                f"Terminal folder exists but terminal64.exe is missing for login {login}. "
                "Automatic provisioning will not overwrite this folder."
            )

        template_exe = template / "terminal64.exe"
        template_servers = template / "Config" / "servers.dat"

        if not template_exe.is_file():
            raise TerminalProvisionError(
                "MT5 template terminal64.exe was not found."
            )

        if not template_servers.is_file():
            raise TerminalProvisionError(
                "MT5 template Config/servers.dat was not found."
            )

        account_folder.mkdir(parents=True, exist_ok=True)

        staging = account_folder / "Terminal.provisioning"

        if staging.exists():
            raise TerminalProvisionError(
                f"An unfinished provisioning folder exists for login {login}. "
                "Manual inspection is required; it will not be overwritten."
            )

        try:
            shutil.copytree(
                template,
                staging,
                ignore=_ignore_template_content,
            )

            staged_exe = staging / "terminal64.exe"
            staged_servers = staging / "Config" / "servers.dat"

            if not staged_exe.is_file() or not staged_servers.is_file():
                raise TerminalProvisionError(
                    "The copied MT5 template failed verification."
                )

            if (staging / "Config" / "accounts.dat").exists():
                raise TerminalProvisionError(
                    "Saved account data unexpectedly exists in the new terminal."
                )

            assistant_ini = staging / "Config" / "assistant.ini"
            assistant_ini.write_text(
                "[MCP.MetaTrader]\n"
                "Enable=0\n"
                "\n"
                "[MCP.MetaEditor]\n"
                "Enable=0\n",
                encoding="utf-8",
            )

            assistant_config = assistant_ini.read_text(encoding="utf-8")
            config_lines = {
                line.strip().lower()
                for line in assistant_config.splitlines()
            }

            if not {
                "[mcp.metatrader]",
                "enable=0",
                "[mcp.metaeditor]",
            }.issubset(config_lines):
                raise TerminalProvisionError(
                    "New terminal MCP configuration failed verification."
                )

            os.replace(staging, terminal_folder)

        except Exception:
            # Preserve the staging folder for inspection; never delete user data.
            raise

        return str(terminal_exe)
