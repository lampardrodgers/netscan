#!/bin/bash
# 由 Xcode 在打包时调用：把三维画面（网页版的 index.html、src/ 和用到的 three.js）复制进 App
set -euo pipefail
ROOT="$SRCROOT/.."
OUT="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH/web"
THREE="node_modules/three"
if [[ ! -d "$ROOT/$THREE" ]]; then
  echo "error: 找不到 three.js，请先在项目根目录运行 npm install"
  exit 1
fi
rm -rf "$OUT"
mkdir -p "$OUT/src" "$OUT/$THREE/build" "$OUT/$THREE/examples/jsm"
cp "$ROOT/index.html" "$OUT/"
cp "$ROOT"/src/{main,data,source,native,live,sim,air,link}.js "$ROOT/src/styles.css" "$OUT/src/"
cp "$ROOT/$THREE/LICENSE" "$OUT/$THREE/"
cp "$ROOT/$THREE"/build/three.{module,core}.js "$OUT/$THREE/build/"
for f in controls/OrbitControls postprocessing/{EffectComposer,RenderPass,UnrealBloomPass,OutputPass,ShaderPass,MaskPass,Pass} shaders/{CopyShader,LuminosityHighPassShader,OutputShader}; do
  mkdir -p "$OUT/$THREE/examples/jsm/$(dirname "$f")"
  cp "$ROOT/$THREE/examples/jsm/$f.js" "$OUT/$THREE/examples/jsm/$f.js"
done
