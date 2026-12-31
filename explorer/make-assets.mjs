import { mkdirSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { deflateSync } from "node:zlib"

const output = resolve(process.argv[2] ?? "dist/explorer")
mkdirSync(output, { recursive: true })
const save = (name, bytes) => writeFileSync(join(output, name), bytes)

function pngChunk(type, payload) {
  const chunk = Buffer.alloc(payload.length + 12)
  chunk.writeUInt32BE(payload.length)
  chunk.write(type, 4, "ascii")
  payload.copy(chunk, 8)
  let crc = 0xffffffff
  for (const byte of chunk.subarray(4, -4)) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  chunk.writeUInt32BE((~crc) >>> 0, chunk.length - 4)
  return chunk
}

function tileColor(x, y) {
  const dx = Math.max(.23 - x, 0, x - .77)
  const dy = Math.max(.23 - y, 0, y - .77)
  if (Math.hypot(dx, dy) > .13 || x + y > 1.59) return null
  if (x > .69 && y > .69) return [207, 159, 72]
  return [251, 222, 145]
}

function logo(size) {
  const stride = 1 + size * 4
  const scanlines = Buffer.alloc(size * stride)
  const samples = [.125, .375, .625, .875]
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const colors = [0, 0, 0]
      let covered = 0
      for (const dy of samples) {
        for (const dx of samples) {
          const rgb = tileColor((x + dx) / size, (y + dy) / size)
          if (!rgb) continue
          covered++
          for (let i = 0; i < 3; i++) colors[i] += rgb[i]
        }
      }
      if (!covered) continue
      const pixel = y * stride + 1 + x * 4
      colors.forEach((color, i) => { scanlines[pixel + i] = Math.round(color / covered) })
      scanlines[pixel + 3] = Math.round(255 * covered / 16)
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8
  header[9] = 6
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", header), pngChunk("IDAT", deflateSync(scanlines)),
    pngChunk("IEND", Buffer.alloc(0)),
  ])
}

function icon(sizes) {
  const header = Buffer.alloc(6 + 16 * sizes.length)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(sizes.length, 4)
  let offset = header.length
  const images = sizes.map((size, index) => {
    const image = logo(size)
    const entry = 6 + index * 16
    header[entry] = header[entry + 1] = size
    header.writeUInt16LE(1, entry + 4)
    header.writeUInt16LE(32, entry + 6)
    header.writeUInt32LE(image.length, entry + 8)
    header.writeUInt32LE(offset, entry + 12)
    offset += image.length
    return image
  })
  return Buffer.concat([header, ...images])
}

save("StoreLogo.png", logo(50))
save("Square44x44Logo.png", logo(44))
save("Square150x150Logo.png", logo(150))
save("shellspace.ico", icon([256, 48, 32, 16]))

const clsid = "7B3A9D51-4E9C-4E6A-9D55-2F84C6E10A42"
save("AppxManifest.xml", `<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:uap10="http://schemas.microsoft.com/appx/manifest/uap/windows10/10"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  xmlns:com="http://schemas.microsoft.com/appx/manifest/com/windows10"
  xmlns:desktop4="http://schemas.microsoft.com/appx/manifest/desktop/windows10/4"
  xmlns:desktop5="http://schemas.microsoft.com/appx/manifest/desktop/windows10/5"
  IgnorableNamespaces="uap uap10 rescap com desktop4 desktop5">
  <Identity Name="Shellspace.Explorer" Publisher="CN=Shellspace" Version="0.1.0.2" ProcessorArchitecture="x64" />
  <Properties>
    <DisplayName>Shellspace</DisplayName>
    <PublisherDisplayName>Shellspace</PublisherDisplayName>
    <Logo>StoreLogo.png</Logo>
    <uap10:AllowExternalContent>true</uap10:AllowExternalContent>
  </Properties>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.22000.0" MaxVersionTested="10.0.26300.0" />
  </Dependencies>
  <Resources><Resource Language="en-us" /></Resources>
  <Applications>
    <Application Id="Shellspace" Executable="ShellspacePin.exe" uap10:TrustLevel="mediumIL" uap10:RuntimeBehavior="win32App">
      <uap:VisualElements AppListEntry="none" DisplayName="Shellspace" Description="Save files and folders to Shellspace"
        Square44x44Logo="Square44x44Logo.png" Square150x150Logo="Square150x150Logo.png" BackgroundColor="transparent" />
      <Extensions>
        <com:Extension Category="windows.comServer">
          <com:ComServer>
            <com:SurrogateServer DisplayName="Shellspace Explorer">
              <com:Class Id="${clsid}" Path="ShellspaceExplorer.dll" ThreadingModel="STA" />
            </com:SurrogateServer>
          </com:ComServer>
        </com:Extension>
        <desktop4:Extension Category="windows.fileExplorerContextMenus">
          <desktop4:FileExplorerContextMenus>
${["Directory", "Directory\\Background", "*"].map(type => `            <desktop5:ItemType Type="${type}">\n              <desktop5:Verb Id="SaveToShellspace" Clsid="${clsid}" />\n            </desktop5:ItemType>`).join("\n")}
          </desktop4:FileExplorerContextMenus>
        </desktop4:Extension>
      </Extensions>
    </Application>
  </Applications>
  <Capabilities>
    <rescap:Capability Name="runFullTrust" />
    <rescap:Capability Name="unvirtualizedResources" />
  </Capabilities>
</Package>
`)
