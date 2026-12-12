import { exampleMap } from "./example.js";
import { setupComparison } from "./comparison-ui.js";
import { formatCoordinate, Globe, wrapLongitude } from "./globe.js";
import { decodeMap, parseMap } from "./map.js";

const get = id => document.getElementById(id);
const file = get("file");
const open = get("open");
const clear = get("clear");
const legend = get("legend");
const list = get("nation-list");
const placement = get("placement");
const fields = [...placement.querySelectorAll(".placement-fields input")];
const longitudeField = placement.querySelector('[name="lon"]');
const shift = get("longitude-shift");
const shiftValue = get("shift-value");
const switches = [...document.querySelectorAll("[data-layer]")];
const opacity = get("opacity");
const status = get("status");
const error = get("error");
const viewport = get("globe-viewport");
const comparisonViewport = get("comparison-viewport");
const comparison = setupComparison();
let map;
let originalBounds;
let revision = 0;
let comparing = false;

function message(element, text) {
  element.textContent = text;
  element.hidden = !text;
}

function showView(center, zoom) {
  get("latitude").textContent = formatCoordinate(center.lat, true);
  get("longitude").textContent = formatCoordinate(center.lon, false);
  get("zoom-readout").textContent = `${zoom.toFixed(2)}×`;
  viewport.classList.toggle("zoomed", zoom > 1.04);
}

function showGlobeError(err) {
  message(get("globe-message"), err.message);
}

let globe;
try {
  globe = new Globe(get("surface"), get("globe"), showView);
  globe.earthReady.catch(() => showGlobeError(new Error("The Earth basemap couldn't be loaded. Try reloading the page.")));
} catch (err) {
  console.error(err);
  showGlobeError(new Error("The globe needs a browser with WebGL enabled."));
}

function setFields(bounds) {
  for (const field of fields) field.value = Number(bounds[field.name].toFixed(6));
  synchronizeShift();
}

function showShiftValue() {
  const offset = shift.valueAsNumber;
  const direction = offset < 0 ? "west" : "east";
  shiftValue.value = offset ? `${Math.abs(offset)}° ${direction}` : "0°";
  shift.setAttribute("aria-valuetext", offset ? `${Math.abs(offset)} degrees ${direction}` : "Original longitude");
}

function synchronizeShift() {
  shift.valueAsNumber = wrapLongitude(map.bounds.lon - originalBounds.lon);
  showShiftValue();
}

function populateLegend(territories) {
  const fragment = document.createDocumentFragment();
  const sorted = [...territories].sort((a, b) => a.name.localeCompare(b.name));
  for (const territory of sorted) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-pressed", "false");
    const swatch = document.createElement("span");
    swatch.className = "swatch";
    swatch.setAttribute("aria-hidden", "true");
    if (typeof territory.color === "string") swatch.style.backgroundColor = territory.color;
    button.append(swatch, territory.name);
    button.addEventListener("click", () => {
      list.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
      button.setAttribute("aria-pressed", "true");
      if (globe) {
        globe.activeNation = territory.id;
        const [lon, lat] = globe.position(territory.anchor);
        globe.focus(lon, lat, Math.max(globe.zoom, 1.45));
      }
    });
    item.append(button);
    fragment.append(item);
  }
  list.replaceChildren(fragment);
  get("nation-count").textContent = territories.length;
}

function updatePanels() {
  placement.hidden = comparing || !map;
  get("globe-layers").hidden = comparing;
  legend.hidden = comparing || !map?.territories.length;
  get("comparison-options").hidden = !comparing;
}

function updateMode() {
  comparing = window.location.hash === "#compare";
  viewport.hidden = comparing;
  comparisonViewport.hidden = !comparing;
  get(comparing ? "world-mode" : "compare-mode").removeAttribute("aria-current");
  get(comparing ? "compare-mode" : "world-mode").setAttribute("aria-current", "page");
  get("view-title").textContent = comparing ? "Compare size" : "World overlay";
  get("view-description").textContent = comparing
    ? "Place an Azgaar country or province over Earth at its saved land area."
    : "Project the nations and labels from an Azgaar map onto a real Earth globe.";
  get("projection-name").textContent = comparing ? "Mercator projection" : "Orthographic projection";
  get("basemap-credit").href = comparing
    ? "https://www.naturalearthdata.com/downloads/110m-cultural-vectors/110m-admin-0-countries/"
    : "https://www.naturalearthdata.com/downloads/50m-raster-data/50m-natural-earth-1/";
  updatePanels();
  if (comparing) comparison.show();
}

function showMap(next) {
  globe?.setMap(next);
  map = next;
  comparison.setMap(next);
  updatePanels();
  clear.hidden = !map;
  get("view-name").textContent = map?.name || "Earth";
  switches.forEach(input => {
    if (input.dataset.layer !== "grid") input.disabled = !map;
  });
  opacity.disabled = !map;
  populateLegend(map?.territories ?? []);
  if (map) {
    originalBounds = { ...map.bounds };
    setFields(map.bounds);
    message(get("placement-note"), map.bounds.saved
      ? "Adjust the geographic extent from the save."
      : "This save has no geographic extent. It starts with a full-world placement.");
    get("restore").textContent = map.bounds.saved ? "Restore original" : "Restore full world";
  }
  message(get("placement-error"), "");
}

async function importFile(selected) {
  if (!selected) return;
  const request = ++revision;
  message(error, "");
  message(status, `Reading ${selected.name}…`);
  try {
    const content = await decodeMap(selected);
    if (revision !== request) return;
    const imported = parseMap(content);
    imported.name ||= selected.name.replace(/\.(?:map\.gz|map|gz)$/i, "");
    showMap(imported);
    const count = imported.territories.length;
    message(status, count ? `${count} ${count === 1 ? "nation" : "nations"} loaded · Azgaar ${imported.version}` : "Map loaded. This save has no nations with territory.");
  } catch (err) {
    if (revision !== request) return;
    console.error(err);
    message(status, "");
    message(error, err instanceof SyntaxError || err instanceof TypeError
      ? "Couldn't read this save. Choose an intact Azgaar .map file."
      : err.message);
  }
}

open.addEventListener("click", () => file.click());
file.addEventListener("change", () => {
  importFile(file.files[0]);
  file.value = "";
});
document.addEventListener("dragover", event => {
  if (event.dataTransfer.types.includes("Files")) event.preventDefault();
});
document.addEventListener("drop", event => {
  if (event.dataTransfer.types.includes("Files")) event.preventDefault();
});
for (const target of [open, viewport, comparisonViewport]) {
  target.addEventListener("dragover", event => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    open.classList.add("dragover");
  });
  target.addEventListener("dragleave", event => {
    if (!target.contains(event.relatedTarget)) open.classList.remove("dragover");
  });
  target.addEventListener("drop", event => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    open.classList.remove("dragover");
    importFile(event.dataTransfer.files[0]);
  });
}
get("example").addEventListener("click", () => {
  ++revision;
  showMap(exampleMap());
  message(status, "Example map · 5 nations");
  message(error, "");
});
clear.addEventListener("click", () => {
  ++revision;
  showMap(null);
  message(status, "");
  message(error, "");
  open.focus();
});

switches.forEach(input => {
  input.addEventListener("change", () => {
    if (!globe) return;
    globe.layers[input.dataset.layer] = input.checked;
    globe.requestDraw();
  });
});
opacity.addEventListener("input", () => {
  get("opacity-value").textContent = `${opacity.value}%`;
  if (globe) {
    globe.opacity = Number(opacity.value) / 100;
    globe.requestDraw();
  }
});

shift.addEventListener("input", () => {
  if (!map) return;
  map.bounds.lon = wrapLongitude(originalBounds.lon + shift.valueAsNumber);
  longitudeField.value = Number(map.bounds.lon.toFixed(6));
  showShiftValue();
  globe?.requestDraw();
});

get("apply").addEventListener("click", () => {
  if (!map || fields.some(field => !field.reportValidity())) return;
  const values = Object.fromEntries(fields.map(field => [field.name, field.valueAsNumber]));
  if (!Object.values(values).every(Number.isFinite)) {
    message(get("placement-error"), "Enter all four placement values.");
    return;
  }
  if (Math.abs(values.lat) + values.latSpan / 2 > 90.000001) {
    message(get("placement-error"), "The latitude span extends past a pole. Move the center or reduce the span.");
    return;
  }
  map.bounds = { ...map.bounds, ...values };
  synchronizeShift();
  globe?.reset();
  message(get("placement-error"), "");
});
get("restore").addEventListener("click", () => {
  if (!map) return;
  map.bounds = { ...originalBounds };
  setFields(map.bounds);
  globe?.reset();
  message(get("placement-error"), "");
});
get("zoom-in").addEventListener("click", () => {
  if (globe) globe.focus(globe.center.lon, globe.center.lat, globe.zoom * 1.25);
});
get("zoom-out").addEventListener("click", () => {
  if (globe) globe.focus(globe.center.lon, globe.center.lat, globe.zoom / 1.25);
});
get("reset").addEventListener("click", () => {
  list.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
  if (globe) {
    globe.activeNation = null;
    globe.reset();
  }
});
window.addEventListener("hashchange", updateMode);
updateMode();
