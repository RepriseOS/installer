// iOpenPod device_registry/data/catalog.py and ipod_images at 33ccaa15.
// Silver artwork is shared, but the black faceplate changed after 6G.
const finishes: Record<string, "silver" | "black" | "charcoal"> = {
  B029: "silver",
  B145: "silver",
  B562: "silver",
  C293: "silver",
  B147: "black",
  B150: "black",
  B565: "charcoal",
  C297: "charcoal",
};

export function classicFinish(model?: string | null) {
  const code = model
    ?.trim()
    .toUpperCase()
    .match(/^[MPX]([BC]\d{3})/)?.[1];
  return code ? (finishes[code] ?? null) : null;
}
