function imagePathWithHdSuffix(path) {
  return path.replace(/\.(png|jpg|jpeg|webp)$/i, "-hd.$1");
}

function imagePathForSpriteQuality(ldPath) {
  if (spriteQuality !== "hd") {
    return ldPath;
  }
  return imagePathWithHdSuffix(ldPath);
}

function fontFntPathWithHdSuffix(path) {
  return path.replace(/\.fnt$/i, "-hd.fnt");
}
function fontFntPathForSpriteQuality(ldPath) {
  if (spriteQuality !== "hd") {
    return ldPath;
  }
  return fontFntPathWithHdSuffix(ldPath);
}

const QUAD_PATCH_TEXTURE_KEYS = new Set(["GJ_GameSheet", "game_bg_01", "sliderBar", "square04_001", "GJ_square02"]);

function installWebglSpriteQuadPatch(game) {
  if (!game || !game.renderer) {
    return;
  }
  if (game.renderer.type !== Phaser.WEBGL && game.renderer.type !== 2) {
    return;
  }
  const Pipelines = Phaser.Renderer && Phaser.Renderer.WebGL && Phaser.Renderer.WebGL.Pipelines;
  const MP = Pipelines && Pipelines.MultiPipeline;
  if (!MP || !MP.prototype || !MP.prototype.batchSprite || MP.prototype.__spriteQuadPatchInstalled) {
    return;
  }
  const orig = MP.prototype.batchSprite;
  MP.prototype.batchSprite = function (gameObject, camera, parentMatrix) {
    if (gameObject.isCropped) {
      return orig.call(this, gameObject, camera, parentMatrix);
    }
    const frame = gameObject.frame;
    if (!frame) {
      return orig.call(this, gameObject, camera, parentMatrix);
    }
    const lowResolutionLdPage = frame.source.resolution === 0.5;
    const texKey = frame.texture.key;
    if (!QUAD_PATCH_TEXTURE_KEYS.has(texKey)) {
      return orig.call(this, gameObject, camera, parentMatrix);
    }
    if (frame.rotated && !lowResolutionLdPage) {
      return orig.call(this, gameObject, camera, parentMatrix);
    }
    const cw = frame.cutWidth;
    const ch = frame.cutHeight;
    const fw = frame.width;
    const fh = frame.height;
    const needsResize = lowResolutionLdPage
      ? (cw < fw - 0.5 || ch < fh - 0.5)
      : (cw > fw + 0.5 || ch > fh + 0.5);
    if (!needsResize) {
      return orig.call(this, gameObject, camera, parentMatrix);
    }
    frame.cutWidth = fw;
    frame.cutHeight = fh;
    try {
      return orig.call(this, gameObject, camera, parentMatrix);
    } finally {
      frame.cutWidth = cw;
      frame.cutHeight = ch;
    }
  };
  MP.prototype.__spriteQuadPatchInstalled = true;
}

function applyTextureSizeFixes(scene) {
  const atlasKey = "GJ_GameSheet";
  if (scene.textures.exists(atlasKey)) {
    const atlasTex = scene.textures.get(atlasKey);
    const frameNames = atlasTex.getFrameNames();
    let webFallbackIndex = -1;
    const webFallbackPage = spriteQuality === "hd" ? "GJ_WebSheet-hd.png" : "GJ_WebSheet.png";
    for (let i = 0; i < frameNames.length; i++) {
      const frame = atlasTex.get(frameNames[i]);
      if (frame && frame.customData && frame.customData.atlasPage === webFallbackPage) {
        webFallbackIndex = frame.sourceIndex;
        break;
      }
    }
    for (let si = 0; si < atlasTex.source.length; si++) {
      const source = atlasTex.source[si];
      source.resolution = si === webFallbackIndex
        ? (spriteQuality === "hd" ? 2 : 1)
        : (spriteQuality === "hd" ? 1 : 0.5);
    }
    for (let i = 0; spriteQuality === "hd" && i < frameNames.length; i++) {
      const name = frameNames[i];
      if (name === "__BASE") {
        continue;
      }
      const frame = atlasTex.get(name);
      if (!frame || frame.trimmed || frame.sourceIndex !== webFallbackIndex) {
        continue;
      }
      const cd = frame.customData;
      if (!cd || !cd.sourceSize || !cd.spriteSourceSize) {
        continue;
      }
      const ss = cd.sourceSize;
      const sss = cd.spriteSourceSize;
      frame.setTrim(ss.w, ss.h, sss.x, sss.y, sss.w, sss.h);
    }
  }
  installWebglSpriteQuadPatch(scene.game);
  if (spriteQuality !== "hd") {
    return;
  }
  const hdStandalone = scene._hdStandaloneKeys;
  if (hdStandalone && hdStandalone.size) {
    hdStandalone.forEach(key => {
      if (!scene.textures.exists(key)) {
        return;
      }
      const tex = scene.textures.get(key);
      const s = tex.source[0];
      if (s) {
        s.resolution = 2;
      }
      const fr = tex.get();
      if (!fr || fr.trimmed) {
        return;
      }
      const cw = fr.cutWidth;
      const ch = fr.cutHeight;
      if (cw <= 0 || ch <= 0) {
        return;
      }
      fr.setTrim(cw / 2, ch / 2, 0, 0, cw / 2, ch / 2);
    });
  }
}
