        const TIME_ZONE = 'America/New_York';
        const SVG_NS = 'http://www.w3.org/2000/svg';

        const LOCATION_STORAGE_KEY = 'my-weather-locations-v1';
        const SETTINGS_STORAGE_KEY = 'my-weather-settings-v1';
        const CURRENT_LOCATION_ID = 'current-location';
        const CURRENT_LOCATION_NAME = 'Current Location';
        const BOOLEAN_SETTING_FIELDS = [
            ['showDaylightOnly', 'show-daylight-only'],
            ['showFreezeLine', 'show-freeze-line'],
            ['showHourLines', 'show-hour-lines'],
            ['scaleChartsTemperature', 'scale-charts-temperature'],
            ['scaleChartsWindspeed', 'scale-charts-windspeed'],
            ['labelAllTemperatures', 'label-all-temperatures'],
            ['labelWindSpeedsDirections', 'label-wind-speeds-directions'],
            ['hideLegend', 'hide-legend']
        ];

        let currentLocation = {
            id: CURRENT_LOCATION_ID,
            name: CURRENT_LOCATION_NAME,
            latitude: null,
            longitude: null
        };
        let locationState = null;
        let selectedLocation = null;
        let forecastRequestId = 0;
        let currentForecastDays = null;
        let autoRefreshTimeout = null;
        let panelToReopen = null;

        let locationMap = null;
        let mapMarker = null;
        let locationManagerMapState = null;
        let lastMapPoint = null;
        let lastTouchTap = null;
        let mapSelectionVersion = 0;
        let nextNominatimRequestAt = 0;
        let nominatimQueue = Promise.resolve();
        const reverseGeocodeCache = new Map();

        function setMapMarkerForLocation(location) {
            if (!locationMap) return;

            if (hasCoordinates(location)) {
                const center = [location.latitude, location.longitude];
                if (mapMarker) {
                    mapMarker.setLatLng(center);
                } else {
                    mapMarker = L.marker(center).addTo(locationMap);
                }
                return;
            }

            if (mapMarker) {
                locationMap.removeLayer(mapMarker);
                mapMarker = null;
            }
        }

        function centerMapOnLocation(location) {
            if (!locationMap) return;

            if (hasCoordinates(location)) {
                locationMap.setView(
                    [location.latitude, location.longitude],
                    Math.max(locationMap.getZoom(), 13)
                );
            } else {
                locationMap.setView([0, 0], 2);
            }
            setMapMarkerForLocation(location);
        }

        function centerMapOnSelectedLocation() {
            centerMapOnLocation(selectedLocation);
        }

        function reverseGeocode(latitude, longitude) {
            const key = `${roundCoordinate(latitude).toFixed(6)},${roundCoordinate(longitude).toFixed(6)}`;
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
            const latitude = roundCoordinate(latlng.lat);
            const longitude = roundCoordinate(latlng.lng);
            if (lastMapPoint
                && now - lastMapPoint.time < 500
                && Math.abs(lastMapPoint.latitude - latitude) < 0.00001
                && Math.abs(lastMapPoint.longitude - longitude) < 0.00001) {
                return;
            }

            lastMapPoint = {
                time: now,
                latitude,
                longitude
            };

            const latitudeInput = document.getElementById('location-latitude');
            const longitudeInput = document.getElementById('location-longitude');
            const nameInput = document.getElementById('location-name');

            latitudeInput.value = formatCoordinate(latitude);
            longitudeInput.value = formatCoordinate(longitude);

            if (mapMarker) {
                mapMarker.setLatLng(latlng);
            } else {
                mapMarker = L.marker(latlng).addTo(locationMap);
            }

            if (nameInput.value.trim()) return;

            const coordinateName = `${formatCoordinate(latitude)}, ${formatCoordinate(longitude)}`;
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

        function setMapViewVisible(
            visible,
            centerLocation = selectedLocation,
            savedView = null
        ) {
            const panel = document.getElementById('map-panel');
            const toggle = document.getElementById('map-toggle');
            const hasSavedView = savedView
                && Array.isArray(savedView.center)
                && savedView.center.length === 2
                && savedView.center.every(Number.isFinite)
                && Number.isFinite(savedView.zoom);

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
                const center = hasSavedView
                    ? savedView.center
                    : hasSelectedCoordinates
                        ? [centerLocation.latitude, centerLocation.longitude]
                        : [0, 0];
                const zoom = hasSavedView
                    ? savedView.zoom
                    : hasSelectedCoordinates ? 13 : 2;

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
            } else if (hasSavedView) {
                locationMap.setView(savedView.center, savedView.zoom, { animate: false });
            } else {
                centerMapOnLocation(centerLocation);
            }

            requestAnimationFrame(() => {
                locationMap.invalidateSize();
                if (hasSavedView) {
                    requestAnimationFrame(() => {
                        locationMap.setView(
                            savedView.center,
                            savedView.zoom,
                            { animate: false }
                        );
                        setMapMarkerForLocation(centerLocation);
                    });
                } else {
                    centerMapOnLocation(centerLocation);
                }
            });
        }

        document.getElementById('map-toggle').addEventListener('click', () => {
            const panel = document.getElementById('map-panel');
            const shouldShow = panel.classList.contains('hidden');
            setMapViewVisible(
                shouldShow,
                selectedLocation,
                shouldShow ? locationManagerMapState : null
            );
            if (shouldShow && !panel.classList.contains('hidden')) {
                locationManagerMapState = null;
            }
        });
 
        async function fetchForecast(location) {
            if (!hasCoordinates(location)) {
                throw new Error('The selected location does not have valid coordinates.');
            }
            const params = new URLSearchParams({
                latitude: location.latitude,
                longitude: location.longitude,
                hourly: 'temperature_2m,wind_speed_10m,wind_direction_10m,precipitation_probability',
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

        function makeChart(day, chart, sharedScales) {
            const width = 1000;
            const height = 300;
            const left = 74;
            const right = 68;
            const top = 24;
            const bottom = 48;
            const plotWidth = width - left - right;
            const plotHeight = height - top - bottom;
            const showFreezeLine = document.getElementById('show-freeze-line').checked;
            const showHourLines = document.getElementById('show-hour-lines').checked;
            const labelAllTemperatures = document.getElementById('label-all-temperatures').checked;
            const labelWindSpeedsDirections =
                document.getElementById('label-wind-speeds-directions').checked;
            const minimumRainChance = Number(
                document.getElementById('rain-chance-minimum').value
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
            const twilightBufferMinutes = 30;
            const daytimeStart = Math.max(0, sunriseMinute - twilightBufferMinutes);
            const daytimeEnd = Math.min(1440, sunsetMinute + twilightBufferMinutes);
            const daylightHours = day.hours.filter(hour => {
                const minute = getMinuteOfDay(hour.time);
                return Number.isFinite(minute)
                    && minute >= daytimeStart
                    && minute <= daytimeEnd;
            });
            const showDaylightRange = document.getElementById('show-daylight-only').checked
                && Number.isFinite(daytimeStart)
                && Number.isFinite(daytimeEnd)
                && daytimeEnd > daytimeStart
                && daylightHours.length > 0;
            const hours = showDaylightRange ? daylightHours : day.hours;
            const visibleStartMinute = showDaylightRange ? daytimeStart : 0;
            const visibleEndMinute = showDaylightRange ? daytimeEnd : 1440;
            const count = hours.length;

            const temperatures = finiteValues(hours.map(hour => hour.temperature));
            const winds = finiteValues(hours.map(hour => hour.wind));

            let temperatureMin = temperatures.length
                ? Math.floor(Math.min(...temperatures) / 5) * 5 : 0;
            let temperatureMax = temperatures.length
                ? Math.ceil(Math.max(...temperatures) / 5) * 5 : 10;
            if (temperatureMin === temperatureMax) {
                temperatureMin -= 5;
                temperatureMax += 5;
            }
            if (sharedScales.temperature) {
                temperatureMin = sharedScales.temperature.minimum;
                temperatureMax = sharedScales.temperature.maximum;
            }

            let windMin = 0;
            const windMax = Math.max(5, Math.ceil(
                (winds.length ? Math.max(...winds) : 5) / 5
            ) * 5);
            let chartWindMax = windMax;
            if (sharedScales.wind) {
                windMin = sharedScales.wind.minimum;
                chartWindMax = sharedScales.wind.maximum;
            }
            const hasFreezeLine = showFreezeLine
                && temperatureMin <= 32
                && temperatureMax >= 32;

            const xFor = index =>
                left + (getMinuteOfDay(hours[index].time) - visibleStartMinute)
                    / (visibleEndMinute - visibleStartMinute) * plotWidth;
            const xAtMinute = minute =>
                left + (Math.max(visibleStartMinute, Math.min(visibleEndMinute, minute))
                    - visibleStartMinute) / (visibleEndMinute - visibleStartMinute) * plotWidth;
            const yForTemperature = value =>
                top + (temperatureMax - value) / (temperatureMax - temperatureMin) * plotHeight;
            const yForWind = value =>
                top + (chartWindMax - value) / (chartWindMax - windMin) * plotHeight;

            chart.setAttribute('viewBox', `0 0 ${width} ${height}`);
            chart.setAttribute('role', 'img');
            chart.setAttribute(
                'aria-labelledby',
                `${day.date}-chart-title ${day.date}-chart-description`
            );

            const chartDescription = [
                'Orange line: temperature in Fahrenheit, left axis. Blue line: wind speed in miles per hour, right axis. Blue bars: precipitation probability.',
                sharedScales.temperature && 'All charts use the same weekly temperature scale.',
                sharedScales.wind && 'All charts use the same weekly wind speed scale.',
                showHourLines && 'Light grey vertical lines mark each visible hour.',
                hasFreezeLine && 'A dashed blue horizontal line marks 32 degrees Fahrenheit.',
                labelAllTemperatures
                    ? 'Temperature values are labeled for each hour.'
                    : 'Labels mark daytime high and low temperatures and the nighttime low when nighttime hours are visible.',
                labelWindSpeedsDirections
                    && 'Wind speeds and direction arrows are labeled for each hour; a downward arrow indicates wind from the north.',
                minimumRainChance > 0
                    && `Precipitation chances of ${minimumRainChance} percent or higher are labeled near the bottom.`
            ].filter(Boolean).join(' ');

            chart.append(
                svgElement('title', { id: `${day.date}-chart-title` },
                    `${formatDate(day.date)} hourly weather`),
                svgElement('desc', { id: `${day.date}-chart-description` },
                    chartDescription)
            );

            for (let tick = 0; tick <= 4; tick++) {
                const fraction = tick / 4;
                const y = top + fraction * plotHeight;
                const temperature = Math.round(
                    temperatureMax - fraction * (temperatureMax - temperatureMin)
                );
                const wind = Math.round(chartWindMax - fraction * (chartWindMax - windMin));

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

            const startHour = Math.ceil(visibleStartMinute / 60);
            const endHour = Math.min(23, Math.floor(visibleEndMinute / 60));
            if (showHourLines) {
                for (let hour = startHour; hour <= endHour; hour++) {
                    const x = xAtMinute(hour * 60);
                    chart.appendChild(svgElement('line', {
                        class: 'hour-line',
                        x1: x,
                        y1: top,
                        x2: x,
                        y2: top + plotHeight
                    }));
                }
            }

            // Draw precipitation first so the temperature and wind lines remain visible above it.
            const barWidth = Math.max(1, plotWidth / count * 0.58);
            const precipitationLabels = [];
            hours.forEach((hour, index) => {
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

                if (minimumRainChance > 0 && chance >= minimumRainChance) {
                    precipitationLabels.push(svgElement('text', {
                        class: 'precipitation-label',
                        x: xFor(index),
                        y: top + plotHeight - 5,
                        'text-anchor': 'middle'
                    }, `${Math.round(chance)}%`));
                }
            });

            if (hasFreezeLine) {
                const y = yForTemperature(32);
                chart.appendChild(svgElement('line', {
                    class: 'freeze-line',
                    x1: left,
                    y1: y,
                    x2: width - right,
                    y2: y
                }));
            }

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
                    class: 'axis-title temperature-axis-title',
                    x: 14,
                    y: top + plotHeight / 2,
                    transform: `rotate(-90 14 ${top + plotHeight / 2})`,
                    'text-anchor': 'middle'
                }, 'Temperature (°F)'),
                svgElement('text', {
                    class: 'axis-title wind-axis-title',
                    x: width - 12,
                    y: top + plotHeight / 2,
                    transform: `rotate(90 ${width - 12} ${top + plotHeight / 2})`,
                    'text-anchor': 'middle'
                }, 'Wind (mph)')
            );

            for (let hour = startHour; hour <= endHour; hour++) {
                chart.appendChild(svgElement('text', {
                    x: xAtMinute(hour * 60),
                    y: height - 14,
                    'text-anchor': 'middle'
                }, formatHour(hour, startHour)));
            };

            // chart.appendChild(svgElement('text', {
            //     x: width - right,
            //     y: height - 14,
            //     'text-anchor': 'end'
            // }, '12 A'));

            chart.append(
                svgElement('path', {
                    d: linePath(hours.map(hour => hour.temperature), xFor, yForTemperature),
                    fill: 'none',
                    stroke: '#ea580c',
                    'stroke-width': '3',
                    'stroke-linecap': 'round',
                    'stroke-linejoin': 'round'
                }),
                svgElement('path', {
                    d: linePath(hours.map(hour => hour.wind), xFor, yForWind),
                    fill: 'none',
                    stroke: '#0369a1',
                    'stroke-width': '3',
                    'stroke-linecap': 'round',
                    'stroke-linejoin': 'round'
                })
            );

            if (Number.isFinite(sunriseMinute) && Number.isFinite(sunsetMinute)) {
                const shadeColor = '#64748b';
                const shadeOpacity = '0.42';
                const dawnStart = Math.max(0, sunriseMinute - twilightBufferMinutes);
                const duskStart = Math.max(0, sunsetMinute - twilightBufferMinutes);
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

                if (dawnStart > visibleStartMinute) {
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

            const temperaturePoints = hours
                .map((hour, index) => ({
                    index,
                    time: getMinuteOfDay(hour.time),
                    temperature: hour.temperature
                }))
                .filter(point =>
                    Number.isFinite(point.temperature)
                    && Number.isFinite(point.time)
                );

            const daytimeTemperatures = temperaturePoints.filter(point =>
                point.time >= daytimeStart && point.time <= daytimeEnd
            );
            const nighttimeTemperatures = temperaturePoints.filter(point =>
                point.time < daytimeStart || point.time > daytimeEnd
            );
            const appendTemperatureExtreme = (label, point, offsetX = 0) => {
                const x = xFor(point.index);
                const y = yForTemperature(point.temperature);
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
                        'text-anchor': offsetX === 0 ? 'middle' : (offsetX > 0 ? 'start' : 'end')
                    }, `${label} ${Math.round(point.temperature)}°`)
                );
            };

            if (labelAllTemperatures) {
                temperaturePoints.forEach(point => {
                    const x = xFor(point.index);
                    const y = Math.max(top + 14, yForTemperature(point.temperature) - 8);
                    chart.appendChild(svgElement('text', {
                        class: 'temperature-value-label',
                        x,
                        y,
                        'text-anchor': 'middle'
                    }, `${Math.round(point.temperature)}°`));
                });
            } else {
                if (daytimeTemperatures.length) {
                    const high = daytimeTemperatures.reduce((best, point) =>
                        point.temperature > best.temperature ? point : best
                    );
                    const low = daytimeTemperatures.reduce((best, point) =>
                        point.temperature < best.temperature ? point : best
                    );
                    const samePoint = high.index === low.index;

                    appendTemperatureExtreme('H', high, samePoint ? 18 : 0);
                    appendTemperatureExtreme('L', low, samePoint ? -18 : 0);
                }

                if (!showDaylightRange && nighttimeTemperatures.length) {
                    const low = nighttimeTemperatures.reduce((best, point) =>
                        point.temperature < best.temperature ? point : best
                    );
                    appendTemperatureExtreme('L', low);
                }
            }

            if (labelWindSpeedsDirections) {
                hours.forEach((hour, index) => {
                    if (!Number.isFinite(hour.wind)) return;

                    const x = xFor(index);
                    const y = yForWind(hour.wind);
                    chart.appendChild(svgElement('text', {
                        class: 'wind-speed-label',
                        x,
                        y: Math.min(top + plotHeight - 2, y + 14),
                        'text-anchor': 'middle'
                    }, `${Math.round(hour.wind)}`));

                    if (Number.isFinite(hour.windDirection)) {
                        const arrowY = Math.max(top + 10, y - 12);
                        const direction = ((hour.windDirection % 360) + 360) % 360;
                        chart.appendChild(svgElement('text', {
                            class: 'wind-direction-arrow',
                            x,
                            y: arrowY,
                            transform: `rotate(${direction} ${x} ${arrowY})`,
                            'text-anchor': 'middle'
                        }, '↓'));
                    }
                });
            }

            precipitationLabels.forEach(label => chart.appendChild(label));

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

        function renderForecast(days) {
            const cards = document.createDocumentFragment();
            const cardTemplate = document.getElementById('forecast-card-template');
            const sharedScales = { temperature: null, wind: null };
            const scaleTemperature = document.getElementById('scale-charts-temperature').checked;
            const scaleWind = document.getElementById('scale-charts-windspeed').checked;

            if (scaleTemperature) {
                const temperatures = finiteValues(
                    days.flatMap(day => day.hours.map(hour => hour.temperature))
                );
                if (temperatures.length) {
                    let minimum = Math.floor(Math.min(...temperatures) / 5) * 5;
                    let maximum = Math.ceil(Math.max(...temperatures) / 5) * 5;
                    if (minimum === maximum) {
                        minimum -= 5;
                        maximum += 5;
                    }
                    sharedScales.temperature = { minimum, maximum };
                }
            }

            if (scaleWind) {
                const winds = finiteValues(
                    days.flatMap(day => day.hours.map(hour => hour.wind))
                );
                if (winds.length) {
                    let minimum = Math.min(...winds);
                    let maximum = Math.max(...winds);
                    if (minimum === maximum) {
                        minimum = 0;
                        maximum = Math.max(5, Math.ceil(maximum / 5) * 5);
                    }
                    sharedScales.wind = { minimum, maximum };
                }
            }

            days.forEach(day => {
                const card = cardTemplate.content.firstElementChild.cloneNode(true);
                card.querySelector('[data-day-title]').textContent = formatDate(day.date);
                card.querySelector('[data-sunrise]').textContent = formatClock(day.sunrise);
                card.querySelector('[data-sunset]').textContent = formatClock(day.sunset);
                card.querySelector('.chart-legend').classList.toggle(
                    'hidden',
                    document.getElementById('hide-legend').checked
                );
                makeChart(day, card.querySelector('[data-weather-chart]'), sharedScales);
                cards.appendChild(card);
            });

            document.getElementById('forecast').replaceChildren(cards);
        }

        function rerenderForecastForSettings() {
            if (!currentForecastDays) return;

            try {
                renderForecast(currentForecastDays);
            } catch (error) {
                document.getElementById('forecast').replaceChildren();
                hideCredits();
                showError(error instanceof Error ? error.message : String(error));
                console.error(error);
            }
        }

        function scheduleAutoRefresh() {
            if (autoRefreshTimeout !== null) {
                clearTimeout(autoRefreshTimeout);
                autoRefreshTimeout = null;
            }

            const time = Number(document.getElementById('auto-refresh-time').value);
            if (!Number.isInteger(time) || time <= 0) return;

            const units = document.getElementById('auto-refresh-units').value;
            const millisecondsPerUnit = units === 'hours' ? 60 * 60 * 1000 : 60 * 1000;
            autoRefreshTimeout = setTimeout(refreshForecastAutomatically, time * millisecondsPerUnit);
        }

        async function refreshForecastAutomatically() {
            autoRefreshTimeout = null;
            try {
                await updateForecast();
            } catch (error) {
                showError(error instanceof Error ? error.message : String(error));
                console.error(error);
            } finally {
                scheduleAutoRefresh();
            }
        }

        async function updateForecast() {
            const requestId = ++forecastRequestId;
            const location = selectedLocation;
            hideError();
            hideCredits();
            document.getElementById('loading').classList.remove('hidden');

            const forecast = document.getElementById('forecast');
            forecast.replaceChildren();
            currentForecastDays = null;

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
                        windDirection: data.hourly.wind_direction_10m[index],
                        precipitation: data.hourly.precipitation_probability[index]
                    });
                });

                if (data.daily.time.some(date => days[date].hours.length === 0)) {
                    throw new Error('Open-Meteo data failure: hourly data is missing for one or more days.');
                }

                currentForecastDays = data.daily.time.map(date => days[date]);
                renderForecast(currentForecastDays);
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

            const validatedLocations = locations.map(location => ({
                ...location,
                latitude: roundCoordinate(location.latitude),
                longitude: roundCoordinate(location.longitude)
            }));

            return { locations: validatedLocations, selectedId: value.selectedId };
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

            const validated = validateLocationState(parsed);
            const coordinatesChanged = parsed.locations.some((location, index) =>
                location.latitude !== validated.locations[index].latitude
                || location.longitude !== validated.locations[index].longitude
            );
            if (coordinatesChanged) {
                try {
                    localStorage.setItem(LOCATION_STORAGE_KEY, JSON.stringify(validated));
                } catch {
                    throw new Error('Saved locations could not be rounded in local storage.');
                }
            }

            return validated;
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

        function validateSettings(value) {
            if (!value || typeof value !== 'object' || Array.isArray(value)) {
                throw new Error('Saved settings are invalid.');
            }

            const settings = {};
            BOOLEAN_SETTING_FIELDS.forEach(([key]) => {
                if (typeof value[key] !== 'boolean') {
                    throw new Error(`Saved setting "${key}" is invalid.`);
                }
                settings[key] = value[key];
            });

            if (!Number.isInteger(value.rainChanceMinimum)
                || value.rainChanceMinimum < 0 || value.rainChanceMinimum > 100) {
                throw new Error('Saved rain chance minimum is invalid.');
            }
            if (!Number.isInteger(value.autoRefreshTime)
                || value.autoRefreshTime < 0 || value.autoRefreshTime > 60) {
                throw new Error('Saved auto refresh time is invalid.');
            }
            if (value.autoRefreshUnits !== 'minutes' && value.autoRefreshUnits !== 'hours') {
                throw new Error('Saved auto refresh units are invalid.');
            }

            settings.rainChanceMinimum = value.rainChanceMinimum;
            settings.autoRefreshTime = value.autoRefreshTime;
            settings.autoRefreshUnits = value.autoRefreshUnits;
            return settings;
        }

        function readSettingsFromControls() {
            const settings = {};
            BOOLEAN_SETTING_FIELDS.forEach(([key, id]) => {
                settings[key] = document.getElementById(id).checked;
            });
            settings.rainChanceMinimum = normalizeDigitsOnlyInput(
                document.getElementById('rain-chance-minimum'),
                100
            );
            settings.autoRefreshTime = normalizeDigitsOnlyInput(
                document.getElementById('auto-refresh-time'),
                60
            );
            settings.autoRefreshUnits = document.getElementById('auto-refresh-units').value;
            return validateSettings(settings);
        }

        function applySettings(settings) {
            BOOLEAN_SETTING_FIELDS.forEach(([key, id]) => {
                document.getElementById(id).checked = settings[key];
            });
            document.getElementById('rain-chance-minimum').value =
                String(settings.rainChanceMinimum);
            document.getElementById('auto-refresh-time').value =
                String(settings.autoRefreshTime);
            document.getElementById('auto-refresh-units').value = settings.autoRefreshUnits;
        }

        function loadSettings() {
            let saved;
            try {
                saved = localStorage.getItem(SETTINGS_STORAGE_KEY);
            } catch {
                throw new Error('Settings could not be read from local storage.');
            }

            if (saved === null) {
                const defaults = readSettingsFromControls();
                saveSettings(defaults);
                return defaults;
            }

            let parsed;
            try {
                parsed = JSON.parse(saved);
            } catch {
                throw new Error('Saved settings could not be parsed from local storage.');
            }

            return validateSettings(parsed);
        }

        function saveSettings(settings) {
            try {
                localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
            } catch {
                throw new Error('Settings could not be saved to local storage.');
            }
        }

        function showSettingsError(error) {
            const message = error instanceof Error ? error.message : String(error);
            const element = document.getElementById('settings-error');
            element.textContent = message;
            element.classList.remove('hidden');
            console.error(error);
        }

        function clearSettingsError() {
            const element = document.getElementById('settings-error');
            element.textContent = '';
            element.classList.add('hidden');
        }

        function persistSettingsFromControls() {
            try {
                saveSettings(readSettingsFromControls());
                clearSettingsError();
            } catch (error) {
                showSettingsError(error);
            }
        }

        function handleChartSettingChange() {
            persistSettingsFromControls();
            rerenderForecastForSettings();
        }

        function handleAutoRefreshSettingChange() {
            persistSettingsFromControls();
            scheduleAutoRefresh();
        }

        function initializeSettings() {
            try {
                applySettings(loadSettings());
            } catch (error) {
                showSettingsError(error);
                setSettingsPanelOpen(true);
            }
            scheduleAutoRefresh();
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

        function isLocationManagerOpen() {
            return !document.getElementById('location-manager').classList.contains('hidden');
        }

        function captureLocationManagerMapState() {
            const mapPanel = document.getElementById('map-panel');
            const center = locationMap ? locationMap.getCenter() : null;
            locationManagerMapState = {
                visible: !mapPanel.classList.contains('hidden'),
                center: center ? [center.lat, center.lng] : null,
                zoom: locationMap ? locationMap.getZoom() : null
            };
        }

        function showLocationManager() {
            if (locationState) renderLocationList();
            document.getElementById('location-manager').classList.remove('hidden');
            document.getElementById('dashboard-content').classList.add('hidden');
            document.getElementById('location-toggle').setAttribute('aria-expanded', 'true');
            if (locationManagerMapState?.visible) {
                setMapViewVisible(true, selectedLocation, locationManagerMapState);
                if (!document.getElementById('map-panel').classList.contains('hidden')) {
                    locationManagerMapState = null;
                }
            }
            document.getElementById('locations-heading').focus();
        }

        function hideLocationManager() {
            captureLocationManagerMapState();
            setMapViewVisible(false);
            document.getElementById('location-manager').classList.add('hidden');
            document.getElementById('dashboard-content').classList.remove('hidden');
            document.getElementById('location-toggle').setAttribute('aria-expanded', 'false');
        }

        function isSettingsPanelOpen() {
            return !document.getElementById('settings-panel').classList.contains('hidden');
        }

        function showSettingsPanel() {
            const panel = document.getElementById('settings-panel');
            panel.classList.remove('hidden');
            document.getElementById('settings-toggle').setAttribute('aria-expanded', 'true');
            panel.querySelector('.settings-groups input, .settings-groups select').focus();
        }

        function hideSettingsPanel() {
            document.getElementById('settings-panel').classList.add('hidden');
            document.getElementById('settings-toggle').setAttribute('aria-expanded', 'false');
            document.getElementById('settings-toggle').focus();
        }

        function setLocationManagerOpen(open) {
            if (!open && (!selectedLocation || !hasCoordinates(selectedLocation))) {
                open = true;
            }
            if (open === isLocationManagerOpen()) return;

            if (open) {
                if (isSettingsPanelOpen()) {
                    panelToReopen = 'settings';
                    hideSettingsPanel();
                } else {
                    panelToReopen = null;
                }
                showLocationManager();
                return;
            }

            hideLocationManager();
            const panelToRestore = panelToReopen;
            panelToReopen = null;
            if (panelToRestore === 'settings') {
                showSettingsPanel();
            } else {
                document.getElementById('location-toggle').focus();
            }
        }

        function setSettingsPanelOpen(open) {
            if (open) {
                if (isSettingsPanelOpen()) return;
                if (isLocationManagerOpen()) {
                    panelToReopen = 'locations';
                    hideLocationManager();
                } else {
                    panelToReopen = null;
                }
                showSettingsPanel();
                return;
            }

            if (!isSettingsPanelOpen()) return;
            hideSettingsPanel();
            const panelToRestore = panelToReopen;
            panelToReopen = null;
            if (panelToRestore === 'locations') showLocationManager();
        }

        function configureDigitsOnlyInput(id, maximum) {
            const input = document.getElementById(id);
            input.addEventListener('beforeinput', event => {
                if (event.data && /\D/.test(event.data)) {
                    event.preventDefault();
                }
            });
            input.addEventListener('input', () => {
                const digits = input.value.replace(/\D/g, '');
                if (input.value !== digits) input.value = digits;
            });
            input.addEventListener('blur', () => {
                normalizeDigitsOnlyInput(input, maximum);
            });
        }

        function normalizeDigitsOnlyInput(input, maximum) {
            const digits = input.value.replace(/\D/g, '');
            const parsed = digits ? Number(digits) : 0;
            const value = Number.isFinite(parsed) ? Math.min(parsed, maximum) : maximum;
            input.value = String(value);
            return value;
        }

        function normalizeCoordinateInput(input) {
            if (!input.value.trim()) return;

            const coordinate = Number(input.value);
            if (Number.isFinite(coordinate)) {
                input.value = formatCoordinate(coordinate);
            }
        }

        function resetLocationForm() {
            document.getElementById('location-form').reset();
            document.getElementById('location-edit-id').value = '';
            document.getElementById('location-form-heading').textContent = 'Add a location';
            document.getElementById('location-save').textContent = 'Add location';
        }

        function copyCurrentLocationToForm() {
            if (!hasCoordinates(currentLocation)) {
                showLocationError(new Error('Current Location coordinates are unavailable.'));
                return;
            }

            clearLocationError();
            resetLocationForm();
            document.getElementById('location-latitude').value =
                formatCoordinate(currentLocation.latitude);
            document.getElementById('location-longitude').value =
                formatCoordinate(currentLocation.longitude);
            document.getElementById('location-name').focus();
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

            const copyCoordinates = currentRow.querySelector('[data-location-copy]');
            copyCoordinates.disabled = !hasCoordinates(currentLocation);
            copyCoordinates.addEventListener('click', copyCurrentLocationToForm);

            list.appendChild(currentRow);

            locations.forEach(location => {
                const row = document.getElementById('saved-location-template')
                    .content.firstElementChild.cloneNode(true);
                row.dataset.locationId = location.id;
                row.querySelector('[data-location-drag-handle]').title =
                    `Drag ${location.name} to reorder`;
                const select = row.querySelector('[data-location-select]');
                select.textContent = `${location.name} (${formatCoordinate(location.latitude)}, `
                    + `${formatCoordinate(location.longitude)})`;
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
                    document.getElementById('location-latitude').value =
                        formatCoordinate(location.latitude);
                    document.getElementById('location-longitude').value =
                        formatCoordinate(location.longitude);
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

        function reorderSavedLocation(sourceId, targetId, insertBefore) {
            if (!locationState || sourceId === targetId) return;

            const originalLocations = locationState.locations;
            const sourceIndex = originalLocations.findIndex(location => location.id === sourceId);
            if (sourceIndex < 0 || !originalLocations.some(location => location.id === targetId)) {
                return;
            }

            const reorderedLocations = [...originalLocations];
            const [movedLocation] = reorderedLocations.splice(sourceIndex, 1);
            const targetIndex = reorderedLocations.findIndex(location => location.id === targetId);
            reorderedLocations.splice(targetIndex + (insertBefore ? 0 : 1), 0, movedLocation);
            if (reorderedLocations.every(
                (location, index) => location.id === originalLocations[index].id
            )) {
                return;
            }

            try {
                persistLocationState({
                    ...locationState,
                    locations: reorderedLocations
                });
                clearLocationError();
                const movedHandle = [...document.querySelectorAll(
                    '#location-list [data-location-id]'
                )].find(row => row.dataset.locationId === sourceId)
                    ?.querySelector('[data-location-drag-handle]');
                movedHandle?.focus();
            } catch (error) {
                showLocationError(error);
            }
        }

        function initializeLocationReordering() {
            const list = document.getElementById('location-list');
            let gesture = null;
            let holdTimeout = null;

            const clearGesture = () => {
                if (holdTimeout !== null) {
                    clearTimeout(holdTimeout);
                    holdTimeout = null;
                }
                list.querySelectorAll('.location-row').forEach(row => {
                    row.classList.remove(
                        'location-dragging',
                        'location-drop-before',
                        'location-drop-after'
                    );
                });
                gesture = null;
            };

            const rowAtPoint = (x, y) => {
                const element = document.elementFromPoint(x, y);
                return element instanceof Element
                    ? element.closest('#location-list [data-location-id]')
                    : null;
            };

            const updateDropTarget = event => {
                list.querySelectorAll('.location-drop-before, .location-drop-after')
                    .forEach(row => row.classList.remove(
                        'location-drop-before',
                        'location-drop-after'
                    ));

                const targetRow = rowAtPoint(event.clientX, event.clientY);
                if (!targetRow || targetRow.dataset.locationId === gesture.locationId) {
                    gesture.targetId = null;
                    return;
                }

                const bounds = targetRow.getBoundingClientRect();
                gesture.targetId = targetRow.dataset.locationId;
                gesture.insertBefore = event.clientY < bounds.top + bounds.height / 2;
                targetRow.classList.add(
                    gesture.insertBefore ? 'location-drop-before' : 'location-drop-after'
                );
            };

            list.addEventListener('pointerdown', event => {
                if (event.button !== 0 || event.isPrimary === false) return;

                const handle = event.target instanceof Element
                    ? event.target.closest('[data-location-drag-handle]')
                    : null;
                const row = handle?.closest('.location-row[data-location-id]');
                if (!row) return;

                gesture = {
                    locationId: row.dataset.locationId,
                    pointerId: event.pointerId,
                    pointerType: event.pointerType || 'mouse',
                    startX: event.clientX,
                    startY: event.clientY,
                    row,
                    dragging: false,
                    targetId: null,
                    insertBefore: false
                };
                handle.setPointerCapture(event.pointerId);

                if (gesture.pointerType !== 'mouse') {
                    const pointerId = event.pointerId;
                    holdTimeout = setTimeout(() => {
                        if (!gesture || gesture.pointerId !== pointerId) return;
                        gesture.dragging = true;
                        gesture.row.classList.add('location-dragging');
                    }, 450);
                }
            });

            list.addEventListener('pointermove', event => {
                if (!gesture || gesture.pointerId !== event.pointerId) return;

                const distance = Math.hypot(
                    event.clientX - gesture.startX,
                    event.clientY - gesture.startY
                );
                if (!gesture.dragging) {
                    if (gesture.pointerType === 'mouse') {
                        if (distance < 6) return;
                        gesture.dragging = true;
                        gesture.row.classList.add('location-dragging');
                    } else {
                        if (distance > 12) clearGesture();
                        return;
                    }
                }

                event.preventDefault();
                updateDropTarget(event);
            });

            list.addEventListener('pointerup', event => {
                if (!gesture || gesture.pointerId !== event.pointerId) return;

                if (gesture.dragging) {
                    event.preventDefault();
                    updateDropTarget(event);
                    const { locationId, targetId, insertBefore } = gesture;
                    clearGesture();
                    if (targetId) {
                        reorderSavedLocation(locationId, targetId, insertBefore);
                    }
                    return;
                }

                clearGesture();
            });

            list.addEventListener('pointercancel', clearGesture);
            list.addEventListener('contextmenu', event => {
                if (event.target instanceof Element
                    && event.target.closest('[data-location-drag-handle]')) {
                    event.preventDefault();
                }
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

        document.getElementById('settings-toggle').addEventListener('click', () => {
            const panel = document.getElementById('settings-panel');
            setSettingsPanelOpen(panel.classList.contains('hidden'));
        });

        document.getElementById('settings-close').addEventListener('click', () => {
            setSettingsPanelOpen(false);
        });

        document.getElementById('manage-locations-settings')
            .addEventListener('click', () => setLocationManagerOpen(true));

        configureDigitsOnlyInput('rain-chance-minimum', 100);
        configureDigitsOnlyInput('auto-refresh-time', 60);
        const chartSettingIds = [
            'show-daylight-only',
            'show-freeze-line',
            'show-hour-lines',
            'scale-charts-temperature',
            'scale-charts-windspeed',
            'label-all-temperatures',
            'label-wind-speeds-directions',
            'hide-legend'
        ];
        chartSettingIds.forEach(id => {
            document.getElementById(id).addEventListener('change', handleChartSettingChange);
        });

        const autoRefreshTimeInput = document.getElementById('auto-refresh-time');
        autoRefreshTimeInput.addEventListener('change', handleAutoRefreshSettingChange);
        autoRefreshTimeInput.addEventListener('blur', handleAutoRefreshSettingChange);
        document.getElementById('auto-refresh-units')
            .addEventListener('change', handleAutoRefreshSettingChange);
        const rainChanceInput = document.getElementById('rain-chance-minimum');
        rainChanceInput.addEventListener('change', handleChartSettingChange);
        rainChanceInput.addEventListener('blur', handleChartSettingChange);

        document.getElementById('location-done').addEventListener('click', () => {
            setLocationManagerOpen(false);
        });

        document.getElementById('location-cancel').addEventListener('click', resetLocationForm);
        ['location-latitude', 'location-longitude'].forEach(id => {
            document.getElementById(id).addEventListener('blur', event => {
                normalizeCoordinateInput(event.currentTarget);
            });
        });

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
        initializeSettings();
        initializeLocationReordering();
        initializeLocations();

        function hasCoordinates(location) {
            return Number.isFinite(location?.latitude)
                && Number.isFinite(location?.longitude);
        }

        function formatCoordinate(value) {
            return Number.isFinite(value) ? roundCoordinate(value).toFixed(6) : 'Unavailable';
        }

        function roundCoordinate(value) {
            return Number(value.toFixed(6));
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
                            latitude: roundCoordinate(coords.latitude),
                            longitude: roundCoordinate(coords.longitude)
                        });
                    },
                    error => reject(new Error(`Current Location unavailable: ${error.message}`)),
                    { enableHighAccuracy: false, maximumAge: 60000, timeout: 10000 }
                );
            });
        }
