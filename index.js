        const TIME_ZONE = 'America/New_York';
        const SVG_NS = 'http://www.w3.org/2000/svg';

        const LOCATION_STORAGE_KEY = 'my-weather-locations-v1';
        const CURRENT_LOCATION_ID = 'current-location';
        const CURRENT_LOCATION_NAME = 'Current Location';

        let currentLocation = {
            id: CURRENT_LOCATION_ID,
            name: CURRENT_LOCATION_NAME,
            latitude: null,
            longitude: null
        };
        let locationState = null;
        let selectedLocation = null;
        let forecastRequestId = 0;

        let locationMap = null;
        let mapMarker = null;
        let lastMapPoint = null;
        let lastTouchTap = null;
        let mapSelectionVersion = 0;
        let nextNominatimRequestAt = 0;
        let nominatimQueue = Promise.resolve();
        const reverseGeocodeCache = new Map();

        function centerMapOnLocation(location) {
            if (!locationMap) return;

            if (hasCoordinates(location)) {
                const center = [location.latitude, location.longitude];
                locationMap.setView(center, Math.max(locationMap.getZoom(), 13));

                if (mapMarker) {
                    mapMarker.setLatLng(center);
                } else {
                    mapMarker = L.marker(center).addTo(locationMap);
                }
                return;
            }

            locationMap.setView([0, 0], 2);
            if (mapMarker) {
                locationMap.removeLayer(mapMarker);
                mapMarker = null;
            }
        }

        function centerMapOnSelectedLocation() {
            centerMapOnLocation(selectedLocation);
        }

        function reverseGeocode(latitude, longitude) {
            const key = `${latitude.toFixed(5)},${longitude.toFixed(5)}`;
            if (reverseGeocodeCache.has(key)) {
                return Promise.resolve(reverseGeocodeCache.get(key));
            }

            const request = nominatimQueue.then(async () => {
                const wait = Math.max(0, nextNominatimRequestAt - Date.now());
                if (wait > 0) {
                    await new Promise(resolve => setTimeout(resolve, wait));
                }
                nextNominatimRequestAt = Date.now() + 1000;

                const params = new URLSearchParams({
                    format: 'jsonv2',
                    lat: latitude,
                    lon: longitude,
                    zoom: '18',
                    addressdetails: '1'
                });

                let response;
                try {
                    response = await fetch(
                        `https://nominatim.openstreetmap.org/reverse?${params}`
                    );
                } catch (error) {
                    throw new Error(`Nominatim request failed: ${error.message || String(error)}`);
                }

                if (!response.ok) {
                    throw new Error(`Nominatim request failed (${response.status}).`);
                }

                let result;
                try {
                    result = await response.json();
                } catch {
                    throw new Error('Nominatim returned a response that could not be read.');
                }
                console.log('Nominatim result:', JSON.stringify(result, null, 2));
                const name = result.name || result.display_name;
                if (typeof name !== 'string' || !name.trim()) {
                    throw new Error('Nominatim did not find a name for this point.');
                }

                reverseGeocodeCache.set(key, name.trim());
                return name.trim();
            });

            nominatimQueue = request.catch(() => {});
            return request;
        }

        async function populateLocationFromMap(latlng) {
            const now = Date.now();
            if (lastMapPoint
                && now - lastMapPoint.time < 500
                && Math.abs(lastMapPoint.latitude - latlng.lat) < 0.00001
                && Math.abs(lastMapPoint.longitude - latlng.lng) < 0.00001) {
                return;
            }

            lastMapPoint = {
                time: now,
                latitude: latlng.lat,
                longitude: latlng.lng
            };

            const latitude = Number(latlng.lat.toFixed(5));
            const longitude = Number(latlng.lng.toFixed(5));
            const latitudeInput = document.getElementById('location-latitude');
            const longitudeInput = document.getElementById('location-longitude');
            const nameInput = document.getElementById('location-name');

            latitudeInput.value = latitude.toFixed(5);
            longitudeInput.value = longitude.toFixed(5);

            if (mapMarker) {
                mapMarker.setLatLng(latlng);
            } else {
                mapMarker = L.marker(latlng).addTo(locationMap);
            }

            if (nameInput.value.trim()) return;

            const coordinateName = `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
            nameInput.value = coordinateName;
            const selectionVersion = ++mapSelectionVersion;

            try {
                const name = await reverseGeocode(latitude, longitude);
                if (selectionVersion === mapSelectionVersion
                    && nameInput.value === coordinateName) {
                    nameInput.value = name.slice(0, nameInput.maxLength || 80);
                }
            } catch (error) {
                if (selectionVersion === mapSelectionVersion) {
                    showLocationError(error);
                }
            }
        }

        function setMapViewVisible(visible, centerLocation = selectedLocation) {
            const panel = document.getElementById('map-panel');
            const toggle = document.getElementById('map-toggle');

            panel.classList.toggle('hidden', !visible);
            toggle.textContent = visible ? 'Hide map view' : 'Show map view';
            toggle.setAttribute('aria-expanded', String(visible));

            if (!visible) return;

            if (!window.L) {
                panel.classList.add('hidden');
                toggle.textContent = 'Show map view';
                toggle.setAttribute('aria-expanded', 'false');
                showLocationError(new Error('The Leaflet map library could not be loaded.'));
                return;
            }

            if (!locationMap) {
                const hasSelectedCoordinates = hasCoordinates(centerLocation);
                const center = hasSelectedCoordinates
                    ? [centerLocation.latitude, centerLocation.longitude]
                    : [0, 0];
                const zoom = hasSelectedCoordinates ? 13 : 2;

                locationMap = L.map('location-map').setView(center, zoom);
                L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
                    maxZoom: 19,
                    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
                }).addTo(locationMap);

                locationMap.on('dblclick', event => {
                    populateLocationFromMap(event.latlng);
                });

                locationMap.getContainer().addEventListener('touchend', event => {
                    if (event.changedTouches.length !== 1) {
                        lastTouchTap = null;
                        return;
                    }

                    const touch = event.changedTouches[0];
                    const time = Date.now();

                    if (lastTouchTap
                        && time - lastTouchTap.time < 350
                        && Math.hypot(touch.clientX - lastTouchTap.x, touch.clientY - lastTouchTap.y) < 30) {
                        const bounds = locationMap.getContainer().getBoundingClientRect();
                        const point = L.point(
                            touch.clientX - bounds.left,
                            touch.clientY - bounds.top
                        );
                        populateLocationFromMap(locationMap.containerPointToLatLng(point));
                        lastTouchTap = null;
                    } else {
                        lastTouchTap = { x: touch.clientX, y: touch.clientY, time };
                    }
                }, { passive: true });
            } else {
                centerMapOnLocation(centerLocation);
            }

            requestAnimationFrame(() => {
                locationMap.invalidateSize();
                centerMapOnLocation(centerLocation);
            });
        }

        document.getElementById('map-toggle').addEventListener('click', () => {
            const panel = document.getElementById('map-panel');
            setMapViewVisible(panel.classList.contains('hidden'));
        });
 
        async function fetchForecast(location) {
            if (!hasCoordinates(location)) {
                throw new Error('The selected location does not have valid coordinates.');
            }
            const params = new URLSearchParams({
                latitude: location.latitude,
                longitude: location.longitude,
                hourly: 'temperature_2m,wind_speed_10m,precipitation_probability',
                daily: 'sunrise,sunset',
                temperature_unit: 'fahrenheit',
                wind_speed_unit: 'mph',
                timezone: TIME_ZONE,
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

            const daily = data.daily;
            const hourly = data.hourly;
            if (!Array.isArray(daily?.time) || daily.time.length !== 7
                || !Array.isArray(daily.sunrise) || daily.sunrise.length !== 7
                || !Array.isArray(daily.sunset) || daily.sunset.length !== 7
                || !Array.isArray(hourly?.time)
                || !Array.isArray(hourly.temperature_2m)
                || !Array.isArray(hourly.wind_speed_10m)
                || !Array.isArray(hourly.precipitation_probability)
                || hourly.temperature_2m.length !== hourly.time.length
                || hourly.wind_speed_10m.length !== hourly.time.length
                || hourly.precipitation_probability.length !== hourly.time.length) {
                throw new Error('Open-Meteo data failure: the seven-day forecast could not be parsed.');
            }

            return data;
        }

        function formatDate(date) {
            return new Intl.DateTimeFormat('en-US', {
                weekday: 'long',
                month: 'short',
                day: 'numeric',
                timeZone: TIME_ZONE
            }).format(new Date(`${date}T12:00:00Z`));
        }

        function formatClock(dateTime) {
            const clock = dateTime?.split('T')[1];
            if (!clock) return 'Unavailable';

            const [hour, minute] = clock.split(':').map(Number);
            if (!Number.isFinite(hour) || !Number.isFinite(minute)) return 'Unavailable';

            return new Intl.DateTimeFormat('en-US', {
                hour: 'numeric',
                minute: '2-digit',
                timeZone: 'UTC'
            }).format(new Date(Date.UTC(2020, 0, 1, hour, minute)));
        }

        function formatHour(hour, startHour) {
            const displayHour = hour % 12 || 12;
            return `${displayHour} ${(displayHour == 12 || hour == startHour) ? hour >= 12 ? 'P' : 'A' : ''}`;
        }

        function svgElement(name, attributes = {}, text = '') {
            const element = document.createElementNS(SVG_NS, name);
            Object.entries(attributes).forEach(([key, value]) => {
                element.setAttribute(key, value);
            });
            if (text) element.textContent = text;
            return element;
        }

        function finiteValues(values) {
            return values.filter(Number.isFinite);
        }

        function linePath(values, xFor, yFor) {
            let path = '';
            let continuing = false;

            values.forEach((value, index) => {
                if (!Number.isFinite(value)) {
                    continuing = false;
                    return;
                }
                path += `${continuing ? ' L' : ' M'} ${xFor(index).toFixed(2)} ${yFor(value).toFixed(2)}`;
                continuing = true;
            });

            return path;
        }

        function makeChart(day, chart) {
            const width = 1000;
            const height = 300;
            const left = 74;
            const right = 68;
            const top = 24;
            const bottom = 48;
            const plotWidth = width - left - right;
            const plotHeight = height - top - bottom;
            const count = day.hours.length;

            const temperatures = finiteValues(day.hours.map(hour => hour.temperature));
            const winds = finiteValues(day.hours.map(hour => hour.wind));

            let temperatureMin = temperatures.length
                ? Math.floor(Math.min(...temperatures) / 5) * 5 : 0;
            let temperatureMax = temperatures.length
                ? Math.ceil(Math.max(...temperatures) / 5) * 5 : 10;
            if (temperatureMin === temperatureMax) {
                temperatureMin -= 5;
                temperatureMax += 5;
            }

            const windMax = Math.max(5, Math.ceil(
                (winds.length ? Math.max(...winds) : 5) / 5
            ) * 5);

            const xFor = index =>
                left + Number(day.hours[index].time.slice(11, 13)) / 24 * plotWidth;
            const yForTemperature = value =>
                top + (temperatureMax - value) / (temperatureMax - temperatureMin) * plotHeight;
            const yForWind = value => top + (windMax - value) / windMax * plotHeight;

            chart.setAttribute('viewBox', `0 0 ${width} ${height}`);
            chart.setAttribute('role', 'img');
            chart.setAttribute(
                'aria-labelledby',
                `${day.date}-chart-title ${day.date}-chart-description`
            );

            chart.append(
                svgElement('title', { id: `${day.date}-chart-title` },
                    `${formatDate(day.date)} hourly weather`),
                svgElement('desc', { id: `${day.date}-chart-description` },
                    'Orange line: temperature in Fahrenheit, left axis. Blue line: wind speed in miles per hour, right axis. Blue bars: precipitation probability.')
            );

            for (let tick = 0; tick <= 4; tick++) {
                const fraction = tick / 4;
                const y = top + fraction * plotHeight;
                const temperature = Math.round(
                    temperatureMax - fraction * (temperatureMax - temperatureMin)
                );
                const wind = Math.round(windMax - fraction * windMax);

                chart.append(
                    svgElement('line', {
                        class: 'grid-line',
                        x1: left, y1: y, x2: width - right, y2: y
                    }),
                    svgElement('text', {
                        x: left - 10, y: y + 4, 'text-anchor': 'end'
                    }, `${temperature}°`),
                    svgElement('text', {
                        x: width - right + 10, y: y + 4, 'text-anchor': 'start'
                    }, `${wind}`)
                );
            }

            // Draw precipitation first so the temperature and wind lines remain visible above it.
            const barWidth = Math.max(1, plotWidth / count * 0.58);
            day.hours.forEach((hour, index) => {
                if (!Number.isFinite(hour.precipitation)) return;
                const chance = Math.max(0, Math.min(100, hour.precipitation));
                const barHeight = chance / 100 * plotHeight;

                chart.appendChild(svgElement('rect', {
                    x: xFor(index) - barWidth / 2,
                    y: top + plotHeight - barHeight,
                    width: barWidth,
                    height: barHeight,
                    fill: '#7dd3fc',
                    opacity: '0.55'
                }));
            });

            chart.append(
                svgElement('line', {
                    class: 'axis-line',
                    x1: left, y1: top, x2: left, y2: top + plotHeight
                }),
                svgElement('line', {
                    class: 'axis-line',
                    x1: width - right, y1: top, x2: width - right, y2: top + plotHeight
                }),
                svgElement('text', {
                    class: 'axis-title',
                    x: 14,
                    y: top + plotHeight / 2,
                    transform: `rotate(-90 14 ${top + plotHeight / 2})`,
                    'text-anchor': 'middle'
                }, 'Temperature (°F)'),
                svgElement('text', {
                    class: 'axis-title',
                    x: width - 12,
                    y: top + plotHeight / 2,
                    transform: `rotate(90 ${width - 12} ${top + plotHeight / 2})`,
                    'text-anchor': 'middle'
                }, 'Wind (mph)')
            );

            // Planning for future enhancement: allow the user to select a time range (i.e. daylight hours) for the chart.
            let startHour = 0;
            let endHour = 24;
            for (let hour = startHour; hour < endHour; hour++) {
                const index = day.hours.findIndex(item =>
                    Number(item.time.slice(11, 13)) === hour
                );
                if (index === -1) return;

                chart.appendChild(svgElement('text', {
                    x: left + hour / 24 * plotWidth,
                    y: height - 14,
                    'text-anchor': hour === 0 ? 'middle' : 'middle'
                }, formatHour(hour, startHour)));
            };

            // chart.appendChild(svgElement('text', {
            //     x: width - right,
            //     y: height - 14,
            //     'text-anchor': 'end'
            // }, '12 A'));

            chart.append(
                svgElement('path', {
                    d: linePath(day.hours.map(hour => hour.temperature), xFor, yForTemperature),
                    fill: 'none',
                    stroke: '#ea580c',
                    'stroke-width': '3',
                    'stroke-linecap': 'round',
                    'stroke-linejoin': 'round'
                }),
                svgElement('path', {
                    d: linePath(day.hours.map(hour => hour.wind), xFor, yForWind),
                    fill: 'none',
                    stroke: '#0369a1',
                    'stroke-width': '3',
                    'stroke-linecap': 'round',
                    'stroke-linejoin': 'round'
                })
            );

            const getMinuteOfDay = dateTime => {
                const clock = dateTime?.split('T')[1];
                if (!clock) return NaN;

                const [hour, minute] = clock.split(':').map(Number);
                return Number.isFinite(hour) && Number.isFinite(minute)
                    ? hour * 60 + minute
                    : NaN;
            };

            const sunriseMinute = getMinuteOfDay(day.sunrise);
            const sunsetMinute = getMinuteOfDay(day.sunset);

            if (Number.isFinite(sunriseMinute) && Number.isFinite(sunsetMinute)) {
                const shadeColor = '#64748b';
                const shadeOpacity = '0.42';
                const xAtMinute = minute =>
                    left + Math.max(0, Math.min(1440, minute)) / 1440 * plotWidth;
                const dawnStart = Math.max(0, sunriseMinute - 30);
                const duskStart = Math.max(0, sunsetMinute - 30);
                const dawnId = `dawn-${day.date}`;
                const duskId = `dusk-${day.date}`;

                const dawnGradient = svgElement('linearGradient', {
                    id: dawnId,
                    gradientUnits: 'userSpaceOnUse',
                    x1: xAtMinute(dawnStart),
                    y1: top,
                    x2: xAtMinute(sunriseMinute),
                    y2: top
                });
                dawnGradient.append(
                    svgElement('stop', {
                        offset: '0%',
                        'stop-color': shadeColor,
                        'stop-opacity': shadeOpacity
                    }),
                    svgElement('stop', {
                        offset: '100%',
                        'stop-color': shadeColor,
                        'stop-opacity': '.01'
                    })
                );

                const duskGradient = svgElement('linearGradient', {
                    id: duskId,
                    gradientUnits: 'userSpaceOnUse',
                    x1: xAtMinute(duskStart),
                    y1: top,
                    x2: xAtMinute(sunsetMinute),
                    y2: top
                });
                duskGradient.append(
                    svgElement('stop', {
                        offset: '0%',
                        'stop-color': shadeColor,
                        'stop-opacity': '.01'
                    }),
                    svgElement('stop', {
                        offset: '100%',
                        'stop-color': shadeColor,
                        'stop-opacity': shadeOpacity
                    })
                );

                const definitions = svgElement('defs');
                definitions.append(dawnGradient, duskGradient);
                chart.appendChild(definitions);

                if (dawnStart > 0) {
                    chart.appendChild(svgElement('rect', {
                        x: left,
                        y: top,
                        width: xAtMinute(dawnStart) - left,
                        height: plotHeight,
                        fill: shadeColor,
                        opacity: shadeOpacity
                    }));
                }

                if (sunriseMinute > dawnStart) {
                    chart.appendChild(svgElement('rect', {
                        x: xAtMinute(dawnStart),
                        y: top,
                        width: xAtMinute(sunriseMinute) - xAtMinute(dawnStart),
                        height: plotHeight,
                        fill: `url(#${dawnId})`
                    }));
                }

                if (sunsetMinute > duskStart) {
                    chart.appendChild(svgElement('rect', {
                        x: xAtMinute(duskStart),
                        y: top,
                        width: xAtMinute(sunsetMinute) - xAtMinute(duskStart),
                        height: plotHeight,
                        fill: `url(#${duskId})`
                    }));
                }

                if (sunsetMinute < 1440) {
                    chart.appendChild(svgElement('rect', {
                        x: xAtMinute(sunsetMinute),
                        y: top,
                        width: left + plotWidth - xAtMinute(sunsetMinute),
                        height: plotHeight,
                        fill: shadeColor,
                        opacity: shadeOpacity
                    }));
                }
            }

            const twilightBufferMinutes = 30;
            const daytimeStart = Math.max(0, sunriseMinute - twilightBufferMinutes);
            const daytimeEnd = Math.min(1440, sunsetMinute + twilightBufferMinutes);

            const daylightTemperatures = day.hours
                .map((hour, index) => ({
                    index,
                    time: getMinuteOfDay(hour.time),
                    temperature: hour.temperature
                }))
                .filter(point =>
                    Number.isFinite(point.temperature)
                    && Number.isFinite(point.time)
                    && point.time >= daytimeStart
                    && point.time <= daytimeEnd
                );

            if (daylightTemperatures.length) {
                const high = daylightTemperatures.reduce((best, point) =>
                    point.temperature > best.temperature ? point : best
                );
                const low = daylightTemperatures.reduce((best, point) =>
                    point.temperature < best.temperature ? point : best
                );
                const samePoint = high.index === low.index;

                [
                    { label: 'H', point: high },
                    { label: 'L', point: low }
                ].forEach(({ label, point }) => {
                    const x = xFor(point.index);
                    const y = yForTemperature(point.temperature);
                    const offsetX = samePoint ? (label === 'H' ? 18 : -18) : 0;

                    chart.append(
                        svgElement('circle', {
                            class: 'extreme-point',
                            cx: x,
                            cy: y,
                            r: 4
                        }),
                        svgElement('text', {
                            class: 'point-label',
                            x: x + offsetX,
                            y: Math.max(top + 14, y - 10),
                            'text-anchor': samePoint
                                ? (label === 'H' ? 'start' : 'end')
                                : 'middle'
                        }, `${label} ${Math.round(point.temperature)}°`)
                    );
                });
            }

            return chart;
        }

        function showError(message) {
            document.getElementById('error-message').textContent = message;
            document.getElementById('loading').classList.add('hidden');
            document.getElementById('error').classList.remove('hidden');
        }

        function hideError() {
            document.getElementById('error').classList.add('hidden');
        }

        function showCredits() {
            document.getElementById('retrieved-at').textContent =
                new Intl.DateTimeFormat('en-US', {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                    timeZone: TIME_ZONE
                }).format(new Date());

            document.getElementById('credits').classList.remove('hidden');
        }

        function hideCredits() {
            document.getElementById('credits').classList.add('hidden');
        }

        async function updateForecast() {
            const requestId = ++forecastRequestId;
            const location = selectedLocation;
            hideError();
            hideCredits();
            document.getElementById('loading').classList.remove('hidden');

            const forecast = document.getElementById('forecast');
            forecast.replaceChildren();

            if (!location) {
                document.getElementById('loading').classList.add('hidden');
                return;
            }

            try {
                const data = await fetchForecast(location);
                if (requestId !== forecastRequestId) return;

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
                        precipitation: data.hourly.precipitation_probability[index]
                    });
                });

                if (data.daily.time.some(date => days[date].hours.length === 0)) {
                    throw new Error('Open-Meteo data failure: hourly data is missing for one or more days.');
                }

                const cards = document.createDocumentFragment();
                const cardTemplate = document.getElementById('forecast-card-template');
                data.daily.time.forEach(date => {
                    const day = days[date];
                    const card = cardTemplate.content.firstElementChild.cloneNode(true);
                    card.querySelector('[data-day-title]').textContent = formatDate(day.date);
                    card.querySelector('[data-sunrise]').textContent = formatClock(day.sunrise);
                    card.querySelector('[data-sunset]').textContent = formatClock(day.sunset);
                    makeChart(day, card.querySelector('[data-weather-chart]'));
                    cards.appendChild(card);
                });

                forecast.appendChild(cards);
                document.getElementById('loading').classList.add('hidden');
                showCredits();
            } catch (error) {
                if (requestId !== forecastRequestId) return;
                document.getElementById('loading').classList.add('hidden');
                showError(error instanceof Error ? error.message : String(error));
                console.error(error);
            }
        }

        function validateLocationState(value) {
            if (!value || !Array.isArray(value.locations)
                || !(value.selectedId === null || typeof value.selectedId === 'string')) {
                throw new Error('Saved location data is invalid.');
            }

            const ids = new Set();
            const locations = value.locations.map(location => {
                if (!location || typeof location.id !== 'string' || !location.id
                    || location.id === CURRENT_LOCATION_ID
                    || typeof location.name !== 'string' || !location.name.trim()
                    || !Number.isFinite(location.latitude)
                    || location.latitude < -90 || location.latitude > 90
                    || !Number.isFinite(location.longitude)
                    || location.longitude < -180 || location.longitude > 180
                    || ids.has(location.id)) {
                    throw new Error('Saved location data is invalid.');
                }
                ids.add(location.id);

                return {
                    id: location.id,
                    name: location.name.trim(),
                    latitude: location.latitude,
                    longitude: location.longitude
                };
            });

            if (value.selectedId !== null
                && value.selectedId !== CURRENT_LOCATION_ID
                && !ids.has(value.selectedId)) {
                throw new Error('The saved selected location does not exist.');
            }

            return { locations, selectedId: value.selectedId };
        }

        function loadLocationState() {
            const saved = localStorage.getItem(LOCATION_STORAGE_KEY);
            if (saved === null) {
                const initial = {
                    locations: [],
                    selectedId: CURRENT_LOCATION_ID
                };
                localStorage.setItem(LOCATION_STORAGE_KEY, JSON.stringify(initial));
                return initial;
            }

            let parsed;
            try {
                parsed = JSON.parse(saved);
            } catch {
                throw new Error('Saved locations could not be read from local storage.');
            }

            return validateLocationState(parsed);
        }

        function persistLocationState(nextState) {
            const validated = validateLocationState(nextState);
            localStorage.setItem(LOCATION_STORAGE_KEY, JSON.stringify(validated));
            locationState = validated;
            selectedLocation = validated.selectedId === CURRENT_LOCATION_ID
                ? currentLocation
                : validated.locations.find(location => location.id === validated.selectedId) || null;

            centerMapOnSelectedLocation();
            document.getElementById('subtitle-location').textContent =
                selectedLocation?.name || 'Add or select a location';

            renderLocationList();
        }

        function showLocationError(error) {
            const message = error instanceof Error ? error.message : String(error);
            const element = document.getElementById('location-error');
            element.textContent = message;
            element.classList.remove('hidden');
            console.error(error);
        }

        function clearLocationError() {
            const element = document.getElementById('location-error');
            element.textContent = '';
            element.classList.add('hidden');
        }

        function setLocationManagerOpen(open) {
            if (open && locationState) {
                renderLocationList();
            }
            if (!open && (!selectedLocation || !hasCoordinates(selectedLocation))) {
                open = true;
            }
            if (!open) setMapViewVisible(false);
            document.getElementById('location-manager').classList.toggle('hidden', !open);
            document.getElementById('dashboard-content').classList.toggle('hidden', open);
            document.getElementById('location-toggle').setAttribute('aria-expanded', String(open));
        }

        function resetLocationForm() {
            document.getElementById('location-form').reset();
            document.getElementById('location-edit-id').value = '';
            document.getElementById('location-form-heading').textContent = 'Add a location';
            document.getElementById('location-save').textContent = 'Add location';
        }

        async function selectCurrentLocation() {
            clearLocationError();

            try {
                if (!hasCoordinates(currentLocation)) {
                    currentLocation = await requestCurrentLocation();
                }

                persistLocationState({
                    ...locationState,
                    selectedId: CURRENT_LOCATION_ID
                });
                setLocationManagerOpen(false);
                updateForecast();
            } catch (error) {
                showLocationError(error);
            }
        }

        function renderLocationList() {
            const list = document.getElementById('location-list');
            const empty = document.getElementById('location-empty');
            list.replaceChildren();

            const locations = locationState?.locations || [];
            empty.classList.toggle('hidden', locations.length > 0);

            const currentRow = document.getElementById('current-location-template')
                .content.firstElementChild.cloneNode(true);
            const currentSelect = currentRow.querySelector('[data-location-select]');
            currentSelect.textContent =
                `${CURRENT_LOCATION_NAME} — Latitude: ${formatCoordinate(currentLocation.latitude)}, `
                + `Longitude: ${formatCoordinate(currentLocation.longitude)}`;
            currentSelect.setAttribute(
                'aria-pressed',
                String(locationState?.selectedId === CURRENT_LOCATION_ID)
            );
            currentSelect.addEventListener('click', selectCurrentLocation);

            list.appendChild(currentRow);

            locations.forEach(location => {
                const row = document.getElementById('saved-location-template')
                    .content.firstElementChild.cloneNode(true);
                const select = row.querySelector('[data-location-select]');
                select.textContent = `${location.name} (${location.latitude}, ${location.longitude})`;
                select.setAttribute('aria-pressed', String(location.id === selectedLocation?.id));
                select.addEventListener('click', () => {
                    try {
                        persistLocationState({
                            ...locationState,
                            selectedId: location.id
                        });
                        clearLocationError();
                        setLocationManagerOpen(false);
                        updateForecast();
                    } catch (error) {
                        showLocationError(error);
                    }
                });

                const edit = row.querySelector('[data-location-edit]');
                edit.setAttribute('aria-label', `Edit ${location.name}`);
                edit.addEventListener('click', () => {
                    document.getElementById('location-edit-id').value = location.id;
                    document.getElementById('location-name').value = location.name;
                    document.getElementById('location-latitude').value = location.latitude;
                    document.getElementById('location-longitude').value = location.longitude;
                    document.getElementById('location-form-heading').textContent = `Edit ${location.name}`;
                    document.getElementById('location-save').textContent = 'Save changes';
                    setMapViewVisible(true, location);
                    document.getElementById('location-name').focus();
                });

                const remove = row.querySelector('[data-location-delete]');
                remove.setAttribute('aria-label', `Delete ${location.name}`);
                remove.addEventListener('click', () => {
                    if (!window.confirm(`Delete "${location.name}"?`)) return;

                    const remaining = locationState.locations.filter(item => item.id !== location.id);
                    const nextSelectedId = locationState.selectedId === location.id
                        ? (remaining[0]?.id ?? CURRENT_LOCATION_ID)
                        : locationState.selectedId;

                    try {
                        persistLocationState({
                            locations: remaining,
                            selectedId: nextSelectedId
                        });
                        clearLocationError();
                        resetLocationForm();
                        if (locationState.selectedId === CURRENT_LOCATION_ID) {
                            selectCurrentLocation();
                        } else {
                            updateForecast();
                        }
                    } catch (error) {
                        showLocationError(error);
                    }
                });

                list.appendChild(row);
            });

        }

        async function initializeLocations() {
            let storageError = null;

            try {
                locationState = loadLocationState();
            } catch (error) {
                storageError = error;
                locationState = { locations: [], selectedId: CURRENT_LOCATION_ID };
            }

            currentLocation = {
                id: CURRENT_LOCATION_ID,
                name: CURRENT_LOCATION_NAME,
                latitude: null,
                longitude: null
            };

            selectedLocation = locationState.selectedId === CURRENT_LOCATION_ID
                ? currentLocation
                : locationState.locations.find(
                    location => location.id === locationState.selectedId
                ) || null;

            document.getElementById('subtitle-location').textContent =
                selectedLocation?.name || 'Add or select a location';

            renderLocationList();

            if (locationState.selectedId !== CURRENT_LOCATION_ID) {
                setLocationManagerOpen(false);
                updateForecast();
            }

            let geolocationError = null;
            try {
                currentLocation = await requestCurrentLocation();
            } catch (error) {
                geolocationError = error;
            }

            selectedLocation = locationState.selectedId === CURRENT_LOCATION_ID
                ? currentLocation
                : locationState.locations.find(
                    location => location.id === locationState.selectedId
                ) || null;

            document.getElementById('subtitle-location').textContent =
                selectedLocation?.name || 'Add or select a location';

            renderLocationList();

            const currentSelected = locationState.selectedId === CURRENT_LOCATION_ID;
            const currentUnavailable = currentSelected && !hasCoordinates(currentLocation);

            if (currentSelected && !currentUnavailable) {
                updateForecast();
            } else if (currentUnavailable) {
                document.getElementById('loading').classList.add('hidden');
            }

            const managerShouldOpen = Boolean(storageError) || currentUnavailable;
            setLocationManagerOpen(managerShouldOpen);

            if (storageError) {
                showLocationError(storageError);
            } else if (currentUnavailable) {
                showLocationError(
                    geolocationError || new Error('Current Location coordinates are unavailable.')
                );
            }
        }

        document.getElementById('location-toggle').addEventListener('click', () => {
            const manager = document.getElementById('location-manager');
            setLocationManagerOpen(manager.classList.contains('hidden'));
        });

        document.getElementById('location-done').addEventListener('click', () => {
            setLocationManagerOpen(false);
        });

        document.getElementById('location-cancel').addEventListener('click', resetLocationForm);

        document.getElementById('location-form').addEventListener('submit', event => {
            event.preventDefault();
            clearLocationError();

            const editId = document.getElementById('location-edit-id').value;
            const name = document.getElementById('location-name').value.trim();
            const latitude = Number(document.getElementById('location-latitude').value);
            const longitude = Number(document.getElementById('location-longitude').value);

            if (!name || !Number.isFinite(latitude) || latitude < -90 || latitude > 90
                || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
                showLocationError(new Error('Enter a name, latitude from -90 to 90, and longitude from -180 to 180.'));
                return;
            }

            const id = editId || `location-${Date.now()}-${Math.random().toString(36).slice(2)}`;
            const updatedLocation = { id, name, latitude, longitude };
            const exists = locationState.locations.some(location => location.id === id);
            const locations = exists
                ? locationState.locations.map(location => location.id === id ? updatedLocation : location)
                : [...locationState.locations, updatedLocation];

            try {
                persistLocationState({
                    locations,
                    selectedId: exists ? locationState.selectedId : id
                });
                resetLocationForm();

                if (!exists || locationState.selectedId === id) {
                    updateForecast();
                }
            } catch (error) {
                showLocationError(error);
            }
        });

        document.getElementById('refresh-button').addEventListener('click', updateForecast);
        document.getElementById('refresh-data-button').addEventListener('click', updateForecast);
        initializeLocations();

        function hasCoordinates(location) {
            return Number.isFinite(location?.latitude)
                && Number.isFinite(location?.longitude);
        }

        function formatCoordinate(value) {
            return Number.isFinite(value) ? value.toFixed(5) : 'Unavailable';
        }

        function requestCurrentLocation() {
            if (!navigator.geolocation) {
                return Promise.reject(new Error('This browser does not support location access.'));
            }

            return new Promise((resolve, reject) => {
                navigator.geolocation.getCurrentPosition(
                    ({ coords }) => {
                        if (!Number.isFinite(coords.latitude) || !Number.isFinite(coords.longitude)) {
                            reject(new Error('The browser returned invalid location coordinates.'));
                            return;
                        }

                        resolve({
                            id: CURRENT_LOCATION_ID,
                            name: CURRENT_LOCATION_NAME,
                            latitude: coords.latitude,
                            longitude: coords.longitude
                        });
                    },
                    error => reject(new Error(`Current Location unavailable: ${error.message}`)),
                    { enableHighAccuracy: false, maximumAge: 60000, timeout: 10000 }
                );
            });
        }
