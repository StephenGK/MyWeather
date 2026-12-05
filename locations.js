/****************************************************************************
 *
 * v1.0.0
 * Author: Stephen Keilholz
 * Title: MyWeather_Locations
 *
 * Validates and persists saved locations and provides coordinate helpers.
 *
 * History
 * v1.0.0   2026-12-04  Stephen Keilholz    Extracted location data handling
 *
 * To Do
 *   None
 *
 ****************************************************************************/

(function (app) {
    const LOCATION_STORAGE_KEY = 'my-weather-locations-v1';
    const CURRENT_LOCATION_ID = 'current-location';
    const CURRENT_LOCATION_NAME = 'Current Location';

    /**
     * Checks whether a location has usable latitude and longitude values.
     * @param {object|null} location Candidate location.
     * @returns {boolean} Whether both coordinates are finite numbers.
     */
    function hasCoordinates(location) {
        return Number.isFinite(location?.latitude)
            && Number.isFinite(location?.longitude);
    }

    /**
     * Rounds a coordinate to the precision used throughout the application.
     * @param {number} value Coordinate to round.
     * @returns {number} Coordinate rounded to six decimal places.
     */
    function roundCoordinate(value) {
        return Number(value.toFixed(6));
    }

    /**
     * Formats a coordinate with the application's standard precision.
     * @param {number} value Coordinate to format.
     * @returns {string} Six-decimal coordinate or an unavailable label.
     */
    function formatCoordinate(value) {
        return Number.isFinite(value) ? roundCoordinate(value).toFixed(6) : 'Unavailable';
    }

    /**
     * Requests and normalizes the device's current location.
     * @returns {Promise<object>} Current location record.
     */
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

    /**
     * Owns validation and local-storage persistence for saved locations.
     * @class
     */
    class LocationStore {
        /**
         * Validates and normalizes saved location data.
         * @param {object} value Candidate persisted state.
         * @returns {object} Validated location state.
         * @throws {Error} If the state is malformed or contains invalid coordinates.
         */
        validate(value) {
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
                    latitude: roundCoordinate(location.latitude),
                    longitude: roundCoordinate(location.longitude)
                };
            });

            if (value.selectedId !== null
                && value.selectedId !== CURRENT_LOCATION_ID
                && !ids.has(value.selectedId)) {
                throw new Error('The saved selected location does not exist.');
            }

            return { locations, selectedId: value.selectedId };
        }

        /**
         * Loads saved locations and initializes storage when no record exists.
         * @returns {object} Validated location state.
         */
        load() {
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

            const validated = this.validate(parsed);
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

        /**
         * Validates and persists the next location state.
         * @param {object} nextState Candidate state to persist.
         * @returns {object} The validated state that was persisted.
         */
        save(nextState) {
            const validated = this.validate(nextState);
            localStorage.setItem(LOCATION_STORAGE_KEY, JSON.stringify(validated));
            return validated;
        }
    }

    LocationStore.STORAGE_KEY = LOCATION_STORAGE_KEY;

    /**
     * Owns saved-location editing, selection, and drag-reordering UI.
     * @class
     */
    class LocationsController {
        /**
         * @param {object} dependencies Location feature collaborators.
         * @param {LocationStore} dependencies.store Persistence and validation service.
         * @param {object} dependencies.forecast Forecast lifecycle controller.
         * @param {object} dependencies.map Map interaction controller.
         * @param {(open: boolean) => void} dependencies.setPanelOpen Panel visibility callback.
         */
        constructor({ store, forecast, map, setPanelOpen }) {
            let currentLocation = {
                id: CURRENT_LOCATION_ID,
                name: CURRENT_LOCATION_NAME,
                latitude: null,
                longitude: null
            };
            let locationState = null;
            let selectedLocation = null;
            let lookupErrorTimeout = null;
            let resolveStateReady;
            this.stateReady = new Promise(resolve => {
                resolveStateReady = resolve;
            });

            /**
             * Saves location state and refreshes dependent location UI.
             * @param {object} nextState Location list and selected location ID.
             * @returns {void}
             */
            function persistLocationState(nextState) {
                const validated = store.save(nextState);
                locationState = validated;
                selectedLocation = validated.selectedId === CURRENT_LOCATION_ID
                    ? currentLocation
                    : validated.locations.find(location => location.id === validated.selectedId) || null;

                map.centerOnSelectedLocation();
                document.getElementById('subtitle-location').textContent =
                    selectedLocation?.name || 'Add or select a location';

                renderLocationList();
            }

            /**
             * Displays a location-management error.
             * @param {Error|string} error Error to show.
             * @returns {void}
             */
            function showError(error) {
                const message = error instanceof Error ? error.message : String(error);
                const element = document.getElementById('location-error');
                element.textContent = message;
                element.classList.remove('hidden');
                console.error(error);
            }

            /** Clears the location-management error message. */
            function clearError() {
                clearLookupError();
                const element = document.getElementById('location-error');
                element.textContent = '';
                element.classList.add('hidden');
            }

            /** Clears the temporary lookup error shown beside the Name label. */
            function clearLookupError() {
                if (lookupErrorTimeout !== null) {
                    clearTimeout(lookupErrorTimeout);
                    lookupErrorTimeout = null;
                }
                const element = document.getElementById('location-lookup-error');
                element.textContent = '';
                element.removeAttribute('title');
                element.classList.add('hidden');
            }

            /**
             * Displays a lookup error temporarily.
             * @param {Error} error Error to show.
             */
            function showLookupError(error) {
                clearError();
                const element = document.getElementById('location-lookup-error');
                const message = error.message;
                element.textContent = message;
                element.title = message;
                element.classList.remove('hidden');
                console.error(error);
                lookupErrorTimeout = setTimeout(() => {
                    if (element.textContent === message) clearLookupError();
                }, 12000);
            }

            /**
             * Rounds a valid coordinate form field on blur.
             * @param {HTMLInputElement} input Coordinate field.
             * @returns {void}
             */
            function normalizeCoordinateInput(input) {
                if (!input.value.trim()) return;

                const coordinate = Number(input.value);
                if (Number.isFinite(coordinate)) {
                    input.value = formatCoordinate(coordinate);
                }
            }

            /** Updates the location form submit label without removing its icon. */
            function setLocationSaveLabel(text) {
                const button = document.getElementById('location-save');
                button.querySelector('.button-label').textContent = text;
                button.setAttribute('aria-label', text);
                button.title = text;
            }

            /** Clears the location form and restores its add-mode labels. */
            function resetLocationForm() {
                document.getElementById('location-form').reset();
                document.getElementById('location-edit-id').value = '';
                document.getElementById('location-form-heading').textContent = 'Add a location';
                setLocationSaveLabel('Add location');
            }

            /** Copies current coordinates into the form and focuses its name field. */
            function copyCurrentLocationToForm() {
                if (!hasCoordinates(currentLocation)) {
                    showError(new Error('Current Location coordinates are unavailable.'));
                    return;
                }

                clearError();
                resetLocationForm();
                document.getElementById('location-latitude').value =
                    formatCoordinate(currentLocation.latitude);
                document.getElementById('location-longitude').value =
                    formatCoordinate(currentLocation.longitude);
                document.getElementById('location-name').focus();
            }

            /** Selects current location, resolving coordinates if not yet available. */
            async function selectCurrentLocation() {
                clearError();

                try {
                    if (!hasCoordinates(currentLocation)) {
                        currentLocation = await requestCurrentLocation();
                    }

                    persistLocationState({
                        ...locationState,
                        selectedId: CURRENT_LOCATION_ID
                    });
                    setPanelOpen(false);
                    forecast.update();
                } catch (error) {
                    showError(error);
                }
            }

            /** Rebuilds the locations list from current and persisted location data. */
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

                const viewCurrentOnMap = currentRow.querySelector('[data-location-map]');
                viewCurrentOnMap.disabled = !hasCoordinates(currentLocation);
                viewCurrentOnMap.addEventListener('click', () => {
                    map.setVisible(true, currentLocation);
                });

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
                            clearError();
                            setPanelOpen(false);
                            forecast.update();
                        } catch (error) {
                            showError(error);
                        }
                    });

                    const viewOnMap = row.querySelector('[data-location-map]');
                    viewOnMap.setAttribute('aria-label', `View ${location.name} on map`);
                    viewOnMap.title = `View ${location.name} on map`;
                    viewOnMap.addEventListener('click', () => {
                        map.setVisible(true, location);
                    });

                    const edit = row.querySelector('[data-location-edit]');
                    edit.setAttribute('aria-label', `Edit ${location.name}`);
                    edit.title = `Edit ${location.name}`;
                    edit.addEventListener('click', () => {
                        document.getElementById('location-edit-id').value = location.id;
                        document.getElementById('location-name').value = location.name;
                        document.getElementById('location-latitude').value =
                            formatCoordinate(location.latitude);
                        document.getElementById('location-longitude').value =
                            formatCoordinate(location.longitude);
                        document.getElementById('location-form-heading').textContent = `Edit ${location.name}`;
                        setLocationSaveLabel('Save changes');
                        map.setVisible(true, location);
                        document.getElementById('location-name').focus();
                    });

                    const remove = row.querySelector('[data-location-delete]');
                    remove.setAttribute('aria-label', `Delete ${location.name}`);
                    remove.title = `Delete ${location.name}`;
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
                            clearError();
                            resetLocationForm();
                            if (locationState.selectedId === CURRENT_LOCATION_ID) {
                                selectCurrentLocation();
                            } else {
                                forecast.update();
                            }
                        } catch (error) {
                            showError(error);
                        }
                    });

                    list.appendChild(row);
                });

            }

            /**
             * Moves a saved location relative to another saved location.
             * @param {string} sourceId ID of the location being moved.
             * @param {string} targetId ID of the drop target.
             * @param {boolean} insertBefore Whether to place before the target.
             * @returns {void}
             */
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
                    clearError();
                    const movedHandle = [...document.querySelectorAll(
                        '#location-list [data-location-id]'
                    )].find(row => row.dataset.locationId === sourceId)
                        ?.querySelector('[data-location-drag-handle]');
                    movedHandle?.focus();
                } catch (error) {
                    showError(error);
                }
            }

            /** Wires pointer-based mouse and touch reordering for saved locations. */
            function initializeLocationReordering() {
                const list = document.getElementById('location-list');
                let gesture = null;
                let holdTimeout = null;

                /** Clears gesture state and all transient drag styling. */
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

                /**
                 * Finds a saved-location row at the supplied viewport point.
                 * @param {number} x Horizontal viewport coordinate.
                 * @param {number} y Vertical viewport coordinate.
                 * @returns {Element|null} The matching location row.
                 */
                const rowAtPoint = (x, y) => {
                    const element = document.elementFromPoint(x, y);
                    return element instanceof Element
                        ? element.closest('#location-list [data-location-id]')
                        : null;
                };

                /**
                 * Updates the active drop target and its visual insertion indicator.
                 * @param {PointerEvent} event Current pointer event.
                 * @returns {void}
                 */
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

            /** Loads saved locations, resolves current coordinates, and starts forecast loading. */
            async function initializeLocations() {
                let storageError = null;

                try {
                    locationState = store.load();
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
                resolveStateReady();

                if (locationState.selectedId !== CURRENT_LOCATION_ID) {
                    setPanelOpen(false);
                    forecast.update();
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
                    forecast.update();
                } else if (currentUnavailable) {
                    document.getElementById('loading').classList.add('hidden');
                }

                const managerShouldOpen = Boolean(storageError) || currentUnavailable;
                setPanelOpen(managerShouldOpen);

                if (storageError) {
                    showError(storageError);
                } else if (currentUnavailable) {
                    showError(
                        geolocationError || new Error('Current Location coordinates are unavailable.')
                    );
                }
            }

            function bindFormEvents() {
                document.getElementById('location-cancel').addEventListener('click', resetLocationForm);
                document.getElementById('location-lookup').addEventListener('click', async event => {
                    const button = event.currentTarget;
                    const nameInput = document.getElementById('location-name');
                    const query = nameInput.value.trim();
                    clearError();
                    if (!query) {
                        showLookupError(new Error('Enter a city, state, or postal code to look up.'));
                        nameInput.focus();
                        return;
                    }

                    button.disabled = true;
                    button.querySelector('.button-label').textContent = 'Looking up...';
                    button.setAttribute('aria-label', 'Looking up location');
                    button.title = 'Looking up location';
                    try {
                        const location = await map.lookupLocation(query);
                        if (nameInput.value.trim() !== query) {
                            throw new Error('The name changed during lookup. Try again with the updated name.');
                        }

                        nameInput.value = location.name.slice(0, nameInput.maxLength || 80);
                        document.getElementById('location-latitude').value =
                            formatCoordinate(location.latitude);
                        document.getElementById('location-longitude').value =
                            formatCoordinate(location.longitude);
                        if (!document.getElementById('map-panel').classList.contains('hidden')) {
                            map.centerOnLocation(location);
                        }
                    } catch (error) {
                        showLookupError(error instanceof Error ? error : new Error(String(error)));
                    } finally {
                        button.disabled = false;
                        button.querySelector('.button-label').textContent = 'Lookup';
                        button.setAttribute('aria-label', 'Look up location');
                        button.title = 'Look up location';
                    }
                });
                ['location-latitude', 'location-longitude'].forEach(id => {
                    document.getElementById(id).addEventListener('blur', event => {
                        normalizeCoordinateInput(event.currentTarget);
                    });
                });

                document.getElementById('location-form').addEventListener('submit', event => {
                    event.preventDefault();
                    clearError();

                    const editId = document.getElementById('location-edit-id').value;
                    const name = document.getElementById('location-name').value.trim();
                    const latitude = Number(document.getElementById('location-latitude').value);
                    const longitude = Number(document.getElementById('location-longitude').value);

                    if (!name || !Number.isFinite(latitude) || latitude < -90 || latitude > 90
                        || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
                        showError(new Error('Enter a name, latitude from -90 to 90, and longitude from -180 to 180.'));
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
                            forecast.update();
                        }
                    } catch (error) {
                        showError(error);
                    }
                });
            }

            /** Initializes location events, saved data, and current coordinates. */
            this.initialize = async () => {
                initializeLocationReordering();
                bindFormEvents();
                await initializeLocations();
            };
            /** Rebuilds the locations list after a panel is shown. */
            this.render = renderLocationList;
            /** Displays a location-management error. */
            this.showError = showError;
            /** Clears the location-management error message. */
            this.clearError = clearError;
            /**
             * Returns the unsaved form location when both coordinates are valid.
             * @returns {object|null} Draft location or null when the coordinates are incomplete or invalid.
             */
            this.getLocationFormDraft = () => {
                const latitudeValue = document.getElementById('location-latitude').value.trim();
                const longitudeValue = document.getElementById('location-longitude').value.trim();
                if (!latitudeValue || !longitudeValue) return null;

                const latitude = Number(latitudeValue);
                const longitude = Number(longitudeValue);
                if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90
                    || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
                    return null;
                }

                return {
                    name: document.getElementById('location-name').value.trim(),
                    latitude: roundCoordinate(latitude),
                    longitude: roundCoordinate(longitude)
                };
            };
            /** Returns a copy of persisted locations for transfer. */
            this.getTransferState = () => ({
                locations: locationState.locations.map(location => ({ ...location })),
                selectedId: locationState.selectedId
            });
            /** Validates a candidate imported location state without persisting it. */
            this.validateTransferState = candidate => store.validate(candidate);
            /** Persists imported locations while keeping the receiver's selected location. */
            this.saveImportedLocations = locations => persistLocationState({
                locations,
                selectedId: locationState.selectedId
            });
            /** Reloads location state after a failed multi-store import rollback. */
            this.reloadAfterTransferRollback = () => {
                locationState = store.load();
                selectedLocation = locationState.selectedId === CURRENT_LOCATION_ID
                    ? currentLocation
                    : locationState.locations.find(
                        location => location.id === locationState.selectedId
                    ) || null;
                document.getElementById('subtitle-location').textContent =
                    selectedLocation?.name || 'Add or select a location';
                map.centerOnSelectedLocation();
                renderLocationList();
            };
            Object.defineProperties(this, {
                state: { get: () => locationState },
                currentLocation: { get: () => currentLocation },
                selectedLocation: { get: () => selectedLocation }
            });
        }
    }

    app.LocationsController = LocationsController;
    LocationStore.CURRENT_LOCATION_ID = CURRENT_LOCATION_ID;
    LocationStore.CURRENT_LOCATION_NAME = CURRENT_LOCATION_NAME;
    app.LocationStore = LocationStore;
    app.LocationUtils = Object.freeze({
        hasCoordinates,
        formatCoordinate,
        roundCoordinate,
        requestCurrentLocation
    });
})(window.MyWeather || (window.MyWeather = {}));
