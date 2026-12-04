# MyWeather

MyWeather is a browser-based weather dashboard that displays a seven-day hourly forecast for the user's current location or a saved location.

The app separates its markup, styles, and behavior across [index.html](/c:/Users/steph/gitrepos/MyWeather/index.html), [index.css](/c:/Users/steph/gitrepos/MyWeather/index.css), and [index.js](/c:/Users/steph/gitrepos/MyWeather/index.js), with no build system or framework required.

## Features

- Uses browser geolocation for the current location
- Adds, edits, deletes, and persists named locations
- Copies current-location coordinates into the add-location form
- Rounds displayed and saved coordinates to six decimal places
- Reorders saved locations by dragging, including long-press dragging on touch devices
- Stores location preferences and dashboard settings in browser local storage
- Provides an interactive Leaflet/OpenStreetMap location picker
- Displays seven daily cards with hourly weather data
- Charts:
  - Temperature in degrees Fahrenheit
  - Wind speed in miles per hour
  - Precipitation probability
- Marks sunrise, sunset, twilight periods, and daily high/low temperatures
- Supports retrying and manually refreshing forecast data
- Adapts to desktop and mobile layouts
- Includes keyboard-visible focus styles and accessible status regions

## Running the App

The app has no build step and does not require an installation process.

Open `index.html` directly in a browser:

```text
index.html
```
