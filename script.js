"use strict";

const searchEndpoint = "https://geocoding-api.open-meteo.com/v1/search";
const forecastEndpoint = "https://api.open-meteo.com/v1/forecast";
const currentFields = [
  "temperature_2m", "apparent_temperature", "relative_humidity_2m",
  "wind_speed_10m", "weather_code", "is_day",
];
const dailyFields = [
  "weather_code", "temperature_2m_max", "temperature_2m_min",
  "precipitation_probability_max",
];
const cacheDuration = 30 * 60 * 1000;
const recentKey = "city-weather:recent";
const unitKey = "city-weather:unit";
const numbers = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 1 });
const weekdays = new Intl.DateTimeFormat("fa-IR", { weekday: "long", timeZone: "UTC" });

// Central mapping shared by the current card and the seven daily cards.
const weatherGroups = [
  [[0], "صاف", "☀️"],
  [[1, 2], "کمی ابری", "🌤️"],
  [[3], "ابری", "☁️"],
  [[45, 48], "مه", "🌫️"],
  [[51, 53, 55, 56, 57], "نم‌نم باران", "🌦️"],
  [[61, 63, 65, 66, 67], "باران", "🌧️"],
  [[71, 73, 75, 77], "برف", "🌨️"],
  [[80, 81, 82], "رگبار باران", "☔"],
  [[85, 86], "رگبار برف", "❄️"],
  [[95, 96, 99], "رعد و برق", "⛈️"],
];

const form = document.getElementById("search-form");
const cityInput = document.getElementById("city");
const searchButton = document.getElementById("search-button");
const message = document.getElementById("message");
const results = document.getElementById("results");
const cityList = document.getElementById("city-list");
const recent = document.getElementById("recent");
const recentButtons = document.getElementById("recent-buttons");
const weather = document.getElementById("weather");
const unitButton = document.getElementById("unit-button");
const dayTemplate = document.getElementById("day-template");
const forecast = document.getElementById("forecast");
const cacheNote = document.getElementById("cache-note");

let busy = false;
let shown = null;
let unit = readStorage(unitKey) === "F" ? "F" : "C";
const savedCities = readStorage(recentKey);
let recentCities = Array.isArray(savedCities) ? savedCities.filter(isCity).slice(0, 5) : [];

// Read saved values safely when storage is disabled or contains invalid JSON.
function readStorage(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

// Keep the interface functional even when browser storage is unavailable or full.
function writeStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The active weather and preferences still work in this page.
  }
}

// Use the coordinates so different spellings share a weather cache.
function cityKey(city) {
  return `${city.latitude},${city.longitude}`;
}

// Validate the place fields used by the forecast and history.
function isCity(city) {
  return typeof city?.name === "string" &&
    Number.isFinite(city.latitude) && Number.isFinite(city.longitude);
}

// Keep optional geographic fields readable when the API omits them.
function cityLabel(city, includeProvince) {
  const country = city.country || city.country_code || "کشور نامشخص";
  if (includeProvince) {
    return [city.name, city.admin1 || "استان نامشخص", country].join("، ");
  }
  return [city.name, country].join("، ");
}

// Return the Persian description and icon, including the unknown case.
function conditionFor(code) {
  const group = weatherGroups.find(([codes]) => codes.includes(code));
  return group ? group.slice(1) : ["نامشخص", "❔"];
}

// Make a direct GET request and reject unsuccessful HTTP responses.
async function getJSON(endpoint, params) {
  const url = new URL(endpoint);
  url.search = new URLSearchParams(params);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return await response.json();
}

// Check the structure before rendering or caching the response.
function isForecast(data) {
  return currentFields.every((field) => Object.hasOwn(data?.current ?? {}, field)) &&
    data?.daily?.time?.length === 7 &&
    Array.isArray(data.daily.time) &&
    data.daily.time.every((date) => typeof date === "string" && Number.isFinite(Date.parse(date))) &&
    dailyFields.every((field) => Array.isArray(data.daily[field]) && data.daily[field].length === 7);
}

// Write feedback into the page and expose it to screen readers.
function showMessage(text = "", isError = false) {
  message.textContent = text;
  message.classList.toggle("error", isError);
  message.hidden = !text;
}

// Disable every request trigger while an API call is in progress.
function setBusy(value) {
  busy = value;
  searchButton.disabled = value;
  document.querySelectorAll("#city-list button, #recent-buttons button").forEach((button) => {
    button.disabled = value;
  });
}

// Preserve units while displaying unavailable measurements distinctly from zero.
function measurement(value, suffix) {
  return Number.isFinite(value) ? `${numbers.format(value)} ${suffix}` : "نامشخص";
}

// Convert from the original Celsius values without changing saved weather.
function temperature(value) {
  const display = unit === "F" && Number.isFinite(value) ? value * 9 / 5 + 32 : value;
  return measurement(display, `°${unit}`);
}

// Create a city button for both the results and the recent-city list.
function cityButton(city) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = cityLabel(city, true);
  button.disabled = busy;
  button.addEventListener("click", () => selectCity(city));
  return button;
}

// Show multiple matches and let the user pick the intended city.
function renderResults(cities) {
  cityList.replaceChildren();
  for (const city of cities) {
    const item = document.createElement("li");
    item.append(cityButton(city));
    cityList.append(item);
  }
  results.hidden = false;
  document.getElementById("results-title").focus();
}

// Render history in most-recent-first order.
function renderRecent() {
  recentButtons.replaceChildren(...recentCities.map(cityButton));
  recent.hidden = recentCities.length === 0;
}

// Record each successfully displayed city once and keep the latest five.
function rememberCity(city) {
  recentCities = [city, ...recentCities.filter((item) => cityKey(item) !== cityKey(city))].slice(0, 5);
  writeStorage(recentKey, recentCities);
  renderRecent();
}

// Show cache age and flag expired data used after a failed refresh.
function renderCacheNote(source, age) {
  const minutes = numbers.format(Math.floor(age / 60000));
  cacheNote.hidden = source === "live";
  cacheNote.classList.toggle("stale", source === "stale");
  cacheNote.textContent = source === "stale"
    ? `دادهٔ قدیمی از حافظهٔ موقت، دریافت‌شده ${minutes} دقیقه پیش`
    : `داده از حافظهٔ موقت، دریافت‌شده ${minutes} دقیقه پیش`;
}

// Build the forecast cards using matching indexes across the daily arrays.
function renderDays(daily) {
  const cards = daily.time.map((date, index) => {
    const card = dayTemplate.content.cloneNode(true);
    const [description, icon] = conditionFor(daily.weather_code[index]);
    card.querySelector(".weekday").textContent = index === 0 ? "امروز" : weekdays.format(new Date(date));
    const symbol = card.querySelector(".day-icon");
    symbol.textContent = icon;
    symbol.setAttribute("aria-label", description);
    card.querySelector(".maximum").textContent = temperature(daily.temperature_2m_max[index]);
    card.querySelector(".minimum").textContent = temperature(daily.temperature_2m_min[index]);
    card.querySelector(".rain").textContent = measurement(daily.precipitation_probability_max[index], "٪");
    return card;
  });
  forecast.replaceChildren(...cards);
}

// Render both weather sections from the active data and selected unit.
function renderWeather() {
  const { city, data, source, receivedAt } = shown;
  const { current, daily } = data;
  const [description, icon] = conditionFor(current.weather_code);
  const isNight = current.is_day === 0;
  document.getElementById("current-card").classList.toggle("night", isNight);
  // Identify local day or night explicitly, independently of the weather condition.
  document.getElementById("day-night-icon").textContent = isNight ? "🌙" : "☀️";
  document.getElementById("day-night-label").textContent = isNight ? "شب در این شهر" : "روز در این شهر";
  document.getElementById("place").textContent = cityLabel(city, false);
  document.getElementById("current-icon").textContent = icon;
  document.getElementById("condition").textContent = description;
  document.getElementById("temperature").textContent = temperature(current.temperature_2m);
  document.getElementById("apparent").textContent = temperature(current.apparent_temperature);
  document.getElementById("humidity").textContent = measurement(current.relative_humidity_2m, "٪");
  document.getElementById("wind").textContent = measurement(current.wind_speed_10m, "کیلومتر بر ساعت");
  unitButton.textContent = unit === "C" ? "تغییر به فارنهایت" : "تغییر به سلسیوس";
  renderCacheNote(source, Math.max(0, Date.now() - receivedAt));
  renderDays(daily);
  weather.hidden = false;
}

// Reuse fresh weather, refresh expired data, and fall back only on request failure.
async function loadWeather(city) {
  showMessage("در حال دریافت وضعیت هوا…");
  const key = `city-weather:forecast:${cityKey(city)}`;
  const cached = readStorage(key);
  const hasCache = Number.isFinite(cached?.receivedAt) && isForecast(cached.data);
  const age = hasCache ? Date.now() - cached.receivedAt : Infinity;
  let entry;
  let source = "live";

  if (age >= 0 && age < cacheDuration) {
    entry = cached;
    source = "cache";
  } else {
    try {
      const data = await getJSON(forecastEndpoint, {
        latitude: city.latitude, longitude: city.longitude,
        current: currentFields.join(","), daily: dailyFields.join(","),
        timezone: "auto", forecast_days: "7",
      });
      if (!isForecast(data)) {
        throw new Error("Invalid forecast");
      }
      entry = { data, receivedAt: Date.now() };
      writeStorage(key, entry);
    } catch {
      showMessage("دریافت وضعیت هوا ممکن نشد. دوباره تلاش کنید.", true);
      if (!hasCache) return;
      entry = cached;
      source = "stale";
    }
  }

  shown = { city, ...entry, source };
  renderWeather();
  rememberCity(city);
  if (source !== "stale") showMessage();
}

// Load a selected match or recent city without calling geocoding again.
async function selectCity(city) {
  if (busy) return;
  setBusy(true);
  results.hidden = true;
  weather.hidden = true;
  try {
    await loadWeather(city);
  } finally {
    setBusy(false);
  }
}

// Validate search input and handle zero, one, or multiple geocoding results.
async function search(event) {
  event.preventDefault();
  if (busy) return;
  const name = cityInput.value.trim();
  results.hidden = true;
  if (!name) {
    showMessage("نام شهر را وارد کنید.", true);
    cityInput.focus();
    return;
  }

  weather.hidden = true;
  setBusy(true);
  showMessage("در حال جستجوی شهر…");
  try {
    const data = await getJSON(searchEndpoint, { name, count: "5", language: "fa" });
    const cities = Array.isArray(data?.results) ? data.results.filter(isCity) : [];
    if (cities.length === 0) {
      showMessage("شهری با این نام پیدا نشد", true);
    } else if (cities.length === 1) {
      await loadWeather(cities[0]);
    } else {
      showMessage();
      renderResults(cities);
    }
  } catch {
    showMessage("جستجوی شهر ممکن نشد. دوباره تلاش کنید.", true);
  } finally {
    setBusy(false);
  }
}

// Persist the unit and redraw the same measurements without a request.
function switchUnit() {
  unit = unit === "C" ? "F" : "C";
  writeStorage(unitKey, unit);
  renderWeather();
}

form.addEventListener("submit", search);
unitButton.addEventListener("click", switchUnit);
renderRecent();
