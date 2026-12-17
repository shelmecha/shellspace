#pragma once
#include <windows.h>
#include <string>
#include <vector>

inline std::wstring ModuleDirectory(HMODULE module) {
    wchar_t path[32768];
    const DWORD length = GetModuleFileNameW(module, path, ARRAYSIZE(path));
    if (!length || length == ARRAYSIZE(path)) return {};
    std::wstring full(path, length);
    return full.substr(0, full.find_last_of(L'\\') + 1);
}

// Escape backslashes before quotes and before the closing delimiter for Windows argv parsing.
inline std::wstring QuoteArgument(const std::wstring& value) {
    std::wstring quoted = L"\"";
    size_t slashes = 0;
    for (const wchar_t ch : value) {
        if (ch == L'\\') {
            ++slashes;
            continue;
        }
        quoted.append(ch == L'"' ? slashes * 2 + 1 : slashes, L'\\');
        quoted += ch;
        slashes = 0;
    }
    quoted.append(slashes * 2, L'\\');
    return quoted + L'"';
}

inline HRESULT LaunchPins(HMODULE module, const std::vector<std::wstring>& paths) {
    if (paths.empty()) return E_INVALIDARG;
    const auto directory = ModuleDirectory(module);
    if (directory.empty()) return HRESULT_FROM_WIN32(ERROR_PATH_NOT_FOUND);
    const auto exe = directory + L"Shellspace.exe";
    auto command = QuoteArgument(exe) + L" --pins-add";
    for (const auto& path : paths) {
        command += L" " + QuoteArgument(path);
        if (command.size() >= 32767) return HRESULT_FROM_WIN32(ERROR_FILENAME_EXCED_RANGE);
    }
    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    PROCESS_INFORMATION process{};
    if (!CreateProcessW(exe.c_str(), command.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW,
                        nullptr, directory.c_str(), &startup, &process)) {
        return HRESULT_FROM_WIN32(GetLastError());
    }
    CloseHandle(process.hThread);
    HRESULT result = S_OK;
    wchar_t sync[2];
    if (GetEnvironmentVariableW(L"SHELLSPACE_EXPLORER_SYNC", sync, ARRAYSIZE(sync)) == 1 && sync[0] == L'1') {
        const DWORD wait = WaitForSingleObject(process.hProcess, 3000);
        if (wait == WAIT_TIMEOUT) result = HRESULT_FROM_WIN32(ERROR_TIMEOUT);
        else if (wait == WAIT_FAILED) result = HRESULT_FROM_WIN32(GetLastError());
        else {
            DWORD code;
            if (!GetExitCodeProcess(process.hProcess, &code)) result = HRESULT_FROM_WIN32(GetLastError());
            else if (code) result = E_FAIL;
        }
    }
    CloseHandle(process.hProcess);
    return result;
}
