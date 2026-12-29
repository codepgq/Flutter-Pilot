#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

case "${1:-}" in
  cursor)
    app=Cursor
    binary=cursor
    override=${CURSOR_CLI:-}
    extensions=${CURSOR_EXTENSIONS_DIR:-"$HOME/.cursor/extensions"}
    ;;
  vscode)
    app="Visual Studio Code"
    binary=code
    override=${VSCODE_CLI:-}
    extensions=${VSCODE_EXTENSIONS_DIR:-"$HOME/.vscode/extensions"}
    ;;
  *) echo "用法：$0 cursor|vscode" >&2; exit 2 ;;
esac
cli=${override:-$binary}
if [[ -z "$override" ]] && ! command -v "$binary" >/dev/null; then
  for apps in /Applications "$HOME/Applications"; do
    cli="$apps/$app.app/Contents/Resources/app/bin/$binary"
    [[ -x "$cli" ]] && break
  done
fi
if ! command -v "$cli" >/dev/null; then
  echo "找不到 $app 的 CLI，请检查 $cli 路径。" >&2
  exit 1
fi
command -v python3 >/dev/null || { echo "校验安装需要 Python 3。" >&2; exit 1; }
if [[ ! -x node_modules/.bin/vsce || ! -x node_modules/.bin/esbuild ]]; then
  npm ci
fi

mkdir -p artifacts
vsix="$PWD/artifacts/$(node -p 'const p = require("./package.json"); p.name + "-" + p.version').vsix"
npm run package

verify() {
  python3 - "$vsix" "$@" <<'PY'
import json
import sys
from pathlib import Path
from zipfile import ZipFile

manifest = json.loads(Path("package.json").read_bytes())
identifier = manifest["publisher"] + "." + manifest["name"]
root = Path.cwd()
if len(sys.argv) == 3:
    directory = Path(sys.argv[2])
    registry = json.loads((directory / "extensions.json").read_bytes())
    entry = next((item for item in registry if item["identifier"]["id"] == identifier
                  and item["version"] == manifest["version"]), None)
    if not entry:
        sys.exit(f"{directory} 未登记 {identifier}@{manifest['version']}")
    root = directory / entry["relativeLocation"]

with ZipFile(sys.argv[1]) as package:
    source_names = {"LICENSE.txt": "LICENSE", "readme.md": "README.md", "changelog.md": "CHANGELOG.md"}
    files = [name for name in package.namelist()
             if name.startswith("extension/") and not name.endswith("/")]
    for required in ("package.json", manifest["main"].removeprefix("./"), "dist/mcp-bridge.cjs"):
        if "extension/" + required not in files:
            sys.exit(f"VSIX 缺少 {required}")
    for name in files:
        relative = name[len("extension/"):]
        path = root / (source_names.get(relative, relative) if len(sys.argv) == 2 else relative)
        actual, expected = path.read_bytes(), package.read(name)
        if relative == "package.json":
            actual, expected = json.loads(actual), json.loads(expected)
            actual.pop("__metadata", None)
        if actual != expected:
            sys.exit(f"文件与 VSIX 不一致，检查 {path}")
    print(f"已校验 {root} 中的 {len(files)} 个文件")
PY
}

verify
"$cli" --extensions-dir "$extensions" --install-extension "$vsix" --force
verify "$extensions"
node -e 'const {syncBridge,bridgeRoot}=require("./scripts/sync-mcp.cjs"); const {version}=require("./package.json"); syncBridge(process.cwd(),version).then(()=>console.log(`已同步并校验 MCP ${version}: ${bridgeRoot()}/bridge.cjs，已有客户端请重连`))'
echo "安装成功。请在方便时执行 Developer: Reload Window。"
