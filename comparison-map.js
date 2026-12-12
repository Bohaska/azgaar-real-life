import { geoMercator, geoPath } from "./vendor/d3-geo.js";
import { wrapLongitude } from "./globe.js";
import { earthRadius, placeShape } from "./country-shape.js";

const radians = Math.PI / 180;
const mercatorY = latitude => Math.asinh(Math.tan(latitude * radians));
const toLatitude = y => Math.atan(Math.sinh(y)) / radians;
const graticule = {
  type: "MultiLineString",
  coordinates: [
    ...Array.from({ length: 12 }, (_, i) => [[i * 30 - 180, -85], [i * 30 - 180, 85]]),
    ...Array.from({ length: 5 }, (_, i) =>
      Array.from({ length: 73 }, (_, j) => [j * 5 - 180, i * 30 - 60])
    )
  ]
};

export class ComparisonMap {
  constructor(basemap, overlay, onSelect, onDraw) {
    this.basemap = basemap;
    this.overlay = overlay;
    this.background = basemap.getContext("2d");
    this.ink = overlay.getContext("2d");
    this.onSelect = onSelect;
    this.onDraw = onDraw;
    this.center = { lon: 10, y: mercatorY(18) };
    this.zoom = 1.65;
    this.shapes = [];
    this.hits = [];
    this.projection = geoMercator();
    this.drawPath = geoPath(this.projection);
    this.earthPath = geoPath(this.projection, this.background);
    new ResizeObserver(() => this.resize()).observe(basemap);
    this.bindControls();
  }

  async loadEarth() {
    const response = await fetch(new URL("./assets/countries.json", import.meta.url));
    if (!response.ok) throw new Error("The Earth boundaries couldn't be loaded.");
    this.features = await response.json();
    this.requestDraw(true);
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.basemap;
    if (!width || !height) return;
    this.width = width;
    this.height = height;
    this.ratio = Math.min(window.devicePixelRatio || 1, 2);
    for (const canvas of [this.basemap, this.overlay]) {
      canvas.width = Math.round(width * this.ratio);
      canvas.height = Math.round(height * this.ratio);
    }
    this.setCamera(this.center.lon, this.center.y);
  }

  get scale() {
    return Math.max(this.width, this.height) / (2 * Math.PI) * this.zoom;
  }

  setCamera(lon, y, zoom = this.zoom) {
    this.zoom = Math.max(1, Math.min(80, zoom));
    const limit = Math.PI - this.height / (2 * this.scale);
    this.center = { lon: wrapLongitude(lon), y: Math.max(-limit, Math.min(limit, y)) };
    this.requestDraw(true);
  }

  zoomAt(factor, x = this.width / 2, y = this.height / 2) {
    const previousScale = this.scale;
    const zoom = Math.max(1, Math.min(80, this.zoom * factor));
    const scale = previousScale * zoom / this.zoom;
    const adjustment = 1 / previousScale - 1 / scale;
    this.setCamera(this.center.lon + (x - this.width / 2) * adjustment / radians,
      this.center.y - (y - this.height / 2) * adjustment, zoom);
  }

  resetView() {
    this.setCamera(10, mercatorY(18), 1.65);
  }

  place(shape) {
    const offsets = [0, 1, -1, 0.5, -0.5];
    const offset = Math.min(this.width * 0.24, 140) * offsets[this.shapes.length % offsets.length];
    shape.lon = wrapLongitude(this.center.lon + offset / (this.scale * radians));
    shape.lat = toLatitude(this.center.y);
    shape.rotation = 0;
    this.shapes.push(shape);
    this.select(shape);
  }

  remove(shape) {
    this.shapes = this.shapes.filter(item => item !== shape);
    if (this.selected === shape) this.select(this.shapes.at(-1));
    this.requestDraw();
  }

  clear() {
    this.shapes = [];
    this.select(null);
  }

  select(shape) {
    this.selected = shape;
    this.onSelect(shape);
    this.requestDraw();
  }

  focus(shape) {
    this.select(shape);
    this.setCamera(shape.lon, mercatorY(shape.lat));
  }

  rotateSelected(angle) {
    if (!this.selected) return;
    this.selected.rotation = angle;
    this.requestDraw();
  }

  requestDraw(background = false) {
    this.redrawEarth ||= background;
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      if (!this.width || !this.basemap.clientWidth) return;
      if (this.redrawEarth) {
        this.projection.scale(this.scale).translate([this.width / 2, this.height / 2])
          .rotate([-this.center.lon, 0]).center([0, toLatitude(this.center.y)])
          .clipExtent([[0, 0], [this.width, this.height]]);
        this.drawEarth();
        this.redrawEarth = false;
      }
      this.drawShapes();
      this.onDraw();
    });
  }

  drawEarth() {
    const { background: ink, width, height, earthPath } = this;
    ink.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    ink.fillStyle = "#142b38";
    ink.fillRect(0, 0, width, height);
    ink.lineJoin = "round";
    for (const feature of this.features ?? []) {
      ink.beginPath();
      earthPath(feature);
      ink.fillStyle = "#465956";
      ink.fill();
      ink.strokeStyle = "#202f33";
      ink.lineWidth = 0.8;
      ink.stroke();
    }
    ink.beginPath();
    earthPath(graticule);
    ink.strokeStyle = "#8bb3bb32";
    ink.lineWidth = 1;
    ink.stroke();

    const boxes = [];
    ink.textAlign = "center";
    ink.textBaseline = "middle";
    ink.font = "500 11px system-ui";
    ink.fillStyle = "#ced8d0";
    ink.strokeStyle = "#344442";
    ink.lineWidth = 2.5;
    for (const { properties: { label, name, rank } } of this.features ?? []) {
      if (rank > (this.zoom < 2 ? 3 : this.zoom < 4 ? 5 : 9)) continue;
      const [x, y] = this.projection(label);
      const half = ink.measureText(name).width / 2 + 5;
      if (x - half < 0 || x + half > width || y < 20 || y > height - 20) continue;
      if (boxes.some(box => x + half > box.left && x - half < box.right && Math.abs(y - box.y) < 15)) continue;
      boxes.push({ left: x - half, right: x + half, y });
      ink.strokeText(name, x, y);
      ink.fillText(name, x, y);
    }
  }

  drawShapes() {
    const { ink, width, height } = this;
    ink.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    ink.clearRect(0, 0, width, height);
    this.hits = [];
    const drawOrder = this.shapes.filter(shape => shape !== this.selected);
    if (this.selected) drawOrder.push(this.selected);
    for (const shape of drawOrder) {
      const geometry = placeShape(shape.rings, shape.lon, shape.lat, shape.rotation);
      const path = new Path2D(this.drawPath(geometry) ?? "");
      const outline = new Path2D(this.drawPath({ type: "MultiLineString", coordinates: geometry.coordinates }) ?? "");
      const selected = shape === this.selected;
      const [x, y] = this.projection([shape.lon, shape.lat]);
      ink.fillStyle = "#e6c889";
      if (typeof shape.color === "string") ink.fillStyle = shape.color;
      ink.globalAlpha = selected ? 0.66 : 0.49;
      ink.fill(path);
      ink.globalAlpha = 1;
      ink.strokeStyle = selected ? "#ffe4a5" : "#edf1e1";
      ink.lineWidth = selected ? 1.8 : 1.15;
      ink.lineJoin = "round";
      ink.stroke(outline);
      if (this.drawPath.area(geometry) < 45 && x > 0 && x < width && y > 0 && y < height) {
        ink.beginPath();
        ink.arc(x, y, 4.5, 0, 2 * Math.PI);
        ink.stroke();
      }
      ink.font = "600 12px system-ui";
      ink.textAlign = "center";
      ink.textBaseline = "bottom";
      ink.lineWidth = 3;
      ink.strokeStyle = "#111e26";
      ink.fillStyle = "#f5ebd5";
      ink.strokeText(shape.name, x, y - 7, 180);
      ink.fillText(shape.name, x, y - 7, 180);
      this.hits.push({ shape, path, x, y });
    }
  }

  hitTest(x, y) {
    for (let i = this.hits.length - 1; i >= 0; i--) {
      const hit = this.hits[i];
      const atCenter = Math.hypot(x - hit.x, y - hit.y) <= 11;
      if (atCenter || this.ink.isPointInPath(hit.path, x * this.ratio, y * this.ratio)) return hit.shape;
    }
  }

  scaleBar() {
    const kmPerPixel = earthRadius * Math.cos(toLatitude(this.center.y) * radians) / this.scale;
    const target = kmPerPixel * 100;
    const unit = 10 ** Math.floor(Math.log10(target));
    const distance = [5, 2, 1].find(step => step * unit <= target) * unit;
    return { km: distance, pixels: distance / kmPerPixel };
  }

  bindControls() {
    const canvas = this.overlay;
    let drag;
    const position = event => {
      const rect = canvas.getBoundingClientRect();
      return [event.clientX - rect.left, event.clientY - rect.top];
    };
    canvas.addEventListener("pointerdown", event => {
      if (event.button !== 0 || drag) return;
      const [x, y] = position(event);
      const shape = this.hitTest(x, y);
      if (shape) this.select(shape);
      drag = {
        id: event.pointerId, x, y, shape, center: { ...this.center },
        lon: shape?.lon, lat: shape?.lat, origin: this.projection.invert([x, y])
      };
      canvas.setPointerCapture(event.pointerId);
      canvas.classList.add("dragging");
    });
    canvas.addEventListener("pointermove", event => {
      if (drag?.id !== event.pointerId) return;
      const [x, y] = position(event);
      if (drag.shape) {
        const [lon, lat] = this.projection.invert([x, y]);
        drag.shape.lon = wrapLongitude(drag.lon + wrapLongitude(lon - drag.origin[0]));
        drag.shape.lat = Math.max(-85, Math.min(85, drag.lat + lat - drag.origin[1]));
        this.requestDraw();
      } else {
        this.setCamera(drag.center.lon - (x - drag.x) / (this.scale * radians),
          drag.center.y + (y - drag.y) / this.scale);
      }
    });
    canvas.addEventListener("lostpointercapture", () => {
      drag = null;
      canvas.classList.remove("dragging");
    });
    canvas.addEventListener("wheel", event => {
      event.preventDefault();
      this.zoomAt(Math.exp(-event.deltaY * 0.002), ...position(event));
    }, { passive: false });
    canvas.addEventListener("keydown", event => {
      const offset = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
      if (offset) {
        const [x, y] = offset.map(value => value * 22);
        if (this.selected && !event.shiftKey) {
          this.selected.lon = wrapLongitude(this.selected.lon + x / (this.scale * radians));
          const latitude = toLatitude(mercatorY(this.selected.lat) + y / this.scale);
          this.selected.lat = Math.max(-85, Math.min(85, latitude));
          this.requestDraw();
        } else {
          this.setCamera(this.center.lon + x / (this.scale * radians), this.center.y + y / this.scale);
        }
      } else if (event.key === "+" || event.key === "=") this.zoomAt(1.3);
      else if (event.key === "-") this.zoomAt(1 / 1.3);
      else if (event.key === "Home") this.resetView();
      else return;
      event.preventDefault();
    });
  }
}
