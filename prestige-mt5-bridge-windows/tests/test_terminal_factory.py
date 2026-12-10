from types import SimpleNamespace

import pytest

from app import terminal_factory as factory


def make_template(tmp_path):
    template = tmp_path / "template"
    config = template / "Config"
    config.mkdir(parents=True)

    (template / "terminal64.exe").write_bytes(b"fake-terminal")
    (config / "servers.dat").write_bytes(b"fake-servers")

    # Dummy template settings must not leak into new account terminals.
    (config / "assistant.ini").write_text(
        "[MCP.MetaTrader]\n"
        "Enable=1\n"
        "ApiKey=DUMMY_TEMPLATE_KEY\n"
        "Endpoint=http://dummy.invalid\n",
        encoding="utf-8",
    )

    return template


def configure_factory(monkeypatch, template, accounts_root):
    monkeypatch.setattr(
        factory,
        "settings",
        SimpleNamespace(
            mt5_template_path=str(template),
            mt5_accounts_root=str(accounts_root),
        ),
    )


def test_new_terminal_gets_mcp_disabled_config(tmp_path, monkeypatch):
    template = make_template(tmp_path)
    accounts_root = tmp_path / "accounts"
    configure_factory(monkeypatch, template, accounts_root)

    result = factory.terminal_path_for_login("9999999999")

    terminal = accounts_root / "9999999999" / "Terminal"
    assistant_ini = terminal / "Config" / "assistant.ini"

    assert result == str(terminal / "terminal64.exe")
    assert (terminal / "terminal64.exe").read_bytes() == b"fake-terminal"
    assert (terminal / "Config" / "servers.dat").read_bytes() == b"fake-servers"
    assert assistant_ini.is_file()

    content = assistant_ini.read_text(encoding="utf-8")
    assert "[MCP.MetaTrader]" in content
    assert "Enable=0" in content
    assert "DUMMY_TEMPLATE_KEY" not in content
    assert "dummy.invalid" not in content
    assert not (terminal / "Config" / "accounts.dat").exists()


def test_invalid_login_is_rejected(tmp_path, monkeypatch):
    template = make_template(tmp_path)
    configure_factory(monkeypatch, template, tmp_path / "accounts")

    with pytest.raises(factory.TerminalProvisionError, match="Invalid MT5 login"):
        factory.terminal_path_for_login("123")


def test_existing_incomplete_terminal_is_not_overwritten(tmp_path, monkeypatch):
    template = make_template(tmp_path)
    accounts_root = tmp_path / "accounts"
    configure_factory(monkeypatch, template, accounts_root)

    terminal = accounts_root / "9999999998" / "Terminal"
    terminal.mkdir(parents=True)
    marker = terminal / "keep.txt"
    marker.write_text("preserve", encoding="utf-8")

    with pytest.raises(factory.TerminalProvisionError, match="will not overwrite"):
        factory.terminal_path_for_login("9999999998")

    assert marker.read_text(encoding="utf-8") == "preserve"


def test_abandoned_staging_does_not_block_new_terminal(tmp_path, monkeypatch):
    template = make_template(tmp_path)
    accounts_root = tmp_path / "accounts"
    configure_factory(monkeypatch, template, accounts_root)

    old_stage = accounts_root / "9999999999" / "Terminal.provisioning"
    old_stage.mkdir(parents=True)
    marker = old_stage / "keep.txt"
    marker.write_text("preserve", encoding="utf-8")

    assert factory.Path(factory.terminal_path_for_login("9999999999")).is_file()
    assert marker.read_text(encoding="utf-8") == "preserve"
