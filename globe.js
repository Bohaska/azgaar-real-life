const radians = Math.PI / 180;

export function wrapLongitude(value) {
  return ((value + 180) % 360 + 360) % 360 - 180;
}

export function formatCoordinate(value, latitude, precision = 1) {
  const direction = latitude ? (value < 0 ? "S" : "N") : (value < 0 ? "W" : "E");
  return `${Math.abs(value).toFixed(precision)}° ${direction}`;
}

const vertexSource = `
  attribute vec2 position;
  varying vec2 screen;
  void main() {
    screen = position;
    gl_Position = vec4(position, 0.0, 1.0);
  }
`;

const fragmentSource = `
  precision highp float;
  varying vec2 screen;
  uniform vec2 extent;
  uniform vec2 center;
  uniform vec4 bounds;
  uniform vec2 terrainLayers;
  uniform float opacity;
  uniform float grid;
  uniform float radius;
  uniform sampler2D earth;
  uniform sampler2D nations;
  uniform sampler2D terrain;
  const float PI = 3.141592653589793;

  void main() {
    vec2 xy = screen * extent;
    float distanceToCenter = length(xy);
    if (distanceToCenter > 1.004) discard;
    float z = sqrt(max(0.0, 1.0 - dot(xy, xy)));
    float across = z * cos(center.y) - xy.y * sin(center.y);
    float north = xy.y * cos(center.y) + z * sin(center.y);
    vec2 location = vec2(
      mod(atan(xy.x, across) + center.x + PI, 2.0 * PI) - PI,
      asin(clamp(north, -1.0, 1.0))
    );
    vec2 uv = vec2(location.x / (2.0 * PI) + 0.5, 0.5 - location.y / PI);
    vec3 relief = texture2D(earth, uv).rgb;
    float water = smoothstep(0.028, 0.19, relief.b - relief.r);
    float luminance = dot(relief, vec3(0.25, 0.60, 0.15));
    vec3 landColor = mix(vec3(0.12, 0.21, 0.21), vec3(0.72, 0.72, 0.56), pow(luminance, 1.35));
    landColor = mix(landColor, vec3(0.68, 0.79, 0.76), smoothstep(0.84, 0.99, luminance) * 0.85);
    vec3 oceanColor = mix(vec3(0.055, 0.115, 0.152), vec3(0.15, 0.34, 0.39), smoothstep(0.55, 0.84, luminance));
    vec3 color = mix(landColor, oceanColor, water);

    float x = (mod(location.x - bounds.x + PI, 2.0 * PI) - PI) / bounds.z + 0.5;
    float y = (bounds.y - location.y) / bounds.w + 0.5;
    if (x >= 0.0 && x <= 1.0 && y >= 0.0 && y <= 1.0) {
      vec2 overlayUV = vec2(x, y);
      if (terrainLayers.x + terrainLayers.y > 0.0) {
        // Green encodes land coverage, red encodes the coastline stroke.
        vec2 mask = texture2D(terrain, overlayUV).rg;
        vec3 mappedLand = mix(color, vec3(0.74, 0.72, 0.53), 0.57 * terrainLayers.x);
        vec3 mappedWater = mix(color, vec3(0.09, 0.34, 0.44), 0.56 * terrainLayers.y);
        color = mix(mappedWater, mappedLand, mask.y);
        color = mix(color, vec3(0.79, 0.87, 0.78), 0.60 * mask.x);
      }
      if (opacity > 0.0) {
        vec4 territory = texture2D(nations, overlayUV);
        color = mix(color, territory.rgb, territory.a * opacity);
      }
    }

    vec2 gridPosition = abs(fract(location / (PI / 12.0) + 0.5) - 0.5);
    gridPosition.x *= max(0.02, cos(location.y));
    float gridWidth = min(0.045, 4.6 / (radius * max(0.27, z)));
    float graticule = 1.0 - smoothstep(gridWidth * 0.2, gridWidth, min(gridPosition.x, gridPosition.y));
    color = mix(color, vec3(0.64, 0.82, 0.80), grid * graticule * 0.19);

    float light = 0.82 + 0.24 * dot(vec3(xy, z), vec3(-0.40, 0.55, 0.72));
    float limb = pow(1.0 - z, 3.6);
    color = mix(color * light, vec3(0.28, 0.43, 0.49), limb * 0.62);
    float alpha = 1.0 - smoothstep(1.0 - 0.85 / radius, 1.0 + 0.35 / radius, distanceToCenter);
    gl_FragColor = vec4(color, alpha);
  }
`;

function makeProgram(gl) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  return program;
}

function polygonPath(polygons) {
  const path = new Path2D();
  for (const polygon of polygons) {
    path.moveTo(...polygon[0]);
    for (let i = 1; i < polygon.length; i++) path.lineTo(...polygon[i]);
    path.closePath();
  }
  return path;
}

function strokeSegments(ink, segments) {
  ink.beginPath();
  for (const [start, end] of segments) {
    ink.moveTo(...start);
    ink.lineTo(...end);
  }
  ink.stroke();
}

export class Globe {
  constructor(surface, labels, onChange) {
    this.surface = surface;
    this.canvas = labels;
    this.onChange = onChange;
    this.ink = labels.getContext("2d");
    this.center = { lon: -17, lat: 24 };
    this.zoom = 1;
    this.opacity = 0.73;
    this.layers = { land: true, water: true, nations: true, labels: true, settlements: false, grid: true };
    this.activeNation = null;

    const gl = surface.getContext("webgl", { premultipliedAlpha: false });
    if (!gl) throw new Error("The globe needs WebGL. Enable hardware acceleration or open this page in a browser with WebGL support.");
    this.gl = gl;
    const program = makeProgram(gl);
    gl.useProgram(program);
    this.uniforms = Object.fromEntries(
      ["extent", "center", "bounds", "terrainLayers", "opacity", "grid", "radius", "earth", "nations", "terrain"]
        .map(name => [name, gl.getUniformLocation(program, name)])
    );
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "position");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    this.textures = [this.createTexture(0), this.createTexture(1), this.createTexture(2)];
    gl.uniform1i(this.uniforms.earth, 0);
    gl.uniform1i(this.uniforms.nations, 1);
    gl.uniform1i(this.uniforms.terrain, 2);

    this.earthReady = this.loadEarth();
    new ResizeObserver(() => this.resize()).observe(surface);
    this.bindControls();
  }

  async loadEarth() {
    const image = new Image();
    image.src = new URL("./assets/earth.webp", import.meta.url);
    await image.decode();
    const maxSize = this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE);
    if (image.naturalWidth > maxSize) {
      const resized = document.createElement("canvas");
      resized.width = maxSize;
      resized.height = maxSize / 2;
      resized.getContext("2d").drawImage(image, 0, 0, resized.width, resized.height);
      this.upload(0, resized);
    } else {
      this.upload(0, image);
    }
    this.requestDraw();
  }

  createTexture(slot) {
    const gl = this.gl;
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + slot);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    return texture;
  }

  upload(slot, image) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + slot);
    gl.bindTexture(gl.TEXTURE_2D, this.textures[slot]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  }

  setMap(map) {
    this.map = map;
    this.activeNation = null;
    if (map) {
      const atlas = document.createElement("canvas");
      const size = Math.min(this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE), 4096);
      const scale = size / Math.max(map.width, map.height);
      atlas.width = Math.max(1, Math.round(map.width * scale));
      atlas.height = Math.max(1, Math.round(map.height * scale));
      const ink = atlas.getContext("2d");
      ink.scale(atlas.width / map.width, atlas.height / map.height);
      for (const territory of map.territories) {
        ink.fillStyle = "#c4945b";
        if (typeof territory.color === "string") ink.fillStyle = territory.color;
        ink.fill(polygonPath(territory.polygons));
      }
      ink.lineWidth = 2 / scale;
      ink.lineCap = "round";
      ink.strokeStyle = "rgba(20, 32, 35, 0.85)";
      strokeSegments(ink, map.outlines);
      this.upload(1, atlas);

      ink.fillStyle = "#000";
      ink.fillRect(0, 0, map.width, map.height);
      ink.fillStyle = "#00ff00";
      ink.fill(polygonPath(map.landPolygons));
      ink.globalCompositeOperation = "screen";
      ink.strokeStyle = "#ff0000";
      ink.lineWidth = 4 / scale;
      strokeSegments(ink, map.shorelines);
      this.upload(2, atlas);
    }
    this.reset();
  }

  position([x, y]) {
    const { lon, lat, lonSpan, latSpan } = this.map.bounds;
    return [wrapLongitude(lon + (x / this.map.width - 0.5) * lonSpan), lat + (0.5 - y / this.map.height) * latSpan];
  }

  focus(lon, lat, zoom = this.zoom) {
    this.center = { lon: wrapLongitude(lon), lat: Math.max(-89.99, Math.min(89.99, lat)) };
    this.zoom = Math.max(0.8, Math.min(8, zoom));
    this.onChange(this.center, this.zoom);
    this.requestDraw();
  }

  reset() {
    const bounds = this.map?.bounds;
    if (bounds && (bounds.lonSpan < 340 || bounds.latSpan < 170)) {
      this.focus(bounds.lon, bounds.lat, Math.max(1, Math.min(5, 115 / Math.max(bounds.lonSpan, bounds.latSpan))));
      return;
    }
    this.focus(-17, 24, 1);
  }

  resize() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const { clientWidth: width, clientHeight: height } = this.surface;
    if (!width || !height) return;
    this.width = width;
    this.height = height;
    this.ratio = ratio;
    for (const canvas of [this.surface, this.canvas]) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    this.requestDraw();
  }

  requestDraw() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      if (this.width) this.draw();
    });
  }

  draw() {
    const { gl, uniforms: u, surface, map } = this;
    const radius = Math.min(this.width * 0.425, this.height * 0.425) * this.zoom;
    gl.viewport(0, 0, surface.width, surface.height);
    gl.uniform2f(u.extent, this.width / (2 * radius), this.height / (2 * radius));
    gl.uniform2f(u.center, this.center.lon * radians, this.center.lat * radians);
    const bounds = map?.bounds ?? { lon: 0, lat: 0, lonSpan: 360, latSpan: 180 };
    gl.uniform4f(u.bounds, bounds.lon * radians, bounds.lat * radians, bounds.lonSpan * radians, bounds.latSpan * radians);
    gl.uniform2f(u.terrainLayers, Number(Boolean(map && this.layers.land)), Number(Boolean(map && this.layers.water)));
    gl.uniform1f(u.opacity, map && this.layers.nations ? this.opacity : 0);
    gl.uniform1f(u.grid, Number(this.layers.grid));
    gl.uniform1f(u.radius, radius * this.ratio);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this.drawLabels(radius);
  }

  drawLabels(radius) {
    const { ink, ratio, width, height, center } = this;
    ink.setTransform(ratio, 0, 0, ratio, 0, 0);
    ink.clearRect(0, 0, width, height);
    if (!this.map || (!this.layers.labels && !this.layers.settlements)) return;

    const centerLat = center.lat * radians;
    const sinCenter = Math.sin(centerLat);
    const cosCenter = Math.cos(centerLat);
    const visible = [];
    for (const label of this.map.labels) {
      const isSettlement = label.kind === "settlement" || label.kind === "capital";
      if (isSettlement ? !this.layers.settlements : !this.layers.labels) continue;
      if (label.kind === "detail" && this.zoom < 2) continue;
      const [lon, lat] = this.position(label.point);
      if (Math.abs(lat) > 90) continue;
      const latitude = lat * radians;
      const delta = (lon - center.lon) * radians;
      const sin = Math.sin(latitude);
      const cos = Math.cos(latitude);
      const depth = sin * sinCenter + cos * Math.cos(delta) * cosCenter;
      if (depth < 0.16) continue;
      const x = width / 2 + radius * cos * Math.sin(delta);
      const y = height / 2 - radius * (sin * cosCenter - cos * Math.cos(delta) * sinCenter);
      if (x < 16 || x > width - 16 || y < 22 || y > height - 18) continue;
      const selected = label.id && label.id === this.activeNation;
      const order = selected ? 5 : label.kind === "nation" ? 4 : label.kind === "custom" ? 3 :
        label.kind === "capital" ? 2 : isSettlement ? 1 : 0;
      visible.push({ ...label, x, y, depth, order, selected, isSettlement });
    }
    visible.sort((a, b) => b.order - a.order || (b.priority || 0) - (a.priority || 0) || b.depth - a.depth);
    const drawn = [];
    ink.textAlign = "center";
    ink.textBaseline = "middle";
    ink.lineJoin = "round";
    for (const label of visible) {
      const { x, y, kind, selected, isSettlement } = label;
      const name = label.name;
      const size = selected ? 16 : kind === "nation" ? 13 : 11;
      ink.font = kind === "nation" ? `600 ${size}px Georgia, serif` : `500 ${size}px system-ui`;
      const textWidth = Math.min(220, ink.measureText(name).width);
      const top = y - (isSettlement ? 18 : 8);
      const box = [x - textWidth / 2 - 5, top, x + textWidth / 2 + 5, y + 8];
      if (!selected && (box[0] < 7 || box[2] > width - 7 ||
        drawn.some(other => box[0] < other[2] && box[2] > other[0] && box[1] < other[3] && box[3] > other[1]))) continue;
      drawn.push(box);
      ink.strokeStyle = "#101e25";
      ink.fillStyle = selected ? "#ffe3a4" : "#f6f2df";
      ink.lineWidth = 3;
      if (isSettlement) {
        ink.beginPath();
        ink.arc(x, y + 1, kind === "capital" ? 2.7 : 1.6, 0, 2 * Math.PI);
        ink.stroke();
        ink.fill();
      }
      ink.strokeText(name, x, y - (isSettlement ? 10 : 0), 220);
      ink.fillText(name, x, y - (isSettlement ? 10 : 0), 220);
    }
  }

  bindControls() {
    const canvas = this.canvas;
    const pointers = new Map();
    const distance = () => {
      const [a, b] = pointers.values();
      return Math.hypot(a.x - b.x, a.y - b.y);
    };
    canvas.addEventListener("pointerdown", event => {
      if (event.button !== 0) return;
      canvas.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      canvas.classList.add("dragging");
    });
    canvas.addEventListener("pointermove", event => {
      const previous = pointers.get(event.pointerId);
      if (!previous) return;
      const before = pointers.size === 2 ? distance() : 0;
      const x = event.clientX;
      const y = event.clientY;
      pointers.set(event.pointerId, { x, y });
      if (pointers.size === 2) {
        if (before > 0) this.focus(this.center.lon, this.center.lat, this.zoom * distance() / before);
      } else if (pointers.size === 1) {
        const step = 110 / (Math.min(this.width, this.height) * this.zoom);
        this.focus(this.center.lon - (x - previous.x) * step, this.center.lat + (y - previous.y) * step);
      }
    });
    const release = event => {
      pointers.delete(event.pointerId);
      if (!pointers.size) canvas.classList.remove("dragging");
    };
    canvas.addEventListener("lostpointercapture", release);
    canvas.addEventListener("wheel", event => {
      event.preventDefault();
      this.focus(this.center.lon, this.center.lat, this.zoom * Math.exp(-event.deltaY * 0.002));
    }, { passive: false });
    canvas.addEventListener("keydown", event => {
      const { lon, lat } = this.center;
      const step = 8 / this.zoom;
      switch (event.key) {
        case "ArrowLeft": this.focus(lon - step, lat); break;
        case "ArrowRight": this.focus(lon + step, lat); break;
        case "ArrowUp": this.focus(lon, lat + step); break;
        case "ArrowDown": this.focus(lon, lat - step); break;
        case "+": case "=": this.focus(lon, lat, this.zoom * 1.25); break;
        case "-": this.focus(lon, lat, this.zoom / 1.25); break;
        case "Home": this.reset(); break;
        default: return;
      }
      event.preventDefault();
    });
  }
}
