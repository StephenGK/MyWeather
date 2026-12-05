/****************************************************************************
 *
 * v1.0.0
 * Author: Stephen Keilholz
 * Title: MyWeather_LocationMap
 *
 * Owns map display, coordinate selection, touch gestures, and geocoding.
 *
 * History
 * v1.0.0   2026-12-04  Stephen Keilholz    Extracted map behavior from index.js
 *
 * To Do
 *   None
 *
 ****************************************************************************/

(function (app) {
    const NOMINATIM_BASE_URL = 'https://nominatim.openstreetmap.org';

    /**
     * Encapsulates Leaflet map state and location-picking interactions.
     * @class
     */
    class LocationMap {
        /**
         * @param {object} dependencies Location and UI callbacks.
         * @param {() => object|null} dependencies.getSelectedLocation Active location accessor.
         * @param {(location: object|null) => boolean} dependencies.hasCoordinates Coordinate validator.
         * @param {(value: number) => number} dependencies.roundCoordinate Rounds map coordinates.
         * @param {(value: number) => string} dependencies.formatCoordinate Formats coordinates.
         * @param {(error: Error) => void} dependencies.showError Displays map errors.
         */
        constructor({ getSelectedLocation, hasCoordinates, roundCoordinate, formatCoordinate, showError }) {
            let locationMap = null;
            let mapMarker = null;
            let lastMapPoint = null;
            let lastTouchTap = null;
            let mapSelectionVersion = 0;
            let nextNominatimRequestAt = 0;
            let nominatimQueue = Promise.resolve();
            const reverseGeocodeCache = new Map();
            const locationLookupCache = new Map();

            /**
             * Sends a paced request to Nominatim for map lookup operations.
             * @param {string} endpoint Nominatim endpoint path.
             * @param {URLSearchParams} params Request parameters.
             * @returns {Promise<object|Array<object>>} Parsed Nominatim response.
             */
            function requestNominatim(endpoint, params) {
                const request = nominatimQueue.then(async () => {
                    const wait = Math.max(0, nextNominatimRequestAt - Date.now());
                    if (wait > 0) {
                        await new Promise(resolve => setTimeout(resolve, wait));
                    }
                    nextNominatimRequestAt = Date.now() + 1000;

                    let response;
                    try {
                        response = await fetch(
                            `${NOMINATIM_BASE_URL}/${endpoint}?${params}`
                        );
                    } catch (error) {
                        throw new Error(`Nominatim request failed: ${error.message || String(error)}`);
                    }

                    if (!response.ok) {
                        throw new Error(`Nominatim request failed (${response.status}).`);
                    }
                    try {
                        return await response.json();
                    } catch {
                        throw new Error('Nominatim returned a response that could not be read.');
                    }
                });

                nominatimQueue = request.catch(() => {});
                return request;
            }

            /**
             * Adds, moves, or removes the marker for a location.
             * @param {object|null} location Location to mark.
             * @returns {void}
             */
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

            /**
             * Centers the map on a location or the default world view.
             * @param {object|null} location Location to center.
             * @returns {void}
             */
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

            /** Centers the map on the currently selected location. */
            function centerMapOnSelectedLocation() {
                centerMapOnLocation(getSelectedLocation());
            }

            /**
             * Resolves a map point to a nearby name, respecting request pacing.
             * @param {number} latitude Latitude to look up.
             * @param {number} longitude Longitude to look up.
             * @returns {Promise<string>} Resolved place name.
             */
            function reverseGeocode(latitude, longitude) {
                const key = `${roundCoordinate(latitude).toFixed(6)},${roundCoordinate(longitude).toFixed(6)}`;
                if (reverseGeocodeCache.has(key)) {
                    return Promise.resolve(reverseGeocodeCache.get(key));
                }

                const params = new URLSearchParams({
                    format: 'jsonv2',
                    lat: latitude,
                    lon: longitude,
                    zoom: '18',
                    addressdetails: '1'
                });
                const request = requestNominatim('reverse', params).then(result => {
                    console.log('Nominatim result:', JSON.stringify(result, null, 2));
                    const name = result.name || result.display_name;
                    if (typeof name !== 'string' || !name.trim()) {
                        throw new Error('Nominatim did not find a name for this point.');
                    }

                    reverseGeocodeCache.set(key, name.trim());
                    return name.trim();
                });
                return request;
            }

            /**
             * Searches Nominatim for a location using the entered name or postal code.
             * @param {string} value User-entered lookup query.
             * @returns {Promise<object>} Canonical name and rounded coordinates.
             */
            async function lookupLocation(value) {
                let query = value.trim().replace(/\s+/g, ' ');
                if (!query) {
                    throw new Error('Enter a city, state, or postal code to look up.');
                }

                if (!query.includes(',') && !/\d/.test(query)) {
                    const stateSuffix = query.match(/^(.*?)\s+([a-z]{2})$/i);
                    if (stateSuffix) query = `${stateSuffix[1]}, ${stateSuffix[2]}`;
                }

                const cacheKey = query.toLocaleLowerCase();
                if (locationLookupCache.has(cacheKey)) {
                    return { ...locationLookupCache.get(cacheKey) };
                }

                const params = new URLSearchParams({
                    format: 'jsonv2',
                    q: query,
                    limit: '10',
                    addressdetails: '1'
                });
                const postalCode = query.match(/\b\d{5}(?:-\d{4})?\b/);
                if (/^\d{5}(?:-\d{4})?$/.test(query)) {
                    params.set('countrycodes', 'us');
                }

                const results = await requestNominatim('search', params);
                if (!Array.isArray(results)) {
                    throw new Error('Nominatim returned an invalid search response.');
                }

                let match = null;
                if (postalCode) {
                    const requestedCode = postalCode[0].replace(/\D/g, '').slice(0, 5);
                    match = results.find(result =>
                        typeof result.address?.postcode === 'string'
                        && result.address.postcode.replace(/\D/g, '').startsWith(requestedCode)
                    ) || null;
                }
                if (!match) {
                    const settlementTypes = new Set([
                        'city', 'town', 'village', 'municipality', 'hamlet', 'locality'
                    ]);
                    match = results
                        .filter(result => settlementTypes.has(result.addresstype))
                        .sort((left, right) =>
                            (left.place_rank ?? Number.MAX_SAFE_INTEGER)
                            - (right.place_rank ?? Number.MAX_SAFE_INTEGER)
                            || (right.importance ?? 0) - (left.importance ?? 0)
                        )[0] || results[0] || null;
                }
                if (!match) {
                    throw new Error(
                        'No matching location found. Check spelling or try a city/state or postal code.'
                    );
                }

                const latitude = Number(match.lat);
                const longitude = Number(match.lon);
                if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90
                    || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
                    throw new Error('Nominatim returned invalid location coordinates.');
                }

                const address = match.address || {};
                const locality = [
                    address.city,
                    address.town,
                    address.village,
                    address.municipality,
                    address.hamlet,
                    address.locality
                ].find(name => typeof name === 'string' && name.trim());
                const name = locality || match.name || match.display_name;
                if (typeof name !== 'string' || !name.trim()) {
                    throw new Error('Nominatim did not return a usable location name.');
                }
                const state = address.state;
                const canonicalName = state && state.toLocaleLowerCase() !== name.toLocaleLowerCase()
                    ? `${name}, ${state}`
                    : name;
                const location = {
                    name: canonicalName.trim().slice(0, 80),
                    latitude: roundCoordinate(latitude),
                    longitude: roundCoordinate(longitude)
                };
                locationLookupCache.set(cacheKey, location);
                return { ...location };
            }

            /**
             * Copies map coordinates into the location form and optionally looks up a name.
             * @param {object} latlng Leaflet latitude/longitude point.
             * @returns {Promise<void>}
             */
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
                        showError(error);
                    }
                }
            }

            /**
             * Shows or hides the map and initializes or restores its viewport.
             * @param {boolean} visible Desired map visibility.
             * @param {object|null} [centerLocation=getSelectedLocation()] Location to center on.
             * @param {object|null} [savedView=null] Prior map viewport to restore.
             * @returns {void}
             */
            function setMapViewVisible(
                visible,
                centerLocation = getSelectedLocation(),
                savedView = null
            ) {
                const panel = document.getElementById('map-panel');
                const toggle = document.getElementById('map-toggle');
                const toggleLabel = toggle.querySelector('.button-label');
                const toggleIcon = toggle.querySelector('.button-icon');
                const setToggleLabel = (text, visible) => {
                    toggleLabel.textContent = text;
                    toggleIcon.classList.toggle('fa-solid', !visible);
                    toggleIcon.classList.toggle('fa-regular', visible);
                    toggleIcon.classList.toggle('fa-map-location-dot', !visible);
                    toggleIcon.classList.toggle('fa-map', visible);
                    toggle.setAttribute('aria-label', text);
                    toggle.title = text;
                };
                const hasSavedView = savedView
                    && Array.isArray(savedView.center)
                    && savedView.center.length === 2
                    && savedView.center.every(Number.isFinite)
                    && Number.isFinite(savedView.zoom);

                panel.classList.toggle('hidden', !visible);
                setToggleLabel(visible ? 'Hide map view' : 'Show map view', visible);
                toggle.setAttribute('aria-expanded', String(visible));

                if (!visible) return;

                if (!window.L) {
                    panel.classList.add('hidden');
                    setToggleLabel('Show map view', false);
                    toggle.setAttribute('aria-expanded', 'false');
                    showError(new Error('The Leaflet map library could not be loaded.'));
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


            /** Centers the map on the active location and updates its marker. */
            this.centerOnSelectedLocation = centerMapOnSelectedLocation;
            /** Centers an initialized map on the provided location. */
            this.centerOnLocation = centerMapOnLocation;
            /** Searches for a place name or postal code through Nominatim. */
            this.lookupLocation = lookupLocation;
            /** Shows or hides the map, optionally restoring its prior viewport. */
            this.setVisible = setMapViewVisible;
            /** Captures visibility, center, and zoom for panel restoration. */
            this.captureViewState = () => {
                const panel = document.getElementById('map-panel');
                const center = locationMap ? locationMap.getCenter() : null;
                return {
                    visible: !panel.classList.contains('hidden'),
                    center: center ? [center.lat, center.lng] : null,
                    zoom: locationMap ? locationMap.getZoom() : null
                };
            };
        }
    }

    app.LocationMap = LocationMap;
})(window.MyWeather || (window.MyWeather = {}));
