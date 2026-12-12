import { ComparisonMap } from "./comparison-map.js";
import { areaConversion, countryOutline, fitShape } from "./country-shape.js";
import { formatCoordinate } from "./globe.js";

const get = id => document.getElementById(id);
const form = get("comparison-form");
const search = get("comparison-search");
const searchStatus = get("comparison-search-status");
const select = get("comparison-nation");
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
  let country;
  let outline;
  let landArea;
  let loaded;
  let countries = [];

  function showRotation(angle) {
    rotation.valueAsNumber = angle;
    angleOutput.value = `${angle}°`;
    const direction = angle < 0 ? " counterclockwise" : angle > 0 ? " clockwise" : "";
    rotation.setAttribute("aria-valuetext", `${Math.abs(angle)} degrees${direction}`);
  }

  const view = new ComparisonMap(get("comparison-earth"), get("comparison-canvas"), shape => {
    for (const row of list.children) row.classList.toggle("selected", row === shape?.row);
    rotation.disabled = !shape;
    showRotation(shape?.rotation ?? 0);
  }, () => {
    const { km, pixels } = view.scaleBar();
    scale.textContent = `${areaNumber.format(km)} km`;
    scale.style.setProperty("--scale-length", `${pixels}px`);
    const shape = view.selected;
    message(location, shape ? `${formatCoordinate(shape.lat, true)} · ${formatCoordinate(shape.lon, false)}` : "");
  });

  function chooseCountry() {
    country = select.value ? map?.territories.find(item => item.id === Number(select.value)) : undefined;
    areaInput.value = "";
    areaInput.disabled = true;
    get("comparison-area-label").hidden = true;
    add.disabled = true;
    message(size, "");
    message(error, "");
    if (!country) return;
    try {
      outline = countryOutline(country, map);
      const conversion = areaConversion(map.units);
      const rawArea = Number.isFinite(country.area) && country.area > 0 ? country.area : outline.rawArea;
      landArea = rawArea * conversion?.squareKm;
      if (Number.isFinite(landArea) && landArea > 0) {
        const savedArea = conversion.unit === "km²" ? "" :
          ` · ${areaNumber.format(rawArea * conversion.native)} ${conversion.unit} in Azgaar`;
        message(size, formatArea(landArea) + savedArea);
      } else {
        message(size, "Enter the country's area in km² to place this outline.");
        areaInput.disabled = false;
        get("comparison-area-label").hidden = false;
      }
      add.disabled = false;
    } catch (err) {
      message(error, err.message);
    }
  }

  function filterCountries() {
    const query = searchKey(search.value.trim());
    const matches = countries.filter(item => searchKey(item.name).includes(query));
    const previous = select.value;
    const placeholder = query && !matches.length ? "No matching countries" : countries.length ? "Choose a country" :
      map ? "No countries with territories in this map" : "Load a map to choose a country";
    select.replaceChildren(new Option(placeholder, ""), ...matches.map(item => new Option(item.name, item.id)));
    select.size = query && matches.length ? Math.min(5, matches.length + 1) : 1;
    select.disabled = !matches.length;
    if (matches.some(item => String(item.id) === previous)) select.value = previous;
    message(searchStatus, query && matches.length ? `${matches.length} ${matches.length === 1 ? "match" : "matches"}` : "");
    if (select.value !== previous) chooseCountry();
  }

  function setMap(next) {
    map = next;
    view.clear();
    list.replaceChildren();
    get("comparison-placed").hidden = true;
    countries = [...(map?.territories ?? [])].sort((a, b) => a.name.localeCompare(b.name));
    search.value = "";
    search.disabled = !countries.length;
    select.value = "";
    filterCountries();
    chooseCountry();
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
    area.textContent = formatArea(shape.area);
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

  search.addEventListener("input", filterCountries);
  select.addEventListener("change", chooseCountry);
  rotation.addEventListener("input", () => {
    const angle = rotation.valueAsNumber;
    view.rotateSelected(angle);
    showRotation(angle);
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!country || add.disabled) return;
    const area = areaInput.disabled ? landArea : areaInput.valueAsNumber;
    try {
      const shape = { name: country.name, color: country.color, area, rings: fitShape(outline, area) };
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
