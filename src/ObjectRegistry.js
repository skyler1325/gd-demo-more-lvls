// object type tags used by the registry and GameLevel collision/spawn logic
const objectTypeDeco = "deco";
const objectTypePortal = "portal";
const objectTypePad = "pad";
const objectTypeRing = "ring";
const objectTypeTrigger = "trigger";
const objectTypeSpeed = "speed";
const objectTypeFlyMode = "fly";
const objectTypeCubeMode = "cube";

const objectJumpVelocities = {
  35: 30,
  36: 22.360064,
  67: 25,
  84: 17,
  140: 34,
  141: 28
};

// object registry data: assets/data/objects.json (loaded in BootScene, see initobjectsFromJson)
let gjObjectById = {};
function initobjectsFromJson(pack) {
  gjObjectById = {};
  if (!pack || typeof pack.objects !== "object") {
    return;
  }
  const raw = pack.objects;
  for (const key of Object.keys(raw)) {
    gjObjectById[+key] = raw[key];
  }
  for (const key of Object.keys(objectJumpVelocities)) {
    if (gjObjectById[key]) {
      gjObjectById[key].jumpVelocity = objectJumpVelocities[key];
    }
  }
  const glowIds = pack.glowObjectIds || [];
  for (let gi = 0; gi < glowIds.length; gi++) {
    const oid = glowIds[gi];
    if (gjObjectById[oid]) {
      gjObjectById[oid].glow = true;
    }
  }
}
function getGjObjectById(objectId) {
  return gjObjectById[objectId] || null;
}
