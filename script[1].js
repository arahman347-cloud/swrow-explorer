// SWROW | Street Width Explorer
// Loads real street segments from data/manhattan_streets.geojson
// (built by scripts/build_geojson.py) and shows their widths on click.

// Works whether the data file is in the main folder or in a data/ folder
const DATA_URLS = [
  "manhattan_streets.geojson?v=4",
  "data/manhattan_streets.geojson?v=4"
];
const FT_TO_M = 0.3048;
const MAX_CLICK_DISTANCE_M = 40;    // how close a map click must be to a street
const SEARCH_COOLDOWN_MS = 1500;    // Nominatim allows at most 1 request per second

let map;
let streetLayer;
let selectedLayer;
let searchMarker;
let segments = [];                  // simplified copy of every street, for nearest-street lookups
let lastSearchTime = 0;

const emptySelection = {
  name: "No street selected",
  borough: "Click a street on the map or search above.",
  sidewalk: { value: null, source: null },
  roadbed: { value: null, source: null },
  row: { value: null, source: null },
  lionMin: null,
  lionMax: null,
  source: null,
  segmentId: null
};

let selectedLocation = { ...emptySelection };


// ---------- Page navigation ----------

function showPage(pageId) {
  document.querySelectorAll(".page").forEach(page => page.classList.remove("active"));
  document.getElementById(pageId).classList.add("active");

  document.querySelectorAll(".nav-link").forEach(button => {
    button.classList.toggle("active", button.dataset.page === pageId);
  });

  window.scrollTo(0, 0);

  if (pageId === "explore") {
    setTimeout(initializeMap, 100);
  }

  updateMeasurements();
}


// ---------- Formatting helpers ----------

function hasValue(value) {
  return value !== null && value !== undefined && value !== "" && !Number.isNaN(Number(value));
}

// 52 -> "52 ft (15.8 m)"
function formatWidth(feet) {
  if (!hasValue(feet)) return "N/A";
  const ft = Number(feet);
  return `${ft.toFixed(1).replace(/\.0$/, "")} ft (${(ft * FT_TO_M).toFixed(1)} m)`;
}

// The width used to color a street: the team's roadbed measurement if there is one,
// then the width calculated from NYC Planimetrics, then LION's official street width.
function displayWidth(props) {
  if (hasValue(props.roadbed_ft)) return Number(props.roadbed_ft);
  if (hasValue(props.calc_roadbed_ft)) return Number(props.calc_roadbed_ft);
  if (hasValue(props.lion_min_ft)) return Number(props.lion_min_ft);
  return null;
}

// Prefer the team's measurement; fall back to the calculated value.
// Returns { value, source } where source is "team", "calculated" or null.
function pickWidth(teamValue, calcValue) {
  if (hasValue(teamValue)) return { value: Number(teamValue), source: "team" };
  if (hasValue(calcValue)) return { value: Number(calcValue), source: "calculated" };
  return { value: null, source: null };
}

function widthColor(width) {
  if (width === null) return "#9aa7b3";   // no data
  if (width < 30) return "#9ecae1";
  if (width < 50) return "#4292c6";
  if (width < 80) return "#2171b5";
  return "#08306b";
}

function hasTeamMeasurement(props) {
  return hasValue(props.sidewalk_ft) || hasValue(props.roadbed_ft) || hasValue(props.row_ft);
}


// ---------- Map ----------

function initializeMap() {
  if (!map) {
    map = L.map("map", { preferCanvas: true }).setView([40.7765, -73.9805], 15);

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19
    }).addTo(map);

    addLegend();
    loadStreetData();

    // Clicking near (not exactly on) a street still selects the closest one.
    map.on("click", event => {
      const nearest = findNearestSegment(event.latlng.lat, event.latlng.lng);
      document.getElementById("map-coordinates").textContent =
        `${event.latlng.lat.toFixed(5)}, ${event.latlng.lng.toFixed(5)}`;

      if (nearest && nearest.distance <= MAX_CLICK_DISTANCE_M) {
        selectSegment(nearest.layer);
      } else {
        setStatus("No street segment close to that spot. Try clicking directly on a street line.");
      }
    });
  }

  map.invalidateSize();
}

async function loadStreetData() {
  setStatus("Loading street data...");

  try {
    let response = null;
    for (const url of DATA_URLS) {
      response = await fetch(url, { cache: "no-cache" });
      if (response.ok) break;
    }
    if (!response || !response.ok) throw new Error("manhattan_streets.geojson not found");
    const data = await response.json();

    streetLayer = L.geoJSON(data, {
      style: feature => styleFor(feature.properties),
      onEachFeature: (feature, layer) => {
        layer.on("click", event => {
          L.DomEvent.stopPropagation(event);   // don't also trigger the map click
          selectSegment(layer);
        });
        segments.push({
          layer,
          coords: lineCoords(feature.geometry),
          name: normalizeStreetName(feature.properties.street)
        });
      }
    }).addTo(map);

    setStatus(`Loaded ${data.features.length.toLocaleString()} street segments.`);
  } catch (error) {
    console.error("Could not load street data:", error);
    setStatus("Street data could not be loaded. Run the site with a local server (see README).");
  }
}

function styleFor(props) {
  return {
    color: widthColor(displayWidth(props)),
    weight: hasTeamMeasurement(props) ? 6 : 3,
    opacity: 0.9
  };
}

function selectSegment(layer) {
  const props = layer.feature.properties;

  // Reset the previously selected street, then highlight the new one.
  if (selectedLayer) selectedLayer.setStyle(styleFor(selectedLayer.feature.properties));
  layer.setStyle({ color: "#f28c28", weight: 8, opacity: 1 });
  layer.bringToFront();
  selectedLayer = layer;

  selectedLocation = {
    name: props.street || "Unnamed street",
    borough: `${props.borough || "NYC"} • Segment ${props.SegmentID}`,
    sidewalk: pickWidth(props.sidewalk_ft, props.calc_sidewalk_ft),
    roadbed: pickWidth(props.roadbed_ft, props.calc_roadbed_ft),
    row: pickWidth(props.row_ft, props.calc_row_ft),
    lionMin: props.lion_min_ft,
    lionMax: props.lion_max_ft,
    source: props.source,
    calcMethod: props.calc_method,
    segmentId: props.SegmentID
  };

  updateMeasurements();
}

function addLegend() {
  const legend = L.control({ position: "bottomright" });

  legend.onAdd = function () {
    const div = L.DomUtil.create("div", "map-legend");
    const rows = [
      ["#9ecae1", "Under 30 ft"],
      ["#4292c6", "30–49 ft"],
      ["#2171b5", "50–79 ft"],
      ["#08306b", "80 ft or more"],
      ["#9aa7b3", "No width data"]
    ];
    div.innerHTML =
      "<strong>Street width</strong>" +
      rows.map(([color, label]) =>
        `<div><span class="legend-swatch" style="background:${color}"></span>${label}</div>`
      ).join("") +
      '<div class="legend-note">Thick lines = measured by our team</div>';
    return div;
  };

  legend.addTo(map);
}


// ---------- Nearest-street lookup ----------

// Flattens LineString / MultiLineString coordinates into [[lat, lng], ...] lines.
function lineCoords(geometry) {
  if (!geometry) return [];
  const lines = geometry.type === "MultiLineString" ? geometry.coordinates : [geometry.coordinates];
  return lines.map(line => line.map(([lng, lat]) => [lat, lng]));
}

// Distance in meters from point P to the line segment A–B (good enough at city scale).
function distanceToSegmentM(p, a, b) {
  const mPerLat = 111320;
  const mPerLng = 111320 * Math.cos(p[0] * Math.PI / 180);
  const ax = (a[1] - p[1]) * mPerLng, ay = (a[0] - p[0]) * mPerLat;
  const bx = (b[1] - p[1]) * mPerLng, by = (b[0] - p[0]) * mPerLat;
  const dx = bx - ax, dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq === 0 ? 0 : -(ax * dx + ay * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const x = ax + t * dx, y = ay + t * dy;
  return Math.sqrt(x * x + y * y);
}

// "West 70th St" and "West 70 Street" both become "west 70 street", matching LION's naming.
function normalizeStreetName(name) {
  return (name || "")
    .toLowerCase()
    .replace(/(\d+)(st|nd|rd|th)\b/g, "$1")
    .replace(/\bst\b\.?/g, "street")
    .replace(/\bave?\b\.?/g, "avenue")
    .replace(/\bblvd\b\.?/g, "boulevard")
    .replace(/\bw\b\.?/g, "west")
    .replace(/\be\b\.?/g, "east")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Finds the closest street segment. If nameFilter is given, only segments
// whose street name matches it are considered.
function findNearestSegment(lat, lng, nameFilter = null) {
  const p = [lat, lng];
  let best = null;

  for (const seg of segments) {
    if (nameFilter && seg.name !== nameFilter) continue;
    for (const line of seg.coords) {
      for (let i = 0; i < line.length - 1; i++) {
        const d = distanceToSegmentM(p, line[i], line[i + 1]);
        if (!best || d < best.distance) best = { layer: seg.layer, distance: d };
      }
    }
  }
  return best;
}


// ---------- Sidebar and details page ----------

function measurementNote(street) {
  if (!street.segmentId) {
    return "Select a street to see its widths.";
  }
  const widths = { sidewalk: street.sidewalk, roadbed: street.roadbed, "right-of-way": street.row };
  const team = Object.keys(widths).filter(k => widths[k].source === "team");
  const calc = Object.keys(widths).filter(k => widths[k].source === "calculated");
  const parts = [];

  if (team.length) {
    parts.push(`Measured by our team (${street.source || "CycloMedia StreetSmart"}): ${team.join(", ")}.`);
  }
  if (calc.length) {
    const how = street.calcMethod === "sidewalk_centerlines"
      ? "Estimated from NYC Planimetrics sidewalk data (via sidewalkwidths.nyc)"
      : "Calculated from NYC Planimetrics roadbed and sidewalk polygons";
    parts.push(`${how}: ${calc.join(", ")}.`);
  }
  if (!team.length && !calc.length) {
    parts.push("No measured or calculated widths for this segment yet.");
  }
  if (hasValue(street.lionMin)) {
    const range = hasValue(street.lionMax) && street.lionMax !== street.lionMin
      ? `${street.lionMin}–${street.lionMax} ft`
      : `${street.lionMin} ft`;
    parts.push(`NYC DCP LION lists a street width of ${range}.`);
  }
  return parts.join(" ");
}

// "52.2 ft (15.9 m)" plus a short tag saying where the number came from.
function formatPicked(picked) {
  if (!picked) return "N/A";
  if (picked.value === null) return selectedLocation.segmentId ? "Not calculated yet" : "N/A";
  const tag = picked.source === "team" ? " · team" : " · calc.";
  return formatWidth(picked.value) + tag;
}

function setText(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

function updateMeasurements() {
  const street = selectedLocation;
  const lionWidth = hasValue(street.lionMin) ? formatWidth(street.lionMin) : "N/A";
  const note = measurementNote(street);

  setText("selected-street", street.name);
  setText("selected-borough", street.borough);
  setText("sidewalk-width", formatPicked(street.sidewalk));
  setText("roadbed-width", formatPicked(street.roadbed));
  setText("row-width", formatPicked(street.row));
  setText("lion-width", lionWidth);
  setText("measurement-note", note);

  setText("detail-street", street.segmentId ? `${street.name}, ${street.borough}` : street.name);
  setText("detail-sidewalk", formatPicked(street.sidewalk));
  setText("detail-roadbed", formatPicked(street.roadbed));
  setText("detail-row", formatPicked(street.row));
  setText("detail-lion", lionWidth);
  setText("detail-note", note);
}

function setStatus(message) {
  setText("search-status", message);
}


// ---------- Search ----------

async function searchStreet() {
  const input = document.getElementById("search");
  const button = document.getElementById("search-button");
  const query = input.value.trim();

  if (!query) {
    setStatus("Please enter a street or location.");
    return;
  }

  // Respect Nominatim's usage policy: no more than one request per second.
  const now = Date.now();
  if (now - lastSearchTime < SEARCH_COOLDOWN_MS) {
    setStatus("Please wait a moment before searching again.");
    return;
  }
  lastSearchTime = now;

  setStatus("Searching NYC...");
  if (button) button.disabled = true;

  try {
    const url = "https://nominatim.openstreetmap.org/search?" + new URLSearchParams({
      q: query + ", New York City, New York, USA",
      format: "json",
      limit: "1",
      countrycodes: "us",
      viewbox: "-74.26,40.92,-73.68,40.49",
      bounded: "1"
    });

    const response = await fetch(url, { headers: { "Accept-Language": "en" } });
    if (!response.ok) throw new Error("Geocoding service unavailable");
    const results = await response.json();

    if (results.length === 0) {
      setStatus("No matching NYC location found. Try a more specific street name.");
      return;
    }

    const lat = parseFloat(results[0].lat);
    const lng = parseFloat(results[0].lon);
    map.setView([lat, lng], 17);

    if (searchMarker) map.removeLayer(searchMarker);
    searchMarker = L.marker([lat, lng]).addTo(map);
    searchMarker.bindPopup(document.createTextNode(results[0].display_name)).openPopup();

    // Prefer the closest segment of the street the user typed (e.g. West 70 Street,
    // not Broadway at the corner). Otherwise fall back to the closest street of any name.
    const typedName = normalizeStreetName(query);
    let nearest = findNearestSegment(lat, lng, typedName);
    if (!nearest || nearest.distance > 500) nearest = findNearestSegment(lat, lng);

    if (nearest && nearest.distance <= 150) {
      selectSegment(nearest.layer);
      setStatus("Location found. Showing the nearest street segment.");
    } else {
      setStatus("Location found, but it's outside the streets currently loaded (Manhattan).");
    }
  } catch (error) {
    console.error("Search error:", error);
    setStatus("Search is unavailable right now. Please try again.");
  } finally {
    if (button) button.disabled = false;
  }
}

document.getElementById("search").addEventListener("keydown", event => {
  if (event.key === "Enter") searchStreet();
});

updateMeasurements();
