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
         */
        constructor({ getSelectedLocation, hasCoordinates }) {
            this.getSelectedLocation = getSelectedLocation;
            this.hasCoordinates = hasCoordinates;
            this.requestId = 0;
            this.currentDays = null;
            this.refreshTimeout = null;
        }

        /**
         * Fetches and validates the seven-day Open-Meteo response.
         * @param {object} location Location with latitude and longitude.
         * @returns {Promise<object>} Validated API response.
         * @throws {Error} If the request or response is invalid.
         */
        async fetch(location) {
            if (!this.hasCoordinates(location)) {
                throw new Error('The selected location does not have valid coordinates.');
            }
            const params = new URLSearchParams({
                latitude: location.latitude,
                longitude: location.longitude,
                hourly: 'temperature_2m,wind_speed_10m,wind_direction_10m,precipitation_probability',
                daily: 'sunrise,sunset',
                temperature_unit: 'fahrenheit',
                wind_speed_unit: 'mph',
                timezone: 'auto',
                forecast_days: '7'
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
            try {
                new Intl.DateTimeFormat('en-US', { timeZone: data.timezone });
            } catch {
                throw new Error('Open-Meteo returned an invalid location time zone.');
            }

            const daily = data.daily;
            const hourly = data.hourly;
            if (!Array.isArray(daily?.time) || daily.time.length !== 7
                || !Array.isArray(daily.sunrise) || daily.sunrise.length !== 7
                || !Array.isArray(daily.sunset) || daily.sunset.length !== 7
                || !Array.isArray(hourly?.time)
                || !Array.isArray(hourly.temperature_2m)
                || !Array.isArray(hourly.wind_speed_10m)
                || !Array.isArray(hourly.wind_direction_10m)
                || !Array.isArray(hourly.precipitation_probability)
                || hourly.temperature_2m.length !== hourly.time.length
                || hourly.wind_speed_10m.length !== hourly.time.length
                || hourly.wind_direction_10m.length !== hourly.time.length
                || hourly.precipitation_probability.length !== hourly.time.length) {
                throw new Error('Open-Meteo data failure: the seven-day forecast could not be parsed.');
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
                app.ForecastChart.render(this.currentDays);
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

            const time = Number(document.getElementById('auto-refresh-time').value);
            if (!Number.isInteger(time) || time <= 0) return;

            const units = document.getElementById('auto-refresh-units').value;
            const millisecondsPerUnit = units === 'hours' ? 60 * 60 * 1000 : 60 * 1000;
            this.refreshTimeout = setTimeout(
                () => this.refreshForecastAutomatically(),
                time * millisecondsPerUnit
            );
        }

        /** Refreshes forecast data and schedules the following automatic refresh. */
        async refreshForecastAutomatically() {
            this.refreshTimeout = null;
            try {
                await this.update();
            } catch (error) {
                this.showError(error instanceof Error ? error.message : String(error));
                console.error(error);
            } finally {
                this.scheduleAutoRefresh();
            }
        }

        /**
         * Fetches and renders the forecast for the currently selected location.
         * Stale responses are ignored when a newer request has started.
         * @returns {Promise<void>}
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

            if (!location) {
                document.getElementById('loading').classList.add('hidden');
                return;
            }

            try {
                const data = await this.fetch(location);
                if (requestId !== this.requestId) return;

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

                    day.hours.push({
                        time,
                        temperature: data.hourly.temperature_2m[index],
                        wind: data.hourly.wind_speed_10m[index],
                        windDirection: data.hourly.wind_direction_10m[index],
                        precipitation: data.hourly.precipitation_probability[index]
                    });
                });

                if (data.daily.time.some(date => days[date].hours.length === 0)) {
                    throw new Error('Open-Meteo data failure: hourly data is missing for one or more days.');
                }

                this.currentDays = data.daily.time.map(date => days[date]);
                app.ForecastChart.render(this.currentDays);
                document.getElementById('loading').classList.add('hidden');
                this.showCredits(data.timezone);
            } catch (error) {
                if (requestId !== this.requestId) return;
                document.getElementById('loading').classList.add('hidden');
                this.showError(error instanceof Error ? error.message : String(error));
                console.error(error);
            }
        }
    }

    app.ForecastController = ForecastController;
})(window.MyWeather || (window.MyWeather = {}));
