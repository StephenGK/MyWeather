# MyWeather

MyWeather is a browser-based weather dashboard that displays a configurable 3-, 7-, 14-, or 16-day hourly forecast for the user's current location or a saved location.

The app separates its markup, styles, and behavior across `$HOME/gitrepos/MyWeather/index.html`, `$HOME/gitrepos/MyWeather/index.css`, and `$HOME/gitrepos/MyWeather/index.js`, with no build system or framework required.

## Features

- Uses browser geolocation for the current location
- Adds, edits, deletes, and persists named locations
- Copies current-location coordinates into the add-location form
- Rounds displayed and saved coordinates to six decimal places
- Reorders saved locations by dragging, including long-press dragging on touch devices
- Stores location preferences and dashboard settings in browser local storage
- Shows or hides text labels on icon buttons with a persistent setting
- Supports Light Mode, System, and Dark Mode across the interface, charts, and map
- Offers selectable weekday/date formats for forecast card headings
- Updates share links dynamically as included chart settings and saved locations change
- Reviews incoming transfer links before applying selected changes
- Provides an interactive Leaflet/OpenStreetMap location picker
- Displays hourly forecast cards for the selected duration
- Charts:
  - Temperature in degrees Fahrenheit
  - Wind speed in miles per hour
  - Precipitation probability
- Marks sunrise, sunset, twilight periods, and daily high/low temperatures
- Adds daily high and low temperatures to each forecast card heading
- Marks the current time and temperature on the current day's chart
- Shows daily rain and snow totals in each forecast card heading when expected accumulation exceeds 0.025 inches
- Opens the past two hours of observed NOAA MRMS radar and NWS warning overlays from the first
  forecast card
- Retries failed automatic forecast refreshes with exponential backoff capped at the configured interval
- Supports manually refreshing forecast data
- Adapts to desktop and mobile layouts
- Includes keyboard-visible focus styles and accessible status regions

## Running the App

The app has no build step and does not require an installation process.

Open `index.html` directly in a browser:

```text
index.html
```

## Icons

The app self-hosts the Font Awesome Free Solid and Regular 7.3.1 stylesheets and fonts from
`vendor/fontawesome`. The package license and notices are included in
`vendor/fontawesome/LICENSE.txt`; icon artwork is licensed under CC BY 4.0,
fonts under SIL OFL 1.1, and Font Awesome code under MIT.

To test the transfer-link location picker with a smaller URL limit, set
`window.MyWeather.transferUrlLengthLimitOverride` to a positive integer in the
browser console before opening Share.
