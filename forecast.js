/****************************************************************************
 *
 * v1.0.0
 * Author: Stephen Keilholz
 * Title: MyWeather_Forecast
 *
 * Retrieves, normalizes, renders, and refreshes weather forecast data.
 *
 * History
 * v1.0.0   2026-12-04  Stephen Keilholz    Extracted forecast handling from index.js
 *
 * To Do
 *   None
 *
 ****************************************************************************/

(function (app) {
    const FORECAST_DURATIONS = [3, 7, 14, 16];

    /**
     * Owns forecast request state, rendering, and automatic refresh scheduling.
     * @class
     */
    class ForecastController {
        /**
         * @param {object} dependencies Forecast dependencies.
         * @param {() => object|null} dependencies.getSelectedLocation Returns the active location.
         * @param {(location: object|null) => boolean} dependencies.hasCoordinates
         * Checks location coordinate validity.
         * @param {(event: MouseEvent) => void} dependencies.onRadarOpen Opens the radar panel.
         */
        constructor({ getSelectedLocation, hasCoordinates, onRadarOpen }) {
            this.getSelectedLocation = getSelectedLocation;
            this.hasCoordinates = hasCoordinates;
            this.onRadarOpen = onRadarOpen;
            this.requestId = 0;
            this.currentDays = null;
            this.currentWeather = null;
            this.refreshTimeout = null;
            this.retryDelayMs = 1000;
        }

        /**
         * Fetches and validates the selected Open-Meteo forecast.
         * @param {object} location Location with latitude and longitude.
         * @returns {Promise<object>} Validated API response.
         * @throws {Error} If the request or response is invalid.
         */
        async fetch(location) {
            if (!this.hasCoordinates(location)) {
                throw new Error('The selected location does not have valid coordinates.');
            }
            const forecastDays = Number(document.getElementById('forecast-duration').value);
            if (!FORECAST_DURATIONS.includes(forecastDays)) {
                throw new Error('The selected forecast duration is invalid.');
            }
            const params = new URLSearchParams({
                latitude: location.latitude,
                longitude: location.longitude,
                hourly: 'temperature_2m,wind_speed_10m,wind_direction_10m,precipitation_probability,rain,showers,snowfall',
                daily: 'sunrise,sunset',
                current: 'temperature_2m',
                temperature_unit: 'fahrenheit',
                wind_speed_unit: 'mph',
                precipitation_unit: 'mm',
                timezone: 'auto',
                forecast_days: String(forecastDays)
            });

            let response;
            try {
                response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
            } catch (error) {
                throw new Error(`Open-Meteo request failed: ${error.message || String(error)}`);
            }

            if (!response.ok) {
                throw new Error(`Open-Meteo request failed (${response.status}).`);
            }

            let data;
            try {
                data = await response.json();
            } catch {
                throw new Error('Open-Meteo returned a response that could not be read.');
            }

            if (data.error) {
                throw new Error(`Open-Meteo forecast error: ${data.reason || 'data unavailable'}.`);
            }

            if (typeof data.timezone !== 'string' || !data.timezone) {
                throw new Error('Open-Meteo did not return the location time zone.');
            }
            if (!data.current
                || typeof data.current.time !== 'string'
                || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(data.current.time)
                || !Number.isFinite(data.current.temperature_2m)) {
                throw new Error('Open-Meteo did not return the current time and temperature.');
            }
            try {
                new Intl.DateTimeFormat('en-US', { timeZone: data.timezone });
            } catch {
                throw new Error('Open-Meteo returned an invalid location time zone.');
            }

            const daily = data.daily;
            const hourly = data.hourly;
            if (!Array.isArray(daily?.time) || daily.time.length !== forecastDays
                || !Array.isArray(daily.sunrise) || daily.sunrise.length !== forecastDays
                || !Array.isArray(daily.sunset) || daily.sunset.length !== forecastDays
                || !Array.isArray(hourly?.time)
                || !Array.isArray(hourly.temperature_2m)
                || !Array.isArray(hourly.wind_speed_10m)
                || !Array.isArray(hourly.wind_direction_10m)
                || !Array.isArray(hourly.precipitation_probability)
                || !Array.isArray(hourly.rain)
                || !Array.isArray(hourly.showers)
                || !Array.isArray(hourly.snowfall)
                || hourly.temperature_2m.length !== hourly.time.length
                || hourly.wind_speed_10m.length !== hourly.time.length
                || hourly.wind_direction_10m.length !== hourly.time.length
                || hourly.precipitation_probability.length !== hourly.time.length
                || hourly.rain.length !== hourly.time.length
                || hourly.showers.length !== hourly.time.length
                || hourly.snowfall.length !== hourly.time.length) {
                throw new Error(
                    `Open-Meteo data failure: the ${forecastDays}-day forecast could not be parsed.`
                );
            }

            return data;
        }

        /** Shows a request or rendering error and clears the loading state. */
        showError(message) {
            document.getElementById('error-message').textContent = message;
            document.getElementById('loading').classList.add('hidden');
            document.getElementById('error').classList.remove('hidden');
        }

        /** Hides the forecast error panel. */
        hideError() {
            document.getElementById('error').classList.add('hidden');
        }

        /**
         * Shows the retrieval timestamp in the forecast location's time zone.
         * @param {string} timeZone IANA time zone returned by the forecast API.
         */
        showCredits(timeZone) {
            document.getElementById('retrieved-at').textContent =
                new Intl.DateTimeFormat('en-US', {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                    timeZone
                }).format(new Date());
            document.getElementById('credits').classList.remove('hidden');
        }

        /** Hides the source credits until a forecast is available. */
        hideCredits() {
            document.getElementById('credits').classList.add('hidden');
        }

        /**
         * Re-renders the current forecast after a chart setting changes.
         * @returns {void}
         */
        rerenderForSettings() {
            if (!this.currentDays) return;

            try {
                app.ForecastChart.render(
                    this.currentDays,
                    this.currentWeather,
                    this.onRadarOpen
                );
            } catch (error) {
                document.getElementById('forecast').replaceChildren();
                this.hideCredits();
                this.showError(error instanceof Error ? error.message : String(error));
                console.error(error);
            }
        }

        /**
         * Resets the automatic refresh timer from the current settings.
         * @returns {void}
         */
        scheduleAutoRefresh() {
            if (this.refreshTimeout !== null) {
                clearTimeout(this.refreshTimeout);
                this.refreshTimeout = null;
            }

            this.retryDelayMs = 1000;
            const interval = this.getAutoRefreshIntervalMs();
            if (interval <= 0) return;

            this.refreshTimeout = setTimeout(
                () => this.refreshForecastAutomatically(),
                interval
            );
        }

        /**
         * Returns the configured automatic-refresh interval in milliseconds.
         * @returns {number} The interval, or zero when automatic refresh is disabled.
         */
        getAutoRefreshIntervalMs() {
            const time = Number(document.getElementById('auto-refresh-time').value);
            if (!Number.isInteger(time) || time <= 0) return 0;

            const units = document.getElementById('auto-refresh-units').value;
            const millisecondsPerUnit = units === 'hours' ? 60 * 60 * 1000 : 60 * 1000;
            return time * millisecondsPerUnit;
        }

        /** Retries a failed automatic refresh with exponential backoff. */
        scheduleAutoRefreshRetry() {
            if (this.refreshTimeout !== null) {
                clearTimeout(this.refreshTimeout);
                this.refreshTimeout = null;
            }

            const maximumDelay = this.getAutoRefreshIntervalMs();
            if (maximumDelay <= 0) return;

            const delay = Math.min(this.retryDelayMs, maximumDelay);
            this.retryDelayMs = Math.min(this.retryDelayMs * 2, maximumDelay);
            this.refreshTimeout = setTimeout(
                () => this.refreshForecastAutomatically(),
                delay
            );
        }

        /** Refreshes forecast data and schedules the following automatic refresh. */
        async refreshForecastAutomatically() {
            this.refreshTimeout = null;
            let succeeded = false;
            try {
                succeeded = await this.update() === true;
            } catch (error) {
                this.showError(error instanceof Error ? error.message : String(error));
                console.error(error);
            } finally {
                if (succeeded) {
                    this.scheduleAutoRefresh();
                } else {
                    this.scheduleAutoRefreshRetry();
                }
            }
        }

        /**
         * Fetches and renders the forecast for the currently selected location.
         * Stale responses are ignored when a newer request has started.
         * @returns {Promise<boolean>} Whether the update succeeded or became stale.
         */
        async update() {
            const requestId = ++this.requestId;
            const location = this.getSelectedLocation();
            this.hideError();
            this.hideCredits();
            document.getElementById('loading').classList.remove('hidden');

            const forecast = document.getElementById('forecast');
            forecast.replaceChildren();
            this.currentDays = null;
            this.currentWeather = null;

            if (!location) {
                document.getElementById('loading').classList.add('hidden');
                return true;
            }

            try {
                const data = await this.fetch(location);
                if (requestId !== this.requestId) return true;

                const days = Object.fromEntries(data.daily.time.map((date, index) => [
                    date,
                    {
                        date,
                        sunrise: data.daily.sunrise[index],
                        sunset: data.daily.sunset[index],
                        hours: []
                    }
                ]));

                data.hourly.time.forEach((time, index) => {
                    const day = days[time.slice(0, 10)];
                    if (!day) return;

                    const rain = data.hourly.rain[index];
                    const showers = data.hourly.showers[index];
                    const snowfall = data.hourly.snowfall[index];
                    const hasPrecipitationAmounts = [rain, showers, snowfall].every(
                        amount => Number.isFinite(amount) && amount >= 0
                    );
                    const liquidSwe = hasPrecipitationAmounts ? rain + showers : null;
                    // The API returns liquid amounts in mm and snowfall in cm with precipitation_unit=mm.
                    const frozenSwe = hasPrecipitationAmounts ? snowfall * 10 / 7 : null;
                    const totalSwe = hasPrecipitationAmounts
                        ? liquidSwe + frozenSwe
                        : null;
                    let liquidPct = null;
                    let frozenPct = null;
                    let precipitationType = null;

                    if (totalSwe > 0) {
                        liquidPct = Math.round((liquidSwe / totalSwe) * 100);
                        frozenPct = 100 - liquidPct;
                        if (liquidSwe > 0 && frozenSwe === 0) {
                            precipitationType = 'rain';
                        } else if (frozenSwe > 0 && liquidSwe === 0) {
                            precipitationType = 'snow';
                        } else if (frozenSwe >= liquidSwe) {
                            precipitationType = 'mix-snow';
                        } else {
                            precipitationType = 'mix-rain';
                        }
                    } else if (totalSwe === 0
                        && Number.isFinite(data.hourly.precipitation_probability[index])
                        && data.hourly.precipitation_probability[index] > 0
                        && Number.isFinite(data.hourly.temperature_2m[index])) {
                        precipitationType = data.hourly.temperature_2m[index] <= 32
                            ? 'snow'
                            : 'rain';
                    }

                    day.hours.push({
                        time,
                        temperature: data.hourly.temperature_2m[index],
                        wind: data.hourly.wind_speed_10m[index],
                        windDirection: data.hourly.wind_direction_10m[index],
                        precipitation: data.hourly.precipitation_probability[index],
                        rain,
                        showers,
                        snowfall,
                        liquidSwe,
                        frozenSwe,
                        totalSwe,
                        liquidPct,
                        frozenPct,
                        precipitationType
                    });
                });

                if (data.daily.time.some(date => days[date].hours.length === 0)) {
                    throw new Error('Open-Meteo data failure: hourly data is missing for one or more days.');
                }

                this.currentDays = data.daily.time.map(date => days[date]);
                this.currentWeather = {
                    time: data.current.time,
                    temperature: data.current.temperature_2m
                };
                app.ForecastChart.render(
                    this.currentDays,
                    this.currentWeather,
                    this.onRadarOpen
                );
                document.getElementById('loading').classList.add('hidden');
                this.showCredits(data.timezone);
                return true;
            } catch (error) {
                if (requestId !== this.requestId) return true;
                document.getElementById('loading').classList.add('hidden');
                this.showError(error instanceof Error ? error.message : String(error));
                console.error(error);
                return false;
            }
        }
    }

    app.ForecastController = ForecastController;
})(window.MyWeather || (window.MyWeather = {}));
