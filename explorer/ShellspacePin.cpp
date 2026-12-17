#include <windows.h>
#include <shellapi.h>
#include <memory>
#include "launch.h"

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR, int) {
    try {
        int count = 0;
        const std::unique_ptr<LPWSTR, decltype(&LocalFree)> args(
            CommandLineToArgvW(GetCommandLineW(), &count), LocalFree);
        if (!args || count < 2) return 1;
        std::vector<std::wstring> paths(args.get() + 1, args.get() + count);
        // A registry substitution like "C:\" ends in a literal quote after argv parsing.
        if (!paths.back().empty() && paths.back().back() == L'"') paths.back().back() = L'\\';
        return FAILED(LaunchPins(instance, paths)) ? 1 : 0;
    } catch (const std::bad_alloc&) { return 1; }
}
