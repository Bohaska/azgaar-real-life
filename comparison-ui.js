import { ComparisonMap } from "./comparison-map.js";
import { areaConversion, fitShape, territoryOutline } from "./country-shape.js";
import { formatCoordinate } from "./globe.js";

const get = id => document.getElementById(id);
const form = get("comparison-form");
const search = get("comparison-search");
const searchStatus = get("comparison-search-status");
const select = get("comparison-nation");
const regionButtons = [...document.querySelectorAll("[data-region-kind]")];
const size = get("comparison-size");
const error = get("comparison-error");
const areaInput = get("comparison-area");
const add = get("comparison-add");
const list = get("comparison-list");
const rotation = get("comparison-rotation");
const angleOutput = get("comparison-angle");
const scale = get("comparison-scale");
const location = get("comparison-location");
const areaNumber = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 7 });
const formatArea = area => `${areaNumber.format(area)} km²`;
const searchKey = text => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function message(element, text) {
  element.hidden = !text;
  element.textContent = text;
}

export function setupComparison() {
  let map;
  let region;
  let outline;
  let landArea;
  let loaded;
  let kind = "country";
  const pickers = {
    country: { plural: "countries", mapField: "territories" },
    province: { plural: "provinces", mapField: "provinces" }
  };

  function showRotation(angle) {
    rotation.valueAsNumber = angle;
    angleOutput.value = `${angle}°`;
    const direction = angle < 0 ? " counterclockwise" : angle > 0 ? " clockwise" : "";
    rotation.setAttribute("aria-valuetext", `${Math.abs(angle)} degrees${direction}`);
  }

  const view = new ComparisonMap(get("comparison-earth"), get("comparison-canvas"), shape => {
    for (const row of list.children) row.classList.toggle("selected", row === shape?.row);
    rotation.disabled = !shape;
    get("comparison-rotation-label").textContent = `Rotate selected ${shape?.kind ?? "country"}`;
    showRotation(shape?.rotation ?? 0);
  }, () => {
    const { km, pixels } = view.scaleBar();
    scale.textContent = `${areaNumber.format(km)} km`;
    scale.style.setProperty("--scale-length", `${pixels}px`);
    const shape = view.selected;
    message(location, shape ? `${formatCoordinate(shape.lat, true)} · ${formatCoordinate(shape.lon, false)}` : "");
  });

  function chooseRegion() {
    region = pickers[kind].items.find(item => item.id === Number(select.value));
    areaInput.value = "";
    areaInput.disabled = true;
    get("comparison-area-label").hidden = true;
    add.disabled = true;
    message(size, "");
    message(error, "");
    if (!region) return;
    try {
      outline = territoryOutline(region, map);
      const conversion = areaConversion(map.units);
      const rawArea = Number.isFinite(region.area) && region.area > 0 ? region.area : outline.rawArea;
      landArea = rawArea * conversion?.squareKm;
      if (Number.isFinite(landArea) && landArea > 0) {
        const savedArea = conversion.unit === "km²" ? "" :
          ` · ${areaNumber.format(rawArea * conversion.native)} ${conversion.unit} in Azgaar`;
        message(size, formatArea(landArea) + savedArea);
      } else {
        message(size, `Enter the ${kind}'s area in km² to place this outline.`);
        areaInput.disabled = false;
        get("comparison-area-label").hidden = false;
      }
      add.disabled = false;
    } catch (err) {
      message(error, err.message);
    }
  }

  function filterRegions(selected = select.value) {
    const { items, plural } = pickers[kind];
    const query = searchKey(search.value.trim());
    const matches = items.filter(item => searchKey(item.name).includes(query) ||
      (item.parent && searchKey(item.parent).includes(query)));
    const placeholder = items.length ? (matches.length ? `Choose a ${kind}` : `No matching ${plural}`) :
      map ? `No ${plural} with territories in this map` : `Load a map to choose a ${kind}`;
    select.replaceChildren(new Option(placeholder, ""), ...matches.map(item => {
      const label = item.parent ? `${item.name} (${item.parent})` : item.name;
      return new Option(label, item.id);
    }));
    select.size = query && matches.length ? Math.min(5, matches.length + 1) : 1;
    select.disabled = !matches.length;
    select.value = matches.some(item => String(item.id) === selected) ? selected : "";
    message(searchStatus, query && matches.length ? `${matches.length} ${matches.length === 1 ? "match" : "matches"}` : "");
  }

  function showPicker() {
    const picker = pickers[kind];
    for (const button of regionButtons) {
      button.setAttribute("aria-pressed", String(button.dataset.regionKind === kind));
    }
    get("comparison-search-label").textContent = `Search ${picker.plural}`;
    get("comparison-region-label").textContent = `Azgaar ${kind}`;
    search.value = picker.query;
    search.disabled = !picker.items.length;
    filterRegions(picker.selected);
    chooseRegion();
  }

  function setMap(next) {
    map = next;
    view.clear();
    list.replaceChildren();
    get("comparison-placed").hidden = true;
    for (const picker of Object.values(pickers)) {
      picker.items = [...(map?.[picker.mapField] ?? [])].sort((a, b) => a.name.localeCompare(b.name));
      picker.query = "";
      picker.selected = "";
    }
    showPicker();
  }

  function addRow(shape) {
    const row = document.createElement("li");
    row.className = "compared-country";
    const swatch = document.createElement("span");
    swatch.className = "swatch";
    swatch.setAttribute("aria-hidden", "true");
    if (typeof shape.color === "string") swatch.style.backgroundColor = shape.color;
    const focus = document.createElement("button");
    focus.className = "compared-name";
    focus.type = "button";
    focus.title = "Center on map";
    focus.setAttribute("aria-label", `Center ${shape.name}`);
    const name = document.createElement("strong");
    name.textContent = shape.name;
    const area = document.createElement("small");
    area.textContent = shape.parent ? `${formatArea(shape.area)} · ${shape.parent}` : formatArea(shape.area);
    focus.append(name, area);
    focus.addEventListener("click", () => view.focus(shape));
    const remove = document.createElement("button");
    remove.className = "compared-remove";
    remove.type = "button";
    remove.textContent = "×";
    remove.setAttribute("aria-label", `Remove ${shape.name}`);
    remove.addEventListener("click", () => {
      view.remove(shape);
      row.remove();
      get("comparison-placed").hidden = !view.shapes.length;
      add.focus();
    });
    row.append(swatch, focus, remove);
    list.append(row);
    get("comparison-placed").hidden = false;
    return row;
  }

  for (const button of regionButtons) {
    button.addEventListener("click", () => {
      const next = button.dataset.regionKind;
      if (next === kind) return;
      pickers[kind].query = search.value;
      pickers[kind].selected = select.value;
      kind = next;
      showPicker();
    });
  }
  search.addEventListener("input", () => {
    const previous = select.value;
    filterRegions(previous);
    if (select.value !== previous) chooseRegion();
  });
  select.addEventListener("change", chooseRegion);
  rotation.addEventListener("input", () => {
    const angle = rotation.valueAsNumber;
    view.rotateSelected(angle);
    showRotation(angle);
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!region || add.disabled) return;
    const area = areaInput.disabled ? landArea : areaInput.valueAsNumber;
    try {
      const shape = { name: region.name, parent: region.parent, color: region.color, kind, area, rings: fitShape(outline, area) };
      shape.row = addRow(shape);
      view.place(shape);
      message(error, "");
    } catch (err) {
      message(error, err.message);
    }
  });

  get("comparison-zoom-in").addEventListener("click", () => view.zoomAt(1.35));
  get("comparison-zoom-out").addEventListener("click", () => view.zoomAt(1 / 1.35));
  get("comparison-reset").addEventListener("click", () => view.resetView());
  setMap(null);
  return {
    setMap,
    show() {
      view.resize();
      if (!loaded) {
        message(get("comparison-message"), "");
        loaded = view.loadEarth().catch(err => {
          loaded = null;
          message(get("comparison-message"), err.message);
        });
      }
    }
  };
}
