#include <windows.h>
#include <shobjidl_core.h>
#include <shlobj_core.h>
#include <shlwapi.h>
#include <strsafe.h>
#include <wrl/client.h>
#include <atomic>
#include <memory>
#include <new>
#include "launch.h"

using Microsoft::WRL::ComPtr;

namespace {
constexpr CLSID CLSID_ShellspaceExplorerCommand =
    {0x7b3a9d51, 0x4e9c, 0x4e6a, {0x9d, 0x55, 0x2f, 0x84, 0xc6, 0xe1, 0x0a, 0x42}};
HMODULE g_hModule;
std::atomic<long> g_objects{0};
std::atomic<long> g_locks{0};

class ComLifetime {
    std::atomic<ULONG> refs{1};
protected:
    ComLifetime() { ++g_objects; }
    ~ComLifetime() { --g_objects; }
    ULONG retain() { return ++refs; }
    ULONG releaseRef() { return --refs; }
};

void AddItemPath(IShellItem* item, std::vector<std::wstring>& paths) {
    PWSTR raw = nullptr;
    const auto hr = item->GetDisplayName(SIGDN_FILESYSPATH, &raw);
    const std::unique_ptr<wchar_t, decltype(&CoTaskMemFree)> path(raw, CoTaskMemFree);
    if (SUCCEEDED(hr) && path && *path) paths.emplace_back(path.get());
}

HRESULT GetBackgroundItem(IUnknown* site, ComPtr<IShellItem>& item) {
    ComPtr<IShellBrowser> browser;
    HRESULT hr = IUnknown_QueryService(site, SID_STopLevelBrowser, IID_PPV_ARGS(&browser));
    if (FAILED(hr)) return hr;
    ComPtr<IShellView> view;
    hr = browser->QueryActiveShellView(&view);
    if (FAILED(hr)) return hr;
    ComPtr<IFolderView> folderView;
    hr = view.As(&folderView);
    if (FAILED(hr)) return hr;
    hr = folderView->GetFolder(IID_PPV_ARGS(&item));
    if (SUCCEEDED(hr)) return hr;

    // Some folder views expose the current PIDL via IPersistFolder2.
    ComPtr<IPersistFolder2> persist;
    hr = folderView->GetFolder(IID_PPV_ARGS(&persist));
    if (FAILED(hr)) return hr;
    PIDLIST_ABSOLUTE raw = nullptr;
    hr = persist->GetCurFolder(&raw);
    if (SUCCEEDED(hr)) hr = SHCreateItemFromIDList(raw, IID_PPV_ARGS(&item));
    CoTaskMemFree(raw);
    return hr;
}

class ExplorerCommand final : public IExplorerCommand, public IObjectWithSite, private ComLifetime {
    ComPtr<IUnknown> site;
public:
    IFACEMETHODIMP QueryInterface(REFIID iid, void** result) override {
        if (!result) return E_POINTER;
        *result = nullptr;
        if (iid == IID_IUnknown || iid == __uuidof(IExplorerCommand)) *result = static_cast<IExplorerCommand*>(this);
        else if (iid == __uuidof(IObjectWithSite)) *result = static_cast<IObjectWithSite*>(this);
        else return E_NOINTERFACE;
        AddRef();
        return S_OK;
    }
    IFACEMETHODIMP_(ULONG) AddRef() override { return retain(); }
    IFACEMETHODIMP_(ULONG) Release() override {
        const ULONG remaining = releaseRef();
        if (!remaining) delete this;
        return remaining;
    }
    IFACEMETHODIMP SetSite(IUnknown* value) override {
        site = value;
        return S_OK;
    }
    IFACEMETHODIMP GetSite(REFIID iid, void** result) override {
        if (!result) return E_POINTER;
        *result = nullptr;
        return site ? site->QueryInterface(iid, result) : E_FAIL;
    }
    IFACEMETHODIMP GetTitle(IShellItemArray*, PWSTR* title) override {
        return SHStrDupW(L"Save to Shellspace", title);
    }
    IFACEMETHODIMP GetIcon(IShellItemArray*, PWSTR* icon) override {
        *icon = nullptr;
        try {
            auto directory = ModuleDirectory(g_hModule);
            if (directory.empty()) return HRESULT_FROM_WIN32(ERROR_PATH_NOT_FOUND);
            return SHStrDupW((directory + L"shellspace.ico,0").c_str(), icon);
        } catch (const std::bad_alloc&) { return E_OUTOFMEMORY; }
    }
    IFACEMETHODIMP GetToolTip(IShellItemArray*, PWSTR* tip) override {
        *tip = nullptr;
        return E_NOTIMPL;
    }
    IFACEMETHODIMP GetCanonicalName(GUID* name) override {
        *name = CLSID_ShellspaceExplorerCommand;
        return S_OK;
    }
    IFACEMETHODIMP GetState(IShellItemArray*, BOOL, EXPCMDSTATE* state) override {
        *state = ECS_ENABLED;
        return S_OK;
    }
    IFACEMETHODIMP Invoke(IShellItemArray* selection, IBindCtx*) override {
        try {
            std::vector<std::wstring> paths;
            DWORD count = 0;
            if (selection) {
                const HRESULT hr = selection->GetCount(&count);
                if (FAILED(hr)) return hr;
                for (DWORD index = 0; index < count; ++index) {
                    ComPtr<IShellItem> item;
                    if (SUCCEEDED(selection->GetItemAt(index, &item))) AddItemPath(item.Get(), paths);
                }
            }
            if (paths.empty() && count == 0 && site) {
                ComPtr<IShellItem> item;
                const HRESULT hr = GetBackgroundItem(site.Get(), item);
                if (FAILED(hr)) return hr;
                AddItemPath(item.Get(), paths);
            }
            return LaunchPins(g_hModule, paths);
        } catch (const std::bad_alloc&) { return E_OUTOFMEMORY; }
    }
    IFACEMETHODIMP GetFlags(EXPCMDFLAGS* flags) override {
        *flags = ECF_DEFAULT;
        return S_OK;
    }
    IFACEMETHODIMP EnumSubCommands(IEnumExplorerCommand** items) override {
        *items = nullptr;
        return E_NOTIMPL;
    }
};

class ClassFactory final : public IClassFactory, private ComLifetime {
public:
    IFACEMETHODIMP QueryInterface(REFIID iid, void** result) override {
        if (!result) return E_POINTER;
        *result = nullptr;
        if (iid != IID_IUnknown && iid != IID_IClassFactory) return E_NOINTERFACE;
        *result = static_cast<IClassFactory*>(this);
        AddRef();
        return S_OK;
    }
    IFACEMETHODIMP_(ULONG) AddRef() override { return retain(); }
    IFACEMETHODIMP_(ULONG) Release() override {
        const ULONG remaining = releaseRef();
        if (!remaining) delete this;
        return remaining;
    }
    IFACEMETHODIMP CreateInstance(IUnknown* outer, REFIID iid, void** result) override {
        if (!result) return E_POINTER;
        *result = nullptr;
        if (outer) return CLASS_E_NOAGGREGATION;
        auto command = new (std::nothrow) ExplorerCommand();
        if (!command) return E_OUTOFMEMORY;
        const HRESULT hr = command->QueryInterface(iid, result);
        command->Release();
        return hr;
    }
    IFACEMETHODIMP LockServer(BOOL lock) override {
        if (lock) ++g_locks;
        else --g_locks;
        return S_OK;
    }
};
}

STDAPI DllGetClassObject(REFCLSID clsid, REFIID iid, void** result) {
    if (!result) return E_POINTER;
    *result = nullptr;
    if (clsid != CLSID_ShellspaceExplorerCommand) return CLASS_E_CLASSNOTAVAILABLE;
    auto factory = new (std::nothrow) ClassFactory();
    if (!factory) return E_OUTOFMEMORY;
    const HRESULT hr = factory->QueryInterface(iid, result);
    factory->Release();
    return hr;
}

STDAPI DllCanUnloadNow() {
    return g_objects == 0 && g_locks == 0 ? S_OK : S_FALSE;
}

BOOL WINAPI DllMain(HINSTANCE instance, DWORD reason, LPVOID) {
    if (reason == DLL_PROCESS_ATTACH) g_hModule = instance;
    return TRUE;
}
