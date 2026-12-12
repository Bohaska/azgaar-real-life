export function exampleMap() {
  const shapes = [
    ["Boreal League", "#bfa36b", [342, 123], [
      [194, 137], [231, 86], [289, 52], [336, 69], [373, 46], [442, 56],
      [478, 104], [446, 144], [465, 186], [409, 207], [359, 169], [290, 193],
      [249, 161], [211, 163]
    ]],
    ["Aster Marches", "#71b1a1", [350, 257], [
      [211, 163], [249, 161], [290, 193], [359, 169], [409, 207], [465, 186],
      [471, 230], [496, 257], [460, 295], [406, 274], [390, 330], [328, 347],
      [266, 312], [252, 264], [211, 232], [189, 192]
    ]],
    ["Meridian Court", "#b67f75", [599, 255], [
      [465, 186], [513, 163], [552, 187], [620, 153], [674, 171], [699, 147],
      [740, 181], [707, 229], [716, 261], [670, 280], [651, 339], [588, 355],
      [548, 318], [511, 331], [460, 295], [496, 257], [471, 230]
    ]],
    ["Saffron Coast", "#d5b477", [495, 387], [
      [266, 312], [328, 347], [390, 330], [406, 274], [460, 295], [511, 331],
      [548, 318], [588, 355], [651, 339], [672, 370], [646, 415], [606, 429],
      [575, 473], [521, 459], [494, 419], [436, 434], [377, 407], [330, 402]
    ]],
    ["Isles of Vesper", "#8d9fb8", [779, 392], [
      [752, 337], [791, 318], [826, 354], [808, 388], [834, 424], [790, 454],
      [754, 440], [736, 402], [756, 371]
    ]]
  ];
  const territories = shapes.map(([name, color, anchor, polygon], index) =>
    ({ name, color, anchor, polygons: [polygon], id: index + 1 })
  );
  const boreal = territories[0];
  const [borealBorder] = boreal.polygons;
  const provinces = [
    { id: 1, name: "Northwatch County", color: "#d1af6b", parent: boreal.name,
      polygons: [borealBorder.slice(3, 11)] },
    { id: 2, name: "Rimewood County", color: "#a8854e", parent: boreal.name,
      polygons: [[...borealBorder.slice(10), ...borealBorder.slice(0, 4)]] }
  ];
  const outlines = territories.flatMap(({ polygons: [ring] }) =>
    ring.map((point, i) => [point, ring[(i + 1) % ring.length]])
  );
  const landPolygons = [
    ...shapes.map(([, , , polygon]) => polygon),
    [[716, 261], [707, 229], [740, 181], [766, 174], [799, 185], [825, 209], [803, 249], [761, 270]],
    [[79, 275], [134, 261], [169, 298], [182, 350], [150, 396], [100, 417], [68, 382], [48, 329]],
    [[91, 317], [79, 346], [110, 376], [138, 347], [127, 307]]
  ];
  const coast = new Map();
  for (const ring of landPolygons) {
    for (let i = 0; i < ring.length; i++) {
      const start = ring[i];
      const end = ring[(i + 1) % ring.length];
      const key = [String(start), String(end)].sort().join("|");
      if (coast.has(key)) coast.delete(key);
      else coast.set(key, [start, end]);
    }
  }
  const labels = territories.map(({ id, name, anchor }) => ({ id, name, point: anchor, kind: "nation" }));
  labels.push(
    { name: "Windward Sea", point: [744, 503], kind: "custom" },
    { name: "Asterhold", point: [314, 223], kind: "capital" },
    { name: "Meridian", point: [640, 217], kind: "capital" },
    { name: "Ward Harbor", point: [561, 426], kind: "settlement" }
  );
  return {
    name: "The Meridian Atlas",
    width: 1000,
    height: 600,
    units: { distance: { unit: "km", scale: 7 }, area: { unit: "square" } },
    bounds: { lon: -10, lat: 30, lonSpan: 100, latSpan: 66, saved: true },
    territories, provinces, outlines, labels, landPolygons, shorelines: [...coast.values()]
  };
}
