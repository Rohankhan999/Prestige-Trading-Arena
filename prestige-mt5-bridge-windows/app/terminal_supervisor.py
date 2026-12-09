"""Windows Job Object ownership for dedicated portable MT5 terminals."""

import ctypes
import os
import subprocess
import time
from ctypes import wintypes
from pathlib import Path


JOB_OBJECT_EXTENDED_LIMIT_INFORMATION = 9
JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000
CREATE_SUSPENDED = 0x00000004
CREATE_NEW_PROCESS_GROUP = 0x00000200
STILL_ACTIVE = 259
WAIT_OBJECT_0 = 0
WAIT_TIMEOUT = 258
INFINITE = 0xFFFFFFFF


class IO_COUNTERS(ctypes.Structure):
    _fields_ = [
        ("ReadOperationCount", ctypes.c_ulonglong),
        ("WriteOperationCount", ctypes.c_ulonglong),
        ("OtherOperationCount", ctypes.c_ulonglong),
        ("ReadTransferCount", ctypes.c_ulonglong),
        ("WriteTransferCount", ctypes.c_ulonglong),
        ("OtherTransferCount", ctypes.c_ulonglong),
    ]


class JOBOBJECT_BASIC_LIMIT_INFORMATION(ctypes.Structure):
    _fields_ = [
        ("PerProcessUserTimeLimit", ctypes.c_longlong),
        ("PerJobUserTimeLimit", ctypes.c_longlong),
        ("LimitFlags", wintypes.DWORD),
        ("MinimumWorkingSetSize", ctypes.c_size_t),
        ("MaximumWorkingSetSize", ctypes.c_size_t),
        ("ActiveProcessLimit", wintypes.DWORD),
        ("Affinity", ctypes.c_size_t),
        ("PriorityClass", wintypes.DWORD),
        ("SchedulingClass", wintypes.DWORD),
    ]


class JOBOBJECT_EXTENDED_LIMIT_INFORMATION(ctypes.Structure):
    _fields_ = [
        ("BasicLimitInformation", JOBOBJECT_BASIC_LIMIT_INFORMATION),
        ("IoInfo", IO_COUNTERS),
        ("ProcessMemoryLimit", ctypes.c_size_t),
        ("JobMemoryLimit", ctypes.c_size_t),
        ("PeakProcessMemoryUsed", ctypes.c_size_t),
        ("PeakJobMemoryUsed", ctypes.c_size_t),
    ]


class STARTUPINFOW(ctypes.Structure):
    _fields_ = [
        ("cb", wintypes.DWORD),
        ("lpReserved", wintypes.LPWSTR),
        ("lpDesktop", wintypes.LPWSTR),
        ("lpTitle", wintypes.LPWSTR),
        ("dwX", wintypes.DWORD),
        ("dwY", wintypes.DWORD),
        ("dwXSize", wintypes.DWORD),
        ("dwYSize", wintypes.DWORD),
        ("dwXCountChars", wintypes.DWORD),
        ("dwYCountChars", wintypes.DWORD),
        ("dwFillAttribute", wintypes.DWORD),
        ("dwFlags", wintypes.DWORD),
        ("wShowWindow", wintypes.WORD),
        ("cbReserved2", wintypes.WORD),
        ("lpReserved2", ctypes.POINTER(ctypes.c_ubyte)),
        ("hStdInput", wintypes.HANDLE),
        ("hStdOutput", wintypes.HANDLE),
        ("hStdError", wintypes.HANDLE),
    ]


class PROCESS_INFORMATION(ctypes.Structure):
    _fields_ = [
        ("hProcess", wintypes.HANDLE),
        ("hThread", wintypes.HANDLE),
        ("dwProcessId", wintypes.DWORD),
        ("dwThreadId", wintypes.DWORD),
    ]


def _windows_error():
    return ctypes.WinError(ctypes.get_last_error())


def _kernel32():
    if os.name != "nt":
        raise RuntimeError("Owned MT5 terminal supervision requires Windows.")

    api = ctypes.WinDLL("kernel32", use_last_error=True)

    api.CreateJobObjectW.restype = wintypes.HANDLE
    api.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]

    api.SetInformationJobObject.restype = wintypes.BOOL
    api.SetInformationJobObject.argtypes = [
        wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD
    ]

    api.CreateProcessW.restype = wintypes.BOOL
    api.CreateProcessW.argtypes = [
        wintypes.LPCWSTR, wintypes.LPWSTR,
        ctypes.c_void_p, ctypes.c_void_p,
        wintypes.BOOL, wintypes.DWORD,
        ctypes.c_void_p, wintypes.LPCWSTR,
        ctypes.POINTER(STARTUPINFOW),
        ctypes.POINTER(PROCESS_INFORMATION),
    ]

    api.AssignProcessToJobObject.restype = wintypes.BOOL
    api.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]

    api.ResumeThread.restype = wintypes.DWORD
    api.ResumeThread.argtypes = [wintypes.HANDLE]

    api.GetExitCodeProcess.restype = wintypes.BOOL
    api.GetExitCodeProcess.argtypes = [
        wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)
    ]

    api.WaitForSingleObject.restype = wintypes.DWORD
    api.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]

    api.TerminateJobObject.restype = wintypes.BOOL
    api.TerminateJobObject.argtypes = [wintypes.HANDLE, wintypes.UINT]

    api.TerminateProcess.restype = wintypes.BOOL
    api.TerminateProcess.argtypes = [wintypes.HANDLE, wintypes.UINT]

    api.CloseHandle.restype = wintypes.BOOL
    api.CloseHandle.argtypes = [wintypes.HANDLE]

    return api


class OwnedTerminalProcess:
    """Retains the process and Job Object handles created for one worker."""

    def __init__(self, api, process_handle, job_handle, pid):
        self._api = api
        self._process_handle = process_handle
        self._job_handle = job_handle
        self.pid = int(pid)
        self._closed = False

    def poll(self):
        if self._closed:
            return 0

        code = wintypes.DWORD()
        if not self._api.GetExitCodeProcess(
            self._process_handle, ctypes.byref(code)
        ):
            raise _windows_error()

        return None if code.value == STILL_ACTIVE else int(code.value)

    def terminate(self):
        if self._closed:
            return

        if not self._api.TerminateJobObject(self._job_handle, 1):
            # An already-empty job can reject termination; closing it remains
            # the final KILL_ON_JOB_CLOSE safety boundary.
            if self.poll() is None:
                raise _windows_error()

    def kill(self):
        self.terminate()

    def wait(self, timeout=None):
        if self._closed:
            return 0

        milliseconds = (
            INFINITE if timeout is None
            else max(0, min(int(timeout * 1000), 0xFFFFFFFE))
        )
        result = self._api.WaitForSingleObject(
            self._process_handle, milliseconds
        )

        if result == WAIT_TIMEOUT:
            raise subprocess.TimeoutExpired("MT5 terminal", timeout)
        if result != WAIT_OBJECT_0:
            raise _windows_error()

        return self.poll()

    def close(self):
        if self._closed:
            return

        # Closing the job handle triggers KILL_ON_JOB_CLOSE.
        # Keep the process handle until exit has been confirmed.
        if self._job_handle:
            if not self._api.CloseHandle(self._job_handle):
                raise _windows_error()
            self._job_handle = None

        if self._process_handle:
            result = self._api.WaitForSingleObject(
                self._process_handle, 5000
            )
            if result == WAIT_TIMEOUT:
                raise subprocess.TimeoutExpired(
                    "MT5 terminal after Job Object close", 5
                )
            if result != WAIT_OBJECT_0:
                raise _windows_error()

            if not self._api.CloseHandle(self._process_handle):
                raise _windows_error()
            self._process_handle = None

        self._closed = True


def _launch_windows_job_process(executable):
    api = _kernel32()
    job = api.CreateJobObjectW(None, None)

    if not job:
        raise _windows_error()

    process_info = PROCESS_INFORMATION()
    assigned = False

    try:
        limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION()
        limits.BasicLimitInformation.LimitFlags = (
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        )

        if not api.SetInformationJobObject(
            job,
            JOB_OBJECT_EXTENDED_LIMIT_INFORMATION,
            ctypes.byref(limits),
            ctypes.sizeof(limits),
        ):
            raise _windows_error()

        startup = STARTUPINFOW()
        startup.cb = ctypes.sizeof(startup)

        command = ctypes.create_unicode_buffer(
            subprocess.list2cmdline([str(executable), "/portable"])
        )

        flags = CREATE_SUSPENDED | CREATE_NEW_PROCESS_GROUP

        if not api.CreateProcessW(
            str(executable),
            command,
            None,
            None,
            False,
            flags,
            None,
            str(executable.parent),
            ctypes.byref(startup),
            ctypes.byref(process_info),
        ):
            raise _windows_error()

        # The process is still suspended here. It cannot execute before
        # successful assignment to this worker's private Job Object.
        if not api.AssignProcessToJobObject(job, process_info.hProcess):
            raise _windows_error()

        assigned = True

        if api.ResumeThread(process_info.hThread) == 0xFFFFFFFF:
            raise _windows_error()

        api.CloseHandle(process_info.hThread)
        process_info.hThread = None

        return OwnedTerminalProcess(
            api, process_info.hProcess, job, process_info.dwProcessId
        )

    except BaseException:
        if process_info.hProcess:
            if assigned:
                api.TerminateJobObject(job, 1)
            else:
                api.TerminateProcess(process_info.hProcess, 1)

            api.WaitForSingleObject(process_info.hProcess, 5000)

        if process_info.hThread:
            api.CloseHandle(process_info.hThread)
        if process_info.hProcess:
            api.CloseHandle(process_info.hProcess)
        if job:
            api.CloseHandle(job)
        raise


def launch_owned_terminal(terminal_path: str):
    """Launch and retain one terminal inside a private Windows Job Object."""
    executable = Path(terminal_path).resolve()

    if not executable.is_file() or executable.name.lower() != "terminal64.exe":
        raise RuntimeError("Dedicated MT5 terminal executable is missing or invalid.")

    process = _launch_windows_job_process(executable)

    try:
        time.sleep(2)

        exit_code = process.poll()
        if exit_code is not None:
            raise RuntimeError(
                f"Dedicated MT5 terminal exited during startup "
                f"(exit code {exit_code})."
            )

        return process

    except BaseException:
        stop_owned_terminal(process, timeout=5)
        raise


def stop_owned_terminal(process, timeout: int = 10):
    """Stop and release only the Job Object retained by this worker."""
    if process is None:
        return

    try:
        if process.poll() is None:
            process.terminate()

        try:
            process.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=5)

    finally:
        process.close()
