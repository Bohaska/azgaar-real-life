import { geoArea } from "./vendor/d3-geo.js";

export const earthRadius = 6371.0088;
const radians = Math.PI / 180;
const degrees = 1 / radians;

const distanceUnits = new Map(Object.entries({
  km: 1, mi: 1.609344, lg: 4.828032, vr: 1.0668, nmi: 1.852, nlg: 5.556,
  m: 0.001, ft: 0.0003048, yd: 0.0009144
}));
const areaUnits = new Map(Object.entries({
  km2: 1, mi2: 1.609344 ** 2, ha: 0.01, acre: 0.0040468564224,
  acres: 0.0040468564224, m2: 1e-6, ft2: 0.0003048 ** 2
}));

export function areaConversion(units) {
  const scale = Number(units?.distance?.scale);
  if (!(scale > 0) || !Number.isFinite(scale)) return null;
  const areaUnit = units?.area?.unit?.trim().toLowerCase() || "square";
  const distanceUnit = units?.distance?.unit?.trim().toLowerCase();
  const unit = areaUnit === "square" ? `${distanceUnit}²` : units.area.unit;
  const squareKm = areaUnit === "square" ? distanceUnits.get(distanceUnit) ** 2 :
    areaUnits.get(areaUnit.replace(/\^?2|²/g, "2"));
  return { unit, native: scale ** 2, squareKm: scale ** 2 * squareKm };
}

function ringArea(ring) {
  let twiceArea = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    twiceArea += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return twiceArea / 2;
}

function clipCell(polygon, width, height) {
  const limits = [[0, 0, 1], [0, width, -1], [1, 0, 1], [1, height, -1]];
  for (const [axis, limit, side] of limits) {
    const clipped = [];
    const other = 1 - axis;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const start = polygon[j];
      const end = polygon[i];
      const startInside = side * (start[axis] - limit) >= 0;
      const endInside = side * (end[axis] - limit) >= 0;
      if (startInside !== endInside) {
        const intersection = [];
        intersection[axis] = limit;
        intersection[other] = start[other] + (end[other] - start[other]) *
          ((limit - start[axis]) / (end[axis] - start[axis]));
        clipped.push(intersection);
      }
      if (endInside) clipped.push(end);
    }
    polygon = clipped;
  }
  return polygon;
}

export function territoryOutline(territory, map) {
  // Cancel shared cell edges, leaving coastlines, enclaves and national borders.
  const border = new Map();
  for (const polygon of territory.polygons) {
    const clipped = clipCell(polygon, map.width, map.height);
    const area = ringArea(clipped);
    if (clipped.length < 3 || Math.abs(area) < 1e-8) continue;
    if (area < 0) clipped.reverse();
    const keys = clipped.map(point => point.map(value => value.toFixed(5)).join(","));
    for (let i = 0, j = clipped.length - 1; i < clipped.length; j = i++) {
      if (keys[j] === keys[i]) continue;
      if (!border.delete(`${keys[i]}/${keys[j]}`)) {
        border.set(`${keys[j]}/${keys[i]}`, { from: keys[j], to: keys[i], point: clipped[j] });
      }
    }
  }

  const outgoing = new Map();
  for (const edge of border.values()) {
    if (!outgoing.has(edge.from)) outgoing.set(edge.from, []);
    outgoing.get(edge.from).push(edge);
  }

  const rings = [];
  for (const [start, edges] of outgoing) {
    while (edges.length) {
      const ring = [];
      let node = start;
      do {
        const edge = outgoing.get(node)?.pop();
        if (!edge) break;
        ring.push(edge.point);
        node = edge.to;
      } while (node !== start);
      if (node === start && ring.length >= 3) rings.push(ring);
    }
  }
  const rawArea = rings.reduce((area, ring) => area + ringArea(ring), 0);
  if (!(rawArea > 0)) throw new Error("This region has no land outline to compare.");
  return { rings, rawArea };
}

function toLonLat([x, y, z]) {
  return [Math.atan2(y, x) * degrees, Math.atan2(z, Math.hypot(x, y)) * degrees];
}

export function placeShape(rings, longitude, latitude, rotation = 0) {
  const lon = longitude * radians;
  const lat = latitude * radians;
  const cosLon = Math.cos(lon);
  const sinLon = Math.sin(lon);
  const cosLat = Math.cos(lat);
  const sinLat = Math.sin(lat);
  const cosRotation = Math.cos(rotation * radians);
  const sinRotation = Math.sin(rotation * radians);
  const coordinates = rings.map(ring => ring.map(([forward, east, north]) => {
    // Rotate about the country's radial axis before placing it on Earth.
    const rotatedEast = east * cosRotation + north * sinRotation;
    const rotatedNorth = north * cosRotation - east * sinRotation;
    const equatorial = forward * cosLat - rotatedNorth * sinLat;
    return toLonLat([
      equatorial * cosLon - rotatedEast * sinLon,
      equatorial * sinLon + rotatedEast * cosLon,
      forward * sinLat + rotatedNorth * cosLat
    ]);
  }));
  return { type: "Polygon", coordinates };
}

export function fitShape(outline, areaKm2) {
  const target = areaKm2 / earthRadius ** 2;
  if (!(target > 0 && target < 4 * Math.PI)) throw new Error("Enter a land area smaller than Earth's surface.");
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const ring of outline.rings) {
    for (const [x, y] of ring) {
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  const centerX = (left + right) / 2;
  const centerY = (top + bottom) / 2;
  let scale = Math.sqrt(target / outline.rawArea);
  const fits = outline.rings.every(ring => ring.every(([x, y]) =>
    Math.hypot(x - centerX, y - centerY) * scale < 2
  ));
  if (!fits) throw new Error("This outline is too wide to fit on Earth at that area.");
  const sampled = outline.rings.map(ring => {
    const points = [];
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x, y] = ring[j];
      const dx = ring[i][0] - x;
      const dy = ring[i][1] - y;
      const count = Math.max(1, Math.ceil(Math.hypot(dx, dy) * scale * earthRadius / 75));
      for (let k = 0; k < count; k++) {
        points.push([x + dx * k / count - centerX, centerY - (y + dy * k / count)]);
      }
    }
    points.push(points[0]);
    return points;
  });

  // Convert the flat outline with inverse Lambert azimuthal equal-area.
  // Fit the resulting spherical polygon to the saved area before rotating it.
  for (let attempt = 0; attempt < 5; attempt++) {
    const rings = sampled.map(ring => ring.map(([x, y]) => {
      const east = x * scale;
      const north = y * scale;
      const radius2 = east ** 2 + north ** 2;
      if (radius2 >= 4) throw new Error("This outline is too wide to fit on Earth at that area.");
      const factor = Math.sqrt(1 - radius2 / 4);
      return [1 - radius2 / 2, east * factor, north * factor];
    }));
    const area = geoArea(placeShape(rings, 0, 0));
    if (Math.abs(area / target - 1) < 0.0001) return rings;
    scale *= Math.sqrt(target / area);
  }
  throw new Error("This outline couldn't be fitted to the requested land area.");
}
