// Azgaar saves store state IDs in packed-cell order. Rebuild the packed graph
// from the saved grid as Azgaar does, even when the SVG's politics layer is empty.
const nextEdge = edge => edge % 3 === 2 ? edge - 2 : edge + 1;
const triangle = edge => Math.floor(edge / 3);
const roundPoint = value => Math.round(value * 10) / 10;
const isPoint = point => Array.isArray(point) && point.length >= 2 &&
  Number.isFinite(point[0]) && Number.isFinite(point[1]);

export async function decodeMap(file) {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const gzip = bytes[0] === 0x1f && bytes[1] === 0x8b;
  const content = gzip
    ? await new Response(new Blob([buffer]).stream().pipeThrough(new DecompressionStream("gzip"))).text()
    : new TextDecoder().decode(buffer);
  if (content.slice(0, 24).includes("|")) return content;
  try {
    return decodeURIComponent(atob(content));
  } catch {
    throw new Error("Choose an Azgaar save made with Save to Machine (.map or .map.gz).");
  }
}

function splitRecords(content) {
  // Legacy saves may contain line breaks inside the serialized SVG record.
  const svg = /(^|\r?\n)(<svg\b[\s\S]*?<\/svg>)(?=\r?\n\{)/i.exec(content);
  if (svg) {
    const start = svg.index + svg[1].length;
    const end = start + svg[2].length;
    content = content.slice(0, start) + svg[2].replace(/\r?\n/g, " ") + content.slice(end);
  }
  return content.split(/\r?\n/);
}

function visitCell(mesh, start, visit) {
  let edge = start;
  do {
    visit(edge);
    edge = mesh.halfedges[nextEdge(edge)];
  } while (edge !== -1 && edge !== start);
}

function forEachCell(mesh, count, visit) {
  const visited = new Uint8Array(count);
  for (let edge = 0; edge < mesh.triangles.length; edge++) {
    const cell = mesh.triangles[nextEdge(edge)];
    if (cell >= count || visited[cell]) continue;
    visited[cell] = 1;
    visit(cell, edge);
  }
}

function packPoints(grid, heights, types, features, settings) {
  const { points, boundary, spacing } = grid;
  const mesh = window.Delaunator.from(points.concat(boundary));
  const neighbors = new Array(points.length);
  forEachCell(mesh, points.length, (cell, start) => {
    if (types[cell] !== 1 && types[cell] !== -1) return;
    const adjacent = [];
    visitCell(mesh, start, edge => adjacent.push(mesh.triangles[edge]));
    if (adjacent.every(id => id < points.length)) neighbors[cell] = adjacent;
  });

  const sampling = settings?.sampling;
  const hex = Math.sqrt(2 / Math.sqrt(3));
  const triangleSpacing = Math.sqrt(4 / Math.sqrt(3)) / Math.sqrt(3);
  const step = sampling === "hexPointy" || sampling === "hexFlat" ? hex :
    sampling === "triangle" ? triangleSpacing : 1;
  const minDistance = (spacing * step * (1 + (0.9 - (settings?.jitter ?? 0.9)))) ** 2;
  const packed = [];
  const land = [];
  for (let i = 0; i < points.length; i++) {
    const type = types[i];
    const height = heights[i];
    if (height < 20 && type !== -1 && type !== -2) continue;
    if (type === -2 && (i % 4 === 0 || grid.features?.[features[i]]?.type === "lake")) continue;
    const [x, y] = points[i];
    packed.push([x, y]);
    land.push(height >= 20);
    for (const id of neighbors[i] ?? []) {
      if (i > id || type !== types[id]) continue;
      const [otherX, otherY] = points[id];
      if ((otherX - x) ** 2 + (otherY - y) ** 2 < minDistance) continue;
      packed.push([roundPoint((x + otherX) / 2), roundPoint((y + otherY) / 2)]);
      land.push(height >= 20);
    }
  }
  return { packed, land };
}

function circumcenters(mesh, points) {
  const centers = [];
  for (let i = 0; i < mesh.triangles.length; i += 3) {
    const [ax, ay] = points[mesh.triangles[i]];
    const [bx, by] = points[mesh.triangles[i + 1]];
    const [cx, cy] = points[mesh.triangles[i + 2]];
    const ad = ax * ax + ay * ay;
    const bd = bx * bx + by * by;
    const cd = cx * cx + cy * cy;
    const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    centers.push([
      (ad * (by - cy) + bd * (cy - ay) + cd * (ay - by)) / d,
      (ad * (cx - bx) + bd * (ax - cx) + cd * (bx - ax)) / d
    ]);
  }
  return centers;
}

function restoreVertices(centers, edits) {
  for (const [id, [from, to]] of Object.entries(edits ?? {})) {
    if (!isPoint(from) || !isPoint(to)) continue;
    const matches = point => point && Math.hypot(point[0] - from[0], point[1] - from[1]) < 0.001;
    const index = matches(centers[id]) ? Number(id) : centers.findIndex(matches);
    if (index >= 0) centers[index] = to;
  }
}

function mapBounds(coords) {
  if (!coords || ![coords.lonW, coords.lonT, coords.latN, coords.latT].every(Number.isFinite) ||
    coords.lonT <= 0 || coords.latT <= 0) {
    return { lon: 0, lat: 0, lonSpan: 360, latSpan: 180, saved: false };
  }
  const lonSpan = Math.min(coords.lonT, 360);
  const latSpan = Math.min(coords.latT, 180);
  const lat = Math.min(90 - latSpan / 2, Math.max(latSpan / 2 - 90, coords.latN - latSpan / 2));
  const lon = ((coords.lonW + lonSpan / 2 + 180) % 360 + 360) % 360 - 180;
  return { lon, lat, lonSpan, latSpan, saved: true };
}

function labelText(value) {
  return typeof value === "string" ? value.split("|").map(line => line.trim()).filter(Boolean).join(" ") : "";
}

function readLabel(entity, kind, anchor, fallback) {
  const style = entity.label;
  const points = style?.pathPoints;
  const point = points?.[Math.floor(points.length / 2)] ?? anchor;
  const name = labelText(style?.text ?? fallback);
  if (!name || !isPoint(point) || style?.hidden) return null;
  return { name, kind, point: [point[0] + (Number(style?.dx) || 0), point[1] + (Number(style?.dy) || 0)] };
}

function midpoint(points) {
  return points?.[Math.floor(points.length / 2)];
}

function legacyAnnotations(svg) {
  if (!svg?.startsWith("<svg")) return [];
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const labels = [];
  for (const text of doc.querySelectorAll("#labels text")) {
    if (!/^label\d+$/.test(text.id) && !text.closest("#addedLabels")) continue;
    const path = text.querySelector("textPath");
    const href = path?.getAttribute("href") ?? path?.getAttributeNS("http://www.w3.org/1999/xlink", "href");
    const geometry = href?.startsWith("#") ? doc.getElementById(href.slice(1)) : null;
    let point;
    if (geometry?.localName === "path" && typeof geometry.getTotalLength === "function") {
      const middle = geometry.getPointAtLength(geometry.getTotalLength() / 2);
      point = [middle.x, middle.y];
    } else if (text.hasAttribute("x") && text.hasAttribute("y")) {
      point = [parseFloat(text.getAttribute("x")), parseFloat(text.getAttribute("y"))];
    }
    const label = readLabel({}, "custom", point, Array.from(path?.children ?? []).map(child => child.textContent).join(" ") || text.textContent);
    if (label) labels.push(label);
  }
  return labels;
}

export function parseMap(content) {
  const records = splitRecords(content);
  const [version, , , , w, h] = records[0].split("|");
  const width = Number(w);
  const height = Number(h);
  if (!/^\d+\.\d+(?:\.\d+)?/.test(version) || !(width > 0) || !(height > 0) || records.length < 26) {
    throw new Error("This file doesn't look like an Azgaar .map save.");
  }
  const read = index => records[index] ? JSON.parse(records[index]) : undefined;
  const numbers = index => records[index].split(",").map(Number);
  const settings = records[1].startsWith("{") ? read(1) : undefined;
  const legacySettings = records[1].split("|");
  const units = settings?.units ?? {
    distance: { unit: legacySettings[0], scale: Number(legacySettings[1]) },
    area: { unit: legacySettings[2] || "square" }
  };
  const bounds = mapBounds(settings?.geography?.coordinates ?? read(2));
  const ownership = numbers(25);
  const provinceOwnership = records[27] ? numbers(27) : [];
  const states = new Map(read(14).filter(state => state?.i > 0 && !state.removed).map(state => [state.i, state]));
  const provinceData = (read(30) ?? []).filter(province => province?.i > 0 && !province.removed);
  const provinces = new Map(provinceData.map(province => {
    const parent = states.get(province.state);
    return [province.i, {
      id: province.i, name: province.fullName || province.name || `Province ${province.i}`,
      parent: parent?.fullName || parent?.name, color: province.color || parent?.color,
      area: province.area, polygons: []
    }];
  }));
  const grid = read(6);
  const { packed, land } = packPoints(grid, numbers(7), numbers(10), numbers(9), settings?.graph);
  if (packed.length !== ownership.length) {
    throw new Error("This save's cell layout couldn't be reconstructed. Try opening it in a current Azgaar release and saving a fresh copy.");
  }

  const points = packed.concat(grid.boundary);
  const mesh = window.Delaunator.from(points);
  const centers = circumcenters(mesh, points);
  restoreVertices(centers, read(51)?.pack?.vertices?.p);

  const owners = ownership.map((id, i) => land[i] && states.has(id) ? id : 0);
  const outlines = [];
  const landPolygons = [];
  const shorelines = [];
  const territories = new Map();
  forEachCell(mesh, packed.length, (cell, start) => {
    if (!land[cell]) return;
    const id = owners[cell];
    const polygon = [];
    visitCell(mesh, start, edge => {
      const vertex = centers[triangle(edge)];
      polygon.push(vertex);
      const opposite = mesh.halfedges[edge];
      if (opposite < 0) return;
      const neighbor = mesh.triangles[edge];
      const next = centers[triangle(opposite)];
      if (!isPoint(vertex) || !isPoint(next)) return;
      if (id && (owners[neighbor] || 0) < id) outlines.push([vertex, next]);
      if (neighbor < packed.length && !land[neighbor]) shorelines.push([vertex, next]);
    });
    if (polygon.length < 3 || !polygon.every(isPoint)) return;
    landPolygons.push(polygon);
    provinces.get(provinceOwnership[cell])?.polygons.push(polygon);
    if (!id) return;
    if (!territories.has(id)) {
      const state = states.get(id);
      territories.set(id, {
        id, name: state.fullName || state.name || `Nation ${id}`, color: state.color,
        area: state.area, polygons: [], anchor: packed[cell]
      });
    }
    territories.get(id).polygons.push(polygon);
  });

  const labels = [];
  for (const territory of territories.values()) {
    const state = states.get(territory.id);
    const anchor = state.pole || packed[state.center] || territory.anchor;
    territory.anchor = anchor;
    const mode = settings?.labels?.groups?.find(group => group.name === (state.label?.group || "state"))?.mode;
    const label = readLabel(state, "nation", anchor, mode === "short" ? state.name : territory.name);
    if (label) labels.push({ ...label, id: state.i, priority: territory.polygons.length });
  }
  for (const burg of read(15) ?? []) {
    if (!burg?.i || burg.removed) continue;
    const label = readLabel(burg, burg.capital ? "capital" : "settlement", [burg.x, burg.y], burg.name);
    if (label) labels.push({ ...label, priority: burg.population || 0 });
  }
  if (records[47]) {
    for (const entity of read(47)) {
      const label = readLabel(entity, "custom", [entity.x, entity.y], "");
      if (label) labels.push(label);
    }
  } else {
    labels.push(...legacyAnnotations(records[5]));
  }
  for (const province of provinceData) {
    const label = readLabel(province, "detail", province.pole || packed[province.center], province.name);
    if (label) labels.push(label);
  }
  for (const river of read(32) ?? []) {
    if (!river?.name) continue;
    const cell = midpoint(river.cells?.filter(id => id >= 0));
    const label = readLabel(river, "detail", packed[cell], [river.name, river.type].filter(Boolean).join(" "));
    if (label) labels.push(label);
  }
  for (const route of read(37) ?? []) {
    if (!route?.name) continue;
    const label = readLabel(route, "detail", midpoint(route.points), route.name);
    if (label) labels.push(label);
  }
  return {
    version, name: settings?.lore?.name || legacySettings[20],
    width, height, bounds, units, territories: [...territories.values()], outlines, labels,
    provinces: [...provinces.values()].filter(province => province.polygons.length),
    landPolygons, shorelines
  };
}
